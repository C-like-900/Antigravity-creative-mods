// ============================================================================
// Emoji Chat — Node.js бэкенд мода Antigravity Creative
// Предоставляет RPC-методы для клиентского рендерера:
// - getCache: мгновенно отдаёт сохранённый кэш эмодзи;
// - resolveEmojis: подбирает эмодзи по названию + контексту транскрипта через
//   лёгкую AI-модель (если есть живой auth token) или мгновенно через локальный
//   офлайн-классификатор; поддерживает ренейм и принудительный «Change Emoji».
// ============================================================================

import path from 'node:path';

const cacheBust = new URL(import.meta.url).search || '';
const storeMod = await import(`./store.mjs${cacheBust}`);
const contextMod = await import(`./context-reader.mjs${cacheBust}`);
const fallbackMod = await import(`./emoji-fallback.mjs${cacheBust}`);
const aiMod = await import(`./ai-client.mjs${cacheBust}`);

const MAX_BATCH_SIZE = 12;
const MAX_TITLE_LENGTH = 160;
const MAX_PROJECT_LENGTH = 80;
const MAX_AVOID_EMOJIS = 12;

// Серверная страховка: системные заголовки-заглушки Antigravity (RU/EN) никогда не должны
// перезаписывать кэш эмодзи на диске (например «Беседа без названия» при переподключении LS)
const PLACEHOLDER_TITLE_RE =
  /^(?:\(?(?:untitled|без\s+названия)\)?|new\s+(?:conversation|chat|thread)|untitled(?:\s+(?:conversation|chat|thread))?|новый\s+(?:разговор|диалог|чат)|новая\s+беседа|(?:беседа|разговор|диалог|чат)\s+без\s+названия|(?:generating|loading|creating|генерация|создание|загрузка)(?:\.{1,3}|…)?|\.{2,}|…+|新对话|新しい会話)$/iu;

/**
 * Санитизирует список эмодзи, которые нужно исключить при ручном переподборе «Change Emoji».
 */
function sanitizeAvoidEmojis(rawAvoidList, currentCachedEmoji = '') {
  const unique = [];
  const seen = new Set();
  const pushValid = (rawValue) => {
    const clean = fallbackMod.extractSingleEmoji(String(rawValue || ''));
    if (clean && !seen.has(clean) && unique.length < MAX_AVOID_EMOJIS) {
      seen.add(clean);
      unique.push(clean);
    }
  };

  if (Array.isArray(rawAvoidList)) {
    for (const item of rawAvoidList) {
      pushValid(item);
    }
  }
  if (currentCachedEmoji) {
    pushValid(currentCachedEmoji);
  }
  return unique;
}

/**
 * Создаёт экземпляр Node-бэкенда для мода `emoji-chat`.
 */
export function createBackend(hostCtx) {
  const storePath = path.join(hostCtx.dataDir, 'emoji-chat.json');
  const storeData = storeMod.loadEmojiStore(storePath);
  const inFlightByKey = new Map(); // dedupKey -> Promise<entry>
  let disposed = false;
  let forceNonceCounter = 0;

  const log = (...args) => {
    try {
      hostCtx.log?.(...args);
    } catch {
      // Игнорируем ошибку логирования
    }
  };

  /**
   * Сохраняет текущее состояние кэша на диск, не роняя RPC при кратковременной ошибке ФС.
   */
  function persistStore() {
    if (disposed) {
      return;
    }
    try {
      storeMod.saveEmojiStore(storePath, storeData);
    } catch (err) {
      log('Failed to persist emoji cache:', err?.message || String(err));
    }
  }

  /**
   * Обогащает входные элементы контекстом первого сообщения из transcript.jsonl,
   * флагами ренейма и параметрами принудительного переподбора «Change Emoji».
   */
  function prepareItemsForResolution(rawItems) {
    const nowMs = Date.now();
    const resolved = {};
    const pendingToFetch = [];
    const waitPromises = [];
    const seenKeysInCall = new Set();

    for (const rawItem of rawItems) {
      if (!rawItem || typeof rawItem !== 'object') {
        continue;
      }
      const cascadeId = String(rawItem.cascadeId || '').trim();
      const title = String(rawItem.title || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_LENGTH);
      const titleKey = storeMod.normalizeTitleKey(title);
      if (!cascadeId || !titleKey || PLACEHOLDER_TITLE_RE.test(title)) {
        continue;
      }

      const force = Boolean(rawItem.force);
      const cached = storeData.entries[cascadeId];
      if (!force && storeMod.isCacheEntryFresh(cached, titleKey, nowMs)) {
        resolved[cascadeId] = {
          emoji: cached.emoji,
          titleKey: cached.titleKey,
          source: cached.source,
          updatedAt: cached.updatedAt || nowMs,
        };
        continue;
      }

      let dedupKey = `${cascadeId}::${titleKey}`;
      if (force) {
        forceNonceCounter += 1;
        dedupKey = `${dedupKey}::force::${forceNonceCounter}`;
      } else if (inFlightByKey.has(dedupKey)) {
        waitPromises.push(
          inFlightByKey.get(dedupKey).then((entry) => {
            if (entry) {
              resolved[cascadeId] = entry;
            }
          }),
        );
        continue;
      }

      if (seenKeysInCall.has(dedupKey)) {
        continue;
      }
      seenKeysInCall.add(dedupKey);

      const isRename = !force && Boolean(cached && cached.titleKey && cached.titleKey !== titleKey);
      const avoidEmojis = force ? sanitizeAvoidEmojis(rawItem.avoidEmojis, cached?.emoji || '') : [];
      const projectRaw = String(rawItem.project || '').trim();
      const project = (
        projectRaw.includes('://') ? contextMod.extractProjectNameFromUri(projectRaw) : projectRaw
      ).slice(0, MAX_PROJECT_LENGTH);

      const contextSnippet = contextMod.readConversationContextSnippet(cascadeId);

      pendingToFetch.push({
        cascadeId,
        dedupKey,
        title,
        titleKey,
        project,
        context: contextSnippet,
        isRename,
        isRegenerate: force,
        force,
        avoidEmojis,
        previousTitle: isRename ? cached.title : '',
        previousEmoji: isRename ? cached.emoji : '',
      });
    }

    return { resolved, pendingToFetch, waitPromises };
  }

  /**
   * Выполняет резолв одного батча через AI (при наличии auth token) с тихим переходом
   * на локальный офлайн-подбор и обновляет кэш.
   */
  async function resolveBatch(batchItems) {
    const batchResults = {};
    let aiMap = {};
    let usedAi = false;
    const hasForced = batchItems.some((item) => item.force);

    if (!disposed) {
      const aiOutcome = await aiMod.generateEmojisWithAi(batchItems, {
        bypassCooldown: hasForced,
        logger: log,
      });
      if (aiOutcome.ok && aiOutcome.emojisByCascadeId) {
        aiMap = aiOutcome.emojisByCascadeId;
        usedAi = true;
      }
    }

    const nowMs = Date.now();
    let dirty = false;

    for (const item of batchItems) {
      const rawAiEmoji = fallbackMod.extractSingleEmoji(aiMap[item.cascadeId] || '');
      // При ручном «Change Emoji» отвергаем повтор уже показанного эмодзи, чтобы результат всегда менялся
      const avoidSet = item.isRegenerate ? new Set(item.avoidEmojis || []) : null;
      const acceptedAiEmoji = rawAiEmoji && (!avoidSet || !avoidSet.has(rawAiEmoji)) ? rawAiEmoji : '';

      const finalEmoji =
        acceptedAiEmoji ||
        fallbackMod.pickFallbackEmoji({
          title: item.title,
          context: item.context,
          project: item.project,
          isRename: item.isRename,
          avoidEmojis: item.isRegenerate ? item.avoidEmojis : [],
        });
      const source = acceptedAiEmoji ? 'ai' : 'fallback';

      const savedRecord = {
        emoji: finalEmoji,
        title: item.title,
        titleKey: item.titleKey,
        source,
        updatedAt: nowMs,
      };
      storeData.entries[item.cascadeId] = savedRecord;
      dirty = true;

      batchResults[item.cascadeId] = {
        emoji: finalEmoji,
        titleKey: item.titleKey,
        source,
        updatedAt: nowMs,
      };
    }

    if (dirty) {
      persistStore();
    }

    if (usedAi) {
      log(`Resolved ${batchItems.length} chat emoji(s) via AI.`);
    }

    return batchResults;
  }

  return {
    methods: {
      /**
       * Мгновенно возвращает весь сохранённый кэш эмодзи для первичной отрисовки без задержки.
       */
      getCache() {
        const compact = {};
        for (const [cascadeId, entry] of Object.entries(storeData.entries)) {
          compact[cascadeId] = {
            emoji: entry.emoji,
            titleKey: entry.titleKey,
            source: entry.source,
            updatedAt: entry.updatedAt || 0,
          };
        }
        return { entries: compact };
      },

      /**
       * Подбирает эмодзи для одного или нескольких чатов (создание, ренейм или «Change Emoji»).
       */
      async resolveEmojis(payload) {
        const rawItems = Array.isArray(payload?.items) ? payload.items : [];
        if (rawItems.length === 0) {
          return { entries: {} };
        }

        const { resolved, pendingToFetch, waitPromises } = prepareItemsForResolution(rawItems);

        // Регистрируем in-flight промисы для каждого элемента до сетевого вызова (дедупликация)
        const resolversByKey = new Map();
        for (const item of pendingToFetch) {
          let resolveFn;
          const itemPromise = new Promise((res) => {
            resolveFn = res;
          });
          inFlightByKey.set(item.dedupKey, itemPromise);
          resolversByKey.set(item.dedupKey, resolveFn);
        }

        try {
          for (let offset = 0; offset < pendingToFetch.length; offset += MAX_BATCH_SIZE) {
            if (disposed) {
              break;
            }
            const chunk = pendingToFetch.slice(offset, offset + MAX_BATCH_SIZE);
            const chunkResults = await resolveBatch(chunk);
            for (const item of chunk) {
              const entry = chunkResults[item.cascadeId] || null;
              if (entry) {
                resolved[item.cascadeId] = entry;
              }
              resolversByKey.get(item.dedupKey)?.(entry);
              inFlightByKey.delete(item.dedupKey);
            }
          }
        } finally {
          for (const item of pendingToFetch) {
            if (inFlightByKey.has(item.dedupKey)) {
              resolversByKey.get(item.dedupKey)?.(null);
              inFlightByKey.delete(item.dedupKey);
            }
          }
        }

        if (waitPromises.length > 0) {
          await Promise.all(waitPromises);
        }

        return { entries: resolved };
      },
    },

    dispose() {
      disposed = true;
      inFlightByKey.clear();
      aiMod.resetAiClientState();
    },
  };
}

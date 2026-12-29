// ============================================================================
// Emoji Chat — Node.js бэкенд мода Antigravity Creative
// Предоставляет RPC-методы для клиентского рендерера:
// - getCache: мгновенно отдаёт сохранённый кэш эмодзи;
// - resolveEmojis: подбирает эмодзи по названию + контексту транскрипта через
//   лёгкую AI-модель (с дедупликацией, батчингом и локальным офлайн-резервом).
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

/**
 * Создаёт экземпляр Node-бэкенда для мода `emoji-chat`.
 */
export function createBackend(hostCtx) {
  const storePath = path.join(hostCtx.dataDir, 'emoji-chat.json');
  const storeData = storeMod.loadEmojiStore(storePath);
  const inFlightByKey = new Map(); // `${cascadeId}::${titleKey}` -> Promise<entry>
  let disposed = false;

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
   * Обогащает входные элементы контекстом первого сообщения из transcript.jsonl и флагами ренейма.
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
      if (!cascadeId || !titleKey) {
        continue;
      }

      const cached = storeData.entries[cascadeId];
      if (storeMod.isCacheEntryFresh(cached, titleKey, nowMs)) {
        resolved[cascadeId] = {
          emoji: cached.emoji,
          titleKey: cached.titleKey,
          source: cached.source,
          updatedAt: cached.updatedAt || nowMs,
        };
        continue;
      }

      const dedupKey = `${cascadeId}::${titleKey}`;
      if (inFlightByKey.has(dedupKey)) {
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

      const isRename = Boolean(cached && cached.titleKey && cached.titleKey !== titleKey);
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
        previousTitle: isRename ? cached.title : '',
        previousEmoji: isRename ? cached.emoji : '',
      });
    }

    return { resolved, pendingToFetch, waitPromises };
  }

  /**
   * Выполняет резолв одного батча через AI (с мгновенным fallback при сбое) и обновляет кэш.
   */
  async function resolveBatch(batchItems) {
    const batchResults = {};
    let aiMap = {};
    let usedAi = false;

    if (!disposed) {
      const aiOutcome = await aiMod.generateEmojisWithAi(batchItems, {
        hostDataDir: hostCtx.dataDir,
        dataFilePath: storePath,
        hostMods: hostCtx.mods,
        getSettings: hostCtx.getSettings,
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
      const aiEmoji = fallbackMod.extractSingleEmoji(aiMap[item.cascadeId] || '');
      const finalEmoji =
        aiEmoji ||
        fallbackMod.pickFallbackEmoji({
          title: item.title,
          context: item.context,
          project: item.project,
          isRename: item.isRename,
        });
      const source = aiEmoji ? 'ai' : 'fallback';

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
       * Подбирает эмодзи для одного или нескольких чатов (при создании, старте или переименовании).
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

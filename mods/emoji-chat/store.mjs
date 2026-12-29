// ============================================================================
// Emoji Chat — Персистентное хранилище кэша эмодзи чатов
// Хранит сопоставление cascadeId -> { emoji, title, titleKey, source, updatedAt }
// в ~/.gemini/antigravity/creative/data/emoji-chat.json через атомарную запись,
// бережно сохраняя опциональную секцию локальной OAuth-конфигурации (`oauth`).
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';

const STORE_VERSION = 1;
const MAX_CACHED_ENTRIES = 2000;
const FALLBACK_RETRY_COOLDOWN_MS = 5 * 60 * 1000;

/**
 * Нормализует название чата в стабильный ключ сравнения (чтобы не реагировать на лишние пробелы/регистр).
 */
export function normalizeTitleKey(rawTitle) {
  return String(rawTitle || '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Извлекает и санитизирует опциональный локальный блок `oauth` (`clientId` / `clientSecret`).
 */
export function extractStoredOAuthConfig(rawParsed) {
  if (!rawParsed || typeof rawParsed !== 'object' || Array.isArray(rawParsed)) {
    return null;
  }

  const nested = rawParsed.oauth && typeof rawParsed.oauth === 'object' && !Array.isArray(rawParsed.oauth)
    ? rawParsed.oauth
    : null;

  const clientId = String(
    nested?.clientId ?? nested?.client_id ?? rawParsed.oauthClientId ?? '',
  ).trim();
  const clientSecret = String(
    nested?.clientSecret ?? nested?.client_secret ?? rawParsed.oauthClientSecret ?? '',
  ).trim();

  if (!clientId && !clientSecret) {
    return null;
  }

  return { clientId, clientSecret };
}

/**
 * Читает только опциональную секцию `oauth` из JSON-файла на диске (без изменения кэша).
 */
export function readStoredOAuthConfig(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) {
      return null;
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return extractStoredOAuthConfig(parsed);
  } catch {
    return null;
  }
}

/**
 * Создаёт пустую структуру хранилища кэша.
 */
function createEmptyStore() {
  return {
    version: STORE_VERSION,
    entries: {},
  };
}

/**
 * Загружает кэш эмодзи из JSON-файла, очищая битые записи и сохраняя локальный блок `oauth`.
 */
export function loadEmojiStore(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) {
      return createEmptyStore();
    }
    const rawText = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(rawText);
    const rawEntries = parsed?.entries && typeof parsed.entries === 'object' ? parsed.entries : {};
    const cleanEntries = {};

    for (const [cascadeId, record] of Object.entries(rawEntries)) {
      if (!cascadeId || !record || typeof record !== 'object') {
        continue;
      }
      const emoji = typeof record.emoji === 'string' ? record.emoji.trim() : '';
      const title = typeof record.title === 'string' ? record.title.trim() : '';
      const titleKey = typeof record.titleKey === 'string' && record.titleKey
        ? record.titleKey
        : normalizeTitleKey(title);
      if (!emoji || !titleKey) {
        continue;
      }
      cleanEntries[cascadeId] = {
        emoji,
        title,
        titleKey,
        source: record.source === 'ai' ? 'ai' : 'fallback',
        updatedAt: Number(record.updatedAt) || 0,
      };
    }

    const result = {
      version: STORE_VERSION,
      entries: cleanEntries,
    };

    const storedOAuth = extractStoredOAuthConfig(parsed);
    if (storedOAuth) {
      result.oauth = storedOAuth;
    }

    return result;
  } catch {
    return createEmptyStore();
  }
}

/**
 * Ограничивает размер кэша, удаляя самые старые записи при превышении лимита.
 */
function pruneExcessEntries(entries) {
  const keys = Object.keys(entries);
  if (keys.length <= MAX_CACHED_ENTRIES) {
    return entries;
  }

  keys.sort((firstId, secondId) => (entries[secondId]?.updatedAt || 0) - (entries[firstId]?.updatedAt || 0));
  const kept = {};
  for (let i = 0; i < MAX_CACHED_ENTRIES; i += 1) {
    kept[keys[i]] = entries[keys[i]];
  }
  return kept;
}

/**
 * Атомарно сохраняет кэш эмодзи на диск (через временный файл + renameSync),
 * не затирая пользовательскую секцию `oauth` при её наличии.
 */
export function saveEmojiStore(filePath, storeData) {
  if (!filePath || !storeData || typeof storeData !== 'object') {
    return;
  }

  const prunedEntries = pruneExcessEntries(storeData.entries || {});
  storeData.entries = prunedEntries;

  // Если пользователь вручную добавил или обновил блок `oauth` в файле на диске, сохраняем актуальную версию
  const diskOAuth = readStoredOAuthConfig(filePath);
  const preservedOAuth = diskOAuth || extractStoredOAuthConfig(storeData);

  const payload = {
    version: STORE_VERSION,
    ...(preservedOAuth ? { oauth: preservedOAuth } : {}),
    entries: prunedEntries,
  };

  if (preservedOAuth) {
    storeData.oauth = preservedOAuth;
  } else {
    delete storeData.oauth;
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tempPath, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);
}

/**
 * Проверяет, пригодна ли кэшированная запись для данного `titleKey`
 * (учитывает смену названия при ренейме и мягкий retry для временных fallback-записей).
 */
export function isCacheEntryFresh(entry, titleKey, nowMs = Date.now(), { allowFallbackUpgrade = true } = {}) {
  if (!entry || !entry.emoji || !titleKey) {
    return false;
  }
  if (entry.titleKey !== titleKey) {
    return false;
  }
  if (entry.source === 'ai') {
    return true;
  }
  if (!allowFallbackUpgrade) {
    return true;
  }
  return nowMs - (entry.updatedAt || 0) < FALLBACK_RETRY_COOLDOWN_MS;
}

export { FALLBACK_RETRY_COOLDOWN_MS };

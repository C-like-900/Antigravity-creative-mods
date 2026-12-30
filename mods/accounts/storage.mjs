// ============================================================================
// Хранилище мода Accounts: зашифрованные файлы аккаунтов (AES-256-GCM),
// атомарная запись JSON, пути хранилища, локальный кэш квот и настройки UI.
// Взаимодействует с директорией данных Antigravity Creative и app_storage.json.
// ============================================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// ============================================================================
// 1. Константы формата хранилища и валидации настроек
// ============================================================================

const STORAGE_KEY_FILE_NAME = 'secure-account-storage.key';
const STORAGE_KEY_LENGTH_BYTES = 32;
const AES_GCM_IV_LENGTH_BYTES = 12;
const AES_GCM_AUTH_TAG_LENGTH_BYTES = 16;
const ACCOUNT_FILE_PREFIX = 'antigravity_';
const ACCOUNT_FILE_EXTENSION = '.json';
const ACCOUNT_TEMP_SUFFIXES = ['', '.bak', '.lock'];

const ACCOUNTS_SUBDIR_NAME = 'accounts';
const CURRENT_ACCOUNT_FILE_NAME = 'current_account.json';
const UI_PREFERENCES_FILE_NAME = 'ui-preferences.json';
const QUOTA_CACHE_FILE_NAME = 'accounts-cache.json';
const OAUTH_CONFIG_FILE_NAME = 'oauth-client.enc.json';
const APPDATA_OAUTH_DIR_NAME = 'Antigravity Creative';
const APPDATA_OAUTH_FILE_NAME = 'accounts-oauth.json';

const ENV_OAUTH_CLIENT_ID = 'AG_CREATIVE_OAUTH_CLIENT_ID';
const ENV_OAUTH_CLIENT_SECRET = 'AG_CREATIVE_OAUTH_CLIENT_SECRET';
const MAX_OAUTH_CREDENTIAL_LENGTH = 512;
const WHITESPACE_OR_CONTROL_PATTERN = /[\s\u0000-\u001f\u007f]/;

const ALLOWED_THEME_PRESETS = new Set([
  'auto',
  'neutral',
  'light',
  'ember',
  'ocean',
  'emerald',
  'amethyst',
  'custom',
]);
const CUSTOM_COLOR_KEYS = ['accent', 'bgPage', 'bgSurface', 'textMain', 'border'];
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const SAFE_CSS_COLOR_PATTERN = /^(#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla|oklch)\([0-9a-zA-Z.,%\s/-]{1,64}\))$/;

// ============================================================================
// 2. Разрешение путей и атомарная работа с файлами
// ============================================================================

/**
 * Очищает путь из переменной окружения и отбрасывает нераскрытые шаблоны вроде `${...}`.
 */
function sanitizeEnvPath(rawValue) {
  if (typeof rawValue !== 'string') {
    return '';
  }

  const trimmed = rawValue.trim();
  if (!trimmed || trimmed.includes('${')) {
    return '';
  }

  return path.resolve(trimmed);
}

/**
 * Возвращает директорию хранилища аккаунтов и путь к файлу локального кэша квот.
 * Сохраняет приоритет переменных окружения для совместимости с тестами и внешними запусками.
 */
export function resolveAccountPaths(hostDataDir) {
  const homeDir = os.homedir();
  const defaultDataRoot = hostDataDir || path.join(homeDir, '.gemini', 'antigravity', 'creative', 'data');
  const dataDir =
    sanitizeEnvPath(process.env.AG_CREATIVE_ACCOUNTS_DATA_DIR) ||
    sanitizeEnvPath(process.env.AG_CREATIVE_PLUGIN_DATA) ||
    sanitizeEnvPath(process.env.PLUGIN_DATA) ||
    path.join(defaultDataRoot, 'accounts-store');

  return {
    dataDir,
    cachePath: path.join(dataDir, QUOTA_CACHE_FILE_NAME),
  };
}

/**
 * Атомарно записывает JSON-файл через временный файл и `renameSync`,
 * чтобы при внезапном перезапуске процесса не повредить сохранённые данные.
 */
export function writeJsonAtomic(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tempPath, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);
}

// ============================================================================
// 3. Зашифрованное хранилище аккаунтов (AES-256-GCM)
// ============================================================================

/**
 * Читает существующий 32-байтный ключ AES-256-GCM или создаёт новый при первом запуске.
 * Ключ хранится в base64 в `secure-account-storage.key` для совместимости с прежним форматом.
 */
export function getOrCreateStorageKey(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const keyPath = path.join(dataDir, STORAGE_KEY_FILE_NAME);

  if (fs.existsSync(keyPath)) {
    const keyBase64 = fs.readFileSync(keyPath, 'utf8').trim();
    return Buffer.from(keyBase64, 'base64');
  }

  const generatedKey = crypto.randomBytes(STORAGE_KEY_LENGTH_BYTES);
  fs.writeFileSync(keyPath, generatedKey.toString('base64'), 'utf8');
  return generatedKey;
}

/**
 * Расшифровывает один файл аккаунта формата `{ nonce, ciphertext }`,
 * где последние 16 байт `ciphertext` содержат тег аутентификации GCM.
 */
export function decryptAccountFile(filePath, storageKey) {
  const wrapper = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!wrapper || !wrapper.nonce || !wrapper.ciphertext) {
    throw new Error(`Invalid encrypted account format: ${path.basename(filePath)}`);
  }

  const ivBuffer = Buffer.from(wrapper.nonce, 'base64');
  const combinedBuffer = Buffer.from(wrapper.ciphertext, 'base64');
  const authTagStart = combinedBuffer.length - AES_GCM_AUTH_TAG_LENGTH_BYTES;
  const authTag = combinedBuffer.subarray(authTagStart);
  const encryptedBytes = combinedBuffer.subarray(0, authTagStart);

  const decipher = crypto.createDecipheriv('aes-256-gcm', storageKey, ivBuffer);
  decipher.setAuthTag(authTag);

  const decryptedText = Buffer.concat([
    decipher.update(encryptedBytes),
    decipher.final(),
  ]).toString('utf8');

  return JSON.parse(decryptedText);
}

/**
 * Шифрует произвольный JSON-объект с помощью AES-256-GCM и новым 12-байтным IV.
 */
function buildEncryptedWrapper(storageKey, payload, kind = 'antigravity') {
  const ivBuffer = crypto.randomBytes(AES_GCM_IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', storageKey, ivBuffer);
  const plaintextBuffer = Buffer.from(JSON.stringify(payload), 'utf8');
  const encryptedBytes = Buffer.concat([cipher.update(plaintextBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const combinedBuffer = Buffer.concat([encryptedBytes, authTag]);

  return {
    version: 1,
    kind,
    algorithm: 'AES-256-GCM',
    key_id: 'local-secure-account-storage-v1',
    nonce: ivBuffer.toString('base64'),
    ciphertext: combinedBuffer.toString('base64'),
    encrypted_at: Math.floor(Date.now() / 1000),
  };
}

/**
 * Шифрует объект аккаунта с новым случайным 12-байтным IV и атомарно сохраняет на диск.
 */
export function writeEncryptedAccount(dataDir, fileName, accountRecord) {
  const storageKey = getOrCreateStorageKey(dataDir);
  const accountsDir = path.join(dataDir, ACCOUNTS_SUBDIR_NAME);
  fs.mkdirSync(accountsDir, { recursive: true });

  const wrapper = buildEncryptedWrapper(storageKey, accountRecord, 'antigravity');
  const targetPath = path.join(accountsDir, fileName);
  writeJsonAtomic(targetPath, wrapper);
}

/**
 * Считывает и расшифровывает все сохранённые аккаунты из `<dataDir>/accounts/`.
 * Повреждённые файлы пропускаются, чтобы один битый файл не ломал весь список.
 */
export function readAllAccounts(dataDir) {
  const accountsDir = path.join(dataDir, ACCOUNTS_SUBDIR_NAME);
  if (!fs.existsSync(accountsDir)) {
    return [];
  }

  const storageKey = getOrCreateStorageKey(dataDir);
  const fileNames = fs
    .readdirSync(accountsDir)
    .filter((fileName) => fileName.startsWith(ACCOUNT_FILE_PREFIX) && fileName.endsWith(ACCOUNT_FILE_EXTENSION));

  const accountEntries = [];
  for (const fileName of fileNames) {
    try {
      const accountData = decryptAccountFile(path.join(accountsDir, fileName), storageKey);
      if (accountData && typeof accountData === 'object') {
        accountEntries.push({ fileName, data: accountData });
      }
    } catch {
      // Повреждённый или нерасшифровываемый файл аккаунта пропускаем, не прерывая загрузку остальных
    }
  }

  return accountEntries;
}

/**
 * Удаляет файл аккаунта (и возможные lock/bak-артефакты) и очищает `current_account.json`,
 * если удаляемый аккаунт был отмечен как текущий.
 */
export function deleteAccountFiles(dataDir, accountId) {
  const accountEntries = readAllAccounts(dataDir);
  const targetEntry = accountEntries.find((entry) => entry.data.id === accountId);
  if (!targetEntry) {
    throw new Error(`Account not found: ${accountId}`);
  }

  const accountsDir = path.join(dataDir, ACCOUNTS_SUBDIR_NAME);
  for (const suffix of ACCOUNT_TEMP_SUFFIXES) {
    const candidatePath = path.join(accountsDir, `${targetEntry.fileName}${suffix}`);
    if (fs.existsSync(candidatePath)) {
      fs.rmSync(candidatePath, { force: true });
    }
  }

  clearCurrentAccountIfMatches(dataDir, targetEntry.data?.email);
  return targetEntry.data;
}

/**
 * Удаляет маркер текущего аккаунта, если его email совпадает с удалённым аккаунтом.
 */
function clearCurrentAccountIfMatches(dataDir, deletedEmail) {
  const currentAccountPath = path.join(dataDir, CURRENT_ACCOUNT_FILE_NAME);
  if (!deletedEmail || !fs.existsSync(currentAccountPath)) {
    return;
  }

  try {
    const savedCurrent = JSON.parse(fs.readFileSync(currentAccountPath, 'utf8'));
    const savedEmail = String(savedCurrent?.email || '').toLowerCase();
    if (savedEmail && savedEmail === String(deletedEmail).toLowerCase()) {
      fs.rmSync(currentAccountPath, { force: true });
    }
  } catch {
    // Повреждённый current_account.json безопасно игнорируем — он перезапишется при следующем переключении
  }
}

// ============================================================================
// 4. Активный аккаунт и интеграция с app_storage.json
// ============================================================================

/**
 * Сохраняет email активного аккаунта в `current_account.json`.
 */
export function writeCurrentAccountEmail(dataDir, email, updatedAtSec) {
  const currentAccountPath = path.join(dataDir, CURRENT_ACCOUNT_FILE_NAME);
  writeJsonAtomic(currentAccountPath, {
    email,
    updated_at: updatedAtSec,
  });
}

/**
 * Быстро определяет email текущего активного аккаунта Antigravity по локальным файлам:
 * сначала проверяет `current_account.json`, затем `app_storage.json` самого Antigravity.
 */
export function readCurrentAccountEmail(dataDir) {
  const currentAccountPath = path.join(dataDir, CURRENT_ACCOUNT_FILE_NAME);
  try {
    if (fs.existsSync(currentAccountPath)) {
      const parsed = JSON.parse(fs.readFileSync(currentAccountPath, 'utf8'));
      if (parsed?.email) {
        return String(parsed.email).trim().toLowerCase();
      }
    }
  } catch {
    // Если локальный файл повреждён, переходим к резервному чтению из app_storage.json
  }

  const appDataDir = process.env.APPDATA;
  if (!appDataDir) {
    return null;
  }

  const appStoragePath = path.join(appDataDir, 'Antigravity', 'app_storage.json');
  try {
    if (fs.existsSync(appStoragePath)) {
      const parsed = JSON.parse(fs.readFileSync(appStoragePath, 'utf8'));
      const lastLoginEmail = parsed?.['agy.onboarding.lastLoginUsername'];
      if (lastLoginEmail) {
        return String(lastLoginEmail).trim().toLowerCase();
      }
    }
  } catch {
    // app_storage.json может быть временно занят или отсутствовать — это не критично
  }

  return null;
}

/**
 * Обновляет `agy.onboarding.lastLoginUsername` в `%APPDATA%/Antigravity/app_storage.json`,
 * чтобы после перезапуска Antigravity сразу подхватил нужный email.
 */
export function updateAntigravityAppStorageEmail(email) {
  const appDataDir = process.env.APPDATA;
  if (!appDataDir) {
    return;
  }

  const appStoragePath = path.join(appDataDir, 'Antigravity', 'app_storage.json');
  if (!fs.existsSync(appStoragePath)) {
    return;
  }

  try {
    const parsedStorage = JSON.parse(fs.readFileSync(appStoragePath, 'utf8'));
    if (parsedStorage && typeof parsedStorage === 'object') {
      parsedStorage['agy.onboarding.lastLoginUsername'] = email;
      writeJsonAtomic(appStoragePath, parsedStorage);
    }
  } catch {
    // Обновление app_storage.json носит вспомогательный характер, основная сессия пишется в Credential Manager
  }
}

// ============================================================================
// 5. Настройки UI и локальный JSON-кэш квот
// ============================================================================

/**
 * Приводит пользовательские настройки темы и языка к безопасному виду,
 * отсекая некорректные CSS-цвета и неизвестные пресеты.
 */
function sanitizeUiPreferences(rawInput) {
  const source = rawInput && typeof rawInput === 'object' ? rawInput : {};
  const preset = ALLOWED_THEME_PRESETS.has(source.preset) ? source.preset : 'auto';
  const lang = source.lang === 'auto' || source.lang === 'en' || source.lang === 'ru' ? source.lang : null;
  const hostTheme = source.hostTheme === 'light' || source.hostTheme === 'dark' ? source.hostTheme : null;

  let hostBg = null;
  if (typeof source.hostBg === 'string' && SAFE_CSS_COLOR_PATTERN.test(source.hostBg.trim())) {
    hostBg = source.hostBg.trim();
  }

  const rawCustomColors = source.custom && typeof source.custom === 'object' ? source.custom : {};
  const custom = {};
  for (const colorKey of CUSTOM_COLOR_KEYS) {
    const rawColor = rawCustomColors[colorKey];
    if (typeof rawColor === 'string' && HEX_COLOR_PATTERN.test(rawColor.trim())) {
      custom[colorKey] = rawColor.trim().toLowerCase();
    }
  }

  return {
    preset,
    custom,
    ...(lang ? { lang } : {}),
    ...(hostTheme ? { hostTheme } : {}),
    ...(hostBg ? { hostBg } : {}),
  };
}

/**
 * Читает сохранённые настройки оформления (`ui-preferences.json`).
 */
export function readUiPreferences(hostDataDir) {
  const { dataDir } = resolveAccountPaths(hostDataDir);
  const preferencesPath = path.join(dataDir, UI_PREFERENCES_FILE_NAME);

  try {
    if (!fs.existsSync(preferencesPath)) {
      return { preset: 'auto', custom: {} };
    }
    const parsed = JSON.parse(fs.readFileSync(preferencesPath, 'utf8'));
    return sanitizeUiPreferences(parsed);
  } catch {
    // При ошибке чтения возвращаем безопасную тему по умолчанию
    return { preset: 'auto', custom: {} };
  }
}

/**
 * Сливает и атомарно сохраняет настройки оформления в `ui-preferences.json`.
 */
export function saveUiPreferences(preferencesPatch, hostDataDir) {
  const { dataDir } = resolveAccountPaths(hostDataDir);
  const preferencesPath = path.join(dataDir, UI_PREFERENCES_FILE_NAME);
  const previousPreferences = readUiPreferences(hostDataDir);
  const incomingPatch = preferencesPatch && typeof preferencesPatch === 'object' ? preferencesPatch : {};
  const incomingCustom = incomingPatch.custom && typeof incomingPatch.custom === 'object' ? incomingPatch.custom : {};

  const mergedPreferences = sanitizeUiPreferences({
    ...previousPreferences,
    ...incomingPatch,
    custom: {
      ...(previousPreferences.custom || {}),
      ...incomingCustom,
    },
  });

  try {
    writeJsonAtomic(preferencesPath, mergedPreferences);
    return { ok: true, uiPreferences: mergedPreferences };
  } catch (error) {
    return {
      ok: false,
      error: error?.message || String(error),
      uiPreferences: mergedPreferences,
    };
  }
}

/**
 * Читает локальный кэш последних квот (`accounts-cache.json`).
 */
export function readQuotaCache(cachePath) {
  try {
    if (!fs.existsSync(cachePath)) {
      return { accounts: {}, updatedAtMs: null };
    }
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      const accounts = parsed.accounts && typeof parsed.accounts === 'object' ? parsed.accounts : {};
      const updatedAtMs = typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : null;
      return { accounts, updatedAtMs };
    }
  } catch {
    // Повреждённый кэш квот не критичен — он полностью пересоберётся из актуальных данных
  }

  return { accounts: {}, updatedAtMs: null };
}

/**
 * Сохраняет кэш квот на диск (best-effort, без прерывания работы при ошибке ФС).
 */
export function writeQuotaCache(cachePath, cachePayload) {
  try {
    writeJsonAtomic(cachePath, cachePayload);
  } catch {
    // Кэш является вторичным артефактом и не должен блокировать отдачу дашборда
  }
}

// ============================================================================
// 6. Локальное зашифрованное хранилище OAuth Client ID / Client Secret
// ============================================================================

/**
 * Очищает и проверяет строковое значение OAuth-параметра (без пробелов и управляющих символов).
 */
function sanitizeOAuthValue(rawValue) {
  if (typeof rawValue !== 'string') {
    return '';
  }

  const trimmed = rawValue.trim();
  if (!trimmed || trimmed.length > MAX_OAUTH_CREDENTIAL_LENGTH || WHITESPACE_OR_CONTROL_PATTERN.test(trimmed)) {
    return '';
  }

  return trimmed;
}

/**
 * Возвращает компактную маску Client ID для отображения статуса без захламления интерфейса.
 */
function maskOAuthClientId(clientId) {
  const safeId = String(clientId || '').trim();
  if (!safeId) {
    return '';
  }
  if (safeId.length <= 16) {
    return `${safeId.slice(0, 4)}…${safeId.slice(-4)}`;
  }
  return `${safeId.slice(0, 10)}…${safeId.slice(-10)}`;
}

/**
 * Проверяет, относится ли `dataDir` к реальному профилю пользователя (`~/.gemini/antigravity`),
 * чтобы изолированные тесты во временных папках не подхватывали файлы из AppData.
 */
function isUserHomeDataDir(dataDir) {
  if (!dataDir) {
    return false;
  }

  const normalizedDataDir = path.resolve(dataDir).toLowerCase();
  const normalizedHomeRoot = path.resolve(os.homedir(), '.gemini', 'antigravity').toLowerCase();
  return (
    normalizedDataDir === normalizedHomeRoot ||
    normalizedDataDir.startsWith(`${normalizedHomeRoot}${path.sep}`)
  );
}

/**
 * Возвращает общий путь хранилища Antigravity Creative (`~/.gemini/antigravity/creative/data/accounts-store`),
 * чтобы OAuth-настройки не терялись при переключении между `PLUGIN_DATA` и обычным режимом.
 */
function resolveSharedCreativeAccountsDir() {
  return path.join(os.homedir(), '.gemini', 'antigravity', 'creative', 'data', 'accounts-store');
}

/**
 * Возвращает путь к локальному файлу OAuth-конфига в пользовательском AppData / Config ОС
 * (вне исходников мода и репозитория GitHub).
 */
export function resolveAppDataOAuthFilePath() {
  if (process.platform === 'win32') {
    const appDataRoot = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appDataRoot, APPDATA_OAUTH_DIR_NAME, APPDATA_OAUTH_FILE_NAME);
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', APPDATA_OAUTH_DIR_NAME, APPDATA_OAUTH_FILE_NAME);
  }
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdgConfig, APPDATA_OAUTH_DIR_NAME, APPDATA_OAUTH_FILE_NAME);
}

/**
 * Читает и расшифровывает локально сохранённые OAuth-учётные данные из указанной папки `<targetDir>/oauth-client.enc.json`.
 */
function readEncryptedOAuthFromDir(targetDir) {
  if (!targetDir) {
    return null;
  }

  const configPath = path.join(targetDir, OAUTH_CONFIG_FILE_NAME);
  if (!fs.existsSync(configPath)) {
    return null;
  }

  try {
    const storageKey = getOrCreateStorageKey(targetDir);
    const decrypted = decryptAccountFile(configPath, storageKey);
    const clientId = sanitizeOAuthValue(decrypted?.clientId);
    const clientSecret = sanitizeOAuthValue(decrypted?.clientSecret);
    if (!clientId || !clientSecret) {
      return null;
    }

    const updatedAtMs = typeof decrypted?.updatedAtMs === 'number' ? decrypted.updatedAtMs : null;
    return { clientId, clientSecret, updatedAtMs };
  } catch {
    // Повреждённый файл OAuth-кредов не должен ломать загрузку дашборда
    return null;
  }
}

/**
 * Читает локально сохранённые зашифрованные OAuth-учётные данные из текущей папки мода
 * или общего локального хранилища Antigravity Creative.
 */
export function readLocalOAuthCredentials(dataDir) {
  const fromCurrentDir = readEncryptedOAuthFromDir(dataDir);
  if (fromCurrentDir) {
    return fromCurrentDir;
  }

  if (isUserHomeDataDir(dataDir)) {
    const sharedDir = resolveSharedCreativeAccountsDir();
    if (path.resolve(sharedDir).toLowerCase() !== path.resolve(dataDir).toLowerCase()) {
      return readEncryptedOAuthFromDir(sharedDir);
    }
  }

  return null;
}

/**
 * Читает опциональный локальный JSON-файл OAuth-кредов из системного AppData пользователя
 * (`%APPDATA%/Antigravity Creative/accounts-oauth.json`).
 */
export function readAppDataOAuthCredentials(dataDir) {
  if (dataDir && !isUserHomeDataDir(dataDir)) {
    return null;
  }

  const appDataPath = resolveAppDataOAuthFilePath();
  if (!fs.existsSync(appDataPath)) {
    return null;
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(appDataPath, 'utf8'));
    const clientId = sanitizeOAuthValue(parsed?.clientId || parsed?.client_id);
    const clientSecret = sanitizeOAuthValue(parsed?.clientSecret || parsed?.client_secret);
    if (!clientId || !clientSecret) {
      return null;
    }
    return { clientId, clientSecret };
  } catch {
    // Повреждённый или пустой файл в AppData безопасно игнорируем
    return null;
  }
}

/**
 * Читает резервные OAuth-креды из переменных окружения `AG_CREATIVE_OAUTH_CLIENT_ID`
 * и `AG_CREATIVE_OAUTH_CLIENT_SECRET`.
 */
export function readEnvOAuthCredentials() {
  const clientId = sanitizeOAuthValue(process.env[ENV_OAUTH_CLIENT_ID]);
  const clientSecret = sanitizeOAuthValue(process.env[ENV_OAUTH_CLIENT_SECRET]);
  if (!clientId || !clientSecret) {
    return null;
  }
  return { clientId, clientSecret };
}

/**
 * Разрешает активную пару OAuth Client ID / Client Secret:
 * 1) локальное зашифрованное хранилище (`<dataDir>` / общее хранилище Creative);
 * 2) пользовательский файл в системном AppData;
 * 3) переменные окружения.
 * Используется строго внутри Node.js-бэкенда и никогда не передаётся в renderer.js.
 */
export function resolveOAuthCredentials(dataDir) {
  const localCredentials = readLocalOAuthCredentials(dataDir);
  if (localCredentials) {
    return {
      configured: true,
      source: 'store',
      clientId: localCredentials.clientId,
      clientSecret: localCredentials.clientSecret,
      updatedAtMs: localCredentials.updatedAtMs,
    };
  }

  const appDataCredentials = readAppDataOAuthCredentials(dataDir);
  if (appDataCredentials) {
    return {
      configured: true,
      source: 'appdata',
      clientId: appDataCredentials.clientId,
      clientSecret: appDataCredentials.clientSecret,
      updatedAtMs: null,
    };
  }

  const envCredentials = readEnvOAuthCredentials();
  if (envCredentials) {
    return {
      configured: true,
      source: 'env',
      clientId: envCredentials.clientId,
      clientSecret: envCredentials.clientSecret,
      updatedAtMs: null,
    };
  }

  return {
    configured: false,
    source: 'none',
    clientId: '',
    clientSecret: '',
    updatedAtMs: null,
  };
}

/**
 * Проверяет, доступны ли настроенные OAuth Client ID и Client Secret.
 */
export function hasOAuthCredentials(dataDir) {
  return resolveOAuthCredentials(dataDir).configured;
}

/**
 * Возвращает безопасный публичный статус настройки OAuth для UI.
 * Значение `clientSecret` никогда не включается в ответ.
 */
export function getOAuthConfigStatus(dataDir) {
  const localCredentials = readLocalOAuthCredentials(dataDir);
  const appDataCredentials = readAppDataOAuthCredentials(dataDir);
  const envCredentials = readEnvOAuthCredentials();
  const resolved = resolveOAuthCredentials(dataDir);

  return {
    configured: resolved.configured,
    source: resolved.source,
    hasLocalStore: Boolean(localCredentials),
    hasAppDataFile: Boolean(appDataCredentials),
    hasEnvFallback: Boolean(envCredentials),
    clientId: localCredentials?.clientId || appDataCredentials?.clientId || '',
    clientIdMasked: resolved.clientId ? maskOAuthClientId(resolved.clientId) : '',
    hasSecret: Boolean(resolved.clientSecret),
    secretMasked: resolved.clientSecret ? '••••••••••••' : '',
    updatedAtMs: localCredentials?.updatedAtMs || null,
  };
}

/**
 * Шифрует и сохраняет OAuth-креды в `<targetDir>/oauth-client.enc.json`.
 */
function writeEncryptedOAuthToDir(targetDir, payload) {
  const storageKey = getOrCreateStorageKey(targetDir);
  const wrapper = buildEncryptedWrapper(storageKey, payload, 'oauth_client');
  writeJsonAtomic(path.join(targetDir, OAUTH_CONFIG_FILE_NAME), wrapper);
}

/**
 * Валидирует, шифрует (AES-256-GCM) и атомарно сохраняет OAuth Client ID / Client Secret
 * в приватном локальном хранилище пользователя (и зеркалирует в общий каталог Creative).
 */
export function saveLocalOAuthCredentials(dataDir, { clientId, clientSecret } = {}) {
  const existingLocal = readLocalOAuthCredentials(dataDir);
  const cleanClientId = sanitizeOAuthValue(clientId);
  const incomingSecret = sanitizeOAuthValue(clientSecret);
  const finalSecret = incomingSecret || existingLocal?.clientSecret || '';

  if (!cleanClientId) {
    throw new Error('Invalid or empty OAuth Client ID');
  }
  if (!finalSecret) {
    throw new Error('Invalid or empty OAuth Client Secret');
  }

  const payload = {
    clientId: cleanClientId,
    clientSecret: finalSecret,
    updatedAtMs: Date.now(),
  };

  writeEncryptedOAuthToDir(dataDir, payload);

  // Зеркалируем в общий локальный каталог Creative, чтобы конфиг не терялся между режимами запуска
  if (isUserHomeDataDir(dataDir)) {
    const sharedDir = resolveSharedCreativeAccountsDir();
    if (path.resolve(sharedDir).toLowerCase() !== path.resolve(dataDir).toLowerCase()) {
      try {
        writeEncryptedOAuthToDir(sharedDir, payload);
      } catch {
        // Зеркалирование в общий каталог опционально — основная копия уже сохранена
      }
    }
  }

  return getOAuthConfigStatus(dataDir);
}

/**
 * Удаляет локально сохранённый зашифрованный файл OAuth-кредов.
 */
export function clearLocalOAuthCredentials(dataDir) {
  const dirsToClean = [dataDir];
  if (isUserHomeDataDir(dataDir)) {
    const sharedDir = resolveSharedCreativeAccountsDir();
    if (path.resolve(sharedDir).toLowerCase() !== path.resolve(dataDir).toLowerCase()) {
      dirsToClean.push(sharedDir);
    }
  }

  for (const targetDir of dirsToClean) {
    if (!targetDir) {
      continue;
    }
    const configPath = path.join(targetDir, OAUTH_CONFIG_FILE_NAME);
    if (fs.existsSync(configPath)) {
      fs.rmSync(configPath, { force: true });
    }
  }

  return getOAuthConfigStatus(dataDir);
}

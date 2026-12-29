// ============================================================================
// Emoji Chat — Лёгкий AI-клиент (CloudCode Gemini Flash Lite, thinkingBudget=0)
// Не содержит захардкоженных OAuth-секретов. Получает живой access_token по
// безопасной цепочке:
//   1) активная сессия Antigravity из системного хранилища учётных данных ОС;
//   2) активный мод `accounts` через межмодовый SDK `hostCtx.mods.call(...)`;
//   3) локальный OAuth refresh (только если пользователь сам задал Client ID /
//      Client Secret в настройках мода, data/emoji-chat.json или env);
//   4) при отсутствии свежего токена — тихий отказ без спама в лог, после чего
//      бэкенд использует встроенный офлайн-подбор `emoji-fallback.mjs`.
// ============================================================================

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const cacheBust = new URL(import.meta.url).search || '';
const fallbackMod = await import(`./emoji-fallback.mjs${cacheBust}`);
const storeMod = await import(`./store.mjs${cacheBust}`);

const execFileAsync = promisify(execFile);

// ============================================================================
// 1. Константы API и таймауты (без захардкоженных OAuth-кредов)
// ============================================================================

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API_USER_AGENT = 'antigravity/2.42.0 windows/amd64';

const CLOUDCODE_ENDPOINTS = [
  'https://daily-cloudcode-pa.googleapis.com',
  'https://cloudcode-pa.googleapis.com',
];

// Самые лёгкие и быстрые модели в порядке предпочтения
const PREFERRED_LIGHT_MODELS = [
  'gemini-2.5-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash',
  'gemini-3-flash',
];

const REQUEST_TIMEOUT_MS = 12_000;
const CREDENTIAL_READ_TIMEOUT_MS = 6_000;
const TOKEN_REFRESH_LEAD_SECONDS = 90;
const AES_GCM_AUTH_TAG_LENGTH_BYTES = 16;
const AUTH_RETRY_COOLDOWN_MS = 120_000;
const API_ERROR_COOLDOWN_MS = 45_000;
const EPOCH_MS_THRESHOLD = 1e11;

// Кэш текущей сессии в памяти процесса
const authState = {
  accessToken: '',
  expirySec: 0,
  accountEmail: '',
  tokenSource: '',
  projectId: '',
  activeModel: PREFERRED_LIGHT_MODELS[0],
  activeEndpointIndex: 0,
  cooldownUntilMs: 0,
  lastOAuthFingerprint: '',
};

/**
 * Сбрасывает кэш авторизации (при выгрузке бэкенда или смене аккаунта).
 */
export function resetAiClientState() {
  authState.accessToken = '';
  authState.expirySec = 0;
  authState.accountEmail = '';
  authState.tokenSource = '';
  authState.projectId = '';
  authState.activeModel = PREFERRED_LIGHT_MODELS[0];
  authState.activeEndpointIndex = 0;
  authState.cooldownUntilMs = 0;
  authState.lastOAuthFingerprint = '';
}

// ============================================================================
// 2. Разбор времени жизни токена и локальных OAuth-настроек пользователя
// ============================================================================

/**
 * Приводит метку истечения токена (секунды, миллисекунды или ISO-строка) к epoch seconds.
 */
function normalizeExpirySeconds(rawValue) {
  if (rawValue === null || rawValue === undefined || rawValue === '') {
    return 0;
  }
  if (typeof rawValue === 'number' && Number.isFinite(rawValue) && rawValue > 0) {
    return rawValue >= EPOCH_MS_THRESHOLD ? Math.floor(rawValue / 1000) : Math.floor(rawValue);
  }
  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed) {
      return 0;
    }
    if (/^\d+$/.test(trimmed)) {
      return normalizeExpirySeconds(Number(trimmed));
    }
    const parsedMs = Date.parse(trimmed);
    return Number.isFinite(parsedMs) && parsedMs > 0 ? Math.floor(parsedMs / 1000) : 0;
  }
  return 0;
}

/**
 * Проверяет, пригоден ли `access_token` прямо сейчас (с запасом до истечения срока действия).
 */
export function isAccessTokenFresh(accessToken, expirySec, nowSec = Math.floor(Date.now() / 1000)) {
  if (typeof accessToken !== 'string' || !accessToken.trim()) {
    return false;
  }
  const normalizedExpiry = normalizeExpirySeconds(expirySec);
  if (normalizedExpiry <= 0) {
    // Если срок жизни неизвестен, пробуем использовать токен и перепроверим при 401
    return true;
  }
  return normalizedExpiry - TOKEN_REFRESH_LEAD_SECONDS > nowSec;
}

/**
 * Возвращает пользовательские OAuth Client ID и Client Secret без какого-либо хардкода:
 * приоритет: настройки мода (`modSettings`) -> локальный файл `data/emoji-chat.json` -> переменные окружения.
 */
export function resolveOAuthClientCredentials({
  settings = null,
  dataFilePath = '',
  env = process.env,
} = {}) {
  const fromSettingsId = typeof settings?.oauthClientId === 'string' ? settings.oauthClientId.trim() : '';
  const fromSettingsSecret = typeof settings?.oauthClientSecret === 'string' ? settings.oauthClientSecret.trim() : '';

  const fromDataFile = dataFilePath ? storeMod.readStoredOAuthConfig(dataFilePath) : null;
  const fromFileId = fromDataFile?.clientId || '';
  const fromFileSecret = fromDataFile?.clientSecret || '';

  const fromEnvId = typeof env?.AG_CREATIVE_OAUTH_CLIENT_ID === 'string'
    ? env.AG_CREATIVE_OAUTH_CLIENT_ID.trim()
    : '';
  const fromEnvSecret = typeof env?.AG_CREATIVE_OAUTH_CLIENT_SECRET === 'string'
    ? env.AG_CREATIVE_OAUTH_CLIENT_SECRET.trim()
    : '';

  const clientId = fromSettingsId || fromFileId || fromEnvId;
  const clientSecret = fromSettingsSecret || fromFileSecret || fromEnvSecret;

  if (!clientId || !clientSecret) {
    return { clientId: '', clientSecret: '', configured: false, source: '' };
  }

  let source = 'env';
  if (fromSettingsId || fromSettingsSecret) {
    source = 'settings';
  } else if (fromFileId || fromFileSecret) {
    source = 'data-file';
  }

  return { clientId, clientSecret, configured: true, source };
}

/**
 * Вычисляет короткий необратимый отпечаток пары OAuth-кредов (только для сброса cooldown при смене настроек).
 */
function computeCredentialsFingerprint(credentials) {
  if (!credentials?.configured) {
    return '';
  }
  return crypto
    .createHash('sha256')
    .update(credentials.clientId)
    .update('\0')
    .update(credentials.clientSecret)
    .digest('hex')
    .slice(0, 12);
}

// ============================================================================
// 3. Источники токенов: системное хранилище ОС, мод `accounts` и локальный refresh
// ============================================================================

function sanitizeEnvPath(rawValue) {
  if (typeof rawValue !== 'string') return '';
  const trimmed = rawValue.trim();
  if (!trimmed || trimmed.includes('${')) return '';
  return path.resolve(trimmed);
}

/**
 * Определяет email активного аккаунта Antigravity из локальных конфигов.
 */
function readCurrentAccountEmailFromDirs(candidateDirs) {
  for (const dir of candidateDirs) {
    try {
      const currentPath = path.join(dir, 'current_account.json');
      if (fs.existsSync(currentPath)) {
        const parsed = JSON.parse(fs.readFileSync(currentPath, 'utf8'));
        if (parsed?.email) {
          return String(parsed.email).trim().toLowerCase();
        }
      }
    } catch {
      // Переходим к следующему кандидату
    }
  }

  const appDataDir = process.env.APPDATA;
  if (appDataDir) {
    try {
      const appStoragePath = path.join(appDataDir, 'Antigravity', 'app_storage.json');
      if (fs.existsSync(appStoragePath)) {
        const parsed = JSON.parse(fs.readFileSync(appStoragePath, 'utf8'));
        const lastEmail = parsed?.['agy.onboarding.lastLoginUsername'];
        if (lastEmail) {
          return String(lastEmail).trim().toLowerCase();
        }
      }
    } catch {
      // Игнорируем недоступность app_storage.json
    }
  }

  return '';
}

/**
 * Расшифровывает один файл аккаунта из хранилища мода `accounts` (AES-256-GCM).
 */
function decryptStoredAccount(filePath, storageKey) {
  const wrapper = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!wrapper?.nonce || !wrapper?.ciphertext) {
    return null;
  }
  const iv = Buffer.from(wrapper.nonce, 'base64');
  const combined = Buffer.from(wrapper.ciphertext, 'base64');
  const authTagStart = combined.length - AES_GCM_AUTH_TAG_LENGTH_BYTES;
  const decipher = crypto.createDecipheriv('aes-256-gcm', storageKey, iv);
  decipher.setAuthTag(combined.subarray(authTagStart));
  const decrypted = Buffer.concat([
    decipher.update(combined.subarray(0, authTagStart)),
    decipher.final(),
  ]).toString('utf8');
  return JSON.parse(decrypted);
}

/**
 * Считывает зашифрованный `access_token` активного аккаунта из локального хранилища мода `accounts`
 * (вызывается только при активном моде `accounts` после синхронизации через `hostCtx.mods.call`).
 */
function readTokenFromAccountsStore(hostDataDir, explicitEmail = '') {
  const homeDir = os.homedir();
  const candidateDirs = Array.from(
    new Set(
      [
        sanitizeEnvPath(process.env.AG_CREATIVE_ACCOUNTS_DATA_DIR),
        sanitizeEnvPath(process.env.AG_CREATIVE_PLUGIN_DATA),
        sanitizeEnvPath(process.env.PLUGIN_DATA),
        path.join(homeDir, '.gemini', 'antigravity', 'plugin_data', 'antigravity-creative'),
        hostDataDir ? path.join(hostDataDir, 'accounts-store') : '',
        path.join(homeDir, '.gemini', 'antigravity', 'creative', 'data', 'accounts-store'),
      ].filter(Boolean),
    ),
  );

  const preferredEmail =
    String(explicitEmail || '').trim().toLowerCase() || readCurrentAccountEmailFromDirs(candidateDirs);

  for (const dir of candidateDirs) {
    const accountsDir = path.join(dir, 'accounts');
    const keyPath = path.join(dir, 'secure-account-storage.key');
    if (!fs.existsSync(accountsDir) || !fs.existsSync(keyPath)) {
      continue;
    }

    try {
      const storageKey = Buffer.from(fs.readFileSync(keyPath, 'utf8').trim(), 'base64');
      const fileNames = fs
        .readdirSync(accountsDir)
        .filter((name) => name.startsWith('antigravity_') && name.endsWith('.json'));

      const records = [];
      for (const fileName of fileNames) {
        try {
          const rec = decryptStoredAccount(path.join(accountsDir, fileName), storageKey);
          if (rec?.token?.access_token) {
            records.push(rec);
          }
        } catch {
          // Пропускаем повреждённый файл
        }
      }

      if (records.length === 0) {
        continue;
      }

      const matched =
        (preferredEmail &&
          records.find((r) => String(r.email || '').trim().toLowerCase() === preferredEmail)) ||
        records[0];

      return {
        email: String(matched.email || '').trim().toLowerCase(),
        accessToken: String(matched.token?.access_token || ''),
        expirySec: normalizeExpirySeconds(matched.token?.expiry_timestamp ?? matched.token?.expiry),
      };
    } catch {
      // Переходим к следующей директории
    }
  }

  return null;
}

/**
 * Читает системную OAuth-сессию Antigravity (`gemini:antigravity`) из Windows Credential Manager,
 * macOS Keychain или Linux Secret Service.
 */
async function readTokenFromSystemCredentialStore() {
  try {
    if (process.platform === 'win32') {
      const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class AgCredReader {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL {
        public int Flags; public int Type; public string TargetName; public string Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
        public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
    }
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredRead(string target, int type, int reservedFlag, out IntPtr credentialPtr);
    [DllImport("advapi32.dll")]
    public static extern void CredFree(IntPtr cred);
    public static string Read(string target) {
        IntPtr p;
        if (!CredRead(target, 1, 0, out p)) return "";
        try {
            CREDENTIAL c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
            byte[] b = new byte[c.CredentialBlobSize];
            Marshal.Copy(c.CredentialBlob, b, 0, c.CredentialBlobSize);
            return Encoding.UTF8.GetString(b);
        } finally { CredFree(p); }
    }
}
"@
[AgCredReader]::Read('gemini:antigravity')
`;
      const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
        { windowsHide: true, timeout: CREDENTIAL_READ_TIMEOUT_MS, encoding: 'utf8' },
      );
      const trimmed = String(stdout || '').trim();
      if (!trimmed) return null;
      const parsed = JSON.parse(trimmed);
      if (!parsed?.token?.refresh_token && !parsed?.token?.access_token) return null;
      return {
        email: String(parsed.id_token_email || '').trim().toLowerCase(),
        accessToken: String(parsed.token.access_token || ''),
        refreshToken: String(parsed.token.refresh_token || ''),
        expirySec: normalizeExpirySeconds(parsed.token.expiry),
      };
    }

    if (process.platform === 'darwin') {
      const { stdout } = await execFileAsync(
        'security',
        ['find-generic-password', '-s', 'gemini:antigravity', '-w'],
        { timeout: CREDENTIAL_READ_TIMEOUT_MS, encoding: 'utf8' },
      );
      const parsed = JSON.parse(String(stdout || '').trim());
      if (!parsed?.token?.refresh_token && !parsed?.token?.access_token) return null;
      return {
        email: String(parsed.id_token_email || '').trim().toLowerCase(),
        accessToken: String(parsed.token.access_token || ''),
        refreshToken: String(parsed.token.refresh_token || ''),
        expirySec: normalizeExpirySeconds(parsed.token.expiry),
      };
    }

    if (process.platform === 'linux') {
      const { stdout } = await execFileAsync(
        'secret-tool',
        ['lookup', 'service', 'gemini:antigravity'],
        { timeout: CREDENTIAL_READ_TIMEOUT_MS, encoding: 'utf8' },
      );
      const parsed = JSON.parse(String(stdout || '').trim());
      if (!parsed?.token?.refresh_token && !parsed?.token?.access_token) return null;
      return {
        email: String(parsed.id_token_email || '').trim().toLowerCase(),
        accessToken: String(parsed.token.access_token || ''),
        refreshToken: String(parsed.token.refresh_token || ''),
        expirySec: normalizeExpirySeconds(parsed.token.expiry),
      };
    }
  } catch {
    // Системное хранилище может быть недоступно — переходим к следующему шагу цепочки
  }
  return null;
}

/**
 * Приводит ответ межмодового RPC `accounts` к единому виду `{ accessToken, expirySec, email }`.
 */
function normalizeModTokenPayload(rawResponse) {
  if (!rawResponse) {
    return null;
  }
  if (typeof rawResponse === 'string' && rawResponse.trim()) {
    return { accessToken: rawResponse.trim(), expirySec: 0, email: '' };
  }
  if (typeof rawResponse !== 'object') {
    return null;
  }
  const accessToken = String(rawResponse.accessToken || rawResponse.access_token || '').trim();
  if (!accessToken) {
    return null;
  }
  const expirySec = normalizeExpirySeconds(
    rawResponse.expirySec ?? rawResponse.expiry_timestamp ?? rawResponse.expiresAt ?? rawResponse.expiry,
  );
  const email = String(rawResponse.email || '').trim().toLowerCase();
  return { accessToken, expirySec, email };
}

/**
 * Запрашивает свежий `access_token` у активного мода `accounts` через `hostCtx.mods.call(...)`:
 * сначала пробует прямой метод `getActiveAccessToken`, а при его отсутствии —
 * использует штатные методы `getDashboard` + `refreshQuota`, чтобы не дублировать OAuth-секреты.
 */
async function acquireTokenFromAccountsMod({
  hostMods,
  hostDataDir,
  forceRefresh = false,
  failedAccessToken = '',
  nowSec = Math.floor(Date.now() / 1000),
  readAccountsStoreFn = readTokenFromAccountsStore,
}) {
  if (!hostMods?.isActive?.('accounts') || typeof hostMods.call !== 'function') {
    return null;
  }

  // 1. Прямой межмодовый метод (если мод Accounts его предоставляет)
  for (const directMethod of ['getActiveAccessToken', 'getAccessToken']) {
    try {
      const rawToken = await hostMods.call('accounts', directMethod, { forceRefresh });
      const normalized = normalizeModTokenPayload(rawToken);
      if (
        normalized &&
        normalized.accessToken !== failedAccessToken &&
        isAccessTokenFresh(normalized.accessToken, normalized.expirySec, nowSec)
      ) {
        return { ...normalized, source: 'accounts-rpc' };
      }
    } catch {
      // Метод может отсутствовать в текущей версии мода Accounts — переходим к резервному пути
    }
  }

  // 2. Штатные методы мода Accounts: получаем активный аккаунт и при необходимости обновляем его токен
  try {
    const dashboard = await hostMods.call('accounts', 'getDashboard', { platform: 'antigravity' });
    const activeEmail = String(dashboard?.currentAccountEmail || '').trim().toLowerCase();
    const activeAccountId = String(dashboard?.currentAccountId || '').trim();

    if (!forceRefresh) {
      const existing = readAccountsStoreFn(hostDataDir, activeEmail);
      if (
        existing &&
        existing.accessToken !== failedAccessToken &&
        isAccessTokenFresh(existing.accessToken, existing.expirySec, nowSec)
      ) {
        return { ...existing, source: 'accounts-mod' };
      }
    }

    if (activeAccountId || (dashboard?.totalAccounts || 0) > 0) {
      await hostMods.call('accounts', 'refreshQuota', {
        accountId: activeAccountId || 'all',
        platform: 'antigravity',
      });

      const refreshed = readAccountsStoreFn(hostDataDir, activeEmail);
      if (
        refreshed &&
        refreshed.accessToken !== failedAccessToken &&
        isAccessTokenFresh(refreshed.accessToken, refreshed.expirySec, nowSec)
      ) {
        return { ...refreshed, source: 'accounts-mod' };
      }
    }
  } catch {
    // Тихо переходим к следующему шагу цепочки без спама в лог
  }

  return null;
}

/**
 * Обновляет OAuth2 `access_token` по `refresh_token`, используя исключительно локальные
 * пользовательские `clientId` и `clientSecret` (без каких-либо захардкоженных значений).
 */
async function refreshOAuthTokenWithUserCreds(refreshToken, { clientId, clientSecret }) {
  if (!refreshToken || !clientId || !clientSecret) {
    return null;
  }

  const formBody = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const response = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody.toString(),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    return null;
  }

  const payload = await response.json();
  const accessToken = String(payload?.access_token || '').trim();
  if (!accessToken) {
    return null;
  }

  const expiresIn = Number(payload?.expires_in) || 3599;
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    accessToken,
    expirySec: nowSec + expiresIn,
    source: 'user-oauth',
  };
}

/**
 * Выполняет безопасную цепочку получения свежего `access_token` без хардкода секретов:
 *   1) живой `access_token` из активной сессии Antigravity (системное хранилище ОС);
 *   2) активный мод `accounts` через `hostCtx.mods.call('accounts', ...)`;
 *   3) локальный OAuth refresh (только если пользователь задал Client ID/Secret);
 *   4) иначе возвращает `null` (бэкенд тихо использует офлайн-подбор).
 */
export async function acquireAccessToken({
  hostDataDir = '',
  dataFilePath = '',
  hostMods = null,
  settings = null,
  env = process.env,
  forceRefresh = false,
  failedAccessToken = '',
  nowSec = Math.floor(Date.now() / 1000),
  readSystemCredentialFn = readTokenFromSystemCredentialStore,
  readAccountsStoreFn = readTokenFromAccountsStore,
  refreshOAuthFn = refreshOAuthTokenWithUserCreds,
} = {}) {
  // Шаг 1: живой access_token из системного хранилища учётных данных Antigravity
  let systemCred = null;
  try {
    systemCred = await readSystemCredentialFn();
  } catch {
    systemCred = null;
  }

  if (
    systemCred &&
    systemCred.accessToken &&
    systemCred.accessToken !== failedAccessToken &&
    isAccessTokenFresh(systemCred.accessToken, systemCred.expirySec, nowSec)
  ) {
    return {
      accessToken: systemCred.accessToken,
      expirySec: normalizeExpirySeconds(systemCred.expirySec),
      email: String(systemCred.email || '').trim().toLowerCase(),
      source: 'system-session',
    };
  }

  // Шаг 2: интеграция с активным модом `accounts` через `hostCtx.mods.call(...)`
  const fromAccounts = await acquireTokenFromAccountsMod({
    hostMods,
    hostDataDir,
    forceRefresh,
    failedAccessToken,
    nowSec,
    readAccountsStoreFn,
  });
  if (fromAccounts) {
    return fromAccounts;
  }

  // Шаг 3: локальный OAuth refresh по пользовательским Client ID / Secret (settings -> data file -> env)
  const refreshToken = String(systemCred?.refreshToken || '').trim();
  if (refreshToken) {
    const oauthCreds = resolveOAuthClientCredentials({ settings, dataFilePath, env });
    if (oauthCreds.configured) {
      try {
        const refreshed = await refreshOAuthFn(refreshToken, oauthCreds);
        if (refreshed?.accessToken && refreshed.accessToken !== failedAccessToken) {
          return {
            accessToken: refreshed.accessToken,
            expirySec: normalizeExpirySeconds(refreshed.expirySec),
            email: String(systemCred?.email || '').trim().toLowerCase(),
            source: refreshed.source || 'user-oauth',
          };
        }
      } catch {
        // Не светим секрет и не спамим ошибками — ниже тихо вернём null для офлайн-подбора
      }
    }
  }

  return null;
}

/**
 * Подготавливает валидный `access_token` и `cloudaicompanionProject` для вызова CloudCode.
 */
async function ensureAuthReady(
  { hostDataDir = '', dataFilePath = '', hostMods = null, settings = null } = {},
  { forceRefresh = false, failedAccessToken = '' } = {},
) {
  const nowSec = Math.floor(Date.now() / 1000);
  const currentTokenValid =
    !forceRefresh &&
    authState.accessToken &&
    authState.accessToken !== failedAccessToken &&
    isAccessTokenFresh(authState.accessToken, authState.expirySec, nowSec);

  if (!currentTokenValid) {
    const acquired = await acquireAccessToken({
      hostDataDir,
      dataFilePath,
      hostMods,
      settings,
      forceRefresh,
      failedAccessToken,
      nowSec,
    });

    if (!acquired?.accessToken) {
      authState.accessToken = '';
      authState.expirySec = 0;
      authState.tokenSource = '';
      return false;
    }

    if (acquired.email && authState.accountEmail && acquired.email !== authState.accountEmail) {
      authState.projectId = '';
    }
    authState.accessToken = acquired.accessToken;
    authState.expirySec = acquired.expirySec || 0;
    authState.accountEmail = acquired.email || authState.accountEmail;
    authState.tokenSource = acquired.source || '';
  }

  if (!authState.projectId) {
    for (let i = 0; i < CLOUDCODE_ENDPOINTS.length; i += 1) {
      const idx = (authState.activeEndpointIndex + i) % CLOUDCODE_ENDPOINTS.length;
      const baseUrl = CLOUDCODE_ENDPOINTS[idx];
      try {
        const res = await fetch(`${baseUrl}/v1internal:loadCodeAssist`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${authState.accessToken}`,
            'Content-Type': 'application/json',
            'User-Agent': API_USER_AGENT,
          },
          body: JSON.stringify({ metadata: { ideType: 'ANTIGRAVITY' } }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (res.status === 401 && !forceRefresh) {
          return ensureAuthReady(
            { hostDataDir, dataFilePath, hostMods, settings },
            { forceRefresh: true, failedAccessToken: authState.accessToken },
          );
        }
        if (!res.ok) continue;
        const data = await res.json();
        const projectId =
          typeof data?.cloudaicompanionProject === 'string'
            ? data.cloudaicompanionProject
            : data?.cloudaicompanionProject?.id || '';
        if (projectId) {
          authState.projectId = projectId;
          authState.activeEndpointIndex = idx;
          break;
        }
      } catch {
        // Пробуем следующий эндпоинт
      }
    }
  }

  return Boolean(authState.accessToken);
}

// ============================================================================
// 4. Построение промпта и разбор ответа модели
// ============================================================================

/**
 * Формирует компактный промпт для батч-подбора (или одиночного переосмысления при ренейме).
 */
export function buildEmojiPrompt(items) {
  const hasRenamed = items.some((item) => item.isRename);
  const compactItems = items.map((item) => {
    const entry = { id: item.shortId, title: item.title };
    if (item.project) {
      entry.project = item.project;
    }
    if (item.context) {
      entry.context = item.context;
    }
    if (item.isRename) {
      entry.renamed = true;
      if (item.previousTitle) {
        entry.previousTitle = item.previousTitle;
      }
      if (item.previousEmoji) {
        entry.previousEmoji = item.previousEmoji;
      }
    }
    return entry;
  });

  const rules = [
    'Assign exactly ONE expressive, specific, visually distinct Unicode emoji to each chat.',
    'Rules:',
    '- Output ONLY a raw JSON object mapping each "id" to a single Unicode emoji string, e.g. {"1":"🔥","2":"📊"}.',
    '- No markdown fences, no explanations, no extra text.',
    '- Base the emoji primarily on "title", using "context" and "project" to disambiguate short or generic titles (like "Sprint 2" or "Separator").',
    '- Pick concrete, memorable visual metaphors rather than repeating generic icons like 💬 or 💻.',
    '- When multiple chats are listed together, differentiate their emojis whenever their topics differ.',
  ];

  if (hasRenamed) {
    rules.push(
      '- For items with "renamed": true, the user just renamed the chat: prioritize the NEW "title" above "previousTitle" and "context", and choose a fresh emoji matching the new title (change "previousEmoji" whenever the new title shifts the topic).',
    );
  }

  return `${rules.join('\n')}\nChats:\n${JSON.stringify(compactItems)}`;
}

/**
 * Извлекает JSON-карту `{ shortId -> validatedSingleEmoji }` из текстового ответа модели.
 */
export function parseEmojiBatchResponse(rawText, expectedShortIds) {
  const result = {};
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return result;
  }

  // Снимаем возможные markdown-ограждения ```json ... ```
  let cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const shortId of expectedShortIds) {
        const rawEmoji = parsed[shortId];
        if (typeof rawEmoji === 'string') {
          const singleEmoji = fallbackMod.extractSingleEmoji(rawEmoji);
          if (singleEmoji) {
            result[shortId] = singleEmoji;
          }
        }
      }
      return result;
    }
  } catch {
    // Если модель для одиночного чата ответила просто эмодзи без JSON — принимаем его
    if (expectedShortIds.length === 1) {
      const singleEmoji = fallbackMod.extractSingleEmoji(rawText);
      if (singleEmoji) {
        result[expectedShortIds[0]] = singleEmoji;
      }
    }
  }

  return result;
}

/**
 * Извлекает чистый текст ответа из структуры CloudCode `generateContent` (игнорируя `thought: true`).
 */
function extractTextFromGenerateResponse(payload) {
  const parts = payload?.response?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) {
    return '';
  }
  return parts
    .filter((part) => !part?.thought && typeof part?.text === 'string')
    .map((part) => part.text)
    .join('');
}

// ============================================================================
// 5. Вызов лёгкой AI-модели с ротацией моделей и тихим офлайн-резервом
// ============================================================================

/**
 * Запрашивает подбор эмодзи у лёгкой AI-модели Gemini Flash Lite для пачки чатов (1..12 шт).
 * Возвращает `{ ok, emojisByCascadeId, model, reason }`.
 */
export async function generateEmojisWithAi(
  items,
  {
    hostDataDir = '',
    dataFilePath = '',
    hostMods = null,
    getSettings = null,
    logger = () => {},
  } = {},
) {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: true, emojisByCascadeId: {}, model: authState.activeModel };
  }

  const settings = typeof getSettings === 'function' ? getSettings() : null;
  const resolvedDataFile = dataFilePath || (hostDataDir ? path.join(hostDataDir, 'emoji-chat.json') : '');

  // Если пользователь только что ввёл или обновил свои OAuth-креды, сразу снимаем прошлый cooldown
  const oauthFingerprint = computeCredentialsFingerprint(
    resolveOAuthClientCredentials({ settings, dataFilePath: resolvedDataFile }),
  );
  if (oauthFingerprint !== authState.lastOAuthFingerprint) {
    authState.lastOAuthFingerprint = oauthFingerprint;
    authState.cooldownUntilMs = 0;
  }

  const nowMs = Date.now();
  if (nowMs < authState.cooldownUntilMs) {
    return { ok: false, emojisByCascadeId: {}, reason: 'cooldown' };
  }

  const authCtx = {
    hostDataDir,
    dataFilePath: resolvedDataFile,
    hostMods,
    settings,
  };

  let hasAuth = false;
  try {
    hasAuth = await ensureAuthReady(authCtx);
  } catch {
    hasAuth = false;
  }

  if (!hasAuth) {
    // Тихо переходим на локальный офлайн-подбор без спама в creative.log
    authState.cooldownUntilMs = nowMs + AUTH_RETRY_COOLDOWN_MS;
    return { ok: false, emojisByCascadeId: {}, reason: 'no-auth' };
  }

  const indexedItems = items.map((item, idx) => ({
    ...item,
    shortId: String(idx + 1),
  }));
  const expectedShortIds = indexedItems.map((item) => item.shortId);
  const promptText = buildEmojiPrompt(indexedItems);
  const maxOutputTokens = Math.min(512, Math.max(48, items.length * 24 + 32));

  const modelsToTry = Array.from(new Set([authState.activeModel, ...PREFERRED_LIGHT_MODELS]));
  let retriedAfter401 = false;

  for (const modelName of modelsToTry) {
    for (let epOffset = 0; epOffset < CLOUDCODE_ENDPOINTS.length; epOffset += 1) {
      const epIndex = (authState.activeEndpointIndex + epOffset) % CLOUDCODE_ENDPOINTS.length;
      const baseUrl = CLOUDCODE_ENDPOINTS[epIndex];

      try {
        const res = await fetch(`${baseUrl}/v1internal:generateContent`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${authState.accessToken}`,
            'Content-Type': 'application/json',
            'User-Agent': API_USER_AGENT,
          },
          body: JSON.stringify({
            project: authState.projectId || undefined,
            model: modelName,
            userAgent: 'antigravity',
            request: {
              contents: [{ role: 'user', parts: [{ text: promptText }] }],
              generationConfig: {
                temperature: 0.25,
                maxOutputTokens,
                thinkingConfig: { thinkingBudget: 0 },
              },
            },
          }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });

        if (res.status === 401 && !retriedAfter401) {
          retriedAfter401 = true;
          const refreshed = await ensureAuthReady(authCtx, {
            forceRefresh: true,
            failedAccessToken: authState.accessToken,
          }).catch(() => false);

          if (refreshed) {
            epOffset -= 1;
            continue;
          }
          // Свежий токен получить не удалось — тихо переключаемся на офлайн-подбор
          authState.cooldownUntilMs = Date.now() + AUTH_RETRY_COOLDOWN_MS;
          return { ok: false, emojisByCascadeId: {}, reason: 'unauthorized' };
        }

        if (res.status === 429 || res.status === 403) {
          authState.cooldownUntilMs = Date.now() + API_ERROR_COOLDOWN_MS;
          logger(`[ai-client] Quota/auth HTTP ${res.status} on ${modelName}, pausing AI briefly.`);
          return { ok: false, emojisByCascadeId: {}, reason: `http-${res.status}` };
        }

        if (res.status === 404 || res.status === 400) {
          // Модель не поддерживается на этом эндпоинте — пробуем следующую модель
          break;
        }

        if (!res.ok) {
          continue;
        }

        const payload = await res.json();
        const textOut = extractTextFromGenerateResponse(payload);
        const parsedByShortId = parseEmojiBatchResponse(textOut, expectedShortIds);

        const emojisByCascadeId = {};
        for (const item of indexedItems) {
          if (parsedByShortId[item.shortId]) {
            emojisByCascadeId[item.cascadeId] = parsedByShortId[item.shortId];
          }
        }

        authState.activeModel = modelName;
        authState.activeEndpointIndex = epIndex;
        return {
          ok: Object.keys(emojisByCascadeId).length > 0,
          emojisByCascadeId,
          model: modelName,
        };
      } catch (err) {
        logger(`[ai-client] Request error (${modelName}):`, err?.message || String(err));
      }
    }
  }

  authState.cooldownUntilMs = Date.now() + API_ERROR_COOLDOWN_MS;
  return { ok: false, emojisByCascadeId: {}, reason: 'all-failed' };
}

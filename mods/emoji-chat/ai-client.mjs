// ============================================================================
// Emoji Chat — Лёгкий автономный AI-клиент (CloudCode Gemini Flash Lite)
// Не содержит никаких захардкоженных секретов и не зависит от других модов:
//   1) если в системном хранилище ОС есть живой access_token текущей сессии
//      Antigravity — подбирает эмодзи через лёгкую AI-модель (thinkingBudget=0);
//   2) если токена нет, он протух или нет сети — тихо возвращает отказ без
//      спама в лог, и бэкенд мгновенно использует локальный `emoji-fallback.mjs`.
// ============================================================================

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const cacheBust = new URL(import.meta.url).search || '';
const fallbackMod = await import(`./emoji-fallback.mjs${cacheBust}`);

const execFileAsync = promisify(execFile);

// ============================================================================
// 1. Константы API и таймауты
// ============================================================================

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
const AUTH_RETRY_COOLDOWN_MS = 120_000;
const API_ERROR_COOLDOWN_MS = 45_000;
const EPOCH_MS_THRESHOLD = 1e11;

// Кэш текущей сессии в памяти процесса
const authState = {
  accessToken: '',
  expirySec: 0,
  accountEmail: '',
  projectId: '',
  activeModel: PREFERRED_LIGHT_MODELS[0],
  activeEndpointIndex: 0,
  cooldownUntilMs: 0,
};

/**
 * Сбрасывает кэш авторизации (при выгрузке бэкенда).
 */
export function resetAiClientState() {
  authState.accessToken = '';
  authState.expirySec = 0;
  authState.accountEmail = '';
  authState.projectId = '';
  authState.activeModel = PREFERRED_LIGHT_MODELS[0];
  authState.activeEndpointIndex = 0;
  authState.cooldownUntilMs = 0;
}

// ============================================================================
// 2. Чтение живого access_token из системной сессии Antigravity
// ============================================================================

/**
 * Приводит метку истечения токена (секунды, миллисекунды или ISO-строку) к epoch seconds.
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
 * Проверяет, пригоден ли `access_token` прямо сейчас (с небольшим запасом до истечения).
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
 * Читает активную сессию Antigravity (`gemini:antigravity`) из Windows Credential Manager,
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
      if (!parsed?.token?.access_token) return null;
      return {
        email: String(parsed.id_token_email || '').trim().toLowerCase(),
        accessToken: String(parsed.token.access_token || ''),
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
      if (!parsed?.token?.access_token) return null;
      return {
        email: String(parsed.id_token_email || '').trim().toLowerCase(),
        accessToken: String(parsed.token.access_token || ''),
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
      if (!parsed?.token?.access_token) return null;
      return {
        email: String(parsed.id_token_email || '').trim().toLowerCase(),
        accessToken: String(parsed.token.access_token || ''),
        expirySec: normalizeExpirySeconds(parsed.token.expiry),
      };
    }
  } catch {
    // Хранилище ОС может быть недоступно — тихо вернём null для локального подбора
  }
  return null;
}

/**
 * Возвращает живой `access_token` из активной сессии Antigravity или `null`,
 * если токен отсутствует либо истёк (в этом случае бэкенд переходит на локальный подбор).
 */
export async function acquireAccessToken({
  failedAccessToken = '',
  nowSec = Math.floor(Date.now() / 1000),
  readSystemCredentialFn = readTokenFromSystemCredentialStore,
} = {}) {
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

  return null;
}

/**
 * Подготавливает живой `access_token` и `cloudaicompanionProject` для вызова CloudCode.
 */
async function ensureAuthReady({ forceRefresh = false, failedAccessToken = '' } = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const currentTokenValid =
    !forceRefresh &&
    authState.accessToken &&
    authState.accessToken !== failedAccessToken &&
    isAccessTokenFresh(authState.accessToken, authState.expirySec, nowSec);

  if (!currentTokenValid) {
    const acquired = await acquireAccessToken({ failedAccessToken, nowSec });
    if (!acquired?.accessToken) {
      authState.accessToken = '';
      authState.expirySec = 0;
      return false;
    }

    if (acquired.email && authState.accountEmail && acquired.email !== authState.accountEmail) {
      authState.projectId = '';
    }
    authState.accessToken = acquired.accessToken;
    authState.expirySec = acquired.expirySec || 0;
    authState.accountEmail = acquired.email || authState.accountEmail;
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
          return ensureAuthReady({ forceRefresh: true, failedAccessToken: authState.accessToken });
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
// 3. Построение промпта и разбор ответа модели
// ============================================================================

/**
 * Формирует компактный промпт для батч-подбора, ренейма или ручного «Change Emoji».
 */
export function buildEmojiPrompt(items) {
  const hasRenamed = items.some((item) => item.isRename);
  const hasRegenerate = items.some((item) => item.isRegenerate);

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
    if (item.isRegenerate) {
      entry.regenerate = true;
      if (Array.isArray(item.avoidEmojis) && item.avoidEmojis.length > 0) {
        entry.avoidEmojis = item.avoidEmojis;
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

  if (hasRegenerate) {
    rules.push(
      '- For items with "regenerate": true, the user explicitly asked for a DIFFERENT emoji: pick a fresh, creative, accurate visual metaphor that is STRICTLY NOT in "avoidEmojis".',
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
// 4. Вызов лёгкой AI-модели с ротацией моделей и тихим офлайн-резервом
// ============================================================================

/**
 * Запрашивает подбор эмодзи у лёгкой AI-модели Gemini Flash Lite для пачки чатов (1..12 шт).
 * Возвращает `{ ok, emojisByCascadeId, model, reason }`.
 */
export async function generateEmojisWithAi(
  items,
  {
    bypassCooldown = false,
    logger = () => {},
  } = {},
) {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: true, emojisByCascadeId: {}, model: authState.activeModel };
  }

  const nowMs = Date.now();
  if (!bypassCooldown && nowMs < authState.cooldownUntilMs) {
    return { ok: false, emojisByCascadeId: {}, reason: 'cooldown' };
  }

  let hasAuth = false;
  try {
    hasAuth = await ensureAuthReady({ forceRefresh: bypassCooldown });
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
  const hasRegenerate = indexedItems.some((item) => item.isRegenerate);
  const maxOutputTokens = Math.min(512, Math.max(48, items.length * 24 + 32));
  const temperature = hasRegenerate ? 0.78 : 0.25;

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
                temperature,
                maxOutputTokens,
                thinkingConfig: { thinkingBudget: 0 },
              },
            },
          }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });

        if (res.status === 401 && !retriedAfter401) {
          retriedAfter401 = true;
          const refreshed = await ensureAuthReady({
            forceRefresh: true,
            failedAccessToken: authState.accessToken,
          }).catch(() => false);

          if (refreshed) {
            epOffset -= 1;
            continue;
          }
          // Свежий токен получить не удалось — тихо переключаемся на локальный подбор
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
        authState.cooldownUntilMs = 0;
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

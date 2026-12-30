// ============================================================================
// Локальный loopback-сервер Google OAuth2 (`http://127.0.0.1:<port>/callback`)
// для добавления нового аккаунта в мод Accounts без внешних зависимостей.
// ============================================================================

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';

const cacheBust = new URL(import.meta.url).search || '';
const storage = await import(`./storage.mjs${cacheBust}`);
const cloudCodeApi = await import(`./cloudcode-api.mjs${cacheBust}`);

// ============================================================================
// 1. Константы Google OAuth2
// ============================================================================

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
const OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/aicode',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/cclog',
  'https://www.googleapis.com/auth/experimentsandconfigs',
].join(' ');

const DEFAULT_OAUTH_TIMEOUT_MS = 300_000;
const DEFAULT_TOKEN_EXPIRY_SECONDS = 3_599;
const OAUTH_STATE_BYTES = 16;

// ============================================================================
// 2. Состояние активного OAuth-сервера
// ============================================================================

let activeOAuthServer = null;
let activeOAuthTimer = null;

/**
 * Закрывает активный локальный OAuth-сервер и снимает таймер автоотключения.
 * Вызывается перед новым запуском авторизации и при выгрузке/hot-reload мода.
 */
export function closeActiveOAuthServer() {
  if (activeOAuthTimer) {
    clearTimeout(activeOAuthTimer);
    activeOAuthTimer = null;
  }

  if (activeOAuthServer) {
    try {
      activeOAuthServer.close();
    } catch {
      // Сервер мог уже быть закрыт ранее
    }
    activeOAuthServer = null;
  }
}

// ============================================================================
// 3. Вспомогательные функции авторизации и браузера
// ============================================================================

/**
 * Открывает URL авторизации в системном браузере без наследования консоли.
 */
function openBrowserUrl(targetUrl) {
  if (process.platform === 'win32') {
    spawn('rundll32.exe', ['url.dll,FileProtocolHandler', String(targetUrl)], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref();
    return;
  }

  const openerCommand = process.platform === 'darwin' ? 'open' : 'xdg-open';
  spawn(openerCommand, [String(targetUrl)], {
    detached: true,
    stdio: 'ignore',
  }).unref();
}

/**
 * Собирает ссылку Google OAuth2 с `access_type=offline` и `prompt=consent`,
 * чтобы гарантированно получить `refresh_token`.
 */
function buildGoogleAuthUrl(clientId, redirectUri, stateToken) {
  const authUrl = new URL(GOOGLE_AUTH_URL);
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', OAUTH_SCOPES);
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('include_granted_scopes', 'true');
  authUrl.searchParams.set('state', stateToken);
  return authUrl.toString();
}

/**
 * Обменивает authorization `code` на пару OAuth-токенов (`access_token` + `refresh_token`).
 */
async function exchangeOAuthCode(authorizationCode, redirectUri, oauthCredentials) {
  const formBody = new URLSearchParams({
    code: authorizationCode,
    client_id: oauthCredentials.clientId,
    client_secret: oauthCredentials.clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });

  const tokenResponse = await fetch(cloudCodeApi.OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody.toString(),
  });

  if (!tokenResponse.ok) {
    throw new Error(`Token exchange failed (${tokenResponse.status})`);
  }

  return await tokenResponse.json();
}

/**
 * Запрашивает профиль Google-пользователя (`email`, `name`) по свежему `access_token`.
 */
async function fetchGoogleUserInfo(accessToken) {
  const userResponse = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!userResponse.ok) {
    return {};
  }
  return await userResponse.json();
}

/**
 * Формирует объект аккаунта для шифрования, сохраняя метаданные при повторном входе.
 */
function buildAccountRecordFromOAuth(existingEntry, email, displayName, tokenPayload) {
  const existingData = existingEntry?.data || null;
  const accountId = existingData?.id || crypto.createHash('md5').update(email.toLowerCase()).digest('hex');
  const fileName = existingEntry?.fileName || `antigravity_${accountId}.json`;
  const nowSec = Math.floor(Date.now() / 1_000);
  const expiresInSec = tokenPayload.expires_in || DEFAULT_TOKEN_EXPIRY_SECONDS;

  const accountRecord = {
    ...(existingData || {}),
    id: accountId,
    email,
    name: displayName || existingData?.name || null,
    created_at: existingData?.created_at || nowSec,
    last_used: nowSec,
    last_switched_at: existingData?.last_switched_at ?? null,
    disabled: false,
    pending_oauth: false,
    token: {
      ...(existingData?.token || {}),
      access_token: tokenPayload.access_token,
      refresh_token: tokenPayload.refresh_token || existingData?.token?.refresh_token,
      expires_in: expiresInSec,
      expiry_timestamp: nowSec + expiresInSec,
      token_type: tokenPayload.token_type || 'Bearer',
      id_token: tokenPayload.id_token || null,
      email,
      oauth_client_key: 'antigravity_enterprise',
    },
    quota: existingData?.quota || null,
  };

  return { fileName, accountRecord };
}

/**
 * Экранирует HTML-символы для безопасного вывода email и текста ошибки на callback-странице.
 */
function escapeCallbackHtml(rawText) {
  return String(rawText ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ============================================================================
// 4. Обработка callback-запроса и запуск OAuth-сервера
// ============================================================================

const CALLBACK_TEXTS = {
  ru: {
    signInError: (reason) => `Ошибка входа: ${reason}`,
    closeTab: 'Можете закрыть эту вкладку.',
    invalidResponse: 'Некорректный OAuth ответ',
    successTitle: (email) => `Аккаунт ${email} успешно добавлен!`,
    successSub: 'Можете закрыть эту вкладку и вернуться в Antigravity.',
  },
  en: {
    signInError: (reason) => `Sign-in error: ${reason}`,
    closeTab: 'You can close this tab.',
    invalidResponse: 'Invalid OAuth response',
    successTitle: (email) => `Account ${email} added successfully!`,
    successSub: 'You can close this tab and return to Antigravity.',
  },
};

/**
 * Обрабатывает входящий HTTP-запрос на локальный callback-сервер после возврата из Google OAuth.
 */
async function handleOAuthCallbackRequest(request, response, server, dataDir, expectedState, oauthCredentials, lang) {
  const texts = CALLBACK_TEXTS[lang === 'en' ? 'en' : 'ru'];

  try {
    const requestUrl = new URL(request.url || '/', 'http://127.0.0.1');
    if (requestUrl.pathname !== '/callback') {
      response.writeHead(404);
      response.end('Not found');
      return;
    }

    const errorParam = requestUrl.searchParams.get('error');
    if (errorParam) {
      response.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(
        `<h3>${escapeCallbackHtml(texts.signInError(errorParam))}</h3><p>${escapeCallbackHtml(texts.closeTab)}</p>`
      );
      server.close();
      return;
    }

    const authorizationCode = requestUrl.searchParams.get('code');
    const returnedState = requestUrl.searchParams.get('state');
    if (!authorizationCode || returnedState !== expectedState) {
      response.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(`<h3>${escapeCallbackHtml(texts.invalidResponse)}</h3>`);
      return;
    }

    const { port } = server.address();
    const redirectUri = `http://127.0.0.1:${port}/callback`;
    const tokenPayload = await exchangeOAuthCode(authorizationCode, redirectUri, oauthCredentials);
    const userInfo = await fetchGoogleUserInfo(tokenPayload.access_token);
    const email = userInfo.email;
    if (!email) {
      throw new Error('Could not retrieve email from Google userinfo');
    }

    const existingEntries = storage.readAllAccounts(dataDir);
    const existingEntry = existingEntries.find(
      (entry) => String(entry.data?.email || '').toLowerCase() === email.toLowerCase()
    );
    const { fileName, accountRecord } = buildAccountRecordFromOAuth(
      existingEntry,
      email,
      userInfo.name,
      tokenPayload
    );

    storage.writeEncryptedAccount(dataDir, fileName, accountRecord);
    try {
      await cloudCodeApi.fetchAccountQuota(dataDir, { fileName, data: accountRecord });
    } catch {
      // Первичное получение квот не должно отменять уже успешно сохранённую OAuth-сессию
    }

    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(
      `<html><body style="font-family:system-ui;background:#120e0b;color:#eee;padding:32px;text-align:center">
        <h2>${escapeCallbackHtml(texts.successTitle(email))}</h2>
        <p>${escapeCallbackHtml(texts.successSub)}</p>
      </body></html>`
    );
    server.close();
  } catch (error) {
    response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end(String(error?.message || error));
    server.close();
  }
}

/**
 * Поднимает временный локальный сервер на случайном свободном порту `127.0.0.1`,
 * открывает страницу входа Google в браузере и сразу возвращает `{ started: true, authUrl }`,
 * чтобы RPC-вызов из UI не зависал в ожидании действий пользователя.
 */
export async function startOAuthLogin(dataDir, { timeoutMs = DEFAULT_OAUTH_TIMEOUT_MS, lang = 'ru' } = {}) {
  const oauthCredentials = storage.resolveOAuthCredentials(dataDir);
  if (!oauthCredentials.configured) {
    throw cloudCodeApi.createOAuthNotConfiguredError();
  }

  closeActiveOAuthServer();

  return new Promise((resolve, reject) => {
    const stateToken = crypto.randomBytes(OAUTH_STATE_BYTES).toString('hex');
    let isSettled = false;

    const server = http.createServer((request, response) => {
      void handleOAuthCallbackRequest(request, response, server, dataDir, stateToken, oauthCredentials, lang);
    });

    activeOAuthServer = server;

    server.on('close', () => {
      if (activeOAuthServer === server) {
        activeOAuthServer = null;
      }
      if (activeOAuthTimer) {
        clearTimeout(activeOAuthTimer);
        activeOAuthTimer = null;
      }
    });

    server.on('error', (error) => {
      if (activeOAuthServer === server) {
        activeOAuthServer = null;
      }
      if (!isSettled) {
        isSettled = true;
        reject(error);
      }
    });

    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const redirectUri = `http://127.0.0.1:${port}/callback`;
      const finalAuthUrl = buildGoogleAuthUrl(oauthCredentials.clientId, redirectUri, stateToken);
      openBrowserUrl(finalAuthUrl);

      if (!isSettled) {
        isSettled = true;
        resolve({ started: true, authUrl: finalAuthUrl });
      }
    });

    const timeoutHandle = setTimeout(() => {
      if (activeOAuthServer === server) {
        closeActiveOAuthServer();
      } else {
        try {
          server.close();
        } catch {
          // Сервер уже закрыт
        }
      }
    }, timeoutMs);
    timeoutHandle.unref();
    activeOAuthTimer = timeoutHandle;
  });
}

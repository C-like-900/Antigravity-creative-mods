// ============================================================================
// Клиент Google OAuth2 и CloudCode / AICode API для мода Accounts.
// Обновляет access_token, определяет тариф (PRO / ULTRA / TEAM / FREE),
// запрашивает квоты по моделям и 5h/недельные бакеты с защитой от досрочного сброса.
// ============================================================================

const cacheBust = new URL(import.meta.url).search || '';
const storage = await import(`./storage.mjs${cacheBust}`);

// ============================================================================
// 1. Константы OAuth и конечных точек Google API
// ============================================================================

export const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const OAUTH_NOT_CONFIGURED_CODE = 'OAUTH_NOT_CONFIGURED';
export const API_USER_AGENT = 'antigravity/2.42.0 windows/amd64';

const CLOUDCODE_ENDPOINTS = [
  'https://daily-cloudcode-pa.googleapis.com',
  'https://cloudcode-pa.googleapis.com',
];
const AICODE_QUOTA_STATUS_URL = 'https://aicode.googleapis.com/v1alpha:fetchQuotaStatus';

const DEFAULT_TOKEN_EXPIRY_SECONDS = 3_599;
const TOKEN_REFRESH_LEAD_SECONDS = 60;
const FIVE_HOUR_MS = 5 * 3_600 * 1_000;
const WEEKLY_MS = 7 * 86_400 * 1_000;
const FIVE_HOUR_CLASSIFICATION_LIMIT_MS = 6.5 * 3_600 * 1_000;
const UNTOUCHED_BUCKET_TOLERANCE_MS = 120_000;
const EPOCH_SECONDS_THRESHOLD = 1e11;

// ============================================================================
// 2. Чистые вспомогательные функции для квот и моделей
// ============================================================================

/**
 * Приводит timestamp (секунды, миллисекунды, числовая строка или ISO-строка) к epoch ms.
 */
export function normalizeEpochMs(rawValue) {
  if (rawValue === null || rawValue === undefined || rawValue === '') {
    return null;
  }

  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    if (rawValue <= 0) {
      return null;
    }
    return rawValue < EPOCH_SECONDS_THRESHOLD ? Math.round(rawValue * 1_000) : Math.round(rawValue);
  }

  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed) {
      return null;
    }
    if (/^\d+$/.test(trimmed)) {
      return normalizeEpochMs(Number(trimmed));
    }
    const parsedMs = Date.parse(trimmed);
    return Number.isFinite(parsedMs) ? parsedMs : null;
  }

  return null;
}

/**
 * Определяет семейство модели (`gemini`, `claude` или `other`) по системному имени и подписи.
 */
export function classifyModelFamily(modelName, displayName) {
  const combinedKey = `${modelName || ''} ${displayName || ''}`.toLowerCase();
  if (
    combinedKey.includes('claude') ||
    combinedKey.includes('3p') ||
    combinedKey.includes('anthropic') ||
    combinedKey.includes('opus') ||
    combinedKey.includes('sonnet')
  ) {
    return 'claude';
  }

  if (
    combinedKey.includes('gemini') ||
    combinedKey.includes('carbon') ||
    combinedKey.includes('hydrogen') ||
    combinedKey.includes('neon') ||
    combinedKey.includes('flash')
  ) {
    return 'gemini';
  }

  return 'other';
}

/**
 * Проверяет, что сохранённый бакет имеет валидный процент и время сброса строго в будущем.
 */
function isFutureSummaryBucket(bucket, nowMs) {
  if (!bucket || typeof bucket.percentage !== 'number') {
    return false;
  }
  if (!bucket.reset_time) {
    return false;
  }
  const resetAtMs = Date.parse(bucket.reset_time);
  return Number.isFinite(resetAtMs) && resetAtMs > nowMs;
}

/**
 * Проверяет, является ли 100%-бакет синтетическим «нетронутым» плейсхолдером,
 * у которого `resetTime` равен ровно `now + windowDuration` (±2 минуты).
 */
function isUntouchedPlaceholderBucket(percentage, resetTime, nowMs, expectedDurationMs) {
  if (percentage !== 100 || !resetTime) {
    return false;
  }
  const resetAtMs = Date.parse(resetTime);
  if (!Number.isFinite(resetAtMs)) {
    return false;
  }
  return Math.abs(resetAtMs - (nowMs + expectedDurationMs)) < UNTOUCHED_BUCKET_TOLERANCE_MS;
}

/**
 * Убирает бессмысленный таймер «5ч 0м» у 100%-го 5-часового окна, которое ещё не расходовалось.
 */
function cleanUntouchedFiveHourBucket(bucket, nowMs) {
  if (!bucket) {
    return null;
  }
  if (isUntouchedPlaceholderBucket(bucket.percentage, bucket.reset_time, nowMs, FIVE_HOUR_MS)) {
    return { percentage: 100, reset_time: null };
  }
  return bucket;
}

/**
 * Извлекает список моделей с заполненным `quotaInfo.remainingFraction` из ответа `fetchAvailableModels`.
 */
function extractModelsFromApiData(apiData) {
  const modelsMap = apiData?.models && typeof apiData.models === 'object' ? apiData.models : {};
  const extractedModels = [];

  for (const [modelName, modelInfo] of Object.entries(modelsMap)) {
    if (!modelInfo || typeof modelInfo !== 'object') {
      continue;
    }
    const quotaInfo = modelInfo.quotaInfo;
    if (!quotaInfo || typeof quotaInfo !== 'object') {
      continue;
    }
    if (typeof quotaInfo.remainingFraction !== 'number') {
      continue;
    }

    extractedModels.push({
      display_name: modelInfo.displayName || null,
      name: modelName,
      percentage: Math.max(0, Math.min(100, Math.round(quotaInfo.remainingFraction * 100))),
      reset_time: quotaInfo.resetTime || null,
    });
  }

  return extractedModels;
}

/**
 * Извлекает 5h и недельные окна из списка моделей, ориентируясь на время до `reset_time`:
 * всё, что сбрасывается позже 6.5 часов, относится к недельному окну.
 */
function mergeDerivedSummaryFromModels(modelsList, targetSummary, nowMs) {
  for (const modelItem of modelsList) {
    const family = classifyModelFamily(modelItem.name, modelItem.display_name);
    if (family !== 'gemini' && family !== 'claude') {
      continue;
    }
    if (!modelItem.reset_time) {
      continue;
    }

    const resetAtMs = Date.parse(modelItem.reset_time);
    if (!Number.isFinite(resetAtMs) || resetAtMs <= nowMs) {
      continue;
    }

    const bucketSlot = resetAtMs - nowMs > FIVE_HOUR_CLASSIFICATION_LIMIT_MS ? 'weekly' : 'fiveHour';
    const currentBucket = targetSummary[family][bucketSlot];
    if (!currentBucket || modelItem.percentage < currentBucket.percentage) {
      targetSummary[family][bucketSlot] = {
        percentage: modelItem.percentage,
        reset_time: modelItem.reset_time,
      };
    }
  }
}

/**
 * Вычисляет минимальный актуальный процент Gemini среди моделей `fetchAvailableModels`.
 * Так как API отдаёт `min(gemini-5h, gemini-weekly)`, ни один живой бакет Gemini не может
 * быть строго ниже этого значения — иначе Google выполнил досрочный сброс квот.
 */
function computeLiveGeminiFloor(allModels, nowMs) {
  let liveFloor = null;

  for (const modelItem of allModels) {
    if (classifyModelFamily(modelItem.name, modelItem.display_name) !== 'gemini') {
      continue;
    }
    if (modelItem.reset_time) {
      const resetAtMs = Date.parse(modelItem.reset_time);
      if (Number.isFinite(resetAtMs) && resetAtMs <= nowMs) {
        continue;
      }
    }
    if (liveFloor === null || modelItem.percentage < liveFloor) {
      liveFloor = modelItem.percentage;
    }
  }

  return liveFloor;
}

// ============================================================================
// 3. Обновление OAuth2 токена и определение тарифного плана
// ============================================================================

/**
 * Создаёт типизированную ошибку отсутствия локальных OAuth Client ID / Client Secret,
 * чтобы рендерер мог показать одноразовый диалог настройки.
 */
export function createOAuthNotConfiguredError() {
  const error = new Error(
    'Google OAuth credentials are not configured. Set Client ID and Client Secret in Accounts OAuth settings.'
  );
  error.code = OAUTH_NOT_CONFIGURED_CODE;
  return error;
}

/**
 * Проверяет, вызвана ли ошибка отсутствием локальных OAuth-кредов.
 */
export function isOAuthNotConfiguredError(error) {
  return Boolean(error && error.code === OAUTH_NOT_CONFIGURED_CODE);
}

/**
 * Обновляет `access_token` аккаунта через Google OAuth2 `refresh_token` и мутирует `accountRecord.token`.
 * OAuth Client ID и Client Secret читаются строго из локального хранилища пользователя или переменных окружения.
 */
export async function refreshAccessToken(accountRecord, dataDir) {
  const refreshToken = accountRecord?.token?.refresh_token;
  if (!refreshToken) {
    throw new Error('Missing refresh_token for account');
  }

  const oauthCredentials = storage.resolveOAuthCredentials(dataDir);
  if (!oauthCredentials.configured) {
    throw createOAuthNotConfiguredError();
  }

  const formBody = new URLSearchParams({
    client_id: oauthCredentials.clientId,
    client_secret: oauthCredentials.clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const response = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody.toString(),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`OAuth token refresh failed (${response.status}): ${errorText.slice(0, 200)}`);
  }

  const tokenPayload = await response.json();
  const nowSec = Math.floor(Date.now() / 1_000);
  const expiresInSec = tokenPayload.expires_in || DEFAULT_TOKEN_EXPIRY_SECONDS;

  accountRecord.token = {
    ...accountRecord.token,
    access_token: tokenPayload.access_token,
    expires_in: expiresInSec,
    expiry_timestamp: nowSec + expiresInSec,
    token_type: tokenPayload.token_type || 'Bearer',
    ...(tokenPayload.id_token ? { id_token: tokenPayload.id_token } : {}),
  };

  return accountRecord.token.access_token;
}

/**
 * Извлекает идентификатор `cloudaicompanionProject` из ответа `loadCodeAssist`.
 */
function resolveProjectId(codeAssistPayload) {
  const rawProject = codeAssistPayload?.cloudaicompanionProject;
  if (typeof rawProject === 'string' && rawProject.trim()) {
    return rawProject.trim();
  }
  if (rawProject && typeof rawProject === 'object' && typeof rawProject.id === 'string' && rawProject.id.trim()) {
    return rawProject.id.trim();
  }
  return null;
}

/**
 * Запрашивает `v1internal:loadCodeAssist` и возвращает тариф (`plan`), `projectId`
 * и признак `unauthorized`, если токен отклонён сервером (HTTP 401).
 */
export async function fetchCodeAssistInfo(accessToken) {
  let sawUnauthorized = false;

  for (const baseUrl of CLOUDCODE_ENDPOINTS) {
    try {
      const response = await fetch(`${baseUrl}/v1internal:loadCodeAssist`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'User-Agent': API_USER_AGENT,
        },
        body: JSON.stringify({ metadata: { ideType: 'ANTIGRAVITY' } }),
      });

      if (response.status === 401) {
        sawUnauthorized = true;
        continue;
      }
      if (!response.ok) {
        continue;
      }

      const payload = await response.json();
      const plan = resolveTierName(payload);
      const projectId = resolveProjectId(payload);
      if (plan || projectId) {
        return { plan, projectId, unauthorized: false };
      }
    } catch {
      // При сетевой ошибке пробуем запасной хост CloudCode
    }
  }

  return { plan: null, projectId: null, unauthorized: sawUnauthorized };
}

/**
 * Определяет тариф аккаунта (`ULTRA`, `PRO`, `TEAM`, `FREE`) через `v1internal:loadCodeAssist`.
 */
export async function fetchAccountPlan(accessToken) {
  const codeAssistInfo = await fetchCodeAssistInfo(accessToken);
  return codeAssistInfo.plan;
}

/**
 * Извлекает нормализованное имя тарифа из ответа `loadCodeAssist`.
 */
function resolveTierName(codeAssistPayload) {
  const paidTierId = String(codeAssistPayload?.paidTier?.id || '').toLowerCase();
  const currentTierId = String(codeAssistPayload?.currentTier?.id || '').toLowerCase();

  if (paidTierId.includes('ultra')) return 'ULTRA';
  if (paidTierId.includes('pro')) return 'PRO';
  if (paidTierId.includes('team')) return 'TEAM';
  if (currentTierId.includes('ultra')) return 'ULTRA';
  if (currentTierId.includes('pro')) return 'PRO';
  if (currentTierId.includes('free') || currentTierId) return 'FREE';
  return null;
}

// ============================================================================
// 4. Запрос сводки квот (retrieveUserQuotaSummary + aicode fetchQuotaStatus)
// ============================================================================

/**
 * Разбирает группы бакетов из ответа CloudCode или AICode и заполняет объект `targetSummary`.
 */
function parseSummaryGroups(groupsList, targetSummary, { allowUntouchedGemini = true } = {}) {
  if (!Array.isArray(groupsList)) {
    return;
  }

  const nowMs = Date.now();
  for (const group of groupsList) {
    const bucketsList = Array.isArray(group?.buckets) ? group.buckets : [];
    for (const bucket of bucketsList) {
      applyParsedSummaryBucket(bucket, targetSummary, nowMs, allowUntouchedGemini);
    }
  }
}

/**
 * Классифицирует один бакет сводки в слот Gemini/Claude (`fiveHour` или `weekly`).
 */
function applyParsedSummaryBucket(bucket, targetSummary, nowMs, allowUntouchedGemini) {
  if (typeof bucket?.remainingFraction !== 'number') {
    return;
  }

  const bucketId = String(bucket.bucketId || '').toLowerCase();
  const windowLabel = String(bucket.window || bucket.refreshWindowLabel || '').toLowerCase();
  const percentage = Math.max(0, Math.min(100, Math.round(bucket.remainingFraction * 100)));
  const resetTime = bucket.resetTime || null;
  const normalizedBucket = { percentage, reset_time: resetTime };

  if (bucketId === '3p-5h' || (bucketId.includes('3p') && windowLabel === '5h')) {
    if (!targetSummary.claude.fiveHour) {
      targetSummary.claude.fiveHour = normalizedBucket;
    }
    return;
  }

  if (bucketId === '3p-weekly' || bucketId === 'claude:weekly' || (bucketId.includes('3p') && windowLabel === 'weekly')) {
    if (!targetSummary.claude.weekly || percentage < targetSummary.claude.weekly.percentage) {
      targetSummary.claude.weekly = normalizedBucket;
    }
    return;
  }

  if (bucketId === 'gemini-5h' || bucketId === 'gemini:5h' || (bucketId.includes('gemini') && windowLabel === '5h')) {
    const isUntouched = isUntouchedPlaceholderBucket(percentage, resetTime, nowMs, FIVE_HOUR_MS);
    if ((allowUntouchedGemini || !isUntouched) && !targetSummary.gemini.fiveHour) {
      targetSummary.gemini.fiveHour = normalizedBucket;
    }
    return;
  }

  if (bucketId === 'gemini-weekly' || bucketId === 'gemini:weekly' || (bucketId.includes('gemini') && windowLabel === 'weekly')) {
    const isUntouched = isUntouchedPlaceholderBucket(percentage, resetTime, nowMs, WEEKLY_MS);
    if (allowUntouchedGemini || !isUntouched) {
      if (!targetSummary.gemini.weekly || percentage < targetSummary.gemini.weekly.percentage) {
        targetSummary.gemini.weekly = normalizedBucket;
      }
    }
  }
}

/**
 * Параллельно опрашивает `retrieveUserQuotaSummary` и `aicode v1alpha:fetchQuotaStatus`,
 * чтобы собрать 5h и недельные бакеты по обоим семействам моделей.
 */
async function fetchQuotaSummary(accessToken) {
  const summary = {
    gemini: { fiveHour: null, weekly: null },
    claude: { fiveHour: null, weekly: null },
  };

  const cloudCodeRequest = (async () => {
    for (const baseUrl of CLOUDCODE_ENDPOINTS) {
      try {
        const response = await fetch(`${baseUrl}/v1internal:retrieveUserQuotaSummary`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            'User-Agent': API_USER_AGENT,
          },
          body: JSON.stringify({}),
        });
        if (!response.ok) {
          continue;
        }
        const payload = await response.json();
        parseSummaryGroups(payload?.groups, summary, { allowUntouchedGemini: true });
        return;
      } catch {
        // Пробуем следующий эндпоинт CloudCode
      }
    }
  })();

  const aiCodeRequest = (async () => {
    try {
      const response = await fetch(AICODE_QUOTA_STATUS_URL, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'User-Agent': API_USER_AGENT,
        },
      });
      if (!response.ok) {
        return;
      }
      const payload = await response.json();
      // AICode для неиспользованного Gemini отдаёт фиктивные 100%-бакеты, поэтому фильтруем их
      parseSummaryGroups(payload?.quotaSummary?.groups, summary, { allowUntouchedGemini: false });
    } catch {
      // Эндпоинт aicode опционален и не должен ронять обновление квот
    }
  })();

  await Promise.all([cloudCodeRequest, aiCodeRequest]);
  return summary;
}

// ============================================================================
// 5. Полное обновление квот аккаунта и синхронизация живых данных из Redux
// ============================================================================

/**
 * Запрашивает `fetchAvailableModels` с одного хоста CloudCode,
 * автоматически обновляя OAuth-токен при ответе 401.
 */
async function fetchModelsFromEndpoint(baseUrl, accountRecord, tokenContext, dataDir) {
  const requestInit = () => ({
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tokenContext.accessToken}`,
      'Content-Type': 'application/json',
      'User-Agent': API_USER_AGENT,
    },
    body: JSON.stringify({}),
  });

  let response = await fetch(`${baseUrl}/v1internal:fetchAvailableModels`, requestInit());

  if (response.status === 401 && !tokenContext.hasRefreshed) {
    tokenContext.hasRefreshed = true;
    tokenContext.accessToken = await refreshAccessToken(accountRecord, dataDir);
    response = await fetch(`${baseUrl}/v1internal:fetchAvailableModels`, requestInit());
  }

  if (response.status === 403) {
    return { isForbidden: true, models: [] };
  }

  if (!response.ok) {
    throw new Error(`CloudCode API ${response.status}`);
  }

  const payload = await response.json();
  return {
    isForbidden: false,
    models: extractModelsFromApiData(payload),
  };
}

/**
 * Объединяет свежую сводку API, выведенные из моделей бакеты и прошлый кэш аккаунта,
 * отбрасывая устаревшие бакеты при досрочном сбросе лимитов Google.
 */
function buildMergedQuotaSummary({
  summaryBuckets,
  primaryModels,
  secondaryModels,
  previousSummary,
  nowMs,
}) {
  const derivedSummary = {
    gemini: { fiveHour: null, weekly: null },
    claude: { fiveHour: null, weekly: null },
  };
  mergeDerivedSummaryFromModels(primaryModels, derivedSummary, nowMs);
  mergeDerivedSummaryFromModels(secondaryModels, derivedSummary, nowMs);

  const liveGeminiFloor = computeLiveGeminiFloor([...primaryModels, ...secondaryModels], nowMs);

  const keepValidPreviousBucket = (previousBucket, floorPercentage) => {
    if (!isFutureSummaryBucket(previousBucket, nowMs)) {
      return null;
    }
    if (floorPercentage !== null && previousBucket.percentage < floorPercentage) {
      return null;
    }
    return previousBucket;
  };

  let geminiWeekly = summaryBuckets.gemini.weekly || derivedSummary.gemini.weekly;
  if (!geminiWeekly) {
    if (liveGeminiFloor === 100) {
      geminiWeekly = { percentage: 100, reset_time: null };
    } else {
      geminiWeekly = keepValidPreviousBucket(previousSummary?.gemini?.weekly, liveGeminiFloor);
    }
  }

  return {
    gemini: {
      fiveHour: cleanUntouchedFiveHourBucket(
        summaryBuckets.gemini.fiveHour ||
          derivedSummary.gemini.fiveHour ||
          keepValidPreviousBucket(previousSummary?.gemini?.fiveHour, liveGeminiFloor),
        nowMs
      ),
      weekly: geminiWeekly,
    },
    claude: {
      // Для Claude авторитетным источником является retrieveUserQuotaSummary, а не список моделей
      fiveHour: cleanUntouchedFiveHourBucket(
        summaryBuckets.claude.fiveHour ||
          derivedSummary.claude.fiveHour ||
          keepValidPreviousBucket(previousSummary?.claude?.fiveHour, null),
        nowMs
      ),
      weekly:
        summaryBuckets.claude.weekly ||
        derivedSummary.claude.weekly ||
        keepValidPreviousBucket(previousSummary?.claude?.weekly, null),
    },
  };
}

/**
 * Сохраняет статус ограничения доступа (HTTP 403) в зашифрованный файл аккаунта.
 */
function saveForbiddenQuotaState(dataDir, fileName, accountRecord, nowSec) {
  accountRecord.quota = {
    ...(accountRecord.quota || {}),
    is_forbidden: true,
    last_updated: nowSec,
  };
  storage.writeEncryptedAccount(dataDir, fileName, accountRecord);
  return accountRecord;
}

/**
 * Опрашивает оба эндпоинта CloudCode (`daily-cloudcode-pa` и `cloudcode-pa`),
 * определяет тариф и сводку квот, а затем сохраняет обновлённый снимок аккаунта на диск.
 */
export async function fetchAccountQuota(dataDir, accountEntry) {
  const { fileName, data: accountRecord } = accountEntry;
  const nowSec = Math.floor(Date.now() / 1_000);
  const nowMs = Date.now();

  let accessToken = accountRecord?.token?.access_token;
  const tokenExpirySec = Number(accountRecord?.token?.expiry_timestamp || 0);
  const isTokenExpired = tokenExpirySec > 0 && tokenExpirySec - TOKEN_REFRESH_LEAD_SECONDS < nowSec;
  if (!accessToken || isTokenExpired) {
    accessToken = await refreshAccessToken(accountRecord, dataDir);
  }

  const tokenContext = { accessToken, hasRefreshed: false };

  // Сначала опрашиваем первый хост, чтобы при 401 один раз обновить токен до параллельных запросов
  let primaryResponse = null;
  let lastError = null;
  try {
    primaryResponse = await fetchModelsFromEndpoint(CLOUDCODE_ENDPOINTS[0], accountRecord, tokenContext, dataDir);
  } catch (error) {
    lastError = error;
  }

  if (primaryResponse?.isForbidden) {
    return saveForbiddenQuotaState(dataDir, fileName, accountRecord, nowSec);
  }

  // Второй хост часто возвращает другое окно (например weekly вместо 5h), поэтому опрашиваем оба
  const [secondaryResponse, codeAssistInfo, summaryBuckets] = await Promise.all([
    fetchModelsFromEndpoint(CLOUDCODE_ENDPOINTS[1], accountRecord, tokenContext, dataDir).catch((error) => {
      if (!lastError) {
        lastError = error;
      }
      return null;
    }),
    fetchCodeAssistInfo(tokenContext.accessToken),
    fetchQuotaSummary(tokenContext.accessToken),
  ]);

  if (!primaryResponse && secondaryResponse?.isForbidden) {
    return saveForbiddenQuotaState(dataDir, fileName, accountRecord, nowSec);
  }

  if (!primaryResponse && !secondaryResponse) {
    throw lastError || new Error('Failed to fetch quota from CloudCode API');
  }

  const primaryModels = primaryResponse?.models || [];
  const secondaryModels = secondaryResponse?.models || [];
  const finalSummary = buildMergedQuotaSummary({
    summaryBuckets,
    primaryModels,
    secondaryModels,
    previousSummary: accountRecord.quota?.summary || null,
    nowMs,
  });

  if (codeAssistInfo?.plan) {
    accountRecord.plan = codeAssistInfo.plan;
  }
  if (codeAssistInfo?.projectId) {
    accountRecord.project_id = codeAssistInfo.projectId;
  }

  accountRecord.quota = {
    credits: accountRecord.quota?.credits || [],
    is_forbidden: false,
    is_gcp_tos: accountRecord.quota?.is_gcp_tos ?? null,
    last_updated: Math.floor(Date.now() / 1_000),
    models: primaryModels.length ? primaryModels : secondaryModels,
    summary: finalSummary,
  };
  accountRecord.usage_updated_at = accountRecord.quota.last_updated;

  storage.writeEncryptedAccount(dataDir, fileName, accountRecord);
  return accountRecord;
}

/**
 * Сохраняет живые 5h/7d окна, считанные напрямую из Redux `modelQuotaApi` Antigravity,
 * чтобы дашборд Accounts и виджет Quota Dock всегда оставались синхронными.
 */
export function syncLiveQuotaSummary(dataDir, { email, windows, observedAtMs } = {}) {
  const targetEmail = String(email || '').trim().toLowerCase();
  if (!targetEmail || !windows || typeof windows !== 'object') {
    return null;
  }

  const accountEntries = storage.readAllAccounts(dataDir);
  const matchedEntry = accountEntries.find(
    (entry) => String(entry.data?.email || '').trim().toLowerCase() === targetEmail
  );
  if (!matchedEntry) {
    return null;
  }

  const accountRecord = matchedEntry.data;
  const nowMs = Date.now();
  const previousSummary = accountRecord.quota?.summary || {
    gemini: { fiveHour: null, weekly: null },
    claude: { fiveHour: null, weekly: null },
  };

  const toStoredBucket = (liveWindow, previousBucket) => {
    if (liveWindow && typeof liveWindow.percentage === 'number' && Number.isFinite(liveWindow.percentage)) {
      const percentage = Math.max(0, Math.min(100, Math.round(liveWindow.percentage)));
      let resetIso = null;
      if (typeof liveWindow.resetAtMs === 'number' && Number.isFinite(liveWindow.resetAtMs) && liveWindow.resetAtMs > 0) {
        resetIso = new Date(liveWindow.resetAtMs).toISOString();
      }
      return { percentage, reset_time: resetIso };
    }
    return isFutureSummaryBucket(previousBucket, nowMs) ? previousBucket : null;
  };

  const nextSummary = {
    gemini: {
      fiveHour: toStoredBucket(windows.gemini?.fiveHour, previousSummary.gemini?.fiveHour),
      weekly: toStoredBucket(windows.gemini?.weekly, previousSummary.gemini?.weekly),
    },
    claude: {
      fiveHour: toStoredBucket(windows.claude?.fiveHour, previousSummary.claude?.fiveHour),
      weekly: toStoredBucket(windows.claude?.weekly, previousSummary.claude?.weekly),
    },
  };

  const isValidObservedMs = typeof observedAtMs === 'number' && Number.isFinite(observedAtMs) && observedAtMs > 0;
  const observedSec = isValidObservedMs ? Math.floor(observedAtMs / 1_000) : Math.floor(nowMs / 1_000);

  accountRecord.quota = {
    credits: accountRecord.quota?.credits || [],
    is_forbidden: Boolean(accountRecord.quota?.is_forbidden),
    is_gcp_tos: accountRecord.quota?.is_gcp_tos ?? null,
    last_updated: Math.max(Number(accountRecord.quota?.last_updated || 0), observedSec),
    models: Array.isArray(accountRecord.quota?.models) ? accountRecord.quota.models : [],
    summary: nextSummary,
  };
  accountRecord.usage_updated_at = accountRecord.quota.last_updated;

  storage.writeEncryptedAccount(dataDir, matchedEntry.fileName, accountRecord);
  return accountRecord;
}

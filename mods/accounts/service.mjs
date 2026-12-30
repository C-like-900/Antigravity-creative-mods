// ============================================================================
// Сервисный слой мода Accounts:
// первичный импорт активного аккаунта, сборка состояния дашборда с нормализацией
// и слиянием квот, массовое обновление лимитов, переключение и удаление аккаунтов.
// ============================================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const cacheBust = new URL(import.meta.url).search || '';
const storage = await import(`./storage.mjs${cacheBust}`);
const windowsCredentials = await import(`./windows-credentials.mjs${cacheBust}`);
const cloudCodeApi = await import(`./cloudcode-api.mjs${cacheBust}`);
const oauthServer = await import(`./oauth-server.mjs${cacheBust}`);

// ============================================================================
// 1. Константы валидации и расчёта окон квот
// ============================================================================

const ACCOUNT_ID_PATTERN = /^[a-zA-Z0-9._:@-]{1,160}$/;
const ALLOWED_PLATFORMS = new Set(['antigravity', 'antigravity_ide']);
const MODEL_GROUP_RANK = { gemini: 0, claude: 1, other: 2 };
const FIVE_HOUR_CLASSIFICATION_LIMIT_MS = 6.5 * 3_600 * 1_000;
const DEFAULT_TOKEN_EXPIRY_SECONDS = 3_599;
const TOKEN_REFRESH_LEAD_SECONDS = 60;
const BOOTSTRAP_MARKER_FILE_NAME = '.bootstrapped';
const ACCOUNT_FILE_PREFIX = 'antigravity_';
const ACCOUNT_FILE_EXTENSION = '.json';

const projectIdCacheByEmail = new Map();

// ============================================================================
// 2. Реэкспорт общих сервисных операций
// ============================================================================

export const resolvePaths = storage.resolveAccountPaths;
export const readUiPreferences = storage.readUiPreferences;
export const saveUiPreferences = storage.saveUiPreferences;
export const closeActiveOAuthServer = oauthServer.closeActiveOAuthServer;

// ============================================================================
// 3. Чистые функции нормализации тарифов, моделей и окон квот
// ============================================================================

/**
 * Приводит имя платформы к безопасному разрешённому значению.
 */
function resolveSafePlatform(platform) {
  return ALLOWED_PLATFORMS.has(platform) ? platform : 'antigravity';
}

/**
 * Нормализует название тарифного плана (`ULTRA`, `PRO`, `TEAM`, `ENTERPRISE`, `PLUS`, `FREE`).
 */
function normalizePlanName(rawPlan) {
  if (!rawPlan || typeof rawPlan !== 'string') {
    return null;
  }

  const trimmed = rawPlan.trim();
  if (!trimmed) {
    return null;
  }

  const upperPlan = trimmed.toUpperCase();
  if (upperPlan.includes('ULTRA')) return 'ULTRA';
  if (upperPlan.includes('PRO')) return 'PRO';
  if (upperPlan.includes('TEAM')) return 'TEAM';
  if (upperPlan.includes('ENTERPRISE')) return 'ENTERPRISE';
  if (upperPlan.includes('PLUS')) return 'PLUS';
  if (upperPlan.includes('FREE') || upperPlan.includes('STARTER')) return 'FREE';
  return upperPlan;
}

/**
 * Преобразует сырой список моделей из файла аккаунта в формат UI-карточки.
 */
function normalizeAccountModels(rawModels) {
  if (!Array.isArray(rawModels)) {
    return [];
  }

  const normalized = [];
  for (const modelEntry of rawModels) {
    if (!modelEntry || typeof modelEntry !== 'object' || !modelEntry.name) {
      continue;
    }

    normalized.push({
      id: String(modelEntry.name),
      label: String(modelEntry.display_name || modelEntry.name),
      group: cloudCodeApi.classifyModelFamily(modelEntry.name, modelEntry.display_name),
      percentage: Math.max(0, Math.min(100, Math.round(Number(modelEntry.percentage) || 0))),
      resetAtMs: cloudCodeApi.normalizeEpochMs(modelEntry.reset_time),
    });
  }

  return normalized;
}

/**
 * Убирает дубликаты моделей по `group:label` (оставляя наименьший процент)
 * и сортирует список по группе (`gemini` -> `claude` -> `other`) и алфавиту.
 */
function deduplicateAndSortModels(modelsList) {
  const uniqueByKey = new Map();
  for (const modelItem of modelsList) {
    const dedupKey = `${modelItem.group}:${modelItem.label.toLowerCase()}`;
    const existing = uniqueByKey.get(dedupKey);
    if (!existing || modelItem.percentage < existing.percentage) {
      uniqueByKey.set(dedupKey, modelItem);
    }
  }

  return Array.from(uniqueByKey.values()).sort((firstModel, secondModel) => {
    const rankDiff = (MODEL_GROUP_RANK[firstModel.group] ?? 9) - (MODEL_GROUP_RANK[secondModel.group] ?? 9);
    if (rankDiff !== 0) {
      return rankDiff;
    }
    return firstModel.label.localeCompare(secondModel.label);
  });
}

/**
 * Вычисляет резервные 5h и недельные окна по списку моделей,
 * если сервер не отдал явную сводку бакетов для какого-то семейства.
 */
function deriveFallbackWindowsFromModels(modelsList, nowMs) {
  const modelsByFamily = { gemini: [], claude: [] };
  for (const modelItem of modelsList) {
    if (modelItem.group === 'gemini') {
      modelsByFamily.gemini.push(modelItem);
    } else if (modelItem.group === 'claude') {
      modelsByFamily.claude.push(modelItem);
    }
  }

  const buildWindowFromItems = (items) => {
    if (!items.length) {
      return null;
    }
    const minPercentage = Math.min(...items.map((item) => item.percentage));
    const resetTimestamps = items.map((item) => item.resetAtMs).filter(Boolean);
    const earliestResetMs = resetTimestamps.length ? Math.min(...resetTimestamps) : null;
    return {
      percentage: minPercentage,
      resetAtMs: earliestResetMs,
      observedAtMs: null,
    };
  };

  const splitFamilyItems = (familyModels) => {
    const fiveHourItems = [];
    const weeklyItems = [];

    for (const modelItem of familyModels) {
      if (modelItem.resetAtMs && modelItem.resetAtMs <= nowMs) {
        continue;
      }
      if (modelItem.resetAtMs && modelItem.resetAtMs - nowMs > FIVE_HOUR_CLASSIFICATION_LIMIT_MS) {
        weeklyItems.push(modelItem);
      } else {
        fiveHourItems.push(modelItem);
      }
    }

    return {
      fiveHour: buildWindowFromItems(fiveHourItems),
      weekly: buildWindowFromItems(weeklyItems),
    };
  };

  return {
    gemini: splitFamilyItems(modelsByFamily.gemini),
    claude: splitFamilyItems(modelsByFamily.claude),
  };
}

/**
 * Помечает окно флагом `expired`, если время его сброса уже в прошлом.
 */
function annotateQuotaWindow(windowData, nowMs) {
  if (!windowData) {
    return null;
  }

  const isExpired = Boolean(windowData.resetAtMs && windowData.resetAtMs <= nowMs);
  return {
    percentage: windowData.percentage,
    resetAtMs: windowData.resetAtMs,
    observedAtMs: windowData.observedAtMs ?? null,
    source: windowData.source || null,
    ...(windowData.inferred ? { inferred: true } : {}),
    expired: isExpired,
  };
}

/**
 * Нормализует список AI-кредитов аккаунта в единый формат для карточки.
 */
function normalizeCreditsList(rawCredits, cachedCredits) {
  if (Array.isArray(rawCredits)) {
    return rawCredits.map((creditItem) => ({
      type: String(creditItem.credit_type || creditItem.creditType || 'AI Credits'),
      amount: creditItem.credit_amount ?? creditItem.creditAmount ?? null,
      minimum:
        creditItem.minimum_credit_amount_for_usage ??
        creditItem.minimumCreditAmountForUsage ??
        null,
    }));
  }

  if (Array.isArray(cachedCredits)) {
    return cachedCredits;
  }

  return [];
}

/**
 * Отбрасывает старые синтетические `100%` без `resetAtMs`, которые прежние версии
 * могли ошибочно записать для недельного окна Gemini без авторитетного источника (`redux` / `api-summary`).
 */
function isLegacyFabricatedGeminiWeekly(family, slot, percentage, resetAtMs, source) {
  const isAuthoritativeSource = source === 'redux' || source === 'api-summary';
  return family === 'gemini' && slot === 'weekly' && percentage === 100 && !resetAtMs && !isAuthoritativeSource;
}

/**
 * Собирает согласованные 5h и недельные окна для одного аккаунта,
 * объединяя свежую сводку, модели и кэш без просроченных или выдуманных значений.
 */
function resolveAccountQuotaWindows({
  summaryData,
  mergedModels,
  cachedWindows,
  lastUpdatedAtMs,
  nowMs,
}) {
  const fallbackWindows = deriveFallbackWindowsFromModels(mergedModels, nowMs);

  const isValidWindow = (windowData, family, slot) => {
    if (!windowData || typeof windowData.percentage !== 'number' || windowData.inferred) {
      return false;
    }
    if (windowData.resetAtMs && windowData.resetAtMs <= nowMs) {
      return false;
    }
    if (isLegacyFabricatedGeminiWeekly(family, slot, windowData.percentage, windowData.resetAtMs, windowData.source)) {
      return false;
    }
    return true;
  };

  const toSummaryWindow = (summaryBucket, family, slot) => {
    if (!summaryBucket || typeof summaryBucket.percentage !== 'number') {
      return null;
    }
    const resetAtMs = cloudCodeApi.normalizeEpochMs(summaryBucket.reset_time);
    if (resetAtMs && resetAtMs <= nowMs) {
      return null;
    }
    const source = summaryBucket.source || null;
    if (isLegacyFabricatedGeminiWeekly(family, slot, summaryBucket.percentage, resetAtMs, source)) {
      return null;
    }
    const bucketObservedMs = cloudCodeApi.normalizeEpochMs(summaryBucket.observed_at) || lastUpdatedAtMs || null;
    return {
      percentage: summaryBucket.percentage,
      resetAtMs,
      observedAtMs: bucketObservedMs,
      source,
    };
  };

  const pickBestWindow = (summaryBucket, fallbackWindow, cachedWindow, family, slot) => {
    const fromSummary = toSummaryWindow(summaryBucket, family, slot);
    if (fromSummary) {
      return fromSummary;
    }
    if (isValidWindow(fallbackWindow, family, slot)) {
      return { ...fallbackWindow, source: fallbackWindow.source || 'api' };
    }
    if (isValidWindow(cachedWindow, family, slot)) {
      return cachedWindow;
    }
    return null;
  };

  const resolveFamilyWindows = (family) => {
    const fiveHour = pickBestWindow(
      summaryData?.[family]?.fiveHour,
      fallbackWindows[family].fiveHour,
      cachedWindows?.[family]?.fiveHour,
      family,
      'fiveHour'
    );
    const weekly = pickBestWindow(
      summaryData?.[family]?.weekly,
      fallbackWindows[family].weekly,
      cachedWindows?.[family]?.weekly,
      family,
      'weekly'
    );
    return { fiveHour, weekly };
  };

  const persistedWindows = {
    gemini: resolveFamilyWindows('gemini'),
    claude: resolveFamilyWindows('claude'),
  };

  // Если известно только недельное окно, синтезируем 5h-индикатор для UI, но не сохраняем его в кэш
  const attachInferredFiveHour = (familyWindows) => {
    if (familyWindows.fiveHour || !familyWindows.weekly) {
      return familyWindows;
    }
    return {
      fiveHour: {
        percentage: familyWindows.weekly.percentage === 0 ? 0 : 100,
        resetAtMs: null,
        observedAtMs: null,
        inferred: true,
      },
      weekly: familyWindows.weekly,
    };
  };

  return {
    persistedWindows,
    displayWindows: {
      gemini: attachInferredFiveHour(persistedWindows.gemini),
      claude: attachInferredFiveHour(persistedWindows.claude),
    },
  };
}

// ============================================================================
// 4. Первичный импорт активного аккаунта при пустом хранилище
// ============================================================================

/**
 * При первом запуске на чистой машине импортирует текущий аккаунт Antigravity
 * из Windows Credential Manager (`gemini:antigravity`) и запрашивает его квоты.
 */
export async function bootstrapAccountsIfEmpty(dataDir) {
  const accountsDir = path.join(dataDir, 'accounts');
  const markerPath = path.join(dataDir, BOOTSTRAP_MARKER_FILE_NAME);
  if (fs.existsSync(markerPath)) {
    return;
  }

  const hasSavedAccounts =
    fs.existsSync(accountsDir) &&
    fs
      .readdirSync(accountsDir)
      .some((fileName) => fileName.startsWith(ACCOUNT_FILE_PREFIX) && fileName.endsWith(ACCOUNT_FILE_EXTENSION));

  if (hasSavedAccounts) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(markerPath, String(Date.now()), 'utf8');
    return;
  }

  fs.mkdirSync(dataDir, { recursive: true });

  try {
    const savedCredential = await windowsCredentials.readWindowsCredential(
      windowsCredentials.ANTIGRAVITY_CREDENTIAL_TARGET
    );
    if (savedCredential?.token?.refresh_token) {
      await importCredentialAccount(dataDir, savedCredential);
    }
  } catch {
    // Ошибка автоимпорта при первом запуске не блокирует работу мода — аккаунт можно добавить через OAuth
  }

  fs.writeFileSync(markerPath, String(Date.now()), 'utf8');
}

/**
 * Преобразует запись из Windows Credential Manager в зашифрованный аккаунт и подтягивает квоты.
 * При повторном импорте того же email сохраняет существующие метаданные и кэш квот.
 */
async function importCredentialAccount(dataDir, savedCredential) {
  const jwtClaims = windowsCredentials.decodeJwtPayload(savedCredential.id_token);
  const email = String(savedCredential.id_token_email || jwtClaims?.email || '').trim();
  if (!email) {
    return null;
  }

  const existingEntries = storage.readAllAccounts(dataDir);
  const existingEntry = existingEntries.find(
    (entry) => String(entry.data?.email || '').trim().toLowerCase() === email.toLowerCase()
  );
  const existingData = existingEntry?.data || null;

  const accountId = existingData?.id || crypto.createHash('md5').update(email.toLowerCase()).digest('hex');
  const fileName = existingEntry?.fileName || `${ACCOUNT_FILE_PREFIX}${accountId}${ACCOUNT_FILE_EXTENSION}`;
  const nowSec = Math.floor(Date.now() / 1_000);
  const tokenExpirySec = savedCredential.token.expiry
    ? Math.floor(new Date(savedCredential.token.expiry).getTime() / 1_000)
    : nowSec + DEFAULT_TOKEN_EXPIRY_SECONDS;

  const accountRecord = {
    ...(existingData || {}),
    id: accountId,
    email,
    name: jwtClaims?.name || existingData?.name || null,
    created_at: existingData?.created_at || nowSec,
    last_used: nowSec,
    last_switched_at: nowSec,
    disabled: false,
    pending_oauth: false,
    token: {
      ...(existingData?.token || {}),
      access_token: savedCredential.token.access_token || existingData?.token?.access_token || '',
      refresh_token: savedCredential.token.refresh_token || existingData?.token?.refresh_token || '',
      expires_in: DEFAULT_TOKEN_EXPIRY_SECONDS,
      expiry_timestamp: tokenExpirySec,
      token_type: savedCredential.token.token_type || existingData?.token?.token_type || 'Bearer',
      id_token: savedCredential.id_token || existingData?.token?.id_token || null,
      email,
      oauth_client_key: 'antigravity_enterprise',
    },
    quota: existingData?.quota || null,
  };

  storage.writeEncryptedAccount(dataDir, fileName, accountRecord);
  storage.writeCurrentAccountEmail(dataDir, email, nowSec);

  try {
    await cloudCodeApi.fetchAccountQuota(dataDir, { fileName, data: accountRecord });
  } catch {
    // Первичное обновление квот при импорте выполняется best-effort
  }

  return accountRecord;
}

/**
 * Импортирует текущую активную сессию Antigravity из Windows Credential Manager (`gemini:antigravity`),
 * не требуя настройки OAuth Client ID / Client Secret.
 */
export async function importCurrentAccount({
  platform = 'antigravity',
  dataDir: hostDataDir,
} = {}) {
  const safePlatform = resolveSafePlatform(platform);
  const { dataDir } = storage.resolveAccountPaths(hostDataDir);

  try {
    const savedCredential = await windowsCredentials.readWindowsCredential(
      windowsCredentials.ANTIGRAVITY_CREDENTIAL_TARGET
    );
    if (!savedCredential?.token?.access_token && !savedCredential?.token?.refresh_token) {
      const state = await getDashboardState({ platform: safePlatform, dataDir: hostDataDir });
      return {
        ok: false,
        error: 'No active Antigravity session found in Windows Credential Manager',
        state,
      };
    }

    const importedAccount = await importCredentialAccount(dataDir, savedCredential);
    const state = await getDashboardState({ platform: safePlatform, dataDir: hostDataDir });
    if (!importedAccount) {
      return {
        ok: false,
        error: 'Could not read account email from active Antigravity session',
        state,
      };
    }

    return {
      ok: true,
      accountId: importedAccount.id,
      email: importedAccount.email,
      state,
    };
  } catch (error) {
    const state = await getDashboardState({ platform: safePlatform, dataDir: hostDataDir });
    return {
      ok: false,
      error: error?.message || String(error),
      state,
    };
  }
}

// ============================================================================
// 5. Сборка дашборда и основные операции RPC
// ============================================================================

/**
 * Собирает одну карточку аккаунта для UI и одновременно обновляет запись кэша `nextCache`.
 */
function buildDashboardAccountView({
  accountRecord,
  quotaSnapshot,
  previousCached,
  currentAccountId,
  nowMs,
  nextCache,
}) {
  const accountId = accountRecord.id;
  const plan = normalizePlanName(accountRecord.plan) || normalizePlanName(previousCached.plan) || null;

  let tags = [];
  if (Array.isArray(accountRecord.tags)) {
    tags = accountRecord.tags.map(String);
  } else if (Array.isArray(previousCached.tags)) {
    tags = previousCached.tags;
  }

  const isForbidden =
    quotaSnapshot?.data && typeof quotaSnapshot.data.forbidden === 'boolean'
      ? quotaSnapshot.data.forbidden
      : Boolean(previousCached.forbidden);

  const isSummaryStale =
    quotaSnapshot?.data && typeof quotaSnapshot.data.summaryStale === 'boolean'
      ? quotaSnapshot.data.summaryStale
      : Boolean(previousCached.summaryStale);

  const credits = normalizeCreditsList(quotaSnapshot?.data?.credits, previousCached.credits);
  const liveModels = normalizeAccountModels(quotaSnapshot?.data?.models);

  let rawModelsToMerge = [];
  if (liveModels.length > 0) {
    rawModelsToMerge = liveModels;
  } else if (Array.isArray(previousCached.models)) {
    rawModelsToMerge = previousCached.models;
  }
  const mergedModels = deduplicateAndSortModels(rawModelsToMerge);

  const lastUpdatedAtMs = cloudCodeApi.normalizeEpochMs(quotaSnapshot?.updatedAt);
  const { persistedWindows, displayWindows } = resolveAccountQuotaWindows({
    summaryData: quotaSnapshot?.data?.summary || null,
    liveModels,
    mergedModels,
    cachedWindows: previousCached.windows || null,
    lastUpdatedAtMs,
    nowMs,
  });

  const updatedAtMs = Math.max(lastUpdatedAtMs || 0, previousCached.updatedAtMs || 0) || null;
  const quotaStatus = quotaSnapshot?.status
    ? String(quotaSnapshot.status)
    : previousCached.quotaStatus || 'unavailable';

  nextCache.accounts[accountId] = {
    plan,
    tags,
    forbidden: isForbidden,
    summaryStale: isSummaryStale,
    credits,
    models: mergedModels,
    windows: persistedWindows,
    quotaStatus,
    updatedAtMs,
  };

  return {
    id: accountId,
    email: accountRecord.email || accountId,
    name: accountRecord.name || null,
    isCurrent: Boolean(currentAccountId && currentAccountId === accountId),
    plan,
    tags,
    forbidden: isForbidden,
    summaryStale: isSummaryStale,
    quotaStatus,
    updatedAtMs,
    lastUsedAtMs: accountRecord.lastUsedAtMs || null,
    windows: {
      gemini: {
        fiveHour: annotateQuotaWindow(displayWindows.gemini.fiveHour, nowMs),
        weekly: annotateQuotaWindow(displayWindows.gemini.weekly, nowMs),
      },
      claude: {
        fiveHour: annotateQuotaWindow(displayWindows.claude.fiveHour, nowMs),
        weekly: annotateQuotaWindow(displayWindows.claude.weekly, nowMs),
      },
    },
    models: mergedModels,
    credits,
  };
}

/**
 * Возвращает полное состояние дашборда аккаунтов для рендерера (список карточек,
 * активный аккаунт, настройки оформления и метаданные).
 */
export async function getDashboardState({ platform = 'antigravity', dataDir: hostDataDir } = {}) {
  const safePlatform = resolveSafePlatform(platform);
  const { dataDir, cachePath } = storage.resolveAccountPaths(hostDataDir);
  const nowMs = Date.now();

  await bootstrapAccountsIfEmpty(dataDir);
  const quotaCache = storage.readQuotaCache(cachePath);
  const accountEntries = storage.readAllAccounts(dataDir);

  const activeEmail = storage.readCurrentAccountEmail(dataDir);
  let currentAccountId = null;
  if (activeEmail) {
    const matchedEntry = accountEntries.find(
      (entry) => String(entry.data?.email || '').trim().toLowerCase() === activeEmail
    );
    if (matchedEntry?.data?.id) {
      currentAccountId = matchedEntry.data.id;
    }
  }

  const storedAccountsById = new Map();
  const quotaSnapshotById = new Map();
  const orderedAccountIds = [];

  for (const entry of accountEntries) {
    const data = entry.data;
    if (!data?.id || storedAccountsById.has(data.id)) {
      continue;
    }

    orderedAccountIds.push(data.id);
    storedAccountsById.set(data.id, {
      id: data.id,
      email: data.email,
      name: data.name || null,
      plan: data.plan || null,
      tags: data.tags || [],
      disabled: Boolean(data.disabled),
      lastUsedAtMs: cloudCodeApi.normalizeEpochMs(data.last_used),
    });

    if (data.quota) {
      quotaSnapshotById.set(data.id, {
        data: {
          models: Array.isArray(data.quota.models) ? data.quota.models : [],
          credits: Array.isArray(data.quota.credits) ? data.quota.credits : [],
          forbidden: Boolean(data.quota.is_forbidden),
          summaryStale: false,
          summary: data.quota.summary || null,
        },
        updatedAt: data.quota.last_updated || data.usage_updated_at || null,
        status: data.quota.is_forbidden ? 'forbidden' : 'ok',
      });
    }
  }

  const nextCache = {
    accounts: { ...quotaCache.accounts },
    updatedAtMs: nowMs,
  };

  const accounts = orderedAccountIds.map((accountId) =>
    buildDashboardAccountView({
      accountRecord: storedAccountsById.get(accountId),
      quotaSnapshot: quotaSnapshotById.get(accountId) || null,
      previousCached: quotaCache.accounts[accountId] || {},
      currentAccountId,
      nowMs,
      nextCache,
    })
  );

  storage.writeQuotaCache(cachePath, nextCache);

  // Ставим активный аккаунт первым, сохраняя исходный порядок остальных
  accounts.sort((firstAccount, secondAccount) => {
    if (firstAccount.isCurrent !== secondAccount.isCurrent) {
      return firstAccount.isCurrent ? -1 : 1;
    }
    return 0;
  });

  const currentAccount = accounts.find((account) => account.isCurrent) || null;

  return {
    platform: safePlatform,
    connected: true,
    dataSource: 'live',
    error: null,
    currentAccountId,
    currentAccountEmail: currentAccount?.email || null,
    totalAccounts: accounts.length,
    fetchedAtMs: nowMs,
    uiPreferences: storage.readUiPreferences(hostDataDir),
    oauthConfig: storage.getOAuthConfigStatus(dataDir),
    accounts,
  };
}

/**
 * Возвращает безопасный статус локальных OAuth-кредов (без передачи `clientSecret`).
 */
export function getOAuthConfig({ dataDir: hostDataDir } = {}) {
  const { dataDir } = storage.resolveAccountPaths(hostDataDir);
  return {
    ok: true,
    oauthConfig: storage.getOAuthConfigStatus(dataDir),
  };
}

/**
 * Сохраняет OAuth Client ID и Client Secret в локальное зашифрованное хранилище.
 */
export function saveOAuthConfig({ clientId, clientSecret, dataDir: hostDataDir } = {}) {
  const { dataDir } = storage.resolveAccountPaths(hostDataDir);
  try {
    const oauthConfig = storage.saveLocalOAuthCredentials(dataDir, { clientId, clientSecret });
    return {
      ok: true,
      oauthConfig,
    };
  } catch (error) {
    return {
      ok: false,
      error: error?.message || String(error),
      oauthConfig: storage.getOAuthConfigStatus(dataDir),
    };
  }
}

/**
 * Удаляет локально сохранённые OAuth Client ID и Client Secret (оставляя фоллбэк на env, если задан).
 */
export function clearOAuthConfig({ dataDir: hostDataDir } = {}) {
  const { dataDir } = storage.resolveAccountPaths(hostDataDir);
  try {
    const oauthConfig = storage.clearLocalOAuthCredentials(dataDir);
    return {
      ok: true,
      oauthConfig,
    };
  } catch (error) {
    return {
      ok: false,
      error: error?.message || String(error),
      oauthConfig: storage.getOAuthConfigStatus(dataDir),
    };
  }
}

/**
 * Проверяет, есть ли в Windows Credential Manager более свежий валидный `access_token`
 * для того же email (например, обновлённый самим Antigravity), и синхронизирует его в запись.
 * Позволяет работать с активной сессией даже до настройки локальных OAuth Client ID/Secret.
 */
async function syncFreshTokenFromWindowsCredential(dataDir, accountEntry) {
  const accountRecord = accountEntry?.data;
  const accountEmail = String(accountRecord?.email || '').trim().toLowerCase();
  if (!accountEmail) {
    return false;
  }

  const nowSec = Math.floor(Date.now() / 1_000);
  const currentExpirySec = Number(accountRecord?.token?.expiry_timestamp || 0);
  const hasValidStoredToken =
    Boolean(accountRecord?.token?.access_token) &&
    currentExpirySec - TOKEN_REFRESH_LEAD_SECONDS > nowSec;
  if (hasValidStoredToken) {
    return false;
  }

  const savedCredential = await windowsCredentials.readWindowsCredential(
    windowsCredentials.ANTIGRAVITY_CREDENTIAL_TARGET
  );
  if (!savedCredential?.token?.access_token) {
    return false;
  }

  const jwtClaims = windowsCredentials.decodeJwtPayload(savedCredential.id_token);
  const credentialEmail = String(savedCredential.id_token_email || jwtClaims?.email || '').trim().toLowerCase();
  if (!credentialEmail || credentialEmail !== accountEmail) {
    return false;
  }

  const credentialExpirySec = savedCredential.token.expiry
    ? Math.floor(new Date(savedCredential.token.expiry).getTime() / 1_000)
    : 0;
  const isCredentialFresh =
    credentialExpirySec > nowSec + TOKEN_REFRESH_LEAD_SECONDS && credentialExpirySec > currentExpirySec;
  if (!isCredentialFresh) {
    return false;
  }

  accountRecord.token = {
    ...(accountRecord.token || {}),
    access_token: savedCredential.token.access_token,
    refresh_token: savedCredential.token.refresh_token || accountRecord.token?.refresh_token,
    token_type: savedCredential.token.token_type || accountRecord.token?.token_type || 'Bearer',
    expiry_timestamp: credentialExpirySec,
    ...(savedCredential.id_token ? { id_token: savedCredential.id_token } : {}),
  };

  if (accountEntry.fileName) {
    storage.writeEncryptedAccount(dataDir, accountEntry.fileName, accountRecord);
  }
  return true;
}

/**
 * Запускает локальный OAuth-сервер и открывает браузер для подключения нового Google-аккаунта.
 */
export async function startOAuthLogin({ lang = 'ru', dataDir: hostDataDir } = {}) {
  const { dataDir } = storage.resolveAccountPaths(hostDataDir);
  try {
    const oauthResult = await oauthServer.startOAuthLogin(dataDir, { lang });
    return {
      ok: true,
      connected: true,
      started: Boolean(oauthResult?.started),
      authUrl: oauthResult?.authUrl || null,
    };
  } catch (error) {
    return {
      ok: false,
      connected: true,
      errorCode: cloudCodeApi.isOAuthNotConfiguredError(error)
        ? cloudCodeApi.OAUTH_NOT_CONFIGURED_CODE
        : null,
      error: error?.message || String(error),
    };
  }
}

/**
 * Запрашивает актуальные лимиты для одного аккаунта или всех сохранённых аккаунтов параллельно.
 */
export async function refreshQuota({
  accountId = 'all',
  platform = 'antigravity',
  dataDir: hostDataDir,
} = {}) {
  const safePlatform = resolveSafePlatform(platform);
  const { dataDir } = storage.resolveAccountPaths(hostDataDir);

  await bootstrapAccountsIfEmpty(dataDir);
  const accountEntries = storage.readAllAccounts(dataDir);
  const entriesById = new Map(accountEntries.map((entry) => [entry.data.id, entry]));

  const targetAccountIds =
    !accountId || accountId === 'all'
      ? accountEntries.map((entry) => entry.data.id)
      : [accountId];

  const refreshedIds = [];
  const failedIds = [];
  const errorMessages = [];
  let hasOAuthNotConfiguredError = false;

  await Promise.all(
    targetAccountIds.map(async (targetId) => {
      const accountEntry = entriesById.get(targetId);
      if (!accountEntry) {
        failedIds.push(targetId);
        errorMessages.push(`Unknown account ID: ${targetId}`);
        return;
      }

      try {
        await syncFreshTokenFromWindowsCredential(dataDir, accountEntry);
        await cloudCodeApi.fetchAccountQuota(dataDir, accountEntry);
        refreshedIds.push(targetId);
      } catch (error) {
        failedIds.push(targetId);
        if (cloudCodeApi.isOAuthNotConfiguredError(error)) {
          hasOAuthNotConfiguredError = true;
        }
        errorMessages.push(`${targetId}: ${error?.message || 'refresh failed'}`);
      }
    })
  );

  const state = await getDashboardState({ platform: safePlatform, dataDir: hostDataDir });
  return {
    ok: failedIds.length === 0,
    refreshedIds,
    failedIds,
    errorCode: hasOAuthNotConfiguredError ? cloudCodeApi.OAUTH_NOT_CONFIGURED_CODE : null,
    error: errorMessages.length ? errorMessages.join('; ') : null,
    state,
  };
}

/**
 * Переключает активную OAuth-сессию Antigravity на выбранный аккаунт:
 * обновляет токен при необходимости, пишет учётные данные в Windows Credential Manager
 * и при `launchAfterSwitch: true` запускает тихий перезапуск Antigravity.exe.
 */
export async function switchAccount({
  accountId,
  platform = 'antigravity',
  launchAfterSwitch = false,
  dataDir: hostDataDir,
} = {}) {
  const safePlatform = resolveSafePlatform(platform);
  if (!accountId || !ACCOUNT_ID_PATTERN.test(accountId)) {
    return { ok: false, error: 'Invalid account ID' };
  }

  const { dataDir } = storage.resolveAccountPaths(hostDataDir);
  try {
    const { accountRecord: targetAccount, restartOutcome } = await applyAccountCredentials(
      dataDir,
      accountId,
      Boolean(launchAfterSwitch)
    );
    const didScheduleRestart = Boolean(launchAfterSwitch && restartOutcome?.restarted);
    const warnings = [];
    if (launchAfterSwitch && !didScheduleRestart) {
      warnings.push(restartOutcome?.error || 'Could not schedule automatic Antigravity restart');
    }

    const state = await getDashboardState({ platform: safePlatform, dataDir: hostDataDir });
    return {
      ok: true,
      accountId,
      email: targetAccount.email || accountId,
      effect: didScheduleRestart ? 'client_started' : 'client_credentials_applied',
      restartMethod: restartOutcome?.method || null,
      warnings,
      state,
    };
  } catch (error) {
    const state = await getDashboardState({ platform: safePlatform, dataDir: hostDataDir });
    return {
      ok: false,
      errorCode: cloudCodeApi.isOAuthNotConfiguredError(error)
        ? cloudCodeApi.OAUTH_NOT_CONFIGURED_CODE
        : null,
      error: error?.message || 'Switch account failed',
      state,
    };
  }
}

/**
 * Применяет OAuth-токены выбранного аккаунта к Windows Credential Manager и локальным файлам.
 */
async function applyAccountCredentials(dataDir, accountId, shouldRestartDesktop) {
  const accountEntries = storage.readAllAccounts(dataDir);
  const targetEntry = accountEntries.find((entry) => entry.data.id === accountId);
  if (!targetEntry) {
    throw new Error(`Account not found: ${accountId}`);
  }

  await syncFreshTokenFromWindowsCredential(dataDir, targetEntry);
  const accountRecord = targetEntry.data;
  const nowSec = Math.floor(Date.now() / 1_000);
  const tokenExpirySec = Number(accountRecord?.token?.expiry_timestamp || 0);
  const shouldRefreshToken =
    !accountRecord?.token?.access_token ||
    !accountRecord?.token?.id_token ||
    (tokenExpirySec > 0 && tokenExpirySec - TOKEN_REFRESH_LEAD_SECONDS < nowSec);

  if (shouldRefreshToken) {
    await cloudCodeApi.refreshAccessToken(accountRecord, dataDir);
  }

  const expiryIso = new Date(
    (accountRecord.token.expiry_timestamp || nowSec + DEFAULT_TOKEN_EXPIRY_SECONDS) * 1_000
  ).toISOString();

  const credentialPayload = {
    token: {
      access_token: accountRecord.token.access_token,
      token_type: accountRecord.token.token_type || 'Bearer',
      refresh_token: accountRecord.token.refresh_token,
      expiry: expiryIso,
    },
    auth_method: 'consumer',
    id_token_email: accountRecord.email,
    ...(accountRecord.token.id_token ? { id_token: accountRecord.token.id_token } : {}),
  };

  await windowsCredentials.writeWindowsCredential(
    windowsCredentials.ANTIGRAVITY_CREDENTIAL_TARGET,
    windowsCredentials.ANTIGRAVITY_CREDENTIAL_USERNAME,
    JSON.stringify(credentialPayload)
  );

  storage.updateAntigravityAppStorageEmail(accountRecord.email);

  accountRecord.last_switched_at = nowSec;
  accountRecord.last_used = nowSec;
  storage.writeEncryptedAccount(dataDir, targetEntry.fileName, accountRecord);
  storage.writeCurrentAccountEmail(dataDir, accountRecord.email, nowSec);

  let restartOutcome = null;
  if (shouldRestartDesktop) {
    restartOutcome = await windowsCredentials.restartAntigravityDesktop();
  }

  return { accountRecord, restartOutcome };
}

/**
 * Удаляет зашифрованный файл аккаунта и его запись из локального кэша квот.
 */
export async function deleteAccount({
  accountId,
  platform = 'antigravity',
  dataDir: hostDataDir,
} = {}) {
  const safePlatform = resolveSafePlatform(platform);
  if (!accountId || !ACCOUNT_ID_PATTERN.test(accountId)) {
    return { ok: false, error: 'Invalid account ID' };
  }

  const { dataDir, cachePath } = storage.resolveAccountPaths(hostDataDir);
  try {
    const deletedAccount = storage.deleteAccountFiles(dataDir, accountId);
    const quotaCache = storage.readQuotaCache(cachePath);
    if (quotaCache.accounts && quotaCache.accounts[accountId]) {
      delete quotaCache.accounts[accountId];
      storage.writeQuotaCache(cachePath, quotaCache);
    }

    const state = await getDashboardState({ platform: safePlatform, dataDir: hostDataDir });
    return {
      ok: true,
      deletedId: accountId,
      email: deletedAccount.email || accountId,
      state,
    };
  } catch (error) {
    const state = await getDashboardState({ platform: safePlatform, dataDir: hostDataDir });
    return {
      ok: false,
      error: error?.message || 'Delete account failed',
      state,
    };
  }
}

/**
 * Синхронизирует живые 5h/7d окна активного аккаунта, полученные рендерером из Redux.
 */
export async function syncCurrentAccountQuota({
  email,
  windows,
  observedAtMs,
  platform = 'antigravity',
  dataDir: hostDataDir,
} = {}) {
  const safePlatform = resolveSafePlatform(platform);
  const { dataDir } = storage.resolveAccountPaths(hostDataDir);

  try {
    const updatedAccount = cloudCodeApi.syncLiveQuotaSummary(dataDir, {
      email,
      windows,
      observedAtMs,
    });
    const state = await getDashboardState({ platform: safePlatform, dataDir: hostDataDir });
    return {
      ok: Boolean(updatedAccount),
      state,
    };
  } catch (error) {
    return {
      ok: false,
      error: error?.message || String(error),
    };
  }
}

/**
 * Безопасный межмодовый метод (например, для `emoji-chat` через `hostCtx.mods.call`):
 * возвращает валидный `accessToken` (с автообновлением при настроенном OAuth), `email` и `projectId`
 * текущего активного аккаунта. Никогда не возвращает `clientSecret` или `refresh_token`.
 */
export async function getActiveAccessToken({
  forceRefresh = false,
  includeProject = true,
  dataDir: hostDataDir,
} = {}) {
  const { dataDir } = storage.resolveAccountPaths(hostDataDir);
  await bootstrapAccountsIfEmpty(dataDir);

  const oauthConfigured = storage.hasOAuthCredentials(dataDir);
  const accountEntries = storage.readAllAccounts(dataDir);
  const currentEmail = storage.readCurrentAccountEmail(dataDir);

  let activeEntry =
    (currentEmail &&
      accountEntries.find(
        (entry) => String(entry.data?.email || '').trim().toLowerCase() === currentEmail
      )) ||
    accountEntries[0] ||
    null;

  // Если хранилище пусто, пробуем напрямую живую сессию из Windows Credential Manager
  if (!activeEntry) {
    const liveCredential = await windowsCredentials.readWindowsCredential(
      windowsCredentials.ANTIGRAVITY_CREDENTIAL_TARGET
    );
    if (liveCredential?.token?.access_token || liveCredential?.token?.refresh_token) {
      const jwtClaims = windowsCredentials.decodeJwtPayload(liveCredential.id_token);
      const email = String(liveCredential.id_token_email || jwtClaims?.email || '').trim();
      const expirySec = liveCredential.token.expiry
        ? Math.floor(new Date(liveCredential.token.expiry).getTime() / 1_000)
        : 0;
      activeEntry = {
        fileName: null,
        data: {
          email,
          token: {
            access_token: liveCredential.token.access_token || '',
            refresh_token: liveCredential.token.refresh_token || '',
            expiry_timestamp: expirySec,
            token_type: liveCredential.token.token_type || 'Bearer',
            id_token: liveCredential.id_token || null,
          },
        },
      };
    }
  }

  if (!activeEntry?.data) {
    return {
      ok: false,
      errorCode: 'NO_ACTIVE_ACCOUNT',
      error: 'No active Antigravity account found',
      oauthConfigured,
      email: null,
      accessToken: null,
      expiresAtMs: null,
      projectId: null,
    };
  }

  const accountRecord = activeEntry.data;
  const normalizedEmail = String(accountRecord.email || '').trim().toLowerCase();

  if (!forceRefresh) {
    await syncFreshTokenFromWindowsCredential(dataDir, activeEntry);
  }

  const nowSec = Math.floor(Date.now() / 1_000);
  const expirySec = Number(accountRecord.token?.expiry_timestamp || 0);
  let accessToken = String(accountRecord.token?.access_token || '').trim();
  const isTokenExpired = expirySec > 0 && expirySec - TOKEN_REFRESH_LEAD_SECONDS < nowSec;
  let hasRefreshed = false;

  if (forceRefresh || !accessToken || isTokenExpired) {
    if (!accountRecord.token?.refresh_token) {
      return {
        ok: false,
        errorCode: 'MISSING_REFRESH_TOKEN',
        error: 'Active account has no refresh_token to renew access_token',
        oauthConfigured,
        email: accountRecord.email || null,
        accessToken: null,
        expiresAtMs: null,
        projectId: null,
      };
    }

    if (!oauthConfigured) {
      return {
        ok: false,
        errorCode: cloudCodeApi.OAUTH_NOT_CONFIGURED_CODE,
        error: cloudCodeApi.createOAuthNotConfiguredError().message,
        oauthConfigured: false,
        email: accountRecord.email || null,
        accessToken: null,
        expiresAtMs: null,
        projectId: null,
      };
    }

    try {
      accessToken = await cloudCodeApi.refreshAccessToken(accountRecord, dataDir);
      hasRefreshed = true;
      if (activeEntry.fileName) {
        storage.writeEncryptedAccount(dataDir, activeEntry.fileName, accountRecord);
      }
    } catch (error) {
      return {
        ok: false,
        errorCode: cloudCodeApi.isOAuthNotConfiguredError(error)
          ? cloudCodeApi.OAUTH_NOT_CONFIGURED_CODE
          : 'TOKEN_REFRESH_FAILED',
        error: error?.message || String(error),
        oauthConfigured,
        email: accountRecord.email || null,
        accessToken: null,
        expiresAtMs: null,
        projectId: null,
      };
    }
  }

  let projectId =
    (typeof accountRecord.project_id === 'string' && accountRecord.project_id.trim()) ||
    (normalizedEmail ? projectIdCacheByEmail.get(normalizedEmail) : null) ||
    null;

  if (includeProject && !projectId && accessToken) {
    let codeAssistInfo = await cloudCodeApi.fetchCodeAssistInfo(accessToken);

    if (codeAssistInfo.unauthorized && !hasRefreshed && oauthConfigured && accountRecord.token?.refresh_token) {
      try {
        accessToken = await cloudCodeApi.refreshAccessToken(accountRecord, dataDir);
        hasRefreshed = true;
        if (activeEntry.fileName) {
          storage.writeEncryptedAccount(dataDir, activeEntry.fileName, accountRecord);
        }
        codeAssistInfo = await cloudCodeApi.fetchCodeAssistInfo(accessToken);
      } catch {
        // Если автообновление при запросе projectId не удалось, вернём хотя бы актуальный статус
      }
    }

    if (codeAssistInfo.projectId) {
      projectId = codeAssistInfo.projectId;
      accountRecord.project_id = projectId;
      if (normalizedEmail) {
        projectIdCacheByEmail.set(normalizedEmail, projectId);
      }
      if (activeEntry.fileName) {
        storage.writeEncryptedAccount(dataDir, activeEntry.fileName, accountRecord);
      }
    }
  }

  const finalExpirySec = Number(accountRecord.token?.expiry_timestamp || 0);
  return {
    ok: Boolean(accessToken),
    errorCode: accessToken ? null : 'TOKEN_UNAVAILABLE',
    error: accessToken ? null : 'Access token unavailable',
    oauthConfigured,
    email: accountRecord.email || null,
    accessToken: accessToken || null,
    expirySec: finalExpirySec > 0 ? finalExpirySec : null,
    expiresAtMs: finalExpirySec > 0 ? finalExpirySec * 1_000 : null,
    projectId: projectId || null,
  };
}

/**
 * Формирует краткую текстовую сводку по аккаунтам и квотам (удобно для логов и отладки).
 */
export function formatSummaryText(dashboardState) {
  const lines = [`Antigravity Accounts (${dashboardState.totalAccounts})`];
  if (dashboardState.accounts.length === 0) {
    lines.push('No saved accounts found. Click "Add Account (OAuth)" in the Accounts tab.');
    return lines.join('\n');
  }

  for (const account of dashboardState.accounts) {
    const badges = [
      account.isCurrent ? 'CURRENT' : null,
      account.plan,
      account.forbidden ? 'REGION/FORBIDDEN' : null,
    ]
      .filter(Boolean)
      .join(', ');

    const geminiFiveHour = account.windows.gemini.fiveHour
      ? `${account.windows.gemini.fiveHour.percentage}%`
      : '—';
    const geminiWeekly = account.windows.gemini.weekly
      ? `${account.windows.gemini.weekly.percentage}%`
      : '—';
    const claudeFiveHour = account.windows.claude.fiveHour
      ? `${account.windows.claude.fiveHour.percentage}%`
      : '—';
    const claudeWeekly = account.windows.claude.weekly
      ? `${account.windows.claude.weekly.percentage}%`
      : '—';

    const badgeSuffix = badges ? ` [${badges}]` : '';
    lines.push(
      `- ${account.email}${badgeSuffix}: Gemini 5h ${geminiFiveHour} / Weekly ${geminiWeekly} | Claude 5h ${claudeFiveHour} / Weekly ${claudeWeekly}`
    );
  }

  return lines.join('\n');
}

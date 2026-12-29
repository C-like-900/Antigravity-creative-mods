/**
 * Antigravity Creative Mod (tokens) — Журнал привязки расхода токенов к аккаунтам.
 *
 * Интегрируется с данными мода Accounts (получаемыми через hostCtx.mods.call('accounts', 'getDashboard')):
 * - ведёт локальный отсортированный таймлайн переключений account-timeline.json;
 * - по метке времени события (created_at из transcript.jsonl) за O(log N) определяет активный аккаунт;
 * - события до первого переключения автоматически относит к первому базовому аккаунту;
 * - подготавливает метаданные и детерминированные цвета аккаунтов для UI дашборда.
 */

import fs from 'node:fs';
import path from 'node:path';

const cacheBust = new URL(import.meta.url).search || '';
const preferencesModule = await import(`./preferences.mjs${cacheBust}`);

const { getModDataDir } = preferencesModule;

// ============================================================================
// 1. Константы формата журнала и палитры аккаунтов
// ============================================================================

const TIMELINE_FILENAME = 'account-timeline.json';
const TIMELINE_SCHEMA_VERSION = 1;
const MAX_TIMELINE_SEGMENTS = 5000;
const RECENT_SWITCH_BACKDATE_MAX_MS = 2 * 60 * 1000;

const FALLBACK_ACCOUNT_COLOR = '#857260';

// Контрастная палитра для визуального различения аккаунтов на тёмной и светлой темах.
const ACCOUNT_ACCENT_PALETTE = [
  '#fa8616',
  '#38bdf8',
  '#c084fc',
  '#34d399',
  '#f472b6',
  '#facc15',
  '#fb7185',
  '#60a5fa',
];

// ============================================================================
// 2. Вспомогательные функции нормализации и атомарной записи
// ============================================================================

/**
 * Приводит email аккаунта к каноническому нижнему регистру без пробелов.
 */
export function normalizeAccountEmail(rawEmail) {
  if (typeof rawEmail !== 'string') {
    return '';
  }
  return rawEmail.trim().toLowerCase();
}

/**
 * Возвращает стабильный цвет для аккаунта (по детерминированному хэшу email).
 */
export function getAccountColor(accountId) {
  const normalized = normalizeAccountEmail(accountId);
  if (!normalized) {
    return FALLBACK_ACCOUNT_COLOR;
  }
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return ACCOUNT_ACCENT_PALETTE[hash % ACCOUNT_ACCENT_PALETTE.length];
}

/**
 * Атомарно записывает JSON-файл через временный файл и renameSync.
 */
function writeJsonFileAtomic(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tempPath, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);
}

/**
 * Возвращает путь к файлу account-timeline.json внутри директории данных мода tokens.
 */
function getTimelineFilePath(hostDataDir) {
  return path.join(getModDataDir(hostDataDir), TIMELINE_FILENAME);
}

/**
 * Создаёт пустую структуру таймлайна.
 */
function createEmptyTimeline() {
  return {
    version: TIMELINE_SCHEMA_VERSION,
    legacyAccountEmail: null,
    segments: [],
  };
}

/**
 * Сортирует сегменты по возрастанию fromMs и схлопывает соседние дубликаты одного email.
 */
function normalizeTimelineSegments(rawSegments) {
  if (!Array.isArray(rawSegments)) {
    return [];
  }

  const validSegments = [];
  for (const segment of rawSegments) {
    const fromMs = Number(segment?.fromMs);
    const email = normalizeAccountEmail(segment?.email);
    if (!Number.isFinite(fromMs) || fromMs <= 0 || !email) {
      continue;
    }
    validSegments.push({ fromMs: Math.round(fromMs), email });
  }

  validSegments.sort((firstSegment, secondSegment) => firstSegment.fromMs - secondSegment.fromMs);

  const deduplicated = [];
  for (const segment of validSegments) {
    const previous = deduplicated[deduplicated.length - 1];
    if (previous && previous.email === segment.email) {
      continue;
    }
    if (previous && previous.fromMs === segment.fromMs) {
      // Два разных email с одинаковой миллисекундой — оставляем более позднюю запись.
      deduplicated[deduplicated.length - 1] = segment;
      continue;
    }
    deduplicated.push(segment);
  }

  if (deduplicated.length > MAX_TIMELINE_SEGMENTS) {
    return deduplicated.slice(deduplicated.length - MAX_TIMELINE_SEGMENTS);
  }
  return deduplicated;
}

// ============================================================================
// 3. Чтение, синхронизация и сохранение account-timeline.json
// ============================================================================

/**
 * Читает журнал переключений аккаунтов с диска (при отсутствии или повреждении возвращает пустой).
 */
export function readAccountTimeline(hostDataDir) {
  try {
    const filePath = getTimelineFilePath(hostDataDir);
    if (!fs.existsSync(filePath)) {
      return createEmptyTimeline();
    }

    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const legacyEmail = normalizeAccountEmail(parsed?.legacyAccountEmail) || null;
    const segments = normalizeTimelineSegments(parsed?.segments);

    return {
      version: TIMELINE_SCHEMA_VERSION,
      legacyAccountEmail: legacyEmail,
      segments,
    };
  } catch {
    // Повреждённый JSON журнала не должен ломать дашборд — начинаем с чистого таймлайна.
    return createEmptyTimeline();
  }
}

/**
 * Вычисляет наиболее точную метку времени начала текущего сегмента по данным Accounts.
 * Если в Accounts зафиксирован lastUsedAtMs, строго новее всех остальных аккаунтов (или прошлого сегмента),
 * используем его, чтобы учитывать запросы, сделанные сразу после переключения до открытия вкладки Tokens.
 */
function resolveSegmentStartMs({ activeAccountRecord, allAccounts, lastSegmentFromMs, nowMs, isEmailSyncedWithStore }) {
  const candidateMs = Number(activeAccountRecord?.lastUsedAtMs || 0);
  const isValidTimestamp = Number.isFinite(candidateMs) && candidateMs > 0 && candidateMs <= nowMs;

  if (!isValidTimestamp || !isEmailSyncedWithStore) {
    return nowMs;
  }

  if (lastSegmentFromMs > 0) {
    // Откатываем начало нового сегмента на lastUsedAtMs только при недавнем переключении (до 2 мин),
    // чтобы смена аккаунта «без перезапуска» не переписала прошлую сессию при позднем рестарте.
    const switchAgeMs = nowMs - candidateMs;
    if (candidateMs > lastSegmentFromMs && switchAgeMs <= RECENT_SWITCH_BACKDATE_MAX_MS) {
      return Math.round(candidateMs);
    }
    return nowMs;
  }

  // Первичная инициализация: если аккаунтов несколько, доверяем lastUsedAtMs только если он самый свежий среди всех.
  const activeEmail = normalizeAccountEmail(activeAccountRecord.email);
  let maxOtherUsedMs = 0;
  for (const accountItem of allAccounts) {
    if (normalizeAccountEmail(accountItem?.email) === activeEmail) {
      continue;
    }
    const otherUsedMs = Number(accountItem?.lastUsedAtMs || 0);
    if (Number.isFinite(otherUsedMs) && otherUsedMs > maxOtherUsedMs) {
      maxOtherUsedMs = otherUsedMs;
    }
  }

  if (candidateMs > maxOtherUsedMs) {
    return Math.round(candidateMs);
  }
  return nowMs;
}

/**
 * Синхронизирует локальный таймлайн аккаунтов с актуальными данными мода Accounts и живым Redux-email.
 * Сохраняет файл на диск только при реальном изменении (инициализации или смене аккаунта).
 */
export function syncAccountTimeline({
  hostDataDir,
  accountsDashboard = null,
  liveActiveEmail = '',
  nowMs = Date.now(),
} = {}) {
  const timeline = readAccountTimeline(hostDataDir);
  const allAccounts = Array.isArray(accountsDashboard?.accounts) ? accountsDashboard.accounts : [];

  const normalizedLiveEmail = normalizeAccountEmail(liveActiveEmail);
  const normalizedStoreEmail = normalizeAccountEmail(accountsDashboard?.currentAccountEmail);

  // Живой email из Redux (фактическая сессия окна Antigravity) имеет приоритет над current_account.json,
  // чтобы при переключении аккаунта без перезапуска запросы не уходили чужому профилю раньше времени.
  const effectiveActiveEmail = normalizedLiveEmail || normalizedStoreEmail;
  if (!effectiveActiveEmail) {
    return timeline;
  }

  const isEmailSyncedWithStore =
    !normalizedLiveEmail || !normalizedStoreEmail || normalizedLiveEmail === normalizedStoreEmail;

  const activeAccountRecord =
    allAccounts.find((item) => normalizeAccountEmail(item?.email) === effectiveActiveEmail) || null;

  let hasChanged = false;

  if (timeline.segments.length === 0) {
    const startMs = resolveSegmentStartMs({
      activeAccountRecord,
      allAccounts,
      lastSegmentFromMs: 0,
      nowMs,
      isEmailSyncedWithStore,
    });

    // Базовым аккаунтом для прошлых логов становится первый зафиксированный профиль.
    timeline.legacyAccountEmail = effectiveActiveEmail;
    timeline.segments.push({ fromMs: startMs, email: effectiveActiveEmail });
    hasChanged = true;
  } else {
    const lastSegment = timeline.segments[timeline.segments.length - 1];
    if (lastSegment.email !== effectiveActiveEmail) {
      const switchFromMs = resolveSegmentStartMs({
        activeAccountRecord,
        allAccounts,
        lastSegmentFromMs: lastSegment.fromMs,
        nowMs,
        isEmailSyncedWithStore,
      });
      const safeFromMs = Math.max(lastSegment.fromMs + 1, switchFromMs);
      timeline.segments.push({ fromMs: safeFromMs, email: effectiveActiveEmail });
      timeline.segments = normalizeTimelineSegments(timeline.segments);
      hasChanged = true;
    }
  }

  if (hasChanged) {
    try {
      writeJsonFileAtomic(getTimelineFilePath(hostDataDir), timeline);
    } catch {
      // Ошибка записи на диск не должна срывать отображение аналитики — используем таймлайн в памяти.
    }
  }

  return timeline;
}

// ============================================================================
// 4. Атрибуция событий и сборка метаданных аккаунтов из Accounts
// ============================================================================

/**
 * По метке времени события возвращает email аккаунта, активного в этот момент.
 * События раньше самого первого зафиксированного сегмента относятся к базовому аккаунту таймлайна.
 */
export function resolveAccountForTimestamp(timeline, timestampMs) {
  const segments = timeline?.segments;
  if (!Array.isArray(segments) || segments.length === 0) {
    return timeline?.legacyAccountEmail || null;
  }

  if (timestampMs < segments[0].fromMs) {
    return timeline.legacyAccountEmail || segments[0].email || null;
  }

  // Бинарный поиск последнего сегмента с fromMs <= timestampMs.
  let lowIndex = 0;
  let highIndex = segments.length - 1;
  let matchedIndex = 0;

  while (lowIndex <= highIndex) {
    const midIndex = (lowIndex + highIndex) >> 1;
    if (segments[midIndex].fromMs <= timestampMs) {
      matchedIndex = midIndex;
      lowIndex = midIndex + 1;
    } else {
      highIndex = midIndex - 1;
    }
  }

  return segments[matchedIndex].email;
}

/**
 * Строит карту метаданных аккаунтов напрямую из ответа мода Accounts (getDashboard).
 * Не читает файлы Accounts напрямую — использует исключительно публичный RPC-ответ.
 */
export function buildAccountsMetaMap(accountsDashboard, liveActiveEmail = '') {
  const metaMap = new Map();
  const rawAccounts = Array.isArray(accountsDashboard?.accounts) ? accountsDashboard.accounts : [];
  const normalizedLiveEmail = normalizeAccountEmail(liveActiveEmail);

  for (const accountItem of rawAccounts) {
    const emailLower = normalizeAccountEmail(accountItem?.email);
    if (!emailLower) {
      continue;
    }

    const isCurrentAccount = normalizedLiveEmail
      ? emailLower === normalizedLiveEmail
      : Boolean(accountItem.isCurrent);

    metaMap.set(emailLower, {
      id: emailLower,
      accountId: accountItem.id || emailLower,
      email: accountItem.email || emailLower,
      name: accountItem.name || '',
      plan: accountItem.plan || null,
      isCurrent: isCurrentAccount,
      isSavedInAccounts: true,
      color: getAccountColor(emailLower),
    });
  }

  // Если живой email из Redux ещё не добавлен в список Accounts, всё равно заводим для него запись.
  if (normalizedLiveEmail && !metaMap.has(normalizedLiveEmail)) {
    metaMap.set(normalizedLiveEmail, {
      id: normalizedLiveEmail,
      accountId: normalizedLiveEmail,
      email: normalizedLiveEmail,
      name: '',
      plan: null,
      isCurrent: true,
      isSavedInAccounts: false,
      color: getAccountColor(normalizedLiveEmail),
    });
  }

  return metaMap;
}

/**
 * Возвращает метаданные аккаунта по его ID, подставляя фоллбэк для профилей, удалённых из Accounts.
 */
export function resolveAccountMeta(accountId, accountsMetaMap) {
  const normalizedId = normalizeAccountEmail(accountId);
  if (!normalizedId) {
    return null;
  }

  const existing = accountsMetaMap?.get(normalizedId);
  if (existing) {
    return existing;
  }

  return {
    id: normalizedId,
    accountId: normalizedId,
    email: normalizedId,
    name: '',
    plan: null,
    isCurrent: false,
    isSavedInAccounts: false,
    color: getAccountColor(normalizedId),
  };
}

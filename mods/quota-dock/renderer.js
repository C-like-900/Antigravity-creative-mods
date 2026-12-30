// ============================================================================
// Quota Dock — автономный виджет остатка 5-часовых (5ч / 5h) и недельных
// (7д / 7d) лимитов моделей (Gemini, Claude · GPT) в футере сайдбара Antigravity.
//
// Вход: контекст мода `ctx` (слот футера, настройки, i18n, Redux и DOM-якоря).
// Выход: компактный виджет над кнопкой «Настройки» / Settings с таймерами сброса,
// полосой загрузки при отсутствии полных данных и тихим фоновым обновлением.
// ============================================================================

ctx.claim('sidebar:footer-quota');

// ============================================================================
// 1. Константы, селекторы и настройки по умолчанию
// ============================================================================

const escapeHtml = ctx.dom.escapeHtml;

const SIDEBAR_FOOTER_SLOT_ID = 'quota-dock';
const SIDEBAR_FOOTER_ORDER = 10;
const QUIET_SYNC_HTML_ATTRIBUTE = 'data-ag-cr-qd-quiet';

const BRAND_ICONS_STORAGE_KEY = 'ag-cr-qd-brand-icons-v1';
const FULL_SNAPSHOT_STORAGE_KEY = 'ag-cr-qd-full-snap-v2';
const FULL_SNAPSHOT_MAX_AGE_MS = 30 * 60 * 1000;

const MAX_CACHED_ICON_HTML_LENGTH = 12000;
const MIN_BRAND_ICON_SIZE_PX = 10;
const MAX_BRAND_ICON_SIZE_PX = 28;
const BRAND_ICON_DISPLAY_SIZE_PX = 16;
const FALLBACK_DOT_ICON_SIZE_PX = 14;
const ICON_ANCESTOR_MAX_DEPTH = 4;
const MAX_ICON_ROW_TEXT_LENGTH = 100;
const MIN_CLAUDE_SVG_PRIMITIVES = 8;

const MILLISECONDS_TIMESTAMP_THRESHOLD = 1e12;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 86400;
const FIVE_HOUR_WINDOW_MAX_SEC = 6.5 * SECONDS_PER_HOUR;
const WEEKLY_WINDOW_MIN_SEC = 12 * SECONDS_PER_HOUR;
const FUTURE_RESET_GRACE_SEC = 15;
const PAST_RESET_GRACE_SEC = 120;

const DANGER_THRESHOLD_PCT = 15;
const WARNING_THRESHOLD_PCT = 35;
const RING_COLOR_DANGER = '#ff4d29';
const RING_COLOR_WARNING = '#f9cc22';
const RING_COLOR_OK = '#7ec850';
const RING_TRACK_COLOR = 'rgba(160,150,140,0.22)';
const RING_SIZE_PX = 15;
const RING_STROKE_WIDTH = 2.05;
const RING_LARGE_THRESHOLD_PX = 15;
const RING_LARGE_RADIUS = 5.8;
const RING_SMALL_RADIUS = 5.6;
const RING_MIN_VISIBLE_PCT = 0.2;

const MANUAL_REFRESH_COOLDOWN_MS = 5000;
const POPOVER_CLOSE_AFTER_PENDING_MS = 16;
const POPOVER_FORCE_CLOSE_MS = 95;
const QUIET_UNHIDE_POLL_MS = 30;
const QUIET_UNHIDE_GRACE_MS = 60;
const QUIET_UNHIDE_MAX_WAIT_MS = 800;
const QUIET_RETRY_CLOSE_DELAY_MS = 120;
const REFRESH_DEADLINE_MS = 4500;

const AUTO_REFRESH_INTERVAL_MS = 10 * 1000;
const POST_TURN_REFRESH_DELAY_MS = 2500;
const MAX_POST_TURN_GAP_MS = 10000;
const TYPING_GUARD_WINDOW_MS = 1200;
const POINTER_GUARD_WINDOW_MS = 350;

const BOOTSTRAP_NO_INDICATOR_RETRY_MS = 450;
const NORMAL_NO_INDICATOR_RETRY_MS = 2500;
const BOOTSTRAP_IN_FLIGHT_BACKOFF_MS = 5000;
const MIN_REFRESH_BACKOFF_MS = 10000;
const MIN_SUCCESS_BACKOFF_MS = 8500;
const SUCCESS_BACKOFF_LEAD_MS = 500;
const BOOTSTRAP_UNAVAILABLE_RETRY_MS = 600;
const NORMAL_UNAVAILABLE_RETRY_MS = 3000;
const BOOTSTRAP_TIMEOUT_RETRY_MS = 3500;
const MIN_TIMEOUT_RETRY_MS = 15000;

const WAITING_FOR_CHAT_HINT_MS = 3500;
const STORE_SYNC_DEBOUNCE_MS = 80;
const FAST_BOOTSTRAP_INTERVAL_MS = 450;
const REGULAR_POLL_INTERVAL_MS = 2000;
const VISIBILITY_RESYNC_DELAY_MS = 600;
const MODEL_SELECTOR_HARVEST_DELAYS_MS = [80, 260];

const MIN_VISIBLE_OVERLAY_SIZE_PX = 6;
const MIN_VISIBLE_OVERLAY_OPACITY = 0.05;

const SECONDARY_PANE_SELECTOR =
  '[data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"], [data-testid="sidecar-iframe-slot"]';
const COMPOSER_CARD_SELECTOR = '.surface-composer-card, [data-testid="agent-input-box"]';
const CONTEXT_USAGE_INDICATOR_SELECTOR = '[data-testid="context-usage-indicator"]';
const CONTEXT_USAGE_POPOVER_SELECTOR =
  '[data-testid="context-usage-panel"], [data-testid="model-quota-panel"], [data-testid="context-usage-popover"]';
const MODEL_SELECTOR_TRIGGER_SELECTOR = '[data-testid="model-selector-trigger"]';
const MODEL_MENU_SCOPE_SELECTOR =
  '[data-radix-popper-content-wrapper], [role="menu"], [role="listbox"], [data-testid="model-selector-menu"]';
const BLOCKING_OVERLAY_SELECTOR =
  '[role="menu"], [role="listbox"], [role="dialog"], [data-popover-popup], [data-testid="context-usage-panel"], [data-testid="model-quota-panel"], [data-testid="context-usage-popover"]';

const GEMINI_MODEL_NAME_REGEX =
  /^gemini\s+(?:\d|pro|flash|ultra|lite|nano|mini|neon|carbon|argon|hydrogen|helium|oxygen|nitrogen|silicon)/i;
const CLAUDE_MODEL_NAME_REGEX = /^claude\s+(?:opus|sonnet|haiku|\d)/i;
// Регулярные выражения окон квот поддерживают RU и EN без ASCII-границы `\b` для кириллицы.
const FIVE_HOUR_WINDOW_REGEX =
  /(?:^|[^\p{N}])5[\s-]*(?:[hч](?=$|[^\p{L}\p{N}])|hour|час)|(?:^|[^\p{L}\p{N}])(?:five|пят[ьи][\s-]*час|пятичас|short|коротк|session|сесси)/iu;
const WEEKLY_WINDOW_REGEX =
  /(?:^|[^\p{N}])7[\s-]*(?:[dд](?=$|[^\p{L}\p{N}])|day|дн|сут)|week|недел|month|месяч/iu;
const GEMINI_FAMILY_REGEX = /gemini/i;
const ARGON_MODEL_REGEX = /argon/i;
const CLAUDE_FAMILY_REGEX = /claude|gpt|openai|anthropic/i;
const CLAUDE_WORD_REGEX = /claude/i;
const GPT_WORD_REGEX = /gpt/i;
const ORCHESTRATOR_PREFIX_REGEX = /^(?:orchestrator|оркестратор)(?=$|[^\p{L}\p{N}])/iu;
const GENERIC_MODELS_ONLY_REGEX = /^(?:models?|модел(?:и|ей|ь))$/iu;
const LEADING_MODELS_WORD_REGEX = /^модел(?:и|ей|ь)\s+/iu;
const TRAILING_MODELS_WORD_REGEX = /\s+(?:models?|модел(?:и|ей|ь))$/iu;
const LATIN_TO_CYRILLIC_JOIN_REGEX = /([A-Za-z0-9])([А-ЯЁа-яё])/g;
const CYRILLIC_TO_LATIN_JOIN_REGEX = /([А-ЯЁа-яё])([A-Za-z0-9])/g;
const CAMEL_WORD_JOIN_REGEX = /([a-zа-яё])([A-ZА-ЯЁ][a-zа-яё])/g;
const LETTER_TO_DIGIT_JOIN_REGEX = /([A-Za-zА-ЯЁа-яё])(\d)/g;
const DIGITS_ONLY_REGEX = /^\d+$/;
const FRACTION_CASE_REGEX = /fraction/i;
const PERCENT_CASE_REGEX = /percent|pct/i;

const WINDOW_LABELS_BY_LOCALE = {
  ru: {
    fiveHour: '5ч',
    weekly: '7д',
  },
  en: {
    fiveHour: '5h',
    weekly: '7d',
  },
};

const DURATION_UNITS_BY_LOCALE = {
  ru: {
    day: 'д',
    hour: 'ч',
    minute: 'м',
    lessThanMinute: '<1м',
  },
  en: {
    day: 'd',
    hour: 'h',
    minute: 'm',
    lessThanMinute: '<1m',
  },
};
const UI_CONTROL_ICON_CLASS_REGEX = /chevron|arrow|check|info|refresh|close|plus|search/i;
const NON_GEMINI_PURPLE_REGEX = /#9b72cb/i;
const GEMINI_BRAND_COLORS_REGEX = /#ea4335|#fbbc05|#34a853/i;
const COLOR_TOKEN_REGEX = /gradient|<stop|#[0-9a-f]{3,6}|rgb\(/i;
const INVALID_CLAUDE_ICON_COLORS_REGEX = /#9b72cb|#4285f4|#3186ff|#22c1dc|#34a853|#fbbc05/i;
const INVALID_CACHED_CLAUDE_COLORS_REGEX = /#9b72cb|#4285f4|#22c1dc/i;
const CLAUDE_BRAND_COLOR_REGEX = /d97757|da7756|de7356|c15f3c|cc785c|d97706|rgb\(\s*21[4-9]\s*,\s*11[5-9]\s*,\s*8[3-9]/i;

const FALLBACK_CLAUDE_ICON_SVG =
  `<svg class="ag-cr-qd-ico" viewBox="0 0 24 24" width="${BRAND_ICON_DISPLAY_SIZE_PX}" height="${BRAND_ICON_DISPLAY_SIZE_PX}" aria-hidden="true">` +
  '<path fill="#D97757" d="M12.44,10.37L12.41,1.35L10.11,1.51L11.34,10.44ZM13.20,10.80L17.37,3.38L15.48,2.46L12.21,10.32ZM13.63,11.56L21.43,7.03L20.14,5.12L13.02,10.65ZM13.63,12.44L21.85,12.36L21.70,10.27L13.56,11.34ZM13.20,13.20L20.95,17.61L21.93,15.60L13.68,12.21ZM12.44,13.63L16.72,20.88L18.46,19.70L13.35,13.02ZM11.56,13.63L11.59,22.65L13.89,22.49L12.66,13.56ZM10.80,13.20L6.63,20.62L8.52,21.54L11.79,13.68ZM10.37,12.44L2.67,16.94L3.92,18.80L10.98,13.35ZM10.37,11.56L2.05,11.64L2.20,13.74L10.44,12.66ZM10.80,10.80L2.98,6.32L1.97,8.39L10.32,11.79ZM11.56,10.37L7.28,3.12L5.54,4.30L10.65,10.98Z"/>' +
  '<circle cx="12" cy="12" r="2.2" fill="#D97757"/>' +
  '</svg>';

const FALLBACK_GENERIC_ICON_SVG =
  `<svg class="ag-cr-qd-ico" viewBox="0 0 16 16" width="${FALLBACK_DOT_ICON_SIZE_PX}" height="${FALLBACK_DOT_ICON_SIZE_PX}" aria-hidden="true">` +
  '<circle cx="8" cy="8" r="3.4" fill="currentColor"/>' +
  '</svg>';

// ============================================================================
// 2. Состояние модуля
// ============================================================================

let settings = ctx.settings.all();
let isDisposed = false;
let dockElement = null;
let lastRenderSignature = '';

// Кэш нативных иконок брендов, собранных из меню выбора модели Antigravity.
let cachedBrandIcons = null;
let brandIconsVersion = 0;

// Кэш последнего полного снимка квот (5h + 7d) в памяти и сигнатура для дедупликации записи.
let cachedFullSnapshot = null;
let lastFullSnapshotSignature = '';
let lastAccountKey = '';
let loadingStartedAtMs = Date.now();

// Таймеры, защита от одновременных запросов и отслеживание активности пользователя.
let lastManualRefreshAtMs = 0;
let lastAutoRefreshAtMs = 0;
let lastSuccessfulFetchAtMs = 0;
let activeRefreshPromise = null;
let refreshCycleSequence = 0;
let nextAutoRefreshAllowedAtMs = 0;
let lastTypingAtMs = 0;
let lastPointerDownAtMs = 0;
let wasAnyConversationRunning = false;
let scheduledPostTurnRefreshAtMs = 0;

// Подписка на Redux store и ускоренный бутстрап-таймер до первого получения квот.
let subscribedReduxStore = null;
let unsubscribeReduxStore = null;
let isStoreSyncScheduled = false;
let fastBootstrapIntervalId = 0;

// ============================================================================
// 3. Чистые вспомогательные функции (локализация, парсинг, форматирование, SVG)
// ============================================================================

// Возвращает активную локаль Antigravity ('ru' или 'en') через единый SDK ядра.
function getActiveLocale() {
  return ctx.i18n?.getLocale?.() === 'ru' ? 'ru' : 'en';
}

// Возвращает локализованную строку интерфейса через `ctx.i18n.t` с безопасным фолбэком.
function translateUiText(ruText, enText) {
  if (typeof ctx.i18n?.t === 'function') {
    return ctx.i18n.t(ruText, enText);
  }
  return getActiveLocale() === 'ru' ? ruText : enText;
}

// Разлепляет склеенный текст соседних `<span>` (например `Gemini NeonСверхвысокий` или `Gemini3`).
function normalizeGluedText(rawText) {
  return String(rawText || '')
    .replace(LATIN_TO_CYRILLIC_JOIN_REGEX, '$1 $2')
    .replace(CYRILLIC_TO_LATIN_JOIN_REGEX, '$1 $2')
    .replace(CAMEL_WORD_JOIN_REGEX, '$1 $2')
    .replace(LETTER_TO_DIGIT_JOIN_REGEX, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

// Извлекает текст DOM-узла, склеивая дочерние текстовые узлы через пробел и нормализуя стыки.
function extractNormalizedElementText(element) {
  if (!element) {
    return '';
  }

  if (typeof document !== 'undefined' && typeof document.createTreeWalker === 'function') {
    const textChunks = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let currentNode = walker.nextNode();
    while (currentNode) {
      const chunk = String(currentNode.nodeValue || '').trim();
      if (chunk) {
        textChunks.push(chunk);
      }
      currentNode = walker.nextNode();
    }
    if (textChunks.length > 0) {
      return normalizeGluedText(textChunks.join(' '));
    }
  }

  return normalizeGluedText(element.textContent || '');
}

// Парсит числовое значение из числа или локализованной строки (`12,5%`, `0,85`, `42`).
function parseLocalizedNumber(rawValue) {
  if (typeof rawValue === 'number') {
    return Number.isFinite(rawValue) ? rawValue : null;
  }
  if (typeof rawValue !== 'string') {
    return null;
  }
  const normalized = rawValue.trim().replace(/\s+/g, '').replace(/%$/, '').replace(',', '.');
  if (!normalized) {
    return null;
  }
  const parsedNumber = Number(normalized);
  return Number.isFinite(parsedNumber) ? parsedNumber : null;
}

// Ограничивает процентное значение диапазоном [0, 100].
function clampPercentage(value) {
  return Math.max(0, Math.min(100, value));
}

// Переводит числовой timestamp в целые секунды (значения > 1e12 считаются миллисекундами).
function normalizeNumericTimestampSeconds(rawNumber) {
  if (!Number.isFinite(rawNumber)) {
    return 0;
  }
  if (rawNumber > MILLISECONDS_TIMESTAMP_THRESHOLD) {
    return Math.floor(rawNumber / 1000);
  }
  return Math.floor(rawNumber);
}

// Приводит timestamp из разных форматов Antigravity (Protobuf Timestamp, BigInt, ISO-строка, число) к Unix-секундам.
function parseTimestampSeconds(rawValue) {
  if (rawValue == null) {
    return 0;
  }
  if (typeof rawValue === 'bigint') {
    return normalizeNumericTimestampSeconds(Number(rawValue));
  }
  if (typeof rawValue === 'number') {
    return normalizeNumericTimestampSeconds(rawValue);
  }
  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed) {
      return 0;
    }
    if (DIGITS_ONLY_REGEX.test(trimmed)) {
      return normalizeNumericTimestampSeconds(Number(trimmed));
    }
    const parsedMs = Date.parse(trimmed);
    return Number.isFinite(parsedMs) ? Math.floor(parsedMs / 1000) : 0;
  }
  if (typeof rawValue === 'object' && rawValue.seconds != null) {
    const seconds = Number(rawValue.seconds);
    return Number.isFinite(seconds) ? Math.floor(seconds) : 0;
  }
  return 0;
}

// Извлекает остаток квоты в процентах (0..100) из бакета Redux.
// Учитывает Protobuf oneof-структуру (`remaining: { case, value }`), плоские поля и десятичную запятую.
function readBucketRemainingPercent(bucket) {
  if (!bucket || typeof bucket !== 'object') {
    return null;
  }

  // Основной формат Antigravity RTK Query: Protobuf oneof remaining.
  if (bucket.remaining && typeof bucket.remaining === 'object') {
    const remainingCase = String(bucket.remaining.case || '');
    const rawValue = bucket.remaining.value;
    const isExplicitPercentString = typeof rawValue === 'string' && rawValue.includes('%');
    const remainingValue = parseLocalizedNumber(rawValue);

    if (remainingValue !== null) {
      if (isExplicitPercentString || PERCENT_CASE_REGEX.test(remainingCase)) {
        return clampPercentage(remainingValue);
      }
      if (FRACTION_CASE_REGEX.test(remainingCase)) {
        return clampPercentage(remainingValue * 100);
      }
      if (remainingValue >= 0 && remainingValue <= 1) {
        return clampPercentage(remainingValue * 100);
      }
      if (remainingValue > 1 && remainingValue <= 100) {
        return clampPercentage(remainingValue);
      }
    }
  }

  const remainingFraction = parseLocalizedNumber(bucket.remainingFraction);
  if (remainingFraction !== null) {
    return clampPercentage(remainingFraction * 100);
  }

  const remainingPercentage = parseLocalizedNumber(bucket.remainingPercentage);
  if (remainingPercentage !== null) {
    return clampPercentage(remainingPercentage);
  }

  const remainingPct = parseLocalizedNumber(bucket.remainingPct);
  if (remainingPct !== null) {
    return clampPercentage(remainingPct);
  }

  const usedFraction = parseLocalizedNumber(bucket.usedFraction);
  if (usedFraction !== null) {
    return clampPercentage((1 - usedFraction) * 100);
  }

  return null;
}

// Определяет тип окна квоты ('5h' или 'weekly') по метаданным бакета либо по горизонту времени сброса.
function classifyBucketWindow(bucket, resetSeconds, nowSeconds) {
  const descriptor = String(
    bucket?.window || bucket?.bucketId || bucket?.id || bucket?.displayName || bucket?.name || '',
  ).toLowerCase();

  if (FIVE_HOUR_WINDOW_REGEX.test(descriptor)) {
    return '5h';
  }
  if (WEEKLY_WINDOW_REGEX.test(descriptor)) {
    return 'weekly';
  }

  // Если явной метки окна нет, ориентируемся по длительности до сброса.
  if (resetSeconds > nowSeconds) {
    const remainingSeconds = resetSeconds - nowSeconds;
    if (remainingSeconds <= FIVE_HOUR_WINDOW_MAX_SEC) {
      return '5h';
    }
    if (remainingSeconds >= WEEKLY_WINDOW_MIN_SEC) {
      return 'weekly';
    }
  }
  return '';
}

// Извлекает объект userStatus с учётом возможной двойной вложенности в Redux.
function unwrapUserStatus(reduxState) {
  return reduxState?.userStatus?.userStatus || reduxState?.userStatus || null;
}

// Формирует устойчивый ключ текущего аккаунта для привязки локального кэша квот.
function resolveAccountKey(userStatus) {
  const email = String(
    userStatus?.email || userStatus?.userEmail || userStatus?.accountEmail || '',
  ).trim().toLowerCase();
  if (email) {
    return email;
  }

  const userId = String(userStatus?.userId || userStatus?.id || '').trim();
  return userId || 'default';
}

// Сводит название группы моделей к единому ключу семейства ('gemini', 'claude' и т.д.).
function resolvePoolFamilyKey(groupName) {
  const text = String(groupName || '');
  if (GEMINI_FAMILY_REGEX.test(text) && !ARGON_MODEL_REGEX.test(text)) {
    return 'gemini';
  }
  if (CLAUDE_FAMILY_REGEX.test(text)) {
    return 'claude';
  }
  return text
    .trim()
    .toLowerCase()
    .replace(LEADING_MODELS_WORD_REGEX, '')
    .replace(TRAILING_MODELS_WORD_REGEX, '');
}

// Сокращает системное название пула моделей до лаконичной подписи для строки виджета.
// Собственные бренды (`Gemini`, `Claude · GPT`) не переводятся, а слова `models` / `модели` убираются.
function formatShortPoolLabel(groupName, locale) {
  const fallbackLabel = locale === 'ru' ? 'Модели' : 'Models';
  const trimmed = String(groupName || '').trim();
  if (!trimmed || GENERIC_MODELS_ONLY_REGEX.test(trimmed)) {
    return fallbackLabel;
  }
  if (GEMINI_FAMILY_REGEX.test(trimmed) && !ARGON_MODEL_REGEX.test(trimmed) && !CLAUDE_FAMILY_REGEX.test(trimmed)) {
    return 'Gemini';
  }
  if (CLAUDE_WORD_REGEX.test(trimmed) && GPT_WORD_REGEX.test(trimmed)) {
    return 'Claude · GPT';
  }

  const stripped = trimmed
    .replace(LEADING_MODELS_WORD_REGEX, '')
    .replace(TRAILING_MODELS_WORD_REGEX, '')
    .trim();
  return stripped || trimmed;
}

// Форматирует оставшееся время до сброса квоты в компактный вид с учётом активной локали
// (`5д 14ч`, `3ч 28м`, `42м`, `<1м` для RU; `5d 14h`, `3h 28m`, `42m`, `<1m` для EN).
function formatCompactDuration(resetSeconds, locale) {
  const targetSeconds = Number(resetSeconds || 0);
  const nowSeconds = Date.now() / 1000;
  if (!Number.isFinite(targetSeconds) || targetSeconds <= 0) {
    return '';
  }

  const units = locale === 'ru' ? DURATION_UNITS_BY_LOCALE.ru : DURATION_UNITS_BY_LOCALE.en;

  if (targetSeconds > nowSeconds + FUTURE_RESET_GRACE_SEC) {
    const remainingSeconds = Math.max(0, targetSeconds - nowSeconds);
    const days = Math.floor(remainingSeconds / SECONDS_PER_DAY);
    const hours = Math.floor((remainingSeconds % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
    const minutes = Math.floor((remainingSeconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);

    if (days > 0) {
      return hours > 0 ? `${days}${units.day} ${hours}${units.hour}` : `${days}${units.day}`;
    }
    if (hours > 0) {
      return minutes > 0 ? `${hours}${units.hour} ${minutes}${units.minute}` : `${hours}${units.hour}`;
    }
    return `${Math.max(1, minutes)}${units.minute}`;
  }

  if (targetSeconds > nowSeconds - PAST_RESET_GRACE_SEC) {
    return units.lessThanMinute;
  }
  return '';
}

// Проверяет, достаточно ли в группе бакетов для полного отображения по текущим настройкам.
function isGroupCompleteForDisplay(group) {
  if (!group || typeof group !== 'object') {
    return false;
  }
  if (settings.show5h && settings.show7d) {
    return Boolean(group.b5h && group.bWeek);
  }
  if (settings.show5h) {
    return Boolean(group.b5h || group.single);
  }
  if (settings.show7d) {
    return Boolean(group.bWeek || group.single);
  }
  return Boolean(group.b5h || group.bWeek || group.single);
}

// Возвращает true, если хотя бы у одного бакета группы уже истекло время сброса.
function hasGroupElapsedReset(group, nowSeconds) {
  const is5hElapsed = Boolean(group.b5h && group.b5h.resetSeconds > 0 && group.b5h.resetSeconds <= nowSeconds);
  const isWeeklyElapsed = Boolean(group.bWeek && group.bWeek.resetSeconds > 0 && group.bWeek.resetSeconds <= nowSeconds);
  return is5hElapsed || isWeeklyElapsed;
}

// Выбирает цвет дуги индикатора в зависимости от остатка квоты.
function getRingColor(percent) {
  if (percent <= DANGER_THRESHOLD_PCT) {
    return RING_COLOR_DANGER;
  }
  if (percent <= WARNING_THRESHOLD_PCT) {
    return RING_COLOR_WARNING;
  }
  return RING_COLOR_OK;
}

// Возвращает CSS-класс уровня квоты для подсветки цифр процента.
function getQuotaLevelClass(percent) {
  if (percent <= DANGER_THRESHOLD_PCT) {
    return 'is-danger';
  }
  if (percent <= WARNING_THRESHOLD_PCT) {
    return 'is-warn';
  }
  return 'is-ok';
}

// Генерирует компактное SVG-кольцо прогресса остатка квоты.
function buildRingSvg(percent, sizePx, strokeWidth) {
  const clampedPercent = clampPercentage(Number(percent) || 0);
  const radius = sizePx >= RING_LARGE_THRESHOLD_PX ? RING_LARGE_RADIUS : RING_SMALL_RADIUS;
  const circumference = 2 * Math.PI * radius;
  const dashLength = ((clampedPercent / 100) * circumference).toFixed(2);
  const circumferenceText = circumference.toFixed(2);

  let progressArc = '';
  if (clampedPercent > RING_MIN_VISIBLE_PCT) {
    progressArc =
      `<circle cx="8" cy="8" r="${radius}" fill="none" stroke="${getRingColor(clampedPercent)}" ` +
      `stroke-width="${strokeWidth}" stroke-linecap="round" ` +
      `stroke-dasharray="${dashLength} ${circumferenceText}" transform="rotate(-90 8 8)"/>`;
  }

  return (
    `<svg class="ag-cr-qd-ring" viewBox="0 0 16 16" width="${sizePx}" height="${sizePx}" aria-hidden="true">` +
    `<circle cx="8" cy="8" r="${radius}" fill="none" stroke="${RING_TRACK_COLOR}" stroke-width="${strokeWidth}"/>` +
    `${progressArc}</svg>`
  );
}

// Строит запасную четырёхцветную SVG-иконку Gemini с уникальными id градиентов.
function buildGeminiFallbackIconSvg(uniqueId) {
  return (
    `<svg class="ag-cr-qd-ico" viewBox="0 0 24 24" width="${BRAND_ICON_DISPLAY_SIZE_PX}" height="${BRAND_ICON_DISPLAY_SIZE_PX}" aria-hidden="true">` +
    '<defs>' +
    `<clipPath id="ag-cr-gc-${uniqueId}"><path d="M12 1.2C12.55 7.05 16.95 11.45 22.8 12C16.95 12.55 12.55 16.95 12 22.8C11.45 16.95 7.05 12.55 1.2 12C7.05 11.45 11.45 7.05 12 1.2Z"/></clipPath>` +
    `<radialGradient id="ag-cr-gr-${uniqueId}" cx="36%" cy="22%" r="52%"><stop offset="0%" stop-color="#EA4335"/><stop offset="56%" stop-color="#EA4335" stop-opacity="0.88"/><stop offset="100%" stop-color="#EA4335" stop-opacity="0"/></radialGradient>` +
    `<radialGradient id="ag-cr-gy-${uniqueId}" cx="18%" cy="54%" r="52%"><stop offset="0%" stop-color="#FBBC05"/><stop offset="54%" stop-color="#FBBC05" stop-opacity="0.92"/><stop offset="100%" stop-color="#FBBC05" stop-opacity="0"/></radialGradient>` +
    `<radialGradient id="ag-cr-gg-${uniqueId}" cx="46%" cy="86%" r="52%"><stop offset="0%" stop-color="#34A853"/><stop offset="52%" stop-color="#34A853" stop-opacity="0.88"/><stop offset="100%" stop-color="#34A853" stop-opacity="0"/></radialGradient>` +
    '</defs>' +
    `<g clip-path="url(#ag-cr-gc-${uniqueId})">` +
    '<rect width="24" height="24" fill="#3186FF"/>' +
    `<rect width="24" height="24" fill="url(#ag-cr-gg-${uniqueId})"/>` +
    `<rect width="24" height="24" fill="url(#ag-cr-gy-${uniqueId})"/>` +
    `<rect width="24" height="24" fill="url(#ag-cr-gr-${uniqueId})"/>` +
    '</g></svg>'
  );
}

// Возвращает HTML-иконку для группы моделей: предпочитает собранную нативную иконку хоста.
function buildPoolIconSvg(groupName, uniqueId) {
  const nameText = String(groupName || '');
  const iconCache = loadCachedBrandIcons();

  if (GEMINI_FAMILY_REGEX.test(nameText)) {
    if (iconCache.gemini) {
      return iconCache.gemini.replace(/__UID__/g, uniqueId);
    }
    return buildGeminiFallbackIconSvg(uniqueId);
  }

  if (CLAUDE_FAMILY_REGEX.test(nameText)) {
    if (iconCache.claude) {
      return iconCache.claude.replace(/__UID__/g, uniqueId);
    }
    return FALLBACK_CLAUDE_ICON_SVG;
  }

  return FALLBACK_GENERIC_ICON_SVG;
}

// Собирает детерминированную сигнатуру состояния виджета, чтобы не перерисовывать DOM без изменений.
function buildRenderSignature(quotaView, isWaitingForChat, locale) {
  const groupSnapshots = quotaView.groups.map((group) => {
    const fiveHourPair = group.b5h
      ? [Math.round(group.b5h.remainingPct), formatCompactDuration(group.b5h.resetSeconds, locale)]
      : null;
    const weeklyPair = group.bWeek
      ? [Math.round(group.bWeek.remainingPct), formatCompactDuration(group.bWeek.resetSeconds, locale)]
      : null;
    return [group.groupName, fiveHourPair, weeklyPair];
  });

  return JSON.stringify({
    locale,
    settings,
    brandIconsVersion,
    isRefreshing: Boolean(activeRefreshPromise),
    isFromCache: quotaView.isFromCache,
    isWaitingForChat,
    activeGroupName: quotaView.activeGroupName,
    groups: groupSnapshots,
  });
}

// ============================================================================
// 4. Кэширование снимков квот и иконок брендов в localStorage
// ============================================================================

// Загружает полный двойной снимок (5h + 7d) для указанного аккаунта, если он свежий и не истёк.
function loadValidFullDualSnapshot(accountKey, nowMs) {
  if (!accountKey) {
    return null;
  }

  if (!cachedFullSnapshot || cachedFullSnapshot.accountKey !== accountKey) {
    cachedFullSnapshot = null;
    try {
      const rawJson = localStorage.getItem(FULL_SNAPSHOT_STORAGE_KEY);
      if (rawJson) {
        const parsed = JSON.parse(rawJson);
        if (parsed && parsed.accountKey === accountKey && Array.isArray(parsed.groups)) {
          cachedFullSnapshot = parsed;
        }
      }
    } catch {
      // Битый JSON или недоступный localStorage безопасно игнорируем — виджет покажет полосу загрузки.
    }
  }

  const snapshot = cachedFullSnapshot;
  if (!snapshot || !Array.isArray(snapshot.groups) || snapshot.groups.length === 0) {
    return null;
  }
  if (!snapshot.savedAt || nowMs - snapshot.savedAt > FULL_SNAPSHOT_MAX_AGE_MS) {
    return null;
  }

  // Если хотя бы одна группа неполная или таймер сброса уже истёк — кэш устарел.
  const nowSeconds = nowMs / 1000;
  for (const group of snapshot.groups) {
    if (!isGroupCompleteForDisplay(group) || hasGroupElapsedReset(group, nowSeconds)) {
      return null;
    }
  }
  return snapshot;
}

// Приводит бакет к компактному сериализуемому объекту для сохранения в localStorage.
function normalizeBucketForStorage(bucket, forcedWindow) {
  if (!bucket || typeof bucket.remainingPct !== 'number') {
    return null;
  }
  return {
    window: forcedWindow !== undefined ? forcedWindow : (bucket.window || ''),
    remainingPct: bucket.remainingPct,
    resetSeconds: Number(bucket.resetSeconds || 0),
  };
}

// Сохраняет полный снимок живых данных modelQuotaApi в localStorage, избегая лишних записей.
function saveFullDualSnapshot(accountKey, groups, updatedAtMs) {
  if (!accountKey || !Array.isArray(groups) || groups.length === 0) {
    return;
  }

  const normalizedGroups = [];
  const signatureParts = [accountKey];

  for (const group of groups) {
    if (!group || !group.groupName) {
      continue;
    }

    const fiveHourBucket = normalizeBucketForStorage(group.b5h, '5h');
    const weeklyBucket = normalizeBucketForStorage(group.bWeek, 'weekly');
    const singleBucket = !fiveHourBucket && !weeklyBucket
      ? normalizeBucketForStorage(group.single)
      : null;

    if (!fiveHourBucket && !weeklyBucket && !singleBucket) {
      continue;
    }

    // Сохраняем исторический формат полей (`b5h`, `bWeek`, `single`) для полной совместимости кэша.
    normalizedGroups.push({
      groupName: group.groupName,
      b5h: fiveHourBucket,
      bWeek: weeklyBucket,
      single: singleBucket,
    });

    const fiveHourSignature = fiveHourBucket
      ? `${Math.round(fiveHourBucket.remainingPct)}@${fiveHourBucket.resetSeconds}`
      : '-';
    const weeklySignature = weeklyBucket
      ? `${Math.round(weeklyBucket.remainingPct)}@${weeklyBucket.resetSeconds}`
      : '-';
    signatureParts.push(`${group.groupName}:${fiveHourSignature}:${weeklySignature}`);
  }

  if (normalizedGroups.length === 0) {
    return;
  }

  const nextSignature = signatureParts.join('|');
  if (nextSignature === lastFullSnapshotSignature) {
    return;
  }

  lastFullSnapshotSignature = nextSignature;
  cachedFullSnapshot = {
    accountKey,
    savedAt: Date.now(),
    updatedAt: Number(updatedAtMs || Date.now()),
    groups: normalizedGroups,
  };

  try {
    localStorage.setItem(FULL_SNAPSHOT_STORAGE_KEY, JSON.stringify(cachedFullSnapshot));
  } catch {
    // Превышение квоты или блокировка localStorage не критичны — кэш останется в памяти на время сессии.
  }
}

// Загружает кэш собранных нативных иконок Gemini/Claude из localStorage.
function loadCachedBrandIcons() {
  if (cachedBrandIcons) {
    return cachedBrandIcons;
  }

  cachedBrandIcons = { gemini: '', claude: '' };
  try {
    const rawJson = localStorage.getItem(BRAND_ICONS_STORAGE_KEY);
    if (!rawJson) {
      return cachedBrandIcons;
    }
    const parsed = JSON.parse(rawJson);
    const hasValidGemini =
      typeof parsed?.gemini === 'string' &&
      parsed.gemini.startsWith('<') &&
      parsed.gemini.length < MAX_CACHED_ICON_HTML_LENGTH;
    if (hasValidGemini) {
      cachedBrandIcons.gemini = parsed.gemini;
    }

    const hasValidClaude =
      typeof parsed?.claude === 'string' &&
      parsed.claude.startsWith('<') &&
      parsed.claude.length < MAX_CACHED_ICON_HTML_LENGTH &&
      !INVALID_CACHED_CLAUDE_COLORS_REGEX.test(parsed.claude);
    if (hasValidClaude) {
      cachedBrandIcons.claude = parsed.claude;
    }
  } catch {
    // При повреждённом кэше используем встроенные запасные SVG-иконки.
  }

  return cachedBrandIcons;
}

// ============================================================================
// 5. Взаимодействие с Antigravity (Redux, сбор иконок и тихое обновление квот)
// ============================================================================

// Ищет самую свежую успешную запись `getModelQuota` в RTK Query кэше Antigravity (`modelQuotaApi.queries`).
function findBestQuotaQueryData(reduxState) {
  const queries = reduxState?.modelQuotaApi?.queries;
  if (!queries || typeof queries !== 'object') {
    return { rawGroups: [], updatedAtMs: 0 };
  }

  let bestGroups = null;
  let bestTimestampMs = -1;

  for (const [queryKey, queryEntry] of Object.entries(queries)) {
    if (!queryEntry || typeof queryEntry !== 'object') {
      continue;
    }

    const isModelQuotaEntry = queryEntry.endpointName
      ? queryEntry.endpointName === 'getModelQuota'
      : (queryKey === 'all' || queryKey.startsWith('getModelQuota('));
    if (!isModelQuotaEntry || queryEntry.status === 'rejected' || queryEntry.status === 'uninitialized') {
      continue;
    }

    const candidateGroups = queryEntry.data?.response?.groups || queryEntry.data?.groups;
    if (!Array.isArray(candidateGroups) || candidateGroups.length === 0) {
      continue;
    }

    const fulfilledTimestampMs = Number(queryEntry.fulfilledTimeStamp || 0);
    if (fulfilledTimestampMs > bestTimestampMs) {
      bestGroups = candidateGroups;
      bestTimestampMs = fulfilledTimestampMs;
    }
  }

  return {
    rawGroups: bestGroups || [],
    updatedAtMs: bestTimestampMs > 0 ? bestTimestampMs : 0,
  };
}

// Преобразует сырую группу квот из Redux в нормализованную структуру с бакетами 5h и weekly.
function normalizeQuotaGroup(rawGroup, nowSeconds) {
  const groupName = String(rawGroup.displayName || rawGroup.name || 'Models');
  const rawBuckets = Array.isArray(rawGroup.buckets) ? rawGroup.buckets : [];
  const normalizedBuckets = [];

  for (const rawBucket of rawBuckets) {
    const remainingPct = readBucketRemainingPercent(rawBucket);
    if (remainingPct === null || rawBucket.disabled) {
      continue;
    }
    const rawReset = rawBucket.resetTime !== undefined ? rawBucket.resetTime : rawBucket.resetSeconds;
    const resetSeconds = parseTimestampSeconds(rawReset);
    const windowType = classifyBucketWindow(rawBucket, resetSeconds, nowSeconds);
    normalizedBuckets.push({
      window: windowType,
      remainingPct,
      resetSeconds,
    });
  }

  const fiveHourBucket = normalizedBuckets.find((bucket) => bucket.window === '5h') || null;
  const weeklyBucket =
    normalizedBuckets.find((bucket) => bucket.window === 'weekly' && bucket !== fiveHourBucket) || null;
  const singleBucket = !fiveHourBucket && !weeklyBucket ? (normalizedBuckets[0] || null) : null;

  return {
    groupName,
    b5h: fiveHourBucket,
    bWeek: weeklyBucket,
    single: singleBucket,
  };
}

// Сбрасывает временное состояние при переключении аккаунта, чтобы не показывать старые цифры.
function resetStateForAccountSwitch(nowMs) {
  lastSuccessfulFetchAtMs = 0;
  nextAutoRefreshAllowedAtMs = 0;
  scheduledPostTurnRefreshAtMs = 0;
  loadingStartedAtMs = nowMs;
  cachedFullSnapshot = null;
  lastFullSnapshotSignature = '';
}

// Определяет, какая группа моделей соответствует текущей выбранной модели в композере чата.
function resolveActiveGroupName(groups) {
  const activeModelLabel = ctx.state.getActiveModelLabel();
  if (!activeModelLabel) {
    return '';
  }
  const targetFamilyKey = resolvePoolFamilyKey(activeModelLabel);
  const matchingGroup = groups.find((group) => resolvePoolFamilyKey(group.groupName) === targetFamilyKey);
  return matchingGroup ? matchingGroup.groupName : '';
}

// Собирает единое представление квот: живые данные modelQuotaApi либо полный кэш того же аккаунта.
// Никогда не откатывается к неполным данным `clientModelConfigs`, чтобы не рисовать половинчатые строки.
function readAutonomousQuotaView() {
  const reduxState = ctx.state.getReduxState();
  const userStatus = unwrapUserStatus(reduxState);
  const accountKey = resolveAccountKey(userStatus);
  const nowMs = Date.now();
  const nowSeconds = nowMs / 1000;

  if (accountKey && lastAccountKey && accountKey !== lastAccountKey) {
    resetStateForAccountSwitch(nowMs);
  }
  if (accountKey) {
    lastAccountKey = accountKey;
  }

  const { rawGroups, updatedAtMs: liveUpdatedAtMs } = findBestQuotaQueryData(reduxState);
  let updatedAtMs = liveUpdatedAtMs;
  let groups = [];
  let isFromCache = false;

  if (rawGroups.length > 0) {
    groups = rawGroups
      .map((rawGroup) => normalizeQuotaGroup(rawGroup, nowSeconds))
      .filter((group) => Boolean(group.b5h || group.bWeek || group.single));
  }

  const hasLiveDualData = groups.length > 0;
  if (hasLiveDualData) {
    saveFullDualSnapshot(accountKey, groups, updatedAtMs);
    if (updatedAtMs > lastSuccessfulFetchAtMs) {
      lastSuccessfulFetchAtMs = updatedAtMs;
    }
    loadingStartedAtMs = 0;
  } else {
    const cachedSnapshot = loadValidFullDualSnapshot(accountKey, nowMs);
    if (cachedSnapshot) {
      groups = cachedSnapshot.groups;
      updatedAtMs = cachedSnapshot.updatedAt || cachedSnapshot.savedAt;
      isFromCache = true;
    }
    if (groups.length === 0 && !loadingStartedAtMs) {
      loadingStartedAtMs = nowMs;
    }
  }

  const hasElapsedReset = groups.some((group) => hasGroupElapsedReset(group, nowSeconds));

  return {
    groups,
    activeGroupName: resolveActiveGroupName(groups),
    updatedAt: updatedAtMs || lastSuccessfulFetchAtMs,
    needsDualSync: !hasLiveDualData,
    isFromCache,
    hasElapsedReset,
    hasIndicator: Boolean(findContextUsageTrigger()),
  };
}

// Клонирует нативный <img> или <svg> бренда из интерфейса Antigravity и изолирует все внутренние id,
// чтобы несколько копий одного SVG на странице не конфликтовали по url(#gradient) и clipPath.
function serializeNativeIconElement(iconElement) {
  if (!iconElement?.tagName) {
    return '';
  }

  const tagName = String(iconElement.tagName).toUpperCase();
  if (tagName === 'IMG') {
    const imageSrc = iconElement.getAttribute('src') || '';
    if (!imageSrc) {
      return '';
    }
    return (
      `<img class="ag-cr-qd-ico" src="${escapeHtml(imageSrc)}" ` +
      `width="${BRAND_ICON_DISPLAY_SIZE_PX}" height="${BRAND_ICON_DISPLAY_SIZE_PX}" alt="" aria-hidden="true"/>`
    );
  }

  if (tagName !== 'SVG') {
    return '';
  }

  const clonedSvg = iconElement.cloneNode(true);
  const rewrittenIdMap = new Map();
  let sequence = 0;

  clonedSvg.querySelectorAll('[id]').forEach((nodeWithId) => {
    const originalId = nodeWithId.getAttribute('id');
    if (!originalId) {
      return;
    }
    const placeholderId = `ag-cr-qni-__UID__-${sequence}`;
    sequence += 1;
    rewrittenIdMap.set(originalId, placeholderId);
    nodeWithId.setAttribute('id', placeholderId);
  });

  clonedSvg.setAttribute('class', 'ag-cr-qd-ico');
  clonedSvg.setAttribute('width', String(BRAND_ICON_DISPLAY_SIZE_PX));
  clonedSvg.setAttribute('height', String(BRAND_ICON_DISPLAY_SIZE_PX));
  clonedSvg.setAttribute('aria-hidden', 'true');
  clonedSvg.removeAttribute('style');

  let serializedHtml = clonedSvg.outerHTML || '';
  if (!serializedHtml || serializedHtml.length > MAX_CACHED_ICON_HTML_LENGTH) {
    return '';
  }

  for (const [originalId, placeholderId] of rewrittenIdMap.entries()) {
    const escapedRegexId = originalId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    serializedHtml = serializedHtml
      .replace(new RegExp(`url\\(\\s*['"]?#${escapedRegexId}['"]?\\s*\\)`, 'g'), `url(#${placeholderId})`)
      .replace(new RegExp(`(xlink:)?href=(['"])#${escapedRegexId}\\2`, 'g'), `$1href=$2#${placeholderId}$2`);
  }

  return serializedHtml;
}

// Проверяет, действительно ли найденный DOM-элемент похож на фирменную иконку Gemini или Claude
// (а не на служебную стрелку, галочку или иконку другой модели).
function isHostBrandIconCandidate(iconElement, brand) {
  const tagName = String(iconElement?.tagName || '').toUpperCase();
  const rect = iconElement?.getBoundingClientRect?.();
  const isSizeValid = Boolean(
    rect &&
    rect.width >= MIN_BRAND_ICON_SIZE_PX &&
    rect.width <= MAX_BRAND_ICON_SIZE_PX &&
    rect.height >= MIN_BRAND_ICON_SIZE_PX &&
    rect.height <= MAX_BRAND_ICON_SIZE_PX,
  );

  if (tagName === 'IMG') {
    return isSizeValid;
  }
  if (tagName !== 'SVG') {
    return false;
  }
  if (UI_CONTROL_ICON_CLASS_REGEX.test(iconElement.getAttribute('class') || '')) {
    return false;
  }
  if (rect && !isSizeValid) {
    return false;
  }

  const rawSvgHtml = iconElement.outerHTML || '';
  if (brand === 'gemini') {
    if (NON_GEMINI_PURPLE_REGEX.test(rawSvgHtml) && !GEMINI_BRAND_COLORS_REGEX.test(rawSvgHtml)) {
      return false;
    }
    return COLOR_TOKEN_REGEX.test(rawSvgHtml) || iconElement.querySelectorAll('path').length >= 2;
  }

  if (brand === 'claude') {
    if (INVALID_CLAUDE_ICON_COLORS_REGEX.test(rawSvgHtml)) {
      return false;
    }
    const primitives = iconElement.querySelectorAll('path, polygon, line, rect, circle');
    if (primitives.length === 0) {
      return false;
    }
    if (CLAUDE_BRAND_COLOR_REGEX.test(rawSvgHtml)) {
      return true;
    }
    return primitives.length >= MIN_CLAUDE_SVG_PRIMITIVES;
  }

  return false;
}

// Поднимается на несколько уровней вверх от иконки в меню моделей, чтобы определить бренд по соседнему тексту.
function detectIconBrandInScope(iconElement, scopeElement) {
  let rowElement = iconElement.parentElement;
  let depth = 0;

  while (rowElement && rowElement !== scopeElement.parentElement && depth < ICON_ANCESTOR_MAX_DEPTH) {
    depth += 1;
    const rowText = extractNormalizedElementText(rowElement);
    if (rowText.length > MAX_ICON_ROW_TEXT_LENGTH) {
      return '';
    }
    if (rowText && !ORCHESTRATOR_PREFIX_REGEX.test(rowText)) {
      if (GEMINI_MODEL_NAME_REGEX.test(rowText)) {
        return 'gemini';
      }
      if (CLAUDE_MODEL_NAME_REGEX.test(rowText)) {
        return 'claude';
      }
    }
    rowElement = rowElement.parentElement;
  }

  return '';
}

// Сканирует один DOM-контейнер (кнопку выбора модели или выпадающее меню) и обновляет кэш иконок.
function inspectBrandIconsInScope(scopeElement, iconCache) {
  if (!scopeElement?.isConnected || scopeElement.closest?.('.ag-cr-qd-dock')) {
    return false;
  }

  let hasChanges = false;
  for (const iconElement of scopeElement.querySelectorAll('svg, img')) {
    const brand = detectIconBrandInScope(iconElement, scopeElement);
    if (!brand || !isHostBrandIconCandidate(iconElement, brand)) {
      continue;
    }
    const serializedHtml = serializeNativeIconElement(iconElement);
    if (serializedHtml && serializedHtml !== iconCache[brand]) {
      iconCache[brand] = serializedHtml;
      hasChanges = true;
    }
  }
  return hasChanges;
}

// Собирает нативные иконки Gemini и Claude из открытого селектора моделей Antigravity и кэширует их.
function harvestNativeBrandIcons(isForced = false) {
  const iconCache = loadCachedBrandIcons();
  if (!isForced && iconCache.gemini && iconCache.claude) {
    return false;
  }

  let hasChanges = false;
  document.querySelectorAll(MODEL_SELECTOR_TRIGGER_SELECTOR).forEach((scopeElement) => {
    if (inspectBrandIconsInScope(scopeElement, iconCache)) {
      hasChanges = true;
    }
  });
  document.querySelectorAll(MODEL_MENU_SCOPE_SELECTOR).forEach((scopeElement) => {
    if (inspectBrandIconsInScope(scopeElement, iconCache)) {
      hasChanges = true;
    }
  });

  if (hasChanges) {
    brandIconsVersion += 1;
    try {
      localStorage.setItem(BRAND_ICONS_STORAGE_KEY, JSON.stringify(iconCache));
    } catch {
      // Если localStorage недоступен, собранные иконки продолжат работать из кэша в памяти.
    }
  }
  return hasChanges;
}

// Извлекает кликабельную кнопку-триггер из найденного элемента индикатора контекста.
function resolveTriggerButtonFromIndicator(indicatorElement) {
  if (!indicatorElement || !indicatorElement.isConnected) {
    return null;
  }
  const triggerButton = indicatorElement.matches?.('button, [role="button"]')
    ? indicatorElement
    : (indicatorElement.querySelector?.('button, [role="button"]') || indicatorElement);
  if (!triggerButton || typeof triggerButton.click !== 'function' || triggerButton.disabled) {
    return null;
  }
  return triggerButton;
}

// Ищет видимую кнопку системного индикатора контекста в активном чате (через неё запускается modelQuotaApi).
function findContextUsageTrigger() {
  const chatRoot = ctx.dom.findVisibleChatRoot();
  if (chatRoot) {
    const composerCard = chatRoot.querySelector?.(COMPOSER_CARD_SELECTOR) || null;
    const indicatorElement =
      composerCard?.querySelector?.(CONTEXT_USAGE_INDICATOR_SELECTOR) ||
      chatRoot.querySelector?.(CONTEXT_USAGE_INDICATOR_SELECTOR) ||
      null;
    const triggerButton = resolveTriggerButtonFromIndicator(indicatorElement);
    if (triggerButton) {
      return triggerButton;
    }
  }

  // Запасной поиск по всему документу на случай переходного кадра, когда chatRoot ещё монтируется.
  const allIndicators = document.querySelectorAll(CONTEXT_USAGE_INDICATOR_SELECTOR);
  for (let i = 0; i < allIndicators.length; i += 1) {
    const indicatorElement = allIndicators[i];
    if (indicatorElement.closest?.(SECONDARY_PANE_SELECTOR)) {
      continue;
    }
    if (indicatorElement.offsetWidth <= 0 || indicatorElement.offsetHeight <= 0) {
      continue;
    }
    const triggerButton = resolveTriggerButtonFromIndicator(indicatorElement);
    if (triggerButton) {
      return triggerButton;
    }
  }
  return null;
}

// Проверяет, действительно ли оверлей (меню, диалог, поповер) видим пользователю.
// В DOM Antigravity постоянно лежат скрытые listbox размером 0x0 — их нужно отсекать.
function isVisibleOverlayElement(element) {
  if (!element || !element.isConnected) {
    return false;
  }
  if (element.hidden || element.getAttribute?.('aria-hidden') === 'true') {
    return false;
  }

  const rect = element.getBoundingClientRect?.();
  if (!rect || rect.width < MIN_VISIBLE_OVERLAY_SIZE_PX || rect.height < MIN_VISIBLE_OVERLAY_SIZE_PX) {
    return false;
  }

  try {
    const computedStyle = getComputedStyle(element);
    if (
      computedStyle.display === 'none' ||
      computedStyle.visibility === 'hidden' ||
      parseFloat(computedStyle.opacity) < MIN_VISIBLE_OVERLAY_OPACITY
    ) {
      return false;
    }
  } catch {
    // Элемент мог быть удалён из DOM между проверками — считаем его видимым по прямоугольнику выше.
  }

  return true;
}

// Проверяет, открыт ли сейчас поверх интерфейса диалог, выпадающее меню или поповер.
function hasVisibleBlockingOverlay() {
  const overlayElements = document.querySelectorAll(BLOCKING_OVERLAY_SELECTOR);
  for (let i = 0; i < overlayElements.length; i += 1) {
    if (isVisibleOverlayElement(overlayElements[i])) {
      return true;
    }
  }
  return false;
}

// Проверяет, раскрыт ли сейчас системный поповер индикатора контекста (Radix или Base UI).
function isTriggerExpanded(triggerElement) {
  if (!triggerElement || !triggerElement.isConnected) {
    return false;
  }
  return (
    triggerElement.getAttribute('aria-expanded') === 'true' ||
    triggerElement.getAttribute('data-state') === 'open' ||
    triggerElement.hasAttribute('data-popup-open')
  );
}

// Проверяет, находится ли фокус в текстовом поле ввода, чтобы не мешать пользователю печатать.
function isEditableElementFocused() {
  const activeElement = document.activeElement;
  if (!activeElement || activeElement === document.body) {
    return false;
  }
  if (activeElement.isContentEditable) {
    return true;
  }
  const tagName = String(activeElement.tagName || '').toUpperCase();
  return tagName === 'INPUT' || tagName === 'TEXTAREA';
}

// Проверяет наличие активной генерации хотя бы в одной записи из коллекции сводок чатов.
function hasRunningSummaryInCollection(summaryCollection) {
  if (!summaryCollection || typeof summaryCollection !== 'object') {
    return false;
  }
  const summaryValues = Array.isArray(summaryCollection)
    ? summaryCollection
    : Object.values(summaryCollection);
  for (let i = 0; i < summaryValues.length; i += 1) {
    if (ctx.state.isSummaryRunning(summaryValues[i])) {
      return true;
    }
  }
  return false;
}

// Определяет, выполняет ли сейчас Antigravity генерацию ответа хотя бы в одном диалоге.
function isAnyConversationRunning() {
  try {
    const summaries = ctx.state.getTrajectorySummaries();
    if (!summaries) {
      return false;
    }
    return (
      hasRunningSummaryInCollection(summaries.primary) ||
      hasRunningSummaryInCollection(summaries.fallback)
    );
  } catch {
    // При временной недоступности Redux store считаем, что генерация не идёт.
    return false;
  }
}

// Считывает максимальный `fulfilledTimeStamp` среди запросов `modelQuotaApi` в Redux store.
function readLatestQuotaFulfilledTimestamp(reduxStore) {
  let latestTimestampMs = 0;
  try {
    const queries = reduxStore?.getState?.()?.modelQuotaApi?.queries || {};
    for (const queryEntry of Object.values(queries)) {
      if (queryEntry?.fulfilledTimeStamp > latestTimestampMs) {
        latestTimestampMs = queryEntry.fulfilledTimeStamp;
      }
    }
  } catch {
    // Если структура modelQuotaApi ещё не инициализирована, возвращаем 0.
  }
  return latestTimestampMs;
}

// Проверяет состояние запросов `modelQuotaApi` после запуска скрытого клика:
// есть ли запрос в полёте (`pending`) и пришёл ли свежий ответ новее `baselineTimestampMs`.
function inspectQuotaQueriesProgress(reduxStore, baselineTimestampMs) {
  let isPending = false;
  let fulfilledTimestampMs = 0;

  try {
    const queries = reduxStore?.getState?.()?.modelQuotaApi?.queries || {};
    for (const queryEntry of Object.values(queries)) {
      if (queryEntry?.status === 'pending') {
        isPending = true;
      }
      if (queryEntry?.status === 'fulfilled' && queryEntry.fulfilledTimeStamp > baselineTimestampMs) {
        fulfilledTimestampMs = queryEntry.fulfilledTimeStamp;
      }
    }
  } catch {
    // Игнорируем промежуточное состояние store во время перерендера React.
  }

  return { isPending, fulfilledTimestampMs };
}

// Аккуратно возвращает фокус на прежний элемент без прокрутки страницы.
function restoreFocusSafely(previousFocusElement) {
  if (
    !previousFocusElement ||
    !previousFocusElement.isConnected ||
    document.activeElement === previousFocusElement
  ) {
    return;
  }
  try {
    previousFocusElement.focus({ preventScroll: true });
  } catch {
    // Некоторые элементы не принимают фокус — ошибка не влияет на обновление квот.
  }
}

// Проверяет, остался ли в DOM открытый портал системного поповера квот.
function isNativeUsagePopoverPresent(triggerButton) {
  return isTriggerExpanded(triggerButton) || Boolean(document.querySelector(CONTEXT_USAGE_POPOVER_SELECTOR));
}

// Снимает скрывающий CSS-флаг только после полного размонтирования поповера из DOM,
// чтобы исключить даже кратковременное мигание во время анимации закрытия Base UI.
function scheduleQuietAttributeRelease(triggerButton, cycleId) {
  const startedAtMs = Date.now();
  let hasRetriedClose = false;

  const checkAndRelease = () => {
    if (isDisposed) {
      document.documentElement.removeAttribute(QUIET_SYNC_HTML_ATTRIBUTE);
      return;
    }
    if (cycleId !== refreshCycleSequence) {
      return;
    }

    const elapsedMs = Date.now() - startedAtMs;
    const isStillOpen = isNativeUsagePopoverPresent(triggerButton);

    if (isStillOpen && !hasRetriedClose && elapsedMs >= QUIET_RETRY_CLOSE_DELAY_MS) {
      hasRetriedClose = true;
      try {
        if (isTriggerExpanded(triggerButton)) {
          triggerButton.click();
        }
      } catch {
        // Триггер мог размонтироваться при смене чата — безопасно пропускаем повторное закрытие.
      }
    }

    if (isStillOpen && elapsedMs < QUIET_UNHIDE_MAX_WAIT_MS) {
      setTimeout(checkAndRelease, QUIET_UNHIDE_POLL_MS);
      return;
    }

    setTimeout(() => {
      // Снимаем флаг только если за время паузы не начался новый цикл тихого обновления.
      if (cycleId === refreshCycleSequence || isDisposed) {
        document.documentElement.removeAttribute(QUIET_SYNC_HTML_ATTRIBUTE);
      }
    }, QUIET_UNHIDE_GRACE_MS);
  };

  setTimeout(checkAndRelease, QUIET_UNHIDE_POLL_MS);
}

// Создаёт одноразовый колбэк для тихого закрытия системного поповера квот и снятия скрывающего CSS-флага.
function createNativePopoverCloser(triggerButton, previousFocusElement, cycleId) {
  let isPopoverClosed = false;

  return () => {
    if (isPopoverClosed) {
      return;
    }
    isPopoverClosed = true;

    try {
      if (isNativeUsagePopoverPresent(triggerButton)) {
        triggerButton.click();
      }
    } catch {
      // Триггер мог размонтироваться при смене чата — безопасно пропускаем закрытие.
    }

    restoreFocusSafely(previousFocusElement);
    scheduleQuietAttributeRelease(triggerButton, cycleId);
  };
}

// Запускает скрытый клик по триггеру контекста и дожидается ответа RTK Query `modelQuotaApi` либо таймаута.
function runQuietRefreshCycle(triggerButton, reduxStore, baselineTimestampMs, previousFocusElement, cycleId) {
  return new Promise((resolve) => {
    let isFinished = false;
    let isPendingCloseScheduled = false;
    let unsubscribeRefreshWatch = null;
    let forceCloseTimerId = 0;
    let deadlineTimerId = 0;

    const closeNativePopover = createNativePopoverCloser(triggerButton, previousFocusElement, cycleId);

    const closePopoverAndClearTimer = () => {
      if (forceCloseTimerId) {
        clearTimeout(forceCloseTimerId);
        forceCloseTimerId = 0;
      }
      closeNativePopover();
    };

    const finishRefresh = (status) => {
      if (isFinished) {
        return;
      }
      isFinished = true;
      if (unsubscribeRefreshWatch) {
        try {
          unsubscribeRefreshWatch();
        } catch {
          // Подписка уже могла быть снята при пересоздании store.
        }
        unsubscribeRefreshWatch = null;
      }
      closePopoverAndClearTimer();
      if (deadlineTimerId) {
        clearTimeout(deadlineTimerId);
        deadlineTimerId = 0;
      }
      activeRefreshPromise = null;
      lastRenderSignature = '';
      syncDock(true);
      resolve({ status });
    };

    document.documentElement.setAttribute(QUIET_SYNC_HTML_ATTRIBUTE, '1');

    if (typeof reduxStore?.subscribe === 'function') {
      unsubscribeRefreshWatch = reduxStore.subscribe(() => {
        const { isPending, fulfilledTimestampMs } = inspectQuotaQueriesProgress(
          reduxStore,
          baselineTimestampMs,
        );
        if (isPending && !isPendingCloseScheduled) {
          // Запрос уже ушёл в RTK Query — скрытый поповер больше не нужен, закрываем сразу.
          isPendingCloseScheduled = true;
          setTimeout(closePopoverAndClearTimer, POPOVER_CLOSE_AFTER_PENDING_MS);
        }
        if (fulfilledTimestampMs > 0) {
          lastSuccessfulFetchAtMs = fulfilledTimestampMs;
          finishRefresh('refreshed');
        }
      });
    }

    try {
      triggerButton.click();
    } catch {
      finishRefresh('unavailable');
      return;
    }

    forceCloseTimerId = setTimeout(closePopoverAndClearTimer, POPOVER_FORCE_CLOSE_MS);
    deadlineTimerId = setTimeout(() => finishRefresh('timeout'), REFRESH_DEADLINE_MS);
  });
}

// Тихо обновляет 5h и 7d лимиты через штатный механизм Antigravity:
// скрывает системный поповер, инициирует запрос `getModelQuota` и возвращает фокус на прежний элемент.
async function refreshQuotaQuietly(isManual) {
  if (activeRefreshPromise) {
    return activeRefreshPromise;
  }

  const nowMs = Date.now();
  if (isManual && nowMs - lastManualRefreshAtMs < MANUAL_REFRESH_COOLDOWN_MS) {
    return { status: 'cooldown' };
  }

  const triggerButton = findContextUsageTrigger();
  if (!triggerButton) {
    return { status: 'unavailable' };
  }
  if (isTriggerExpanded(triggerButton)) {
    return { status: 'panel-open' };
  }

  const previousFocusElement = document.activeElement;
  const reduxStore = ctx.state.findReduxStore();
  const baselineTimestampMs = readLatestQuotaFulfilledTimestamp(reduxStore);

  if (isManual) {
    lastManualRefreshAtMs = nowMs;
  } else {
    lastAutoRefreshAtMs = nowMs;
  }

  refreshCycleSequence += 1;
  activeRefreshPromise = runQuietRefreshCycle(
    triggerButton,
    reduxStore,
    baselineTimestampMs,
    previousFocusElement,
    refreshCycleSequence,
  );

  syncDock(true);
  return activeRefreshPromise;
}

// Замечает переход чата из состояния генерации в простой и планирует обновление лимитов.
function trackPostTurnRefreshSchedule(nowMs) {
  const isRunningNow = isAnyConversationRunning();
  if (wasAnyConversationRunning && !isRunningNow) {
    scheduledPostTurnRefreshAtMs = nowMs + POST_TURN_REFRESH_DELAY_MS;
  }
  wasAnyConversationRunning = isRunningNow;
}

// Проверяет, можно ли безопасно выполнить фоновое обновление прямо сейчас, не мешая пользователю.
function canRunAutoRefreshNow(nowMs, isInitialBootstrap) {
  if (nowMs < nextAutoRefreshAllowedAtMs) {
    return false;
  }
  if (lastTypingAtMs > 0 && nowMs - lastTypingAtMs < TYPING_GUARD_WINDOW_MS && isEditableElementFocused()) {
    return false;
  }
  if (!isInitialBootstrap && lastPointerDownAtMs > 0 && nowMs - lastPointerDownAtMs < POINTER_GUARD_WINDOW_MS) {
    return false;
  }
  return !hasVisibleBlockingOverlay();
}

// Выставляет следующую паузу перед повторной попыткой автообновления по результату запроса.
function applyAutoRefreshBackoff(result, isInitialBootstrap) {
  const completedAtMs = Date.now();
  const status = result?.status;

  if (status === 'refreshed') {
    nextAutoRefreshAllowedAtMs =
      completedAtMs + Math.max(MIN_SUCCESS_BACKOFF_MS, AUTO_REFRESH_INTERVAL_MS - SUCCESS_BACKOFF_LEAD_MS);
    return;
  }
  if (status === 'unavailable' || status === 'panel-open') {
    const retryDelayMs = isInitialBootstrap ? BOOTSTRAP_UNAVAILABLE_RETRY_MS : NORMAL_UNAVAILABLE_RETRY_MS;
    nextAutoRefreshAllowedAtMs = completedAtMs + retryDelayMs;
    return;
  }
  if (status === 'timeout') {
    const timeoutRetryMs = isInitialBootstrap
      ? BOOTSTRAP_TIMEOUT_RETRY_MS
      : Math.max(MIN_TIMEOUT_RETRY_MS, AUTO_REFRESH_INTERVAL_MS);
    nextAutoRefreshAllowedAtMs = completedAtMs + timeoutRetryMs;
  }
}

// Решает, пора ли запустить тихое фоновое обновление (первичная загрузка, сброс таймера, интервал 10 с или конец ответа).
function maybeAutoRefresh(quotaView) {
  if (isDisposed || document.hidden || activeRefreshPromise) {
    return;
  }

  const nowMs = Date.now();
  const isInitialBootstrap = Boolean(quotaView.needsDualSync);
  trackPostTurnRefreshSchedule(nowMs);

  if (!canRunAutoRefreshNow(nowMs, isInitialBootstrap)) {
    return;
  }

  const dataAgeMs = quotaView.updatedAt > 0 ? nowMs - quotaView.updatedAt : Infinity;
  const minTurnGapMs = Math.min(AUTO_REFRESH_INTERVAL_MS, MAX_POST_TURN_GAP_MS);
  const isPostTurnDue =
    scheduledPostTurnRefreshAtMs > 0 &&
    nowMs >= scheduledPostTurnRefreshAtMs &&
    nowMs - lastAutoRefreshAtMs >= minTurnGapMs;

  const isScheduledRefreshDue = dataAgeMs >= AUTO_REFRESH_INTERVAL_MS || isPostTurnDue;
  const shouldRefresh = isInitialBootstrap || quotaView.hasElapsedReset || isScheduledRefreshDue;
  if (!shouldRefresh) {
    return;
  }

  if (!quotaView.hasIndicator) {
    // На главном экране нет кнопки контекста — при первичном бутстрапе проверяем часто,
    // чтобы при входе в любой чат лимиты подгрузились без заметной задержки.
    nextAutoRefreshAllowedAtMs =
      nowMs + (isInitialBootstrap ? BOOTSTRAP_NO_INDICATOR_RETRY_MS : NORMAL_NO_INDICATOR_RETRY_MS);
    return;
  }

  scheduledPostTurnRefreshAtMs = 0;
  nextAutoRefreshAllowedAtMs =
    nowMs + (isInitialBootstrap ? BOOTSTRAP_IN_FLIGHT_BACKOFF_MS : Math.max(MIN_REFRESH_BACKOFF_MS, AUTO_REFRESH_INTERVAL_MS));

  void refreshQuotaQuietly(false).then((result) => {
    if (!isDisposed) {
      applyAutoRefreshBackoff(result, isInitialBootstrap);
    }
  });
}

// ============================================================================
// 6. Рендер виджета и синхронизация с Redux
// ============================================================================

// Рендерит состояние загрузки с анимированной полосой прогресса, пока не получены полные 5h + 7d данные.
function renderLoadingStateHtml(quotaView, isRefreshing) {
  const hasWaitedLong = loadingStartedAtMs > 0 && Date.now() - loadingStartedAtMs >= WAITING_FOR_CHAT_HINT_MS;
  const isWaitingForChat = !isRefreshing && !quotaView?.hasIndicator && hasWaitedLong;
  const statusLabel = isWaitingForChat
    ? translateUiText('Лимиты · откройте чат', 'Limits · open a chat')
    : translateUiText('Загрузка лимитов…', 'Loading limits…');
  const waitingClass = isWaitingForChat ? ' is-waiting' : '';

  return (
    `<div class="ag-cr-qd-loading${waitingClass}">` +
      '<div class="ag-cr-qd-loading-head">' +
        `<span class="ag-cr-qd-loading-label">${escapeHtml(statusLabel)}</span>` +
      '</div>' +
      `<div class="ag-cr-qd-progress" role="progressbar" aria-label="${escapeHtml(statusLabel)}">` +
        '<div class="ag-cr-qd-progress-bar"></div>' +
      '</div>' +
    '</div>'
  );
}

// Рендерит одну ячейку метрики (метка окна `5ч`/`7д` или `5h`/`7d`, процент, кольцо и опциональный таймер сброса).
function renderMetricCellHtml(windowTag, bucket, shouldReserveTimerLine, locale) {
  if (!bucket) {
    return '<span class="ag-cr-qd-cell is-blank" aria-hidden="true"></span>';
  }

  const roundedPercent = Math.round(bucket.remainingPct);
  const durationText = settings.showResetTimers ? formatCompactDuration(bucket.resetSeconds, locale) : '';
  const tagMarkup = windowTag ? `<span class="ag-cr-qd-tag">${windowTag}</span>` : '';

  let timerMarkup = '';
  if (shouldReserveTimerLine) {
    const emptyClass = durationText ? '' : ' is-empty';
    const timerContent = durationText ? escapeHtml(durationText) : '&nbsp;';
    timerMarkup = `<span class="ag-cr-qd-sub${emptyClass}">${timerContent}</span>`;
  }

  return (
    `<span class="ag-cr-qd-cell ${getQuotaLevelClass(roundedPercent)}">` +
      `<span class="ag-cr-qd-top">${tagMarkup}<span class="ag-cr-qd-pct">${roundedPercent}%</span>${buildRingSvg(roundedPercent, RING_SIZE_PX, RING_STROKE_WIDTH)}</span>` +
      `${timerMarkup}` +
    '</span>'
  );
}

// Рендерит одну строку группы моделей (иконка + короткое название слева, колонки 5h/7d справа).
function renderGroupRowHtml(group, groupIndex, quotaView, shouldShow5hColumn, shouldShow7dColumn, locale) {
  const fiveHourBucket = shouldShow5hColumn ? group.b5h : null;
  const weeklyBucket = shouldShow7dColumn ? group.bWeek : null;
  const singleBucket = !fiveHourBucket && !weeklyBucket ? group.single : null;
  const isActiveGroup = Boolean(quotaView.activeGroupName && quotaView.activeGroupName === group.groupName);
  const windowLabels = locale === 'ru' ? WINDOW_LABELS_BY_LOCALE.ru : WINDOW_LABELS_BY_LOCALE.en;

  const hasVisibleTimer = Boolean(
    settings.showResetTimers &&
    (
      (fiveHourBucket && formatCompactDuration(fiveHourBucket.resetSeconds, locale)) ||
      (weeklyBucket && formatCompactDuration(weeklyBucket.resetSeconds, locale)) ||
      (singleBucket && formatCompactDuration(singleBucket.resetSeconds, locale))
    ),
  );

  let metricCellsHtml = '';
  if (shouldShow5hColumn || shouldShow7dColumn) {
    const fiveHourHtml = shouldShow5hColumn
      ? renderMetricCellHtml(windowLabels.fiveHour, fiveHourBucket, hasVisibleTimer, locale)
      : '';
    const weeklyHtml = shouldShow7dColumn
      ? renderMetricCellHtml(windowLabels.weekly, weeklyBucket, hasVisibleTimer, locale)
      : '';
    metricCellsHtml = `${fiveHourHtml}${weeklyHtml}`;
  } else if (singleBucket) {
    metricCellsHtml = renderMetricCellHtml('', singleBucket, hasVisibleTimer, locale);
  }

  const activeRowClass = isActiveGroup ? ' is-active' : '';
  return (
    `<div class="ag-cr-qd-row${activeRowClass}">` +
      `<span class="ag-cr-qd-name">${buildPoolIconSvg(group.groupName, `d${groupIndex}`)}<span>${escapeHtml(formatShortPoolLabel(group.groupName, locale))}</span></span>` +
      `<span class="ag-cr-qd-metrics">${metricCellsHtml}</span>` +
    '</div>'
  );
}

// Собирает итоговый HTML виджета: полосу загрузки или полную таблицу лимитов по группам моделей.
function renderDockHtml(quotaView, locale) {
  const groups = quotaView?.groups || [];
  const isRefreshing = Boolean(activeRefreshPromise);

  if (groups.length === 0) {
    return renderLoadingStateHtml(quotaView, isRefreshing);
  }

  const shouldShow5hColumn = Boolean(settings.show5h && groups.some((group) => Boolean(group.b5h)));
  const shouldShow7dColumn = Boolean(settings.show7d && groups.some((group) => Boolean(group.bWeek)));
  const topProgressHtml = quotaView.isFromCache && isRefreshing
    ? '<div class="ag-cr-qd-top-progress" aria-hidden="true"><span></span></div>'
    : '';

  const rowsHtml = groups
    .map((group, groupIndex) => (
      renderGroupRowHtml(group, groupIndex, quotaView, shouldShow5hColumn, shouldShow7dColumn, locale)
    ))
    .join('');

  return `${topProgressHtml}${rowsHtml}`;
}

// Подписывается на Redux store Antigravity, чтобы реагировать на обновление квот и смену аккаунта мгновенно.
function ensureReduxStoreSubscription() {
  if (isDisposed) {
    return;
  }
  const reduxStore = ctx.state.findReduxStore();
  if (!reduxStore || reduxStore === subscribedReduxStore || typeof reduxStore.subscribe !== 'function') {
    return;
  }

  if (unsubscribeReduxStore) {
    try {
      unsubscribeReduxStore();
    } catch {
      // Предыдущий store уже мог быть размонтирован при обновлении корня React.
    }
    unsubscribeReduxStore = null;
  }

  subscribedReduxStore = reduxStore;
  unsubscribeReduxStore = reduxStore.subscribe(() => {
    if (isDisposed || isStoreSyncScheduled) {
      return;
    }
    // Склеиваем серию частых обновлений Redux в один перерендер через 80 мс.
    isStoreSyncScheduled = true;
    setTimeout(() => {
      isStoreSyncScheduled = false;
      if (!isDisposed && !document.hidden) {
        syncDock(false);
      }
    }, STORE_SYNC_DEBOUNCE_MS);
  });
}

// Включает быстрый опрос (450 мс) только на время первичной подгрузки квот и отключает сразу после успеха.
function updateFastBootstrapTimer(needsDualSync) {
  if (needsDualSync && !isDisposed) {
    if (!fastBootstrapIntervalId) {
      fastBootstrapIntervalId = setInterval(() => {
        if (!isDisposed && !document.hidden) {
          syncDock(false);
        }
      }, FAST_BOOTSTRAP_INTERVAL_MS);
    }
    return;
  }

  if (fastBootstrapIntervalId) {
    clearInterval(fastBootstrapIntervalId);
    fastBootstrapIntervalId = 0;
  }
}

// Главный цикл синхронизации виджета: обновляет данные, запускает автообновление и перерисовывает DOM при изменениях.
function syncDock(isForced) {
  if (isDisposed || !dockElement) {
    return;
  }

  ensureReduxStoreSubscription();
  harvestNativeBrandIcons();

  const quotaView = readAutonomousQuotaView();
  maybeAutoRefresh(quotaView);
  updateFastBootstrapTimer(quotaView.needsDualSync);

  const locale = getActiveLocale();
  const hasWaitedLong =
    quotaView.groups.length === 0 &&
    loadingStartedAtMs > 0 &&
    Date.now() - loadingStartedAtMs >= WAITING_FOR_CHAT_HINT_MS;
  const isWaitingForChat = hasWaitedLong && !quotaView.hasIndicator;
  const nextSignature = buildRenderSignature(quotaView, isWaitingForChat, locale);

  if (isForced || nextSignature !== lastRenderSignature) {
    lastRenderSignature = nextSignature;
    dockElement.setAttribute('title', translateUiText('Обновить лимиты', 'Refresh limits'));
    dockElement.innerHTML = renderDockHtml(quotaView, locale);
  }
}

// ============================================================================
// 7. Регистрация слота, обработчики событий и жизненный цикл
// ============================================================================

ctx.slots.registerSidebarFooter({
  id: SIDEBAR_FOOTER_SLOT_ID,
  order: SIDEBAR_FOOTER_ORDER,
  mount(hostElement) {
    const dock = document.createElement('div');
    dock.className = 'ag-cr-qd-dock';
    dock.setAttribute('role', 'button');
    dock.setAttribute('tabindex', '0');
    dock.setAttribute('title', translateUiText('Обновить лимиты', 'Refresh limits'));

    dock.addEventListener('click', (event) => {
      event.stopPropagation();
      void refreshQuotaQuietly(true);
    });

    dock.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        void refreshQuotaQuietly(true);
      }
    });

    hostElement.appendChild(dock);
    dockElement = dock;
    syncDock(true);

    return () => {
      dockElement = null;
    };
  },
});

ctx.addEventListener(document, 'pointerdown', (event) => {
  if (event?.isTrusted) {
    lastPointerDownAtMs = Date.now();
  }
}, true);

ctx.addEventListener(document, 'keydown', (event) => {
  if (event?.isTrusted && isEditableElementFocused()) {
    lastTypingAtMs = Date.now();
  }
}, true);

// При открытии меню выбора модели подхватываем свежие нативные иконки Gemini и Claude из DOM хоста.
ctx.addEventListener(document, 'click', (event) => {
  if (!event.target?.closest?.(MODEL_SELECTOR_TRIGGER_SELECTOR)) {
    return;
  }
  for (const delayMs of MODEL_SELECTOR_HARVEST_DELAYS_MS) {
    ctx.setTimeout(() => {
      if (!isDisposed && harvestNativeBrandIcons(true)) {
        syncDock(true);
      }
    }, delayMs);
  }
}, true);

ctx.addEventListener(document, 'visibilitychange', () => {
  if (isDisposed || document.hidden) {
    return;
  }
  ctx.setTimeout(() => {
    if (!isDisposed) {
      syncDock(false);
    }
  }, VISIBILITY_RESYNC_DELAY_MS);
});

ctx.settings.onChange((nextSettings) => {
  settings = { ...nextSettings };
  syncDock(true);
});

// Реактивно перерисовываем метки, таймеры и подсказки при переключении языка Antigravity.
ctx.i18n?.onChange?.(() => {
  if (!isDisposed) {
    syncDock(true);
  }
});

ctx.setInterval(() => {
  if (!document.hidden) {
    syncDock(false);
  }
}, REGULAR_POLL_INTERVAL_MS);

ctx.onDispose(() => {
  isDisposed = true;
  if (fastBootstrapIntervalId) {
    clearInterval(fastBootstrapIntervalId);
    fastBootstrapIntervalId = 0;
  }
  if (unsubscribeReduxStore) {
    try {
      unsubscribeReduxStore();
    } catch {
      // Отписка при выгрузке мода не должна прерывать очистку DOM.
    }
    unsubscribeReduxStore = null;
  }
  subscribedReduxStore = null;
  document.documentElement.removeAttribute(QUIET_SYNC_HTML_ATTRIBUTE);
});

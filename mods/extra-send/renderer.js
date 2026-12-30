// ============================================================================
// Extra Send — мод расширенной отправки сообщений для Antigravity Creative
// ============================================================================
// Назначение:
//   Добавляет радиальное меню с тремя узлами вокруг кнопки отправки в чате:
//   - Вверх-влево («Через время»): отложенная отправка по таймеру или к точному времени.
//   - Вверх по центру («В чаты»): мультирассылка в выбранные чаты с единым уровнем
//     размышления, сохранёнными группами получателей и выбором режима доставки.
//   - Вверх-вправо («При лимитах»): умная отправка с учётом текущей модели чата
//     и раздельных порогов 5-часового (5h) и недельного (7d) лимитов.
//   Дополнительно объединяет очередь Extra Send с нативной очередью Antigravity (WHEN_IDLE),
//   сохраняя строгий порядок сообщений между ними.
// Входы / выходы:
//   Получает SDK-контекст `ctx` от ядра Antigravity Creative, читает состояние
//   Antigravity (DOM, Redux, TanStack Router, Connect RPC), хранит очередь
//   в `localStorage` + `ctx.storage` и управляет собственным UI-слоем.
// Ограничения:
//   Один самодостаточный файл без `import`/`export` (исполняется через
//   `new Function('ctx', code)`), 0 MCP-инструментов, 0 токенов контекста.
// ============================================================================

// ============================================================================
// 1. Константы, иконки и параметры по умолчанию
// ============================================================================

const HOME_CHAT_ID = '__home__';
const LOCAL_STORAGE_QUEUE_KEY = 'ag-cr-extra-send-queue-v1';
const LOCAL_STORAGE_GROUPS_KEY = 'ag-cr-extra-send-groups-v1';
const LOCAL_STORAGE_BROADCAST_PREFS_KEY = 'ag-cr-extra-send-broadcast-prefs-v1';

// Константы нативной очереди Antigravity (exa.cortex_pb.MessageDeliveryStrategy)
const NATIVE_DELIVERY_NEXT_INVOCATION = 1;
const NATIVE_DELIVERY_WHEN_IDLE = 2;
const NATIVE_QUEUE_SETTLE_COOLDOWN_MS = 1500;
const BROADCAST_RPC_STAGGER_MS = 75;
const MAX_BROADCAST_GROUPS = 24;
const MAX_BROADCAST_GROUP_NAME_LENGTH = 36;

// Таймауты и интервалы фонового планировщика и хранилища
const STORAGE_PERSIST_DEBOUNCE_MS = 180;
const CHAT_WATCH_INTERVAL_MS = 250;
const SCHEDULER_TICK_INTERVAL_MS = 1000;
const WORKER_HEARTBEAT_INTERVAL_MS = 2500;
const REDUX_TICK_DEBOUNCE_MS = 220;
const REDUX_WATCHER_RETRY_MS = 3000;
const VISIBILITY_RESUME_DELAY_MS = 250;
const INITIAL_QUEUE_DISPATCH_DELAY_MS = 400;
const SIDEBAR_CLICK_SYNC_FAST_MS = 60;
const SIDEBAR_CLICK_SYNC_SLOW_MS = 240;

// Параметры сканирования React Fiber и свёрнутого окна
const FIBER_SCAN_CACHE_TTL_MS = 15000;
const FIBER_SCAN_MIN_INTERVAL_MS = 1500;
const FIBER_SCAN_MAX_STEPS = 28000;
const WINDOW_MINIMIZED_SIZE_PX = 120;

// Параметры тихой сверки лимитов и разблокировки баннера квоты
const RPC_REFRESH_COOLDOWN_MS = 6000;
const RPC_REQUEST_TIMEOUT_MS = 6500;
const RPC_SEND_TIMEOUT_MS = 12000;
const FAST_BATCH_CHAIN_DELAY_MS = 150;
const QUIET_REFRESH_COOLDOWN_MS = 6500;
const QUIET_POPOVER_PENDING_CLOSE_MS = 16;
const QUIET_POPOVER_CLOSE_DELAY_MS = 95;
const QUIET_SUPPRESSION_RELEASE_MS = 90;
const QUIET_REFRESH_TIMEOUT_MS = 4500;
const BANNER_REFRESH_COOLDOWN_MS = 3500;
const MODEL_REFRESH_COOLDOWN_MS = 4500;
const BANNER_UNLOCK_MAX_POLLS = 20;
const BANNER_UNLOCK_POLL_STEP_MS = 190;
const QUOTA_BANNER_MAX_TEXT_LENGTH = 900;
const QUOTA_BANNER_MAX_ANCESTOR_DEPTH = 5;

// Параметры навигации, ввода текста и подтверждения доставки
const CHAT_NAVIGATE_STEP_MS = 125;
const ROUTER_NAVIGATE_MAX_STEPS = 32;
const ROUTER_HISTORY_MAX_STEPS = 24;
const SIDEBAR_NAVIGATE_MAX_STEPS = 25;
const FALLBACK_NAVIGATE_MAX_STEPS = 20;
const CHAT_HYDRATION_WAIT_MS = 240;
const LEXICAL_UPDATE_TIMEOUT_MS = 120;
const LEXICAL_CLEAR_SETTLE_MS = 30;
const LEXICAL_COMMAND_DELAY_MS = 25;
const LEXICAL_DELETE_SETTLE_MS = 40;
const EDITOR_FOCUS_DELAY_MS = 30;
const EDITOR_PASTE_POLL_MS = 50;
const SEND_BUTTON_MAX_POLLS = 24;
const SEND_BUTTON_POLL_STEP_MS = 50;
const DELIVERY_CONFIRM_MAX_POLLS = 18;
const DELIVERY_CONFIRM_POLL_STEP_MS = 100;
const PROGRAMMATIC_SEND_GUARD_MS = 120;
const DRAFT_RESTORE_DELAY_MS = 140;
const MAX_DELIVERY_RETRIES = 20;
const QUOTA_UNLOCK_RETRY_DELAY_MS = 4000;
const POST_BANNER_RETRY_DELAY_MS = 5000;
const CHAT_CHANGED_RETRY_DELAY_MS = 2000;

// Паузы защиты от вмешательства во время набора текста пользователем
const USER_TYPING_POLL_GUARD_MS = 1800;
const USER_TYPING_DISPATCH_GUARD_MS = 2200;
const USER_IDLE_AUTOSWITCH_GUARD_MS = 6000;
const QUOTA_POLL_RETRY_DELAY_MS = 4000;
const QUOTA_POLL_MIN_NEXT_MS = 5500;
const QUOTA_POLL_FALLBACK_INTERVAL_MS = 15000;
const QUOTA_ACTION_FRESH_MAX_AGE_MS = 25000;
const MIN_ENQUEUE_TARGET_OFFSET_MS = 4000;
const MIN_RELATIVE_DELAY_MS = 5000;
const DEFAULT_DELAY_MINUTES = 15;
const MAX_RELATIVE_HOURS = 168;
const MAX_RELATIVE_MINUTES = 1440;
const MAX_RELATIVE_SECONDS = 59;

// Параметры жеста удержания, радиального меню, поповера и тостов
const MIN_HOLD_DURATION_MS = 180;
const MAX_HOLD_DURATION_MS = 1200;
const DEFAULT_HOLD_DURATION_MS = 380;
const HOLD_RING_REVEAL_DELAY_MS = 85;
const HOLD_RING_PROGRESS_OFFSET_MS = 60;
const HOLD_RING_MIN_SPAN_MS = 120;
const HOLD_MOVE_CANCEL_RADIUS_PX = 16;
const SUPPRESS_CLICK_AFTER_HOLD_MS = 950;
const SUPPRESS_CLICK_AFTER_RELEASE_MS = 500;
const RADIAL_CLOSE_ANIMATION_MS = 170;
const RADIAL_LABEL_VERTICAL_OFFSET_PX = 31;
const WIDE_ANCHOR_THRESHOLD_PX = 120;
const WIDE_ANCHOR_INSET_PX = 22;
const MENU_DEFAULT_WIDTH_PX = 304;
const MENU_DEFAULT_HEIGHT_PX = 220;
const MENU_VIEWPORT_PADDING_PX = 12;
const MENU_CLOSE_ANIMATION_MS = 150;
const TOAST_DEFAULT_DURATION_MS = 3200;
const TOAST_HIDE_ANIMATION_MS = 180;
const CHAT_TITLE_MAX_LENGTH = 48;
const TOAST_PREVIEW_MAX_LENGTH = 60;
const DESKTOP_NOTICE_MAX_LENGTH = 140;

// Ограничения сериализации и отображения вложений (медиа, контекст, комментарии)
const MAX_SERIALIZED_THUMBNAIL_BYTES = 180 * 1024;
const MAX_SERIALIZED_INLINE_MEDIA_BYTES = 1536 * 1024;
const MAX_QUEUE_INLINE_THUMBNAILS = 4;
const MAX_QUEUE_ATTACHMENT_CHIPS = 6;
const COMPOSER_RESTORE_SETTLE_MS = 70;

// Регулярные выражения для распознавания баннера исчерпания квоты (EN и живой RU UI Antigravity)
const QUOTA_BANNER_TEXT_RE =
  /baseline\s+model\s+quota|quota\s+(?:reached|exhausted|will\s+refresh)|(?:5-?hour|weekly)\s+(?:usage\s+)?limit\s+reached|enable\s+ai\s+credit\s+overages|квот[аыу]\s+(?:для\s+(?:этой\s+)?модели|вашего\s+тарифа)[\s\S]{0,120}(?:исчерпан|обновит)|достиг(?:нут|ли)\s+(?:5-?часов\p{L}*|еженедельн\p{L}*|недельн\p{L}*)\s+лимит|лимит[\s\S]{0,80}(?:исчерпан|достигнут|обновит)|дополнительн\p{L}*\s+ии-?бонус|ресурсы\s+исчерпан/iu;
const REFRESH_BUTTON_LABEL_RE = /^(?:refresh|retry|reload|обновить|повторить|повторить\s+попытку)$/iu;
const CHAT_ROUTE_PATH_RE = /\/c\/([0-9a-f-]{8,})/i;
const STRICT_CHAT_PATH_RE = /^\/c\/[0-9a-f-]{8,}/i;

// Векторные иконки интерфейса мода
const ICON_CLOCK = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="7.2"/><path d="M10 6v4.1l2.7 1.7"/></svg>';
const ICON_BROADCAST = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M16.5 4.2L8.8 11.9"/><path d="M16.5 4.2l-4.5 12.2-2.6-5.2-5.2-2.6 12.3-4.4z"/><path d="M4.2 14.8a2.2 2.2 0 0 1 2.2-2.2"/><path d="M2.6 16.4a4.4 4.4 0 0 1 4.4-4.4"/></svg>';
const ICON_BOLT = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M11.3 2.4L4.7 11.2h4.9l-1 6.4 6.7-8.8h-4.9l.9-6.4z"/></svg>';
const ICON_BOLT_SOLID = '<svg viewBox="0 0 20 20" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M11.6 1.8a.65.65 0 0 0-1.14-.26L4.1 10.25a.65.65 0 0 0 .52 1.03h4.55l-.95 6.86a.65.65 0 0 0 1.16.48l6.52-8.82a.65.65 0 0 0-.52-1.03h-4.58l.8-6.97z"/></svg>';
const ICON_CLOSE = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
const ICON_PLAY = '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M4.2 3.1a.7.7 0 0 1 1.05-.6l7.5 4.9a.7.7 0 0 1 0 1.2l-7.5 4.9a.7.7 0 0 1-1.05-.6V3.1z"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><rect x="3.5" y="3" width="3.2" height="10" rx="1"/><rect x="9.3" y="3" width="3.2" height="10" rx="1"/></svg>';
const ICON_EDIT = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11.3 2.5a1.5 1.5 0 0 1 2.2 2.2L5.6 12.6 2.5 13.5l.9-3.1 7.9-7.9z"/></svg>';
const ICON_UP = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 10L8 6.5 11.5 10"/></svg>';
const ICON_DOWN = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 6L8 9.5 11.5 6"/></svg>';
const ICON_PLUS = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>';
const ICON_REFRESH = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8a5.5 5.5 0 1 1-1.45-3.73"/><path d="M13.5 2.5v2.7h-2.7"/></svg>';
const ICON_CHEVRON_DOWN = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6.2L8 10.2 12 6.2"/></svg>';
const ICON_IMAGE = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.8" width="12" height="10.4" rx="2"/><circle cx="5.6" cy="6.2" r="1.1"/><path d="M14 10.6l-3.2-3.2-4.6 4.6"/></svg>';
const ICON_FILE = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.2H4.6a1.4 1.4 0 0 0-1.4 1.4v8.8a1.4 1.4 0 0 0 1.4 1.4h6.8a1.4 1.4 0 0 0 1.4-1.4V5.5L9.5 2.2z"/><path d="M9.5 2.2v3.3h3.3"/></svg>';
const ICON_COMMENT = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3.2h10a1.2 1.2 0 0 1 1.2 1.2v6.2a1.2 1.2 0 0 1-1.2 1.2H6.4L3.2 14v-2.2H3a1.2 1.2 0 0 1-1.2-1.2V4.4A1.2 1.2 0 0 1 3 3.2z"/></svg>';
const ICON_CONTEXT = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5.4 4.4L2.2 8l3.2 3.6M10.6 4.4L13.8 8l-3.2 3.6"/></svg>';
const ICON_MENTION = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="2.5"/><path d="M10.5 8v1.1a1.7 1.7 0 0 0 3.3 0V8a5.8 5.8 0 1 0-2.1 4.5"/></svg>';
const ICON_SEARCH = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="7" cy="7" r="4.6"/><path d="M10.6 10.6L13.8 13.8"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3.2 8.4l3.1 3.1 6.5-6.8"/></svg>';
const ICON_FOLDER = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4.2a1.4 1.4 0 0 1 1.4-1.4h3l1.3 1.5h4.9A1.4 1.4 0 0 1 14 5.7v6.1a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 11.8V4.2z"/></svg>';
const ICON_PIN = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9.8 2.4l3.8 3.8-2.4 2.4-.5 2.5-3.9-3.9 2.5-.5 2.4-2.4z"/><path d="M6.8 9.2L3 13"/></svg>';
const ICON_ZOOM = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="7" cy="7" r="4.4"/><path d="M10.4 10.4L13.6 13.6M7 5.2v3.6M5.2 7h3.6"/></svg>';
const ICON_LEFT = '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3.5L5.5 8 10 12.5"/></svg>';
const ICON_RIGHT = '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5L10.5 8 6 12.5"/></svg>';

// ============================================================================
// 2. Состояние модуля
// ============================================================================

const escapeHtml = ctx.dom.escapeHtml;
let settings = ctx.settings.all();
let isDisposed = false;

// Активный язык интерфейса Antigravity ('ru' | 'en') из официального SDK ядра ctx.i18n.
function readActiveLocale() {
  const rawLocale = ctx.i18n?.getLocale?.() || ctx.state?.getLocale?.() || 'ru';
  return rawLocale === 'en' ? 'en' : 'ru';
}

let activeLocale = readActiveLocale();

// Возвращает локализованную строку на активном языке Antigravity через ctx.i18n.t.
function tr(ruText, enText, params) {
  if (typeof ctx.i18n?.t === 'function') {
    return params ? ctx.i18n.t({ ru: ruText, en: enText }, params) : ctx.i18n.t(ruText, enText);
  }
  let template = activeLocale === 'en' ? enText : ruText;
  if (params && typeof params === 'object') {
    for (const [paramKey, paramValue] of Object.entries(params)) {
      template = template.replace(new RegExp(`\\{${paramKey}\\}`, 'g'), String(paramValue ?? ''));
    }
  }
  return template;
}

// Форматирует короткую метку окна квоты ('5ч'/'7д' для RU, '5h'/'7d' для EN).
function formatWindowTag(windowKind, locale = activeLocale) {
  if (windowKind === 'weekly') {
    return locale === 'en' ? '7d' : '7д';
  }
  return locale === 'en' ? '5h' : '5ч';
}

// Состояние очереди сообщений и доставки
let queueItems = [];
const liveMediaByItemId = new Map();
let isQueuePaused = false;
let isQueueBarExpanded = true;
let editingItemId = '';
let lastSentByChat = {};
let lastPoolSendAt = {};
let isDispatching = false;
let isProgrammaticSend = false;
let lastUserInputAt = 0;
let lastTypingAt = 0;
let saveQueueTimerId = 0;

// Состояние тихой синхронизации лимитов с сервером
let quietRefreshPromise = null;
let lastQuietRefreshAt = 0;
let lastRpcRefreshAt = 0;
let lastBannerRefreshClickAt = 0;
let nextQuotaPollAt = 0;
let quietStyleHandle = null;
let lastRpcQuotaSnapshot = null;
let lastModelRefreshAt = 0;

// Кэш внутренних React-контекстов Antigravity (Router, RPC, модели, траектории, настройки очереди)
let cachedRouter = null;
let cachedRpcClient = null;
let cachedModelContext = null;
let cachedTrajectoriesContext = null;
let cachedPrefStore = null;
let cachedInputComponentConfig = null;
let lastFiberScanAt = 0;
const lastNativeQueueNonEmptyAt = {};

// Сохранённые группы получателей и состояние модального окна мультирассылки
let broadcastGroups = [];
let lastBroadcastPrefs = { chatIds: [], modelFamily: 'keep', plannerFamily: '', effort: 'keep', deliveryMode: 'now' };
let broadcastModalElement = null;
let isBroadcastModalOpen = false;
let broadcastDraftText = '';
let wasBroadcastDraftFromComposer = false;
let broadcastCapturedSnapshot = null;
let broadcastLiveMedia = [];
let broadcastReviewComments = null;
let broadcastAttachedContext = null;
let broadcastLexicalStateJson = null;
let broadcastOriginalText = '';
let broadcastSelectedIds = new Set();
let broadcastExpandedProjects = new Set();
let broadcastSearchQuery = '';
let broadcastModelFamily = 'keep';
let broadcastPlannerFamily = '';
let broadcastEffort = 'keep';
let broadcastOpenDropdown = '';
let broadcastDeliveryMode = 'now';
let broadcastTimerTab = 'relative';
let broadcastRelativeHours = 0;
let broadcastRelativeMinutes = Math.max(1, Number(settings.defaultDelayMinutes) || DEFAULT_DELAY_MINUTES);
let broadcastRelativeSeconds = 0;
let broadcastClockValue = '';
let broadcastClearComposer = true;
let isCreatingBroadcastGroup = false;
let broadcastNewGroupName = '';
let isBroadcastSending = false;

// Состояние просмотрщика изображений (Lightbox) для превью вложений
let lightboxElement = null;
let lightboxImages = [];
let lightboxIndex = 0;
const lightboxObjectUrls = [];

// Фоновый Web Worker heartbeat и подписка на Redux-обновления квоты
let backgroundWorker = null;
let backgroundWorkerUrl = '';
let unsubscribeReduxWatcher = null;
let reduxTickTimerId = 0;
let lastObservedQuotaTimestamp = 0;
let lastObservedChatId = '';

// Состояние жеста удержания кнопки отправки и радиального меню
let activeHoldGesture = null;
let suppressNextSendClickUntil = 0;
let radialMenuElement = null;
let isRadialMenuOpen = false;
let radialMenuLayout = null;
let radialHoveredNode = '';
let radialAnchorButton = null;
let radialDraftText = '';
let wasRadialDraftFromComposer = false;
let radialCapturedSnapshot = null;

// Состояние компактного поповера таймера или ввода текста при пустом поле
let popoverElement = null;
let isPopoverOpen = false;
let popoverAnchorButton = null;
let popoverMode = 'timer';
let popoverDraftText = '';
let wasPopoverDraftFromComposer = false;
let popoverCapturedSnapshot = null;
let popoverTimerTab = 'relative';
let popoverRelativeHours = 0;
let popoverRelativeMinutes = Math.max(1, Number(settings.defaultDelayMinutes) || DEFAULT_DELAY_MINUTES);
let popoverRelativeSeconds = 0;
let popoverClockValue = '';

// DOM-ссылки панели очереди, активной кнопки «При лимитах» и всплывающего тоста
let queueBarElement = null;
let lastQueueBarSignature = '';
let quotaSendButtonElement = null;
let quotaSendHostElement = null;
let quotaSendTargetButton = null;
let lastQuotaSendSignature = '';
let toastElement = null;
let toastHideTimerId = 0;

// ============================================================================
// 3. Чистое ядро расчётов и вспомогательные функции (без DOM)
// ============================================================================

/**
 * Создаёт изолированное чистое ядро логики Extra Send без зависимостей от DOM.
 * Функция верхнего уровня сохраняет точное имя `createExtraSendCore`, потому что
 * автотесты `scripts/test-creative.mjs` извлекают её и прогоняют в Node VM.
 */
function createExtraSendCore() {
  const MS_PER_SECOND = 1000;
  const MS_PER_MINUTE = 60 * MS_PER_SECOND;
  const MS_PER_HOUR = 60 * MS_PER_MINUTE;
  const MS_PER_DAY = 24 * MS_PER_HOUR;
  const SECONDS_PER_HOUR = 3600;
  const SECONDS_PER_DAY = 86400;
  const MS_TIMESTAMP_THRESHOLD = 1e12;
  const FIVE_HOUR_WINDOW_MAX_SEC = 6.5 * SECONDS_PER_HOUR;
  const WEEKLY_WINDOW_MIN_SEC = 12 * SECONDS_PER_HOUR;

  const DEFAULT_THRESHOLD_5H_PCT = 15;
  const DEFAULT_THRESHOLD_7D_PCT = 3;
  const MIN_THRESHOLD_PCT = 1;
  const MAX_THRESHOLD_PCT = 100;
  const QUOTA_ZERO_EPSILON_PCT = 0.5;
  const QUOTA_FULL_RESET_THRESHOLD_PCT = 95;

  const MAX_QUICK_PRESETS = 8;
  const MIN_PRESET_DELAY_MS = 5000;
  const MAX_PRESET_DELAY_MS = 7 * MS_PER_DAY;
  const CLOCK_FUTURE_BUFFER_MS = 4000;

  const RADIAL_ANCHOR_RADIUS_PX = 17;
  const RADIAL_NODE_RADIUS_PX = 23;
  const RADIAL_SIDE_OFFSET_X_PX = 84;
  const RADIAL_SIDE_OFFSET_Y_PX = 52;
  const RADIAL_CENTER_OFFSET_Y_PX = 90;
  const RADIAL_EDGE_MARGIN_PX = 64;
  const RADIAL_MAX_EDGE_SHIFT_PX = 54;
  const RADIAL_HIT_RADIUS_PX = 38;
  const RADIAL_DRAG_MIN_DISTANCE_PX = 30;
  const RADIAL_DRAG_UPWARD_THRESHOLD_PX = 16;

  const EFFORT_RANK_MAP = { low: 1, medium: 2, high: 3, xhigh: 4 };
  const EFFORT_LABELS_RU = {
    keep: 'Как в чате',
    low: 'Низкий',
    medium: 'Средний',
    high: 'Высокий',
    xhigh: 'Сверхвысокий',
  };
  const EFFORT_LABELS_EN = {
    keep: 'Keep',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'Extra High',
  };

  const DEFAULT_POLL_NORMAL_SEC = 60;
  const DEFAULT_POLL_NEAR_SEC = 15;
  const MIN_POLL_NORMAL_SEC = 15;
  const MIN_POLL_NEAR_SEC = 10;
  const FRESH_CACHE_BUFFER_MS = 30000;
  const MIN_FRESH_CACHE_AGE_MS = 90000;
  const NEAR_RESET_WINDOW_MS = 5 * MS_PER_MINUTE;
  const POST_SEND_VERIFY_MAX_POLL_MS = 6000;
  const RECENT_MISSED_GRACE_MS = MS_PER_MINUTE;
  const RECENT_MISSED_LIMIT_MS = 10 * MS_PER_MINUTE;
  const DEFAULT_QUEUE_GAP_SEC = 3;
  const RETRY_BACKOFF_SCHEDULE_MS = [4000, 8000, 15000, 30000, 60000];

  const DEFAULT_PRESETS_RU = [
    { label: '5м', ms: 5 * MS_PER_MINUTE },
    { label: '15м', ms: 15 * MS_PER_MINUTE },
    { label: '30м', ms: 30 * MS_PER_MINUTE },
    { label: '1ч', ms: MS_PER_HOUR },
    { label: '2ч', ms: 2 * MS_PER_HOUR },
  ];
  const DEFAULT_PRESETS_EN = [
    { label: '5m', ms: 5 * MS_PER_MINUTE },
    { label: '15m', ms: 15 * MS_PER_MINUTE },
    { label: '30m', ms: 30 * MS_PER_MINUTE },
    { label: '1h', ms: MS_PER_HOUR },
    { label: '2h', ms: 2 * MS_PER_HOUR },
  ];

  // Возвращает локализованную метку окна квоты ('5ч'/'7д' для RU и '5h'/'7d' для EN).
  function formatCoreWindowTag(windowKind, locale = 'ru') {
    if (windowKind === 'weekly') {
      return locale === 'en' ? '7d' : '7д';
    }
    return locale === 'en' ? '5h' : '5ч';
  }

  // Преобразует время сброса из protobuf (BigInt, { seconds }, ISO-строка, мс) в секунды Unix.
  function parseTimestampSec(rawValue) {
    if (rawValue == null) {
      return 0;
    }
    if (typeof rawValue === 'bigint') {
      const numeric = Number(rawValue);
      if (!Number.isFinite(numeric)) {
        return 0;
      }
      if (numeric > MS_TIMESTAMP_THRESHOLD) {
        return Math.floor(numeric / MS_PER_SECOND);
      }
      return Math.floor(numeric);
    }
    if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
      if (rawValue > MS_TIMESTAMP_THRESHOLD) {
        return Math.floor(rawValue / MS_PER_SECOND);
      }
      return Math.floor(rawValue);
    }
    if (typeof rawValue === 'string') {
      const trimmed = rawValue.trim();
      if (!trimmed) {
        return 0;
      }
      if (/^\d+$/.test(trimmed)) {
        const numeric = Number(trimmed);
        if (numeric > MS_TIMESTAMP_THRESHOLD) {
          return Math.floor(numeric / MS_PER_SECOND);
        }
        return Math.floor(numeric);
      }
      const parsedMs = Date.parse(trimmed);
      return Number.isFinite(parsedMs) ? Math.floor(parsedMs / MS_PER_SECOND) : 0;
    }
    if (typeof rawValue === 'object' && rawValue.seconds != null) {
      const seconds = Number(rawValue.seconds);
      return Number.isFinite(seconds) ? Math.floor(seconds) : 0;
    }
    return 0;
  }

  // Ограничивает процент лимита в безопасном диапазоне [0, 100].
  function clampPercent(value) {
    return Math.max(0, Math.min(100, value));
  }

  // Извлекает остаток лимита (0..100%) из бакета квоты с учётом protobuf oneof и legacy-полей.
  function readBucketPct(bucket) {
    if (!bucket || typeof bucket !== 'object') {
      return null;
    }
    if (bucket.remaining && typeof bucket.remaining === 'object') {
      const remainingCase = String(bucket.remaining.case || '');
      const remainingValue = Number(bucket.remaining.value);
      if (Number.isFinite(remainingValue)) {
        if (/fraction/i.test(remainingCase)) {
          return clampPercent(remainingValue * 100);
        }
        if (/percent|pct/i.test(remainingCase)) {
          return clampPercent(remainingValue);
        }
        if (remainingValue >= 0 && remainingValue <= 1) {
          return clampPercent(remainingValue * 100);
        }
        if (remainingValue > 1 && remainingValue <= 100) {
          return clampPercent(remainingValue);
        }
      }
    }
    if (typeof bucket.remainingFraction === 'number' && Number.isFinite(bucket.remainingFraction)) {
      return clampPercent(bucket.remainingFraction * 100);
    }
    if (typeof bucket.remainingPercentage === 'number' && Number.isFinite(bucket.remainingPercentage)) {
      return clampPercent(bucket.remainingPercentage);
    }
    if (typeof bucket.remainingPct === 'number' && Number.isFinite(bucket.remainingPct)) {
      return clampPercent(bucket.remainingPct);
    }
    if (typeof bucket.usedFraction === 'number' && Number.isFinite(bucket.usedFraction)) {
      return clampPercent((1 - bucket.usedFraction) * 100);
    }
    return null;
  }

  // Определяет окно бакета ('5h' или 'weekly') по имени (EN/RU) или по расстоянию до resetTime.
  function classifyBucketWindow(bucket, resetSeconds, nowSeconds) {
    const rawDescriptor = String(
      bucket?.window || bucket?.bucketId || bucket?.id || bucket?.displayName || bucket?.name || ''
    ).toLowerCase();
    if (/5[\s-]*h|5[\s-]*hour|five|short|session|5[\s-]*ч|5[\s-]*часов|сесси/iu.test(rawDescriptor)) {
      return '5h';
    }
    if (/week|7[\s-]*d|7[\s-]*day|monthly|7[\s-]*д|7[\s-]*дн|недел|еженед|месяц/iu.test(rawDescriptor)) {
      return 'weekly';
    }
    if (resetSeconds > nowSeconds) {
      const secondsUntilReset = resetSeconds - nowSeconds;
      if (secondsUntilReset <= FIVE_HOUR_WINDOW_MAX_SEC) {
        return '5h';
      }
      if (secondsUntilReset >= WEEKLY_WINDOW_MIN_SEC) {
        return 'weekly';
      }
    }
    return '';
  }

  // Сопоставляет имя модели или группы квот с пулом ('gemini' или 'claude').
  function resolvePoolFromName(modelOrGroupName) {
    const normalizedName = String(modelOrGroupName || '');
    if (/claude|gpt|openai|anthropic|3p|opus|sonnet|haiku/i.test(normalizedName)) {
      return 'claude';
    }
    if (/gemini|neon|carbon|hydrogen|helium|flash/i.test(normalizedName) && !/argon/i.test(normalizedName)) {
      return 'gemini';
    }
    return '';
  }

  // Возвращает человекочитаемое название пула квот для интерфейса.
  function formatPoolDisplayName(pool) {
    return pool === 'claude' ? 'Claude · GPT' : 'Gemini';
  }

  // Возвращает независимые пороги для 5-часового (t5h) и недельного (t7d) окон.
  function resolveQuotaThresholds(modSettings = {}) {
    const rawFiveHour = modSettings?.quotaThreshold5hPct ?? modSettings?.quotaSendThresholdPct;
    const rawWeekly = modSettings?.quotaThreshold7dPct;
    const parsedFiveHour = Number(rawFiveHour);
    const parsedWeekly = Number(rawWeekly);
    const fiveHourThreshold = Number.isFinite(parsedFiveHour)
      ? Math.max(MIN_THRESHOLD_PCT, Math.min(MAX_THRESHOLD_PCT, Math.round(parsedFiveHour)))
      : DEFAULT_THRESHOLD_5H_PCT;
    const weeklyThreshold = Number.isFinite(parsedWeekly)
      ? Math.max(MIN_THRESHOLD_PCT, Math.min(MAX_THRESHOLD_PCT, Math.round(parsedWeekly)))
      : DEFAULT_THRESHOLD_7D_PCT;
    return { t5h: fiveHourThreshold, t7d: weeklyThreshold };
  }

  // Разбирает строку быстрых пресетов из настроек (EN/RU, с поддержкой запятой) в массив кнопок.
  function parsePresetString(rawPresets, locale = 'ru') {
    const isEnglish = locale === 'en';
    const defaultList = isEnglish ? DEFAULT_PRESETS_EN : DEFAULT_PRESETS_RU;
    const trimmed = String(rawPresets || '').trim();
    if (!trimmed) {
      return defaultList.slice();
    }
    // Не разрываем десятичную запятую внутри числа (например «1,5 мин»), но делим списки вида «5m,15m» и «5m, 15m».
    const tokens = trimmed.split(/;+|(?<!\d),|,(?!\d)/).map((token) => token.trim()).filter(Boolean);
    const parsedPresets = [];
    const seenDurations = new Set();

    for (let tokenIndex = 0; tokenIndex < tokens.length && parsedPresets.length < MAX_QUICK_PRESETS; tokenIndex += 1) {
      const match = tokens[tokenIndex].match(
        /^(\d+(?:[.,]\d+)?)\s*(s|sec|secs|second|seconds|с|сек|секунд\p{L}*|m|min|mins|minute|minutes|м|мин|минут\p{L}*|h|hr|hrs|hour|hours|ч|час\p{L}*|d|day|days|д|дн\p{L}*)?\.?$/iu
      );
      if (!match) {
        continue;
      }
      const amount = parseFloat(match[1].replace(',', '.'));
      if (!Number.isFinite(amount) || amount <= 0) {
        continue;
      }
      const unitToken = (match[2] || 'm').toLowerCase();
      let multiplierMs = MS_PER_MINUTE;
      let suffix = isEnglish ? 'm' : 'м';
      if (/^(?:s|sec|secs|second|seconds|с|сек|секунд\p{L}*)$/iu.test(unitToken)) {
        multiplierMs = MS_PER_SECOND;
        suffix = isEnglish ? 's' : 'с';
      } else if (/^(?:h|hr|hrs|hour|hours|ч|час\p{L}*)$/iu.test(unitToken)) {
        multiplierMs = MS_PER_HOUR;
        suffix = isEnglish ? 'h' : 'ч';
      } else if (/^(?:d|day|days|д|дн\p{L}*)$/iu.test(unitToken)) {
        multiplierMs = MS_PER_DAY;
        suffix = isEnglish ? 'd' : 'д';
      }

      const durationMs = Math.round(amount * multiplierMs);
      if (durationMs < MIN_PRESET_DELAY_MS || durationMs > MAX_PRESET_DELAY_MS) {
        continue;
      }
      if (seenDurations.has(durationMs)) {
        continue;
      }
      seenDurations.add(durationMs);
      const formattedAmount = Number.isInteger(amount) ? String(amount) : String(Number(amount.toFixed(1)));
      parsedPresets.push({ label: `${formattedAmount}${suffix}`, ms: durationMs });
    }

    return parsedPresets.length > 0 ? parsedPresets : defaultList.slice();
  }

  // Переводит строку 'ЧЧ:ММ' в ближайший будущий timestamp (сегодня или завтра).
  function parseClockTimeToTargetMs(clockString, nowMs = Date.now()) {
    const match = String(clockString || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!match) {
      return 0;
    }
    const hours = parseInt(match[1], 10);
    const minutes = parseInt(match[2], 10);
    const isValidTime =
      Number.isInteger(hours) &&
      Number.isInteger(minutes) &&
      hours >= 0 &&
      hours <= 23 &&
      minutes >= 0 &&
      minutes <= 59;
    if (!isValidTime) {
      return 0;
    }

    const targetDate = new Date(nowMs);
    targetDate.setHours(hours, minutes, 0, 0);
    if (targetDate.getTime() <= nowMs + CLOCK_FUTURE_BUFFER_MS) {
      targetDate.setDate(targetDate.getDate() + 1);
    }
    return targetDate.getTime();
  }

  // Форматирует оставшееся время в компактную строку ('15м'/'1ч 20м' для RU или '15m'/'1h 20m' для EN).
  function formatCountdown(durationMs, locale = 'ru') {
    const isEnglish = locale === 'en';
    const remainingSeconds = Math.max(0, Math.ceil(Number(durationMs || 0) / MS_PER_SECOND));
    if (remainingSeconds <= 0) {
      return isEnglish ? 'now' : 'сейчас';
    }
    const secUnit = isEnglish ? 's' : 'с';
    const minUnit = isEnglish ? 'm' : 'м';
    const hourUnit = isEnglish ? 'h' : 'ч';
    const dayUnit = isEnglish ? 'd' : 'д';

    if (remainingSeconds < 60) {
      return `${remainingSeconds}${secUnit}`;
    }
    const days = Math.floor(remainingSeconds / SECONDS_PER_DAY);
    const hours = Math.floor((remainingSeconds % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
    const minutes = Math.floor((remainingSeconds % SECONDS_PER_HOUR) / 60);
    const seconds = remainingSeconds % 60;
    if (days > 0) {
      return hours > 0 ? `${days}${dayUnit} ${hours}${hourUnit}` : `${days}${dayUnit}`;
    }
    if (hours > 0) {
      return minutes > 0 ? `${hours}${hourUnit} ${minutes}${minUnit}` : `${hours}${hourUnit}`;
    }
    if (seconds > 0 && minutes < 10) {
      return `${minutes}${minUnit} ${seconds}${secUnit}`;
    }
    return `${minutes}${minUnit}`;
  }

  // Форматирует целевой timestamp для пользователя ('14:30', 'завтра 08:15' / 'tomorrow 08:15' или дата).
  function formatClockLabel(timestampMs, nowMs = Date.now(), locale = 'ru') {
    const isEnglish = locale === 'en';
    const targetMs = Number(timestampMs || 0);
    if (!Number.isFinite(targetMs) || targetMs <= 0) {
      return '';
    }
    const targetDate = new Date(targetMs);
    const nowDate = new Date(nowMs);
    const hoursText = String(targetDate.getHours()).padStart(2, '0');
    const minutesText = String(targetDate.getMinutes()).padStart(2, '0');
    const isSameDay =
      targetDate.getFullYear() === nowDate.getFullYear() &&
      targetDate.getMonth() === nowDate.getMonth() &&
      targetDate.getDate() === nowDate.getDate();
    if (isSameDay) {
      return `${hoursText}:${minutesText}`;
    }

    const tomorrowDate = new Date(nowMs);
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const isTomorrow =
      targetDate.getFullYear() === tomorrowDate.getFullYear() &&
      targetDate.getMonth() === tomorrowDate.getMonth() &&
      targetDate.getDate() === tomorrowDate.getDate();
    if (isTomorrow) {
      return isEnglish
        ? `tomorrow ${hoursText}:${minutesText}`
        : `завтра ${hoursText}:${minutesText}`;
    }

    const dayText = String(targetDate.getDate()).padStart(2, '0');
    const monthText = String(targetDate.getMonth() + 1).padStart(2, '0');
    return isEnglish
      ? `${monthText}/${dayText} ${hoursText}:${minutesText}`
      : `${dayText}.${monthText} ${hoursText}:${minutesText}`;
  }

  // Строит геометрию узла-спутника и укороченной SVG-линии от якорного кольца до круга.
  function buildRadialNodeGeometry(centerX, centerY, nodeX, nodeY) {
    const deltaX = nodeX - centerX;
    const deltaY = nodeY - centerY;
    const distance = Math.hypot(deltaX, deltaY) || 1;
    const unitX = deltaX / distance;
    const unitY = deltaY / distance;
    const startX = centerX + unitX * RADIAL_ANCHOR_RADIUS_PX;
    const startY = centerY + unitY * RADIAL_ANCHOR_RADIUS_PX;
    const endX = nodeX - unitX * RADIAL_NODE_RADIUS_PX;
    const endY = nodeY - unitY * RADIAL_NODE_RADIUS_PX;
    return {
      x: Math.round(nodeX),
      y: Math.round(nodeY),
      fromX: Math.round(centerX - nodeX),
      fromY: Math.round(centerY - nodeY),
      line: {
        x1: Number(startX.toFixed(1)),
        y1: Number(startY.toFixed(1)),
        x2: Number(endX.toFixed(1)),
        y2: Number(endY.toFixed(1)),
        len: Math.max(4, Math.ceil(Math.hypot(endX - startX, endY - startY))),
      },
    };
  }

  // Рассчитывает координаты трёх спутников веера (вверх-влево, строго вверх, вверх-вправо) и линий SVG.
  function computeRadialLayout(centerX, centerY, viewportWidth = 1920, viewportHeight = 1080) {
    let leftOffsetX = -RADIAL_SIDE_OFFSET_X_PX;
    let leftOffsetY = -RADIAL_SIDE_OFFSET_Y_PX;
    let centerOffsetX = 0;
    const centerOffsetY = -RADIAL_CENTER_OFFSET_Y_PX;
    let rightOffsetX = RADIAL_SIDE_OFFSET_X_PX;
    let rightOffsetY = -RADIAL_SIDE_OFFSET_Y_PX;

    // Сдвигаем веер внутрь окна, если кнопка отправки находится близко к правому или левому краю.
    if (centerX + rightOffsetX + RADIAL_EDGE_MARGIN_PX > viewportWidth) {
      const shiftPx = Math.min(
        RADIAL_MAX_EDGE_SHIFT_PX,
        (centerX + rightOffsetX + RADIAL_EDGE_MARGIN_PX) - viewportWidth
      );
      rightOffsetX -= shiftPx;
      centerOffsetX -= Math.round(shiftPx * 0.45);
      leftOffsetX -= Math.round(shiftPx * 0.45);
      rightOffsetY -= Math.round(shiftPx * 0.2);
    }
    if (centerX + leftOffsetX - RADIAL_EDGE_MARGIN_PX < 0) {
      const shiftPx = Math.min(
        RADIAL_MAX_EDGE_SHIFT_PX,
        RADIAL_EDGE_MARGIN_PX - (centerX + leftOffsetX)
      );
      leftOffsetX += shiftPx;
      centerOffsetX += Math.round(shiftPx * 0.45);
      rightOffsetX += Math.round(shiftPx * 0.45);
      leftOffsetY -= Math.round(shiftPx * 0.2);
    }

    const clampCoordinateY = (coordY) => Math.max(66, Math.min(viewportHeight - 30, coordY));
    const clampCoordinateX = (coordX) => Math.max(36, Math.min(viewportWidth - 36, coordX));

    const timerNode = buildRadialNodeGeometry(
      centerX,
      centerY,
      clampCoordinateX(centerX + leftOffsetX),
      clampCoordinateY(centerY + leftOffsetY)
    );
    const broadcastNode = buildRadialNodeGeometry(
      centerX,
      centerY,
      clampCoordinateX(centerX + centerOffsetX),
      clampCoordinateY(centerY + centerOffsetY)
    );
    const quotaNode = buildRadialNodeGeometry(
      centerX,
      centerY,
      clampCoordinateX(centerX + rightOffsetX),
      clampCoordinateY(centerY + rightOffsetY)
    );

    return {
      cx: Math.round(centerX),
      cy: Math.round(centerY),
      anchorR: RADIAL_ANCHOR_RADIUS_PX,
      nodeR: RADIAL_NODE_RADIUS_PX,
      timer: timerNode,
      broadcast: broadcastNode,
      quota: quotaNode,
    };
  }

  // Определяет, на какой узел радиального меню ('timer' | 'broadcast' | 'quota' | '') указывает курсор.
  function hitTestRadialPointer(pointerX, pointerY, layout) {
    if (!layout) {
      return '';
    }
    const candidates = [
      { key: 'timer', dist: Math.hypot(pointerX - layout.timer.x, pointerY - layout.timer.y) },
      { key: 'quota', dist: Math.hypot(pointerX - layout.quota.x, pointerY - layout.quota.y) },
    ];
    if (layout.broadcast) {
      candidates.push({
        key: 'broadcast',
        dist: Math.hypot(pointerX - layout.broadcast.x, pointerY - layout.broadcast.y),
      });
    }
    candidates.sort((first, second) => first.dist - second.dist);
    if (candidates[0].dist <= RADIAL_HIT_RADIUS_PX) {
      return candidates[0].key;
    }

    // Дополнительно поддерживаем жест «удержал и потянул вверх-влево / вверх / вверх-вправо».
    const distanceFromAnchor = Math.hypot(pointerX - layout.cx, pointerY - layout.cy);
    if (distanceFromAnchor >= RADIAL_DRAG_MIN_DISTANCE_PX && pointerY < layout.cy - RADIAL_DRAG_UPWARD_THRESHOLD_PX) {
      return candidates[0].key;
    }
    return '';
  }

  // Находит самый свежий успешный ответ getModelQuota среди RTK Query кэшей Redux.
  function findLatestModelQuotaGroups(queries) {
    if (!queries || typeof queries !== 'object') {
      return { groups: null, updatedAt: 0 };
    }
    let latestGroups = null;
    let latestTimestamp = -1;
    for (const [queryKey, queryEntry] of Object.entries(queries)) {
      if (!queryEntry || typeof queryEntry !== 'object') {
        continue;
      }
      const isQuotaEndpoint = queryEntry.endpointName
        ? queryEntry.endpointName === 'getModelQuota'
        : (queryKey === 'all' || queryKey.startsWith('getModelQuota('));
      if (!isQuotaEndpoint || queryEntry.status === 'rejected' || queryEntry.status === 'uninitialized') {
        continue;
      }
      const groups = queryEntry.data?.response?.groups || queryEntry.data?.groups;
      if (!Array.isArray(groups) || groups.length === 0) {
        continue;
      }
      const fulfilledAt = Number(queryEntry.fulfilledTimeStamp || 0);
      if (fulfilledAt > latestTimestamp) {
        latestGroups = groups;
        latestTimestamp = fulfilledAt;
      }
    }
    return {
      groups: latestGroups,
      updatedAt: latestTimestamp > 0 ? latestTimestamp : 0,
    };
  }

  // Преобразует список групп из getModelQuota в словарь пулов с раздельными окнами 5h и 7d.
  function parseModelQuotaGroupsToPools(groups, nowSeconds) {
    const pools = {};
    for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
      const group = groups[groupIndex];
      const groupName = String(group.displayName || group.name || 'Models');
      const poolKey = resolvePoolFromName(groupName) || 'other';
      const rawBuckets = Array.isArray(group.buckets) ? group.buckets : [];

      const normalizedBuckets = [];
      for (let bucketIndex = 0; bucketIndex < rawBuckets.length; bucketIndex += 1) {
        const rawBucket = rawBuckets[bucketIndex];
        const remainingPct = readBucketPct(rawBucket);
        if (remainingPct === null || rawBucket.disabled) {
          continue;
        }
        const resetSource = rawBucket.resetTime !== undefined ? rawBucket.resetTime : rawBucket.resetSeconds;
        const resetSeconds = parseTimestampSec(resetSource);
        const windowKind = classifyBucketWindow(rawBucket, resetSeconds, nowSeconds);
        normalizedBuckets.push({ window: windowKind, remainingPct, resetSeconds });
      }

      const fiveHourBucket = normalizedBuckets.find((bucket) => bucket.window === '5h') || null;
      const weeklyBucket = normalizedBuckets.find(
        (bucket) => bucket.window === 'weekly' && bucket !== fiveHourBucket
      ) || null;
      const singleBucket = !fiveHourBucket && !weeklyBucket ? (normalizedBuckets[0] || null) : null;
      if (fiveHourBucket || weeklyBucket || singleBucket) {
        pools[poolKey] = {
          pool: poolKey,
          groupName,
          b5h: fiveHourBucket,
          b7d: weeklyBucket,
          single: singleBucket,
        };
      }
    }
    return pools;
  }

  // Строит словарь пулов квот по массиву clientModelConfigs (из Redux fallback или прямого RPC).
  function buildPoolsFromClientModelConfigs(modelConfigs, nowSeconds) {
    const pools = {};
    if (!Array.isArray(modelConfigs) || modelConfigs.length === 0) {
      return pools;
    }
    const worstBucketByPool = {};
    for (let configIndex = 0; configIndex < modelConfigs.length; configIndex += 1) {
      const modelConfig = modelConfigs[configIndex];
      if (!modelConfig || modelConfig.disabled || typeof modelConfig.quotaInfo?.remainingFraction !== 'number') {
        continue;
      }
      const modelLabel = String(modelConfig.label || modelConfig.modelId || '');
      const poolKey = resolvePoolFromName(modelLabel);
      if (!poolKey) {
        continue;
      }
      const remainingPct = clampPercent(modelConfig.quotaInfo.remainingFraction * 100);
      const resetSeconds = parseTimestampSec(modelConfig.quotaInfo.resetTime);
      const previousWorst = worstBucketByPool[poolKey];
      if (!previousWorst || remainingPct < previousWorst.remainingPct) {
        worstBucketByPool[poolKey] = { remainingPct, resetSeconds };
      }
    }

    for (const [poolKey, entry] of Object.entries(worstBucketByPool)) {
      const windowKind = classifyBucketWindow({}, entry.resetSeconds, nowSeconds);
      const normalizedBucket = {
        window: windowKind || '5h',
        remainingPct: entry.remainingPct,
        resetSeconds: entry.resetSeconds,
      };
      pools[poolKey] = {
        pool: poolKey,
        groupName: formatPoolDisplayName(poolKey),
        b5h: windowKind === 'weekly' ? null : normalizedBucket,
        b7d: windowKind === 'weekly' ? normalizedBucket : null,
        single: null,
      };
    }
    return pools;
  }

  // Парсит снимок лимитов из Redux: сначала полноценный modelQuotaApi, затем fallback из userStatus.
  function parseQuotaSnapshotFromRedux(reduxState, nowMs = Date.now()) {
    const nowSeconds = nowMs / MS_PER_SECOND;
    const { groups, updatedAt } = findLatestModelQuotaGroups(reduxState?.modelQuotaApi?.queries);
    if (groups) {
      const pools = parseModelQuotaGroupsToPools(groups, nowSeconds);
      if (Object.keys(pools).length > 0) {
        return { updatedAt, isFallback: false, pools };
      }
    }

    const userStatus = reduxState?.userStatus?.userStatus || reduxState?.userStatus || null;
    const modelConfigs = userStatus?.cascadeModelConfigData?.clientModelConfigs;
    const fallbackPools = buildPoolsFromClientModelConfigs(modelConfigs, nowSeconds);
    const hasFallbackPools = Object.keys(fallbackPools).length > 0;
    return {
      updatedAt: 0,
      isFallback: hasFallbackPools,
      pools: fallbackPools,
    };
  }

  // Парсит свежий серверный ответ прямого RPC `getUserStatus({ forceRefresh: true })`.
  function parseQuotaSnapshotFromRpcUserStatus(userStatusResponse, fetchedAtMs = Date.now()) {
    const userStatus = userStatusResponse?.userStatus || userStatusResponse || null;
    const modelConfigs = userStatus?.cascadeModelConfigData?.clientModelConfigs;
    const pools = buildPoolsFromClientModelConfigs(modelConfigs, fetchedAtMs / MS_PER_SECOND);
    if (Object.keys(pools).length === 0) {
      return { updatedAt: 0, isFallback: true, source: 'rpc-user-status', pools };
    }
    return {
      updatedAt: Number(fetchedAtMs || Date.now()),
      isFallback: false,
      source: 'rpc-user-status',
      pools,
    };
  }

  // Склеивает окна 5h/7d одного пула из Redux и свежего RPC, не теряя известную недельную блокировку.
  function mergeSinglePoolBuckets(poolKey, reduxPool, rpcPool) {
    let fiveHourBucket = rpcPool.b5h || null;
    let weeklyBucket = rpcPool.b7d || null;

    if (!weeklyBucket && reduxPool?.b7d) {
      const isWeeklyZeroReset =
        Boolean(rpcPool.b5h) &&
        rpcPool.b5h.remainingPct >= QUOTA_FULL_RESET_THRESHOLD_PCT &&
        reduxPool.b7d.remainingPct <= QUOTA_ZERO_EPSILON_PCT;
      if (!isWeeklyZeroReset) {
        weeklyBucket = reduxPool.b7d;
      }
    }
    if (!fiveHourBucket && reduxPool?.b5h) {
      const isFiveHourZeroReset =
        Boolean(rpcPool.b7d) &&
        rpcPool.b7d.remainingPct >= QUOTA_FULL_RESET_THRESHOLD_PCT &&
        reduxPool.b5h.remainingPct <= QUOTA_ZERO_EPSILON_PCT;
      if (!isFiveHourZeroReset) {
        fiveHourBucket = reduxPool.b5h;
      }
    }

    return {
      pool: poolKey,
      groupName: rpcPool.groupName || reduxPool?.groupName || formatPoolDisplayName(poolKey),
      b5h: fiveHourBucket,
      b7d: weeklyBucket,
      single: !fiveHourBucket && !weeklyBucket ? (rpcPool.single || reduxPool?.single || null) : null,
    };
  }

  // Объединяет полный снимок Redux (5h + 7d) и более свежий headless RPC-снимок без потери 7d-ограничений.
  function mergeQuotaSnapshots(reduxSnapshot, rpcSnapshot) {
    const hasValidRedux = Boolean(
      reduxSnapshot &&
      !reduxSnapshot.isFallback &&
      reduxSnapshot.updatedAt > 0 &&
      Object.keys(reduxSnapshot.pools || {}).length > 0
    );
    const hasValidRpc = Boolean(
      rpcSnapshot &&
      !rpcSnapshot.isFallback &&
      rpcSnapshot.updatedAt > 0 &&
      Object.keys(rpcSnapshot.pools || {}).length > 0
    );
    if (hasValidRedux && (!hasValidRpc || reduxSnapshot.updatedAt >= rpcSnapshot.updatedAt)) {
      return reduxSnapshot;
    }
    if (!hasValidRpc) {
      return reduxSnapshot || { updatedAt: 0, isFallback: true, pools: {} };
    }

    const mergedPools = {};
    const allPoolKeys = new Set([
      ...Object.keys(reduxSnapshot?.pools || {}),
      ...Object.keys(rpcSnapshot.pools || {}),
    ]);
    for (const poolKey of allPoolKeys) {
      const rpcPool = rpcSnapshot.pools?.[poolKey] || null;
      const reduxPool = reduxSnapshot?.pools?.[poolKey] || null;
      if (!rpcPool) {
        if (reduxPool) {
          mergedPools[poolKey] = reduxPool;
        }
        continue;
      }
      mergedPools[poolKey] = mergeSinglePoolBuckets(poolKey, reduxPool, rpcPool);
    }

    return {
      updatedAt: rpcSnapshot.updatedAt,
      isFallback: false,
      source: 'rpc-user-status',
      pools: mergedPools,
    };
  }

  // Возвращает экспоненциальную задержку перед повторной попыткой доставки (4с -> 8с -> 15с -> 30с -> 60с).
  function computeRetryBackoffMs(retryCount) {
    const normalizedCount = Math.max(0, Number(retryCount) || 0);
    const scheduleIndex = Math.min(normalizedCount, RETRY_BACKOFF_SCHEDULE_MS.length - 1);
    return RETRY_BACKOFF_SCHEDULE_MS[scheduleIndex];
  }

  // Находит конфиг модели из clientModelConfigs по числовому/строковому идентификатору выбора модели.
  function findModelConfigBySelection(modelConfigs, selectedModelValue) {
    if (!Array.isArray(modelConfigs) || selectedModelValue === undefined || selectedModelValue === null) {
      return null;
    }
    return modelConfigs.find((modelConfig) => {
      if (!modelConfig) {
        return false;
      }
      const candidateValue =
        modelConfig.modelOrAlias?.choice?.value ??
        modelConfig.modelOrAlias?.value ??
        modelConfig.model;
      return candidateValue === selectedModelValue || String(candidateValue) === String(selectedModelValue);
    }) || null;
  }

  // Автоматически определяет пул квот ('gemini' | 'claude') для текущей модели указанного чата.
  function resolveChatModelPool(reduxState, cascadeId, domModelLabel = '') {
    const userStatus = reduxState?.userStatus?.userStatus || reduxState?.userStatus || null;
    const modelConfigs = userStatus?.cascadeModelConfigData?.clientModelConfigs;
    const conversationId = cascadeId && cascadeId !== '__home__' ? String(cascadeId) : '';
    const selectedModel =
      (conversationId ? reduxState?.modelSelection?.byConversation?.[conversationId]?.model : undefined) ??
      reduxState?.modelSelection?.default?.model;

    const matchedConfig = findModelConfigBySelection(modelConfigs, selectedModel);
    if (matchedConfig) {
      const resolvedPool = resolvePoolFromName(matchedConfig.label || matchedConfig.modelId || '');
      if (resolvedPool) {
        return resolvedPool;
      }
    }

    const syncedLabel = conversationId
      ? reduxState?.modelSelection?.trajectorySync?.[conversationId]?.synced?.label
      : '';
    if (syncedLabel) {
      const resolvedPool = resolvePoolFromName(syncedLabel);
      if (resolvedPool) {
        return resolvedPool;
      }
    }

    if (domModelLabel) {
      const resolvedPool = resolvePoolFromName(domModelLabel);
      if (resolvedPool) {
        return resolvedPool;
      }
    }
    return 'gemini';
  }

  // Собирает стандартизированный объект результата проверки порогов 5h и 7d.
  function createThresholdResult(fields) {
    return {
      hasData: fields.hasData,
      ok: fields.ok,
      blockedWindow: fields.blockedWindow,
      blockedPct: fields.blockedPct,
      blockedThreshold: fields.blockedThreshold,
      resetSeconds: fields.resetSeconds,
      b5h: fields.b5h,
      b7d: fields.b7d,
      pct5h: fields.pct5h,
      pct7d: fields.pct7d,
      t5h: fields.t5h,
      t7d: fields.t7d,
    };
  }

  // Проверяет остатки 5h и 7d пула по независимым порогам; недельный блок имеет приоритет над 5h.
  function evaluatePoolThresholds(quotaSnapshot, pool, modSettings = {}) {
    const poolKey = pool === 'claude' ? 'claude' : 'gemini';
    const poolData = quotaSnapshot?.pools?.[poolKey] || null;
    const { t5h: fiveHourThreshold, t7d: weeklyThreshold } = resolveQuotaThresholds(modSettings);

    if (!poolData) {
      return createThresholdResult({
        hasData: false,
        ok: false,
        blockedWindow: '5h',
        blockedPct: 0,
        blockedThreshold: fiveHourThreshold,
        resetSeconds: 0,
        b5h: null,
        b7d: null,
        pct5h: null,
        pct7d: null,
        t5h: fiveHourThreshold,
        t7d: weeklyThreshold,
      });
    }

    const fiveHourBucket = poolData.b5h || poolData.single || null;
    const weeklyBucket = poolData.b7d || null;
    const fiveHourPct = fiveHourBucket ? Number(fiveHourBucket.remainingPct) : null;
    const weeklyPct = weeklyBucket ? Number(weeklyBucket.remainingPct) : null;
    const sharedFields = {
      hasData: true,
      b5h: fiveHourBucket,
      b7d: weeklyBucket,
      pct5h: fiveHourPct,
      pct7d: weeklyPct,
      t5h: fiveHourThreshold,
      t7d: weeklyThreshold,
    };

    if (weeklyPct !== null && weeklyPct < weeklyThreshold) {
      return createThresholdResult({
        ...sharedFields,
        ok: false,
        blockedWindow: 'weekly',
        blockedPct: weeklyPct,
        blockedThreshold: weeklyThreshold,
        resetSeconds: Number(weeklyBucket?.resetSeconds || 0),
      });
    }
    if (fiveHourPct !== null && fiveHourPct < fiveHourThreshold) {
      return createThresholdResult({
        ...sharedFields,
        ok: false,
        blockedWindow: '5h',
        blockedPct: fiveHourPct,
        blockedThreshold: fiveHourThreshold,
        resetSeconds: Number(fiveHourBucket?.resetSeconds || 0),
      });
    }

    let summaryPct = 100;
    if (fiveHourPct !== null) {
      summaryPct = fiveHourPct;
    } else if (weeklyPct !== null) {
      summaryPct = weeklyPct;
    }
    const primaryBucket = fiveHourBucket || weeklyBucket;
    return createThresholdResult({
      ...sharedFields,
      ok: true,
      blockedWindow: '',
      blockedPct: summaryPct,
      blockedThreshold: fiveHourPct !== null ? fiveHourThreshold : weeklyThreshold,
      resetSeconds: Number(primaryBucket?.resetSeconds || 0),
    });
  }

  // Решает, можно ли отправить сообщение сразу при нажатии узла «При лимитах» или нужно поставить в очередь.
  function shouldSendImmediatelyByQuota(quotaSnapshot, pool, modSettings = {}, flags = {}) {
    const {
      userStatusBlocked = false,
      hasBanner = false,
      hasNoQuotaOrCredits = false,
      hasExistingChatQuotaQueue = false,
    } = flags;
    const thresholdCheck = evaluatePoolThresholds(quotaSnapshot, pool, modSettings);

    if (userStatusBlocked || hasBanner || hasNoQuotaOrCredits || hasExistingChatQuotaQueue) {
      const blockReason = (userStatusBlocked || hasBanner || hasNoQuotaOrCredits) ? 'composer-locked' : 'queue-ahead';
      return {
        ...thresholdCheck,
        immediate: false,
        reason: blockReason,
      };
    }
    if (!thresholdCheck.hasData) {
      return {
        ...thresholdCheck,
        immediate: false,
        reason: 'no-quota-data',
      };
    }

    let decisionReason = 'above-threshold';
    if (!thresholdCheck.ok) {
      decisionReason = thresholdCheck.blockedWindow === 'weekly'
        ? 'below-7d-threshold'
        : 'below-5h-threshold';
    }
    return {
      ...thresholdCheck,
      immediate: thresholdCheck.ok,
      reason: decisionReason,
    };
  }

  // Решает, нужно ли заменить серую неактивную кнопку отправки на яркую кнопку ⚡ («отправить при лимитах»).
  function shouldShowQuotaSendButton({
    enabled = true,
    hasSendButton = false,
    isSendButtonDisabled = false,
    isSignedIn = true,
    isConvoLoading = false,
    isCreatingEnvironment = false,
    hasQuotaOrCredits = true,
    hasBanner = false,
    userStatusBlocked = false,
    quotaSnapshot = null,
    pool = 'gemini',
  } = {}) {
    if (!enabled || !hasSendButton || !isSendButtonDisabled) {
      return false;
    }
    if (!isSignedIn || isConvoLoading || isCreatingEnvironment) {
      return false;
    }
    if (!hasQuotaOrCredits || hasBanner || userStatusBlocked) {
      return true;
    }
    const poolInfo = quotaSnapshot?.pools?.[pool];
    if (!poolInfo) {
      return false;
    }
    const fiveHourPct = poolInfo.fiveHour ? poolInfo.fiveHour.pct : null;
    const weeklyPct = poolInfo.weekly ? poolInfo.weekly.pct : null;
    if (fiveHourPct !== null && fiveHourPct <= QUOTA_ZERO_EPSILON_PCT) {
      return true;
    }
    if (weeklyPct !== null && weeklyPct <= QUOTA_ZERO_EPSILON_PCT) {
      return true;
    }
    return false;
  }

  // Создаёт компактную сериализуемую копию бакета квоты для хранения baseline в очереди.
  function cloneBucket(bucket) {
    if (!bucket) {
      return null;
    }
    return {
      remainingPct: Number(bucket.remainingPct),
      resetSeconds: Number(bucket.resetSeconds || 0),
    };
  }

  // Сохраняет исходное состояние лимитов на момент постановки сообщения в очередь.
  function buildQuotaBaseline(quotaSnapshot, pool, modSettings = {}) {
    const poolKey = pool === 'claude' ? 'claude' : 'gemini';
    const thresholdCheck = evaluatePoolThresholds(quotaSnapshot, poolKey, modSettings);
    return {
      pool: poolKey,
      hasRealBaseline: thresholdCheck.hasData,
      blockedWindow: thresholdCheck.blockedWindow || '5h',
      b5h: cloneBucket(thresholdCheck.b5h),
      b7d: cloneBucket(thresholdCheck.b7d),
      baselineUpdatedAt: Number(quotaSnapshot?.updatedAt || 0),
    };
  }

  // Проверяет кэш userStatus (именно он управляет баннером квоты и блокировкой кнопки отправки).
  function getUserStatusModelQuota(reduxState, cascadeId, pool) {
    const userStatus = reduxState?.userStatus?.userStatus || reduxState?.userStatus || null;
    const modelConfigs = userStatus?.cascadeModelConfigData?.clientModelConfigs;
    if (!Array.isArray(modelConfigs) || modelConfigs.length === 0) {
      return { found: false, remainingPct: 100, resetSeconds: 0, blocked: false };
    }

    const conversationId = cascadeId && cascadeId !== '__home__' ? String(cascadeId) : '';
    const selectedModel =
      (conversationId ? reduxState?.modelSelection?.byConversation?.[conversationId]?.model : undefined) ??
      reduxState?.modelSelection?.default?.model;

    let matchedConfig = findModelConfigBySelection(modelConfigs, selectedModel);
    if (matchedConfig && matchedConfig.disabled) {
      matchedConfig = null;
    }

    if (!matchedConfig && pool) {
      const poolKey = pool === 'claude' ? 'claude' : 'gemini';
      const poolConfigs = modelConfigs.filter((modelConfig) => {
        if (!modelConfig || modelConfig.disabled) {
          return false;
        }
        if (typeof modelConfig.quotaInfo?.remainingFraction !== 'number') {
          return false;
        }
        return resolvePoolFromName(modelConfig.label || modelConfig.modelId) === poolKey;
      });
      if (poolConfigs.length > 0) {
        matchedConfig = poolConfigs.reduce((lowest, candidate) => (
          candidate.quotaInfo.remainingFraction < lowest.quotaInfo.remainingFraction ? candidate : lowest
        ), poolConfigs[0]);
      }
    }

    if (!matchedConfig || typeof matchedConfig.quotaInfo?.remainingFraction !== 'number') {
      return { found: false, remainingPct: 100, resetSeconds: 0, blocked: false };
    }
    const remainingPct = clampPercent(matchedConfig.quotaInfo.remainingFraction * 100);
    const resetSeconds = parseTimestampSec(matchedConfig.quotaInfo.resetTime);
    return {
      found: true,
      label: String(matchedConfig.label || ''),
      remainingPct,
      resetSeconds,
      blocked: remainingPct <= QUOTA_ZERO_EPSILON_PCT,
    };
  }

  // Строгая проверка доставки: подтверждает только очищение поля ввода (и его вложений) или старт генерации ответа.
  function isDeliveryConfirmed({
    wasBusyBefore = false,
    isBusyAfter = false,
    afterText = '',
    afterAttachmentCount = 0,
  } = {}) {
    // Никогда не считаем изменённый/задвоенный текст или оставшиеся вложения успешной отправкой.
    const isComposerEmptyAfter =
      String(afterText || '').trim().length === 0 &&
      Number(afterAttachmentCount || 0) <= 0;
    if (isComposerEmptyAfter) {
      return true;
    }
    if (!wasBusyBefore && Boolean(isBusyAfter)) {
      return true;
    }
    return false;
  }

  // Извлекает короткое имя файла из пути или file:/// URI без зависимости от внешних API.
  function extractFileBaseName(rawPathOrUri) {
    const cleaned = String(rawPathOrUri || '').trim().split(/[?#]/)[0];
    if (!cleaned) {
      return '';
    }
    const normalized = cleaned.replace(/\\/g, '/').replace(/\/+$/, '');
    const parts = normalized.split('/');
    const lastSegment = parts[parts.length - 1] || '';
    return lastSegment.replace(/%20/g, ' ').replace(/%3A/gi, ':');
  }

  // Определяет визуальную категорию медиа-вложения по MIME-типу и имени файла.
  function classifyMediaAttachmentKind(mimeType, fileName = '') {
    const lowerMime = String(mimeType || '').toLowerCase();
    const lowerName = String(fileName || '').toLowerCase();
    if (lowerMime.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif|heic)$/i.test(lowerName)) {
      return 'image';
    }
    if (lowerMime.startsWith('video/') || /\.(mp4|webm|mov|avi|mkv|m4v)$/i.test(lowerName)) {
      return 'video';
    }
    if (lowerMime.startsWith('audio/') || /\.(wav|mp3|m4a|aac|ogg|flac|opus|weba)$/i.test(lowerName)) {
      return 'audio';
    }
    return 'file';
  }

  // Рекурсивно собирает пользовательские упоминания (@файл, @[Quote]) из JSON-дерева Lexical.
  function extractLexicalMentionsFromNode(node, collected, locale = 'ru') {
    if (!node || typeof node !== 'object') {
      return;
    }
    const isEnglish = locale === 'en';
    const isMentionNode = node.type === 'contextScopeItemMention' || node.type === 'beautifulMention';
    if (isMentionNode) {
      const isAutoContext = String(node.data?.autoContext ?? '') === 'true';
      if (!isAutoContext) {
        const rawValue = String(node.value || '').trim();
        const isQuote = rawValue === '[Quote]' || Boolean(node.data?.quote);
        const candidateLabel =
          node.data?.mentionText ||
          node.data?.displayName ||
          node.data?.label ||
          node.data?.name ||
          node.data?.fileName ||
          extractFileBaseName(node.data?.uri || node.data?.absoluteUri || node.data?.path) ||
          (rawValue && rawValue !== 'contextScopeItemMention' ? rawValue : '');
        const quoteFallback = isEnglish ? 'Quote' : 'Цитата';
        const contextFallback = isEnglish ? 'Context' : 'Контекст';
        const cleanLabel = isQuote
          ? quoteFallback
          : String(candidateLabel || contextFallback).trim();
        collected.push({ label: cleanLabel, isQuote });
      }
      return;
    }
    if (Array.isArray(node.children)) {
      for (let i = 0; i < node.children.length; i += 1) {
        extractLexicalMentionsFromNode(node.children[i], collected, locale);
      }
    }
  }

  // Подсчитывает число ревью-комментариев (файлы, артефакты, диффы) и собирает подписи источников.
  function countReviewCommentsInBundle(reviewComments) {
    const sources = [];
    let count = 0;
    if (!reviewComments || typeof reviewComments !== 'object') {
      return { count: 0, sources };
    }

    if (reviewComments.files && typeof reviewComments.files === 'object') {
      const fileEntries = Object.entries(reviewComments.files);
      for (let i = 0; i < fileEntries.length; i += 1) {
        const [fileUri, commentsList] = fileEntries[i];
        if (!Array.isArray(commentsList) || commentsList.length === 0) {
          continue;
        }
        count += commentsList.length;
        const label = commentsList[0]?.pageTitle || extractFileBaseName(commentsList[0]?.sourceUri || fileUri);
        if (label) {
          sources.push(label);
        }
      }
    }

    if (Array.isArray(reviewComments.artifacts)) {
      for (let i = 0; i < reviewComments.artifacts.length; i += 1) {
        const artifactEntry = reviewComments.artifacts[i];
        const commentsList = artifactEntry?.comments;
        if (!Array.isArray(commentsList) || commentsList.length === 0) {
          continue;
        }
        count += commentsList.length;
        const label = commentsList[0]?.pageTitle || extractFileBaseName(artifactEntry.artifactSourceUri);
        if (label) {
          sources.push(label);
        }
      }
    }

    if (reviewComments.diffs && typeof reviewComments.diffs === 'object') {
      const diffEntries = Object.entries(reviewComments.diffs);
      for (let i = 0; i < diffEntries.length; i += 1) {
        const [fileUri, diffBucket] = diffEntries[i];
        const commentsList = diffBucket?.comments;
        if (!Array.isArray(commentsList) || commentsList.length === 0) {
          continue;
        }
        count += commentsList.length;
        const label = extractFileBaseName(fileUri);
        if (label) {
          sources.push(label);
        }
      }
    }

    return { count, sources };
  }

  // Подсчитывает прикреплённые блоки контекста (attachedContext) и собирает их подписи.
  function countAttachedContextEntries(attachedContext, locale = 'ru') {
    const contexts = [];
    let count = 0;
    const entriesMap = attachedContext?.entries;
    if (!entriesMap || typeof entriesMap !== 'object') {
      return { count: 0, contexts };
    }
    const fallbackLabel = locale === 'en' ? 'Context' : 'Контекст';
    const entries = Object.entries(entriesMap);
    for (let i = 0; i < entries.length; i += 1) {
      const [sourceKey, entryValue] = entries[i];
      const blocks = Array.isArray(entryValue?.blocks) ? entryValue.blocks : [];
      if (blocks.length === 0) {
        continue;
      }
      count += blocks.length;
      contexts.push({
        label: String(entryValue.label || sourceKey || fallbackLabel).trim(),
        count: blocks.length,
      });
    }
    return { count, contexts };
  }

  // Группирует список медиа-вложений на изображения и прочие файлы с подсчётом видео/аудио.
  function collectMediaAttachmentGroups(mediaList, locale = 'ru') {
    const images = [];
    const files = [];
    let videoCount = 0;
    let audioCount = 0;
    if (!Array.isArray(mediaList)) {
      return { images, files, videoCount, audioCount };
    }
    const fallbackName = locale === 'en' ? 'Attachment' : 'Вложение';
    for (let i = 0; i < mediaList.length; i += 1) {
      const mediaItem = mediaList[i];
      if (!mediaItem || typeof mediaItem !== 'object') {
        continue;
      }
      const name = String(
        mediaItem.displayName ||
        mediaItem.description ||
        extractFileBaseName(mediaItem.uri || mediaItem.sourceUri) ||
        fallbackName
      ).trim();
      const kind = classifyMediaAttachmentKind(mediaItem.mimeType, name);
      if (kind === 'image') {
        images.push({
          name,
          mimeType: String(mediaItem.mimeType || 'image/png'),
          previewDataUrl: typeof mediaItem.previewDataUrl === 'string' ? mediaItem.previewDataUrl : '',
        });
        continue;
      }
      if (kind === 'video') {
        videoCount += 1;
      } else if (kind === 'audio') {
        audioCount += 1;
      }
      files.push({
        name,
        kind,
        mimeType: String(mediaItem.mimeType || ''),
      });
    }
    return { images, files, videoCount, audioCount };
  }

  // Формирует краткую человекочитаемую подпись вложений на активном языке.
  function buildAttachmentsShortLabel(counts, locale = 'ru') {
    const isEnglish = locale === 'en';
    const shortParts = [];
    if (counts.imageCount > 0) {
      if (isEnglish) {
        shortParts.push(counts.imageCount === 1 ? '1 photo' : `${counts.imageCount} photos`);
      } else {
        shortParts.push(`${counts.imageCount} фото`);
      }
    }
    if (counts.fileCount > 0) {
      if (isEnglish) {
        shortParts.push(counts.fileCount === 1 ? '1 file' : `${counts.fileCount} files`);
      } else {
        shortParts.push(counts.fileCount === 1 ? '1 файл' : `${counts.fileCount} файла`);
      }
    }
    if (counts.commentCount > 0) {
      if (isEnglish) {
        shortParts.push(counts.commentCount === 1 ? '1 comment' : `${counts.commentCount} comments`);
      } else {
        shortParts.push(`${counts.commentCount} комм.`);
      }
    }
    if (counts.contextCount > 0) {
      shortParts.push(isEnglish ? `${counts.contextCount} ctx` : `${counts.contextCount} конт.`);
    }
    if (counts.quoteCount > 0) {
      if (isEnglish) {
        shortParts.push(counts.quoteCount === 1 ? 'quote' : `${counts.quoteCount} quotes`);
      } else {
        shortParts.push(counts.quoteCount === 1 ? 'цитата' : `${counts.quoteCount} цит.`);
      }
    }
    if (counts.mentionCount > 0) {
      shortParts.push(`@${counts.mentionCount}`);
    }
    return shortParts.join(' · ');
  }

  // Формирует единую сводку всех вложений сообщения для UI очереди, поповера и валидации.
  function summarizeComposerAttachments(attachments, locale = 'ru') {
    const mediaGroups = collectMediaAttachmentGroups(attachments?.media, locale);
    const mentions = [];
    if (attachments?.lexicalStateJson?.root) {
      extractLexicalMentionsFromNode(attachments.lexicalStateJson.root, mentions, locale);
    }

    let quoteCount = 0;
    let mentionCount = 0;
    for (let i = 0; i < mentions.length; i += 1) {
      if (mentions[i].isQuote) {
        quoteCount += 1;
      } else {
        mentionCount += 1;
      }
    }

    const contextInfo = countAttachedContextEntries(attachments?.attachedContext, locale);
    const commentInfo = countReviewCommentsInBundle(attachments?.reviewComments);
    const imageCount = mediaGroups.images.length;
    const fileCount = mediaGroups.files.length;
    const mediaCount = imageCount + fileCount;
    const totalCount = mediaCount + mentions.length + contextInfo.count + commentInfo.count;

    return {
      imageCount,
      videoCount: mediaGroups.videoCount,
      audioCount: mediaGroups.audioCount,
      fileCount,
      mediaCount,
      mentionCount,
      quoteCount,
      contextCount: contextInfo.count,
      commentCount: commentInfo.count,
      totalCount,
      images: mediaGroups.images,
      files: mediaGroups.files,
      mentions,
      contexts: contextInfo.contexts,
      commentSources: commentInfo.sources,
      shortLabel: buildAttachmentsShortLabel({
        imageCount,
        fileCount,
        commentCount: commentInfo.count,
        contextCount: contextInfo.count,
        quoteCount,
        mentionCount,
      }, locale),
    };
  }

  // Проверяет, содержит ли сообщение текст или хотя бы одно вложение (фото, файл, комментарий, контекст).
  function hasQueueablePayload(text, attachments) {
    if (String(text || '').trim().length > 0) {
      return true;
    }
    return summarizeComposerAttachments(attachments).totalCount > 0;
  }

  // Решает, можно ли доставить сообщение напрямую через RPC sendUserCascadeMessage без переключения чата и UI-вставки.
  function canDeliverViaDirectRpc(item) {
    if (!item || typeof item !== 'object') {
      return false;
    }
    const cascadeId = String(item.cascadeId || '');
    if (!cascadeId || cascadeId === '__home__') {
      return false;
    }
    const attachments = item.attachments;
    if (attachments) {
      // Богатые Lexical-узлы (@файлы, цитаты), ревью-комментарии и attachedContext требуют нативного UI-композера.
      if (attachments.lexicalStateJson || attachments.reviewComments || attachments.attachedContext) {
        return false;
      }
    }
    return hasQueueablePayload(item.text, attachments);
  }

  // Определяет, вызвана ли ошибка прямого RPC нехваткой квоты или лимитами модели на сервере (EN/RU).
  function isQuotaRpcErrorMessage(rawError) {
    const message = String(rawError?.message || rawError || '').toLowerCase();
    if (!message) {
      return false;
    }
    return /resource_exhausted|quota|rate.?limit|too many requests|(?:^|[^\p{L}\p{N}])429(?=$|[^\p{L}\p{N}])|limit reached|overage|credit|квот|лимит|исчерпан|ии-?бонус|превышен/iu.test(message);
  }

  // Возвращает числовой ID выбранной модели для конкретного чата из Redux modelSelection.
  function resolveModelValueForChat(reduxState, cascadeId) {
    const selection = reduxState?.modelSelection;
    if (!selection || typeof selection !== 'object') {
      return 0;
    }
    const chatModel = cascadeId ? Number(selection.byConversation?.[cascadeId]?.model || 0) : 0;
    if (Number.isFinite(chatModel) && chatModel > 0) {
      return chatModel;
    }
    const defaultModel = Number(selection.default?.model || 0);
    return Number.isFinite(defaultModel) && defaultModel > 0 ? defaultModel : 0;
  }

  // Облегчает копию очереди для localStorage (убирает тяжёлые байты, если квота localStorage переполнена).
  function stripHeavyMediaForLocalStorage(items) {
    if (!Array.isArray(items)) {
      return [];
    }
    return items.map((item) => {
      if (!item?.attachments?.media || !Array.isArray(item.attachments.media)) {
        return item;
      }
      const lightMedia = item.attachments.media.map((mediaItem) => ({
        ...mediaItem,
        payloadBase64: '',
        thumbnailBase64: '',
        previewDataUrl: '',
      }));
      return {
        ...item,
        attachments: {
          ...item.attachments,
          media: lightMedia,
        },
      };
    });
  }

  // Формирует понятный статус ожидания сверки квоты с сервером на активном языке.
  function buildStaleQuotaStatusText(
    windowTag,
    currentPercent,
    currentThreshold,
    resetSeconds,
    timeToResetMs,
    isTimerElapsed,
    locale = 'ru'
  ) {
    const isEnglish = locale === 'en';
    if (isTimerElapsed) {
      return isEnglish
        ? `${windowTag}: ${currentPercent}% (< ${currentThreshold}%) · checking reset on server…`
        : `${windowTag}: ${currentPercent}% (< ${currentThreshold}%) · сверяем сброс с сервером…`;
    }
    if (resetSeconds > 0) {
      const countdown = formatCountdown(timeToResetMs, locale);
      return isEnglish
        ? `${windowTag}: ${currentPercent}% (< ${currentThreshold}%) · resets ~${countdown}`
        : `${windowTag}: ${currentPercent}% (< ${currentThreshold}%) · сброс ~${countdown}`;
    }
    return isEnglish
      ? `${windowTag}: ${currentPercent}% (< ${currentThreshold}%) · checking server…`
      : `${windowTag}: ${currentPercent}% (< ${currentThreshold}%) · проверка сервера…`;
  }

  // Вычисляет активное окно сброса, остаток времени до resetTime и интервал следующего опроса.
  function resolveQuotaWindowTiming(
    thresholdCheck,
    baseline,
    fetchedAt,
    minVerifyTimestamp,
    pollNormalMs,
    pollNearMs,
    nowMs,
    locale = 'ru'
  ) {
    const activeWindow = thresholdCheck.blockedWindow || baseline.blockedWindow || '5h';
    const windowTag = formatCoreWindowTag(activeWindow, locale);
    const baselineBucket = activeWindow === 'weekly' ? baseline.b7d : baseline.b5h;
    const currentBucket = activeWindow === 'weekly' ? thresholdCheck.b7d : thresholdCheck.b5h;
    const currentResetSec = Number(currentBucket?.resetSeconds || 0);
    const resetSeconds = currentResetSec > 0 ? currentResetSec : Number(baselineBucket?.resetSeconds || 0);

    const timeToResetMs = resetSeconds > 0 ? (resetSeconds * MS_PER_SECOND - nowMs) : -1;
    const isTimerElapsed = resetSeconds > 0 && timeToResetMs <= 0;
    const isPostSendVerify = Number(minVerifyTimestamp || 0) > fetchedAt;
    const isNearReset = resetSeconds <= 0 || timeToResetMs <= NEAR_RESET_WINDOW_MS || isPostSendVerify;

    let nextPollMs = pollNormalMs;
    if (isPostSendVerify) {
      nextPollMs = Math.min(pollNearMs, POST_SEND_VERIFY_MAX_POLL_MS);
    } else if (isNearReset) {
      nextPollMs = pollNearMs;
    }

    return { activeWindow, windowTag, resetSeconds, timeToResetMs, isTimerElapsed, nextPollMs };
  }

  // Формирует ответ оценки, когда свежий ответ сервера всё ещё показывает лимит ниже порога.
  function buildQuotaStillBlockedResult(item, thresholdCheck, windowTiming, locale = 'ru') {
    const isEnglish = locale === 'en';
    const { activeWindow, windowTag, resetSeconds, timeToResetMs, isTimerElapsed, nextPollMs } = windowTiming;
    const currentPercent = Math.round(thresholdCheck.blockedPct);
    const currentThreshold = thresholdCheck.blockedThreshold;
    const wasConfirmedBefore = Number(item?.resetConfirmedAt || 0) > 0;

    let timerSuffix = '';
    if (resetSeconds > 0) {
      if (isTimerElapsed) {
        timerSuffix = isEnglish
          ? ' · timer elapsed, server has not reset yet'
          : ' · таймер вышел, сервер ещё не сбросил';
      } else {
        timerSuffix = ` · ~${formatCountdown(timeToResetMs, locale)}`;
      }
    }
    let blockReason = activeWindow === 'weekly' ? 'below-7d-threshold' : 'below-5h-threshold';
    if (isTimerElapsed) {
      blockReason = 'awaiting-server-reset';
    }
    return {
      ready: false,
      needsRefresh: false,
      rearm: wasConfirmedBefore,
      reason: blockReason,
      statusText: `${windowTag}: ${currentPercent}% (< ${currentThreshold}%)${timerSuffix}`,
      nextPollMs,
    };
  }

  // Проверяет, подтвердил ли сервер реальный сброс лимитов для отложенного quota-сообщения.
  function evaluateQuotaReset(item, quotaSnapshot, modSettings = {}, nowMs = Date.now(), minVerifyTimestamp = 0, locale = 'ru') {
    const isEnglish = locale === 'en';
    const pool = item?.pool === 'claude' ? 'claude' : 'gemini';
    const poolLabel = formatPoolDisplayName(pool);
    const pollNormalMs = Math.max(MIN_POLL_NORMAL_SEC, Number(modSettings.quotaPollNormalSeconds) || DEFAULT_POLL_NORMAL_SEC) * MS_PER_SECOND;
    const pollNearMs = Math.max(MIN_POLL_NEAR_SEC, Number(modSettings.quotaPollNearSeconds) || DEFAULT_POLL_NEAR_SEC) * MS_PER_SECOND;
    const maxFreshAgeMs = Math.max(pollNormalMs + FRESH_CACHE_BUFFER_MS, pollNearMs * 4, MIN_FRESH_CACHE_AGE_MS);

    const thresholdCheck = evaluatePoolThresholds(quotaSnapshot, pool, modSettings);
    if (!thresholdCheck.hasData) {
      return {
        ready: false,
        needsRefresh: true,
        rearm: false,
        reason: 'no-quota-data',
        statusText: isEnglish
          ? `fetching ${poolLabel} limits…`
          : `получение лимитов ${poolLabel}…`,
        nextPollMs: pollNearMs,
      };
    }

    const fetchedAt = Number(quotaSnapshot?.updatedAt || 0);
    const enqueuedAt = Number(item?.enqueuedAt || item?.createdAt || 0);
    const baseline = item?.baseline || { pool, hasRealBaseline: false, blockedWindow: '5h', b5h: null, b7d: null };
    const windowTiming = resolveQuotaWindowTiming(
      thresholdCheck,
      baseline,
      fetchedAt,
      minVerifyTimestamp,
      pollNormalMs,
      pollNearMs,
      nowMs,
      locale
    );

    const requiredTimestamp = Math.max(
      enqueuedAt + 1,
      Number(item?.resetConfirmedAt || 0),
      Number(minVerifyTimestamp || 0)
    );
    const isSnapshotFresh =
      !quotaSnapshot.isFallback &&
      fetchedAt >= requiredTimestamp &&
      (nowMs - fetchedAt) <= maxFreshAgeMs;

    // Никогда не отправляем по устаревшему кэшу или только потому, что дотикал таймер.
    if (!isSnapshotFresh) {
      return {
        ready: false,
        needsRefresh: true,
        rearm: false,
        reason: windowTiming.isTimerElapsed ? 'timer-elapsed-verifying' : 'stale-quota',
        statusText: buildStaleQuotaStatusText(
          windowTiming.windowTag,
          Math.round(thresholdCheck.blockedPct),
          thresholdCheck.blockedThreshold,
          windowTiming.resetSeconds,
          windowTiming.timeToResetMs,
          windowTiming.isTimerElapsed,
          locale
        ),
        nextPollMs: windowTiming.nextPollMs,
      };
    }

    if (!thresholdCheck.ok) {
      return buildQuotaStillBlockedResult(item, thresholdCheck, windowTiming, locale);
    }

    const fiveHourTag = formatCoreWindowTag('5h', locale);
    const weeklyTag = formatCoreWindowTag('weekly', locale);
    const quotaSummary = thresholdCheck.pct5h !== null
      ? `${fiveHourTag} ${Math.round(thresholdCheck.pct5h)}%`
      : `${weeklyTag} ${Math.round(thresholdCheck.pct7d ?? 100)}%`;
    return {
      ready: true,
      needsRefresh: false,
      rearm: false,
      reason: 'threshold-met',
      statusText: isEnglish
        ? `limits OK (${quotaSummary}) · ready`
        : `лимиты в норме (${quotaSummary}) · готово`,
      nextPollMs: windowTiming.nextPollMs,
    };
  }

  // Проверяет, наступило ли время отправки для таймерного сообщения, и применяет политику пропусков.
  function evaluateScheduledItem(item, modSettings = {}, nowMs = Date.now(), locale = 'ru') {
    const isEnglish = locale === 'en';
    const sendAt = Number(item?.sendAt || 0);
    if (!Number.isFinite(sendAt) || sendAt <= 0) {
      return {
        ready: false,
        missed: true,
        remainingMs: 0,
        statusText: isEnglish ? 'Invalid time' : 'Некорректное время',
      };
    }
    const remainingMs = sendAt - nowMs;
    if (remainingMs > 0) {
      const countdown = formatCountdown(remainingMs, locale);
      const clockText = formatClockLabel(sendAt, nowMs, locale);
      return {
        ready: false,
        missed: false,
        remainingMs,
        statusText: isEnglish
          ? `In ${countdown} · ${clockText}`
          : `Через ${countdown} · ${clockText}`,
      };
    }

    const overdueMs = -remainingMs;
    const missedPolicy = modSettings.missedSchedulePolicy || 'send-recent';
    if (item.recoveredFromStorage && overdueMs > RECENT_MISSED_GRACE_MS) {
      const shouldMarkMissed =
        missedPolicy === 'mark-missed' ||
        (missedPolicy === 'send-recent' && overdueMs > RECENT_MISSED_LIMIT_MS);
      if (shouldMarkMissed) {
        const clockText = formatClockLabel(sendAt, nowMs, locale);
        return {
          ready: false,
          missed: true,
          remainingMs: 0,
          statusText: isEnglish ? `Missed (${clockText})` : `Пропущено (${clockText})`,
        };
      }
    }

    return {
      ready: true,
      missed: false,
      remainingMs: 0,
      statusText: isEnglish ? 'Sending…' : 'Отправка…',
    };
  }

  // Извлекает числовое значение modelValue из конфига clientModelConfigs.
  function extractModelConfigValue(modelConfig) {
    if (!modelConfig || typeof modelConfig !== 'object') {
      return 0;
    }
    const rawValue =
      modelConfig.modelOrAlias?.choice?.value ??
      modelConfig.modelOrAlias?.value ??
      modelConfig.value ??
      modelConfig.model;
    const numeric = Number(rawValue);
    return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
  }

  // Разбирает название и modelId на семейство модели и ключ уровня размышления ('low' | 'medium' | 'high' | 'xhigh' | '').
  function parseModelFamilyAndEffort(rawLabel, rawModelId = '') {
    const label = String(rawLabel || '').trim();
    const modelId = String(rawModelId || '').trim().toLowerCase();

    const orchestratorMatch = label.match(/^orchestrator(?:\s*\(([^)]+)\))?$/i);
    if (orchestratorMatch || modelId === 'orchestrator') {
      return {
        familyName: 'Orchestrator',
        familyKey: 'orchestrator',
        effortKey: '',
        isOrchestrator: true,
        plannerHint: String(orchestratorMatch?.[1] || '').trim().toLowerCase(),
      };
    }

    let effortKey = '';
    let familyName = label;
    const parenMatch = label.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
    if (parenMatch) {
      const inner = parenMatch[2].trim().toLowerCase();
      if (/^(?:xhigh|extra\s*high|max|maximum|сверхвысокий|максимальный)$/iu.test(inner)) {
        effortKey = 'xhigh';
        familyName = parenMatch[1].trim();
      } else if (/^(?:high|высокий)$/iu.test(inner)) {
        effortKey = 'high';
        familyName = parenMatch[1].trim();
      } else if (/^(?:med|medium|средний)$/iu.test(inner)) {
        effortKey = 'medium';
        familyName = parenMatch[1].trim();
      } else if (/^(?:low|min|minimal|низкий|минимальный)$/iu.test(inner)) {
        effortKey = 'low';
        familyName = parenMatch[1].trim();
      }
    }

    if (!effortKey && modelId) {
      if (/(?:^|[-_])(?:xhigh|extra[-_]?high)$/.test(modelId)) {
        effortKey = 'xhigh';
      } else if (/(?:^|[-_])high$/.test(modelId)) {
        effortKey = 'high';
      } else if (/(?:^|[-_])(?:medium|med)$/.test(modelId)) {
        effortKey = 'medium';
      } else if (/(?:^|[-_])low$/.test(modelId)) {
        effortKey = 'low';
      }
    }

    const familyKey = familyName.toLowerCase().replace(/\s+/g, ' ').trim();
    return {
      familyName: familyName || label,
      familyKey,
      effortKey,
      isOrchestrator: false,
      plannerHint: '',
    };
  }

  // Возвращает локализованное название уровня размышления для бейджей и кнопок.
  function formatEffortDisplayLabel(effortKey, locale = 'ru') {
    const table = locale === 'en' ? EFFORT_LABELS_EN : EFFORT_LABELS_RU;
    return table[effortKey] || '';
  }

  // Форматирует возраст чата в компактную нативную метку сайдбара ('5м', '7ч', '2д' / '5m', '7h', '2d').
  function formatRelativeAgeShort(timestampSec, nowMs = Date.now(), locale = 'ru') {
    const sec = Number(timestampSec || 0);
    if (!Number.isFinite(sec) || sec <= 0) {
      return '';
    }
    const diffSec = Math.max(0, Math.floor(nowMs / MS_PER_SECOND) - sec);
    const isEnglish = locale === 'en';
    if (diffSec < 60) {
      return isEnglish ? 'now' : 'сейчас';
    }
    if (diffSec < SECONDS_PER_HOUR) {
      const mins = Math.floor(diffSec / 60);
      return `${mins}${isEnglish ? 'm' : 'м'}`;
    }
    if (diffSec < SECONDS_PER_DAY) {
      const hours = Math.floor(diffSec / SECONDS_PER_HOUR);
      return `${hours}${isEnglish ? 'h' : 'ч'}`;
    }
    const days = Math.floor(diffSec / SECONDS_PER_DAY);
    if (days < 30) {
      return `${days}${isEnglish ? 'd' : 'д'}`;
    }
    const months = Math.floor(days / 30);
    return `${months}${isEnglish ? 'mo' : 'мес'}`;
  }

  // Сортирует массив вариантов усилия от максимального к минимальному (xhigh -> high -> medium -> low).
  function sortEffortVariantsDescending(variants) {
    return variants.slice().sort((first, second) => (
      (EFFORT_RANK_MAP[second.effortKey] || 0) - (EFFORT_RANK_MAP[first.effortKey] || 0)
    ));
  }

  // Строит нативный каталог семейств моделей с индивидуальными списками усилий для каждой модели и Orchestrator.
  function buildModelFamiliesCatalog(modelGroups, effortIndex, clientModelConfigs, orchestratorPlanners) {
    const families = [];
    const seenFamilyKeys = new Set();
    const configs = Array.isArray(clientModelConfigs) ? clientModelConfigs : [];

    // Индексируем все доступные конфиги по familyKey для быстрого сбора реальных уровней размышления.
    const configsByFamily = new Map();
    for (let i = 0; i < configs.length; i += 1) {
      const cfg = configs[i];
      if (!cfg || cfg.disabled) {
        continue;
      }
      const value = extractModelConfigValue(cfg);
      if (value <= 0) {
        continue;
      }
      const parsed = parseModelFamilyAndEffort(cfg.label, cfg.modelId);
      const bucket = configsByFamily.get(parsed.familyKey) || [];
      bucket.push({ ...parsed, value, label: String(cfg.label || ''), modelId: String(cfg.modelId || '') });
      configsByFamily.set(parsed.familyKey, bucket);
    }

    // Собираем индекс усилий из нативного Map effortIndex (если он доступен в ModelContext).
    const effortVariantsByBaseId = new Map();
    if (effortIndex && typeof effortIndex.entries === 'function') {
      for (const [baseId, innerMap] of effortIndex.entries()) {
        if (!innerMap || typeof innerMap.entries !== 'function') {
          continue;
        }
        const variants = [];
        for (const [rawEffort, opt] of innerMap.entries()) {
          if (!opt || opt.disabled) {
            continue;
          }
          const value = extractModelConfigValue(opt);
          const effortKey = String(rawEffort || '').toLowerCase();
          if (value > 0 && EFFORT_RANK_MAP[effortKey]) {
            variants.push({ effortKey, value, label: String(opt.label || '') });
          }
        }
        if (variants.length > 0) {
          effortVariantsByBaseId.set(String(baseId), sortEffortVariantsDescending(variants));
        }
      }
    }

    // Строим список планировщиков Orchestrator с индивидуальными усилиями каждого планировщика.
    const plannerFamiliesMap = new Map();
    const rawPlanners = Array.isArray(orchestratorPlanners) ? orchestratorPlanners : [];
    for (let i = 0; i < rawPlanners.length; i += 1) {
      const plannerOpt = rawPlanners[i];
      if (!plannerOpt || plannerOpt.disabled) {
        continue;
      }
      const value = extractModelConfigValue(plannerOpt);
      if (value <= 0) {
        continue;
      }
      const parsed = parseModelFamilyAndEffort(plannerOpt.label, plannerOpt.modelId);
      if (!parsed.familyKey) {
        continue;
      }
      let entry = plannerFamiliesMap.get(parsed.familyKey);
      if (!entry) {
        entry = {
          familyKey: parsed.familyKey,
          displayName: parsed.familyName,
          efforts: [],
          defaultValue: value,
        };
        plannerFamiliesMap.set(parsed.familyKey, entry);
      }
      if (parsed.effortKey && !entry.efforts.some((e) => e.effortKey === parsed.effortKey)) {
        entry.efforts.push({ effortKey: parsed.effortKey, value, label: String(plannerOpt.label || '') });
      }
    }
    const orchestratorPlannerFamilies = Array.from(plannerFamiliesMap.values()).map((entry) => ({
      ...entry,
      efforts: sortEffortVariantsDescending(entry.efforts),
    }));

    const addOptionToFamilies = (opt, groupName) => {
      if (!opt || opt.disabled) {
        return;
      }
      const value = extractModelConfigValue(opt);
      if (value <= 0) {
        return;
      }
      const parsed = parseModelFamilyAndEffort(opt.label, opt.modelId);
      const familyKey = parsed.isOrchestrator ? 'orchestrator' : parsed.familyKey;
      if (!familyKey || seenFamilyKeys.has(familyKey)) {
        return;
      }
      seenFamilyKeys.add(familyKey);

      if (parsed.isOrchestrator) {
        families.push({
          familyKey: 'orchestrator',
          displayName: 'Orchestrator',
          groupName: String(groupName || ''),
          iconUri: String(opt.iconDetails?.uri || ''),
          tagTitle: String(opt.tagTitle || ''),
          isOrchestrator: true,
          defaultValue: value,
          defaultEffort: '',
          efforts: [],
          planners: orchestratorPlannerFamilies,
        });
        return;
      }

      // Ищем реальный список усилий сначала в нативном effortIndex, затем в clientModelConfigs.
      let effortVariants = [];
      const modelIdStr = String(opt.modelId || '');
      const baseModelId = modelIdStr.replace(/-(?:xhigh|extra-?high|high|medium|med|low)$/i, '');
      if (effortVariantsByBaseId.has(baseModelId)) {
        effortVariants = effortVariantsByBaseId.get(baseModelId);
      } else {
        const sameFamily = configsByFamily.get(familyKey) || [];
        const uniqueEfforts = new Map();
        for (let j = 0; j < sameFamily.length; j += 1) {
          const item = sameFamily[j];
          if (item.effortKey && !uniqueEfforts.has(item.effortKey)) {
            uniqueEfforts.set(item.effortKey, { effortKey: item.effortKey, value: item.value, label: item.label });
          }
        }
        effortVariants = sortEffortVariantsDescending(Array.from(uniqueEfforts.values()));
      }

      families.push({
        familyKey,
        displayName: parsed.familyName,
        groupName: String(groupName || ''),
        iconUri: String(opt.iconDetails?.uri || ''),
        tagTitle: String(opt.tagTitle || ''),
        isOrchestrator: false,
        defaultValue: value,
        defaultEffort: parsed.effortKey || (effortVariants[0]?.effortKey || ''),
        efforts: effortVariants,
        planners: [],
      });
    };

    if (Array.isArray(modelGroups) && modelGroups.length > 0) {
      for (let g = 0; g < modelGroups.length; g += 1) {
        const group = modelGroups[g];
        const groupOptions = Array.isArray(group?.options) ? group.options : [];
        for (let o = 0; o < groupOptions.length; o += 1) {
          addOptionToFamilies(groupOptions[o], group.groupName || group.label || '');
        }
      }
    } else {
      for (let i = 0; i < configs.length; i += 1) {
        addOptionToFamilies(configs[i], '');
      }
    }

    return families;
  }

  // Разрешает итоговую модель (modelValue и orchestratorModelValue) для чата по выбранной в рассылке паре Модель + Усилие.
  function resolveBroadcastTargetModel(modelFamilies, clientModelConfigs, currentModelValue, currentOrchValue, selection = {}) {
    const chosenFamilyKey = String(selection.modelFamilyKey || 'keep');
    const chosenEffortKey = String(selection.effortKey || 'keep').toLowerCase();
    const chosenPlannerKey = String(selection.plannerFamilyKey || '');

    if (!chosenFamilyKey || chosenFamilyKey === 'keep') {
      return resolveModelVariantForEffort(clientModelConfigs, currentModelValue, chosenEffortKey, {
        currentOrchestratorModelValue: currentOrchValue,
      });
    }

    const family = (Array.isArray(modelFamilies) ? modelFamilies : []).find(
      (entry) => entry.familyKey === chosenFamilyKey
    );
    if (!family) {
      return resolveModelVariantForEffort(clientModelConfigs, currentModelValue, chosenEffortKey, {
        currentOrchestratorModelValue: currentOrchValue,
      });
    }

    if (family.isOrchestrator) {
      const planner =
        family.planners.find((p) => p.familyKey === chosenPlannerKey) ||
        family.planners[0] ||
        null;
      let plannerValue = planner ? planner.defaultValue : 0;
      let resolvedEffort = '';
      let isExactMatch = true;
      let resolvedLabel = family.displayName;
      if (planner && planner.efforts.length > 0) {
        const targetEffort = chosenEffortKey !== 'keep' && EFFORT_RANK_MAP[chosenEffortKey]
          ? chosenEffortKey
          : planner.efforts[0].effortKey;
        const { picked, isExactMatch: exact } = pickClosestEffortCandidate(planner.efforts, targetEffort);
        if (picked) {
          plannerValue = picked.value;
          resolvedEffort = picked.effortKey;
          resolvedLabel = picked.label || planner.displayName;
          isExactMatch = exact;
        }
      }
      return {
        modelValue: family.defaultValue,
        orchestratorModelValue: plannerValue,
        label: resolvedLabel,
        familyName: planner ? `Orchestrator · ${planner.displayName}` : 'Orchestrator',
        resolvedEffort,
        requestedEffort: chosenEffortKey,
        isExactMatch,
        isOrchestrator: true,
        changed: family.defaultValue !== Number(currentModelValue || 0) || plannerValue !== Number(currentOrchValue || 0),
      };
    }

    if (!Array.isArray(family.efforts) || family.efforts.length === 0) {
      return {
        modelValue: family.defaultValue,
        orchestratorModelValue: 0,
        label: family.displayName,
        familyName: family.displayName,
        resolvedEffort: '',
        requestedEffort: chosenEffortKey,
        isExactMatch: true,
        isOrchestrator: false,
        changed: family.defaultValue !== Number(currentModelValue || 0),
      };
    }

    const desiredEffort = chosenEffortKey !== 'keep' && EFFORT_RANK_MAP[chosenEffortKey]
      ? chosenEffortKey
      : (family.defaultEffort || family.efforts[0].effortKey);
    const { picked, isExactMatch } = pickClosestEffortCandidate(family.efforts, desiredEffort);
    return {
      modelValue: picked.value,
      orchestratorModelValue: 0,
      label: picked.label || family.displayName,
      familyName: family.displayName,
      resolvedEffort: picked.effortKey,
      requestedEffort: chosenEffortKey,
      isExactMatch,
      isOrchestrator: false,
      changed: picked.value !== Number(currentModelValue || 0),
    };
  }

  // Подбирает ближайший доступный вариант уровня размышления в массиве кандидатов одного семейства.
  function pickClosestEffortCandidate(candidates, targetEffortKey) {
    const exactMatch = candidates.find((candidate) => candidate.effortKey === targetEffortKey);
    if (exactMatch) {
      return { picked: exactMatch, isExactMatch: true };
    }
    const targetRank = EFFORT_RANK_MAP[targetEffortKey] || 0;
    if (!targetRank || candidates.length === 0) {
      return { picked: candidates[0] || null, isExactMatch: false };
    }
    let bestCandidate = candidates[0];
    let bestDistance = Math.abs((EFFORT_RANK_MAP[bestCandidate.effortKey] || 0) - targetRank);
    for (let i = 1; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      const candidateRank = EFFORT_RANK_MAP[candidate.effortKey] || 0;
      const distance = Math.abs(candidateRank - targetRank);
      const bestRank = EFFORT_RANK_MAP[bestCandidate.effortKey] || 0;
      if (distance < bestDistance || (distance === bestDistance && candidateRank < bestRank)) {
        bestCandidate = candidate;
        bestDistance = distance;
      }
    }
    return { picked: bestCandidate, isExactMatch: false };
  }

  // Подбирает целевой planModel (или planner для Orchestrator) под заданный уровень размышления в рамках семейства чата.
  function resolveModelVariantForEffort(clientModelConfigs, currentModelValue, targetEffortKey, options = {}) {
    const normalizedEffort = String(targetEffortKey || 'keep').toLowerCase();
    const numericCurrent = Number(currentModelValue || 0);
    const configs = Array.isArray(clientModelConfigs) ? clientModelConfigs : [];
    const currentConfig = findModelConfigBySelection(configs, numericCurrent);
    const currentMeta = currentConfig
      ? parseModelFamilyAndEffort(currentConfig.label, currentConfig.modelId)
      : { familyName: '', familyKey: '', effortKey: '', isOrchestrator: false, plannerHint: '' };

    if (!normalizedEffort || normalizedEffort === 'keep' || !EFFORT_RANK_MAP[normalizedEffort]) {
      return {
        modelValue: numericCurrent,
        orchestratorModelValue: 0,
        label: String(currentConfig?.label || ''),
        familyName: currentMeta.familyName,
        resolvedEffort: currentMeta.effortKey,
        requestedEffort: normalizedEffort || 'keep',
        isExactMatch: true,
        isOrchestrator: currentMeta.isOrchestrator,
        changed: false,
      };
    }

    const enabledParsed = [];
    for (let i = 0; i < configs.length; i += 1) {
      const modelConfig = configs[i];
      if (!modelConfig || modelConfig.disabled) {
        continue;
      }
      const value = extractModelConfigValue(modelConfig);
      if (value <= 0) {
        continue;
      }
      const parsed = parseModelFamilyAndEffort(modelConfig.label, modelConfig.modelId);
      enabledParsed.push({ ...parsed, value, label: String(modelConfig.label || '') });
    }

    if (currentMeta.isOrchestrator) {
      const currentPlannerVal = Number(options.currentOrchestratorModelValue || 0);
      const currentPlannerConfig = currentPlannerVal > 0
        ? findModelConfigBySelection(configs, currentPlannerVal)
        : null;
      const plannerMeta = currentPlannerConfig
        ? parseModelFamilyAndEffort(currentPlannerConfig.label, currentPlannerConfig.modelId)
        : null;
      const plannerCandidates = enabledParsed.filter((entry) => {
        if (entry.isOrchestrator || !entry.effortKey) {
          return false;
        }
        if (plannerMeta?.familyKey) {
          return entry.familyKey === plannerMeta.familyKey;
        }
        return currentMeta.plannerHint ? entry.familyKey.includes(currentMeta.plannerHint) : false;
      });
      if (plannerCandidates.length === 0) {
        return {
          modelValue: numericCurrent,
          orchestratorModelValue: currentPlannerVal,
          label: String(currentConfig?.label || ''),
          familyName: currentMeta.familyName,
          resolvedEffort: '',
          requestedEffort: normalizedEffort,
          isExactMatch: false,
          isOrchestrator: true,
          changed: false,
        };
      }
      const { picked, isExactMatch } = pickClosestEffortCandidate(plannerCandidates, normalizedEffort);
      return {
        modelValue: numericCurrent,
        orchestratorModelValue: picked.value,
        label: picked.label,
        familyName: currentConfig?.label || currentMeta.familyName,
        resolvedEffort: picked.effortKey,
        requestedEffort: normalizedEffort,
        isExactMatch,
        isOrchestrator: true,
        changed: picked.value !== currentPlannerVal,
      };
    }

    if (!currentMeta.familyKey) {
      return {
        modelValue: numericCurrent,
        orchestratorModelValue: 0,
        label: String(currentConfig?.label || ''),
        familyName: currentMeta.familyName,
        resolvedEffort: currentMeta.effortKey,
        requestedEffort: normalizedEffort,
        isExactMatch: false,
        isOrchestrator: false,
        changed: false,
      };
    }

    const sameFamilyEffortCandidates = enabledParsed.filter(
      (entry) => !entry.isOrchestrator && entry.familyKey === currentMeta.familyKey && Boolean(entry.effortKey)
    );
    if (sameFamilyEffortCandidates.length === 0) {
      return {
        modelValue: numericCurrent,
        orchestratorModelValue: 0,
        label: String(currentConfig?.label || ''),
        familyName: currentMeta.familyName,
        resolvedEffort: currentMeta.effortKey,
        requestedEffort: normalizedEffort,
        isExactMatch: false,
        isOrchestrator: false,
        changed: false,
      };
    }

    const { picked, isExactMatch } = pickClosestEffortCandidate(sameFamilyEffortCandidates, normalizedEffort);
    return {
      modelValue: picked.value,
      orchestratorModelValue: 0,
      label: picked.label,
      familyName: picked.familyName,
      resolvedEffort: picked.effortKey,
      requestedEffort: normalizedEffort,
      isExactMatch,
      isOrchestrator: false,
      changed: picked.value !== numericCurrent,
    };
  }

  // Решает способ отправки сообщения с учётом объединения очереди Extra Send и нативной очереди Antigravity.
  function resolveUnifiedSendAction({
    hasExtraSendQueue = false,
    isChatBusy = false,
    hasNativeQueueItems = false,
    isNativeQueueEnabled = true,
    unifyNativeQueue = true,
  } = {}) {
    // 1. В чате уже есть очередь Extra Send — новое сообщение встаёт строго в её хвост.
    if (hasExtraSendQueue) {
      return 'enqueue-extra-send';
    }
    // 2. Очереди Extra Send нет, но чат занят или содержит нативную очередь Antigravity.
    if (isChatBusy || hasNativeQueueItems) {
      if (unifyNativeQueue && isNativeQueueEnabled) {
        return 'send-native-queue';
      }
      // Нативная очередь Antigravity отключена и очереди Extra Send нет — отправляем сразу.
      return 'send-immediate';
    }
    // 3. Чат свободен и обе очереди пусты — отправляем сразу.
    return 'send-immediate';
  }

  // Определяет, нужно ли перехватить обычную отправку в композере, чтобы поставить сообщение ПОСЛЕ очереди Extra Send.
  function shouldInterceptComposerSubmitForUnifiedQueue({
    unifyNativeQueue = true,
    isChatBusy = false,
    hasExtraSendQueue = false,
    isNativeQueueEnabled = true,
    isAltModified = false,
  } = {}) {
    if (!unifyNativeQueue || !isChatBusy || !hasExtraSendQueue) {
      return false;
    }
    // При включённой нативной очереди обычный Enter/клик = «в очередь», Alt+Enter/клик = «сразу».
    // При выключенной нативной очереди обычный Enter/клик = «сразу», Alt+Enter/клик = «в очередь».
    const isUserRequestingQueue = isNativeQueueEnabled ? !isAltModified : isAltModified;
    return isUserRequestingQueue;
  }

  // Формирует статус элемента очереди с режимом 'queue' (ожидает освобождения чата и нативной очереди).
  function evaluateQueuedItem(item, options = {}, locale = 'ru') {
    const isEnglish = locale === 'en';
    const nativeQueueCount = Math.max(0, Number(options.nativeQueueCount || 0));
    const aheadExtraSendCount = Math.max(0, Number(options.aheadExtraSendCount || 0));
    const isChatRunningNow = Boolean(options.isChatRunning);

    if (aheadExtraSendCount > 0) {
      return {
        ready: false,
        statusText: isEnglish
          ? `After #${aheadExtraSendCount} in Extra Send queue…`
          : `После #${aheadExtraSendCount} в очереди Extra Send…`,
      };
    }
    if (nativeQueueCount > 0) {
      return {
        ready: false,
        statusText: isEnglish
          ? `After Antigravity queue (${nativeQueueCount})…`
          : `После очереди Antigravity (${nativeQueueCount})…`,
      };
    }
    if (isChatRunningNow) {
      return {
        ready: false,
        statusText: isEnglish
          ? 'Waiting for current response to finish…'
          : 'Ждёт завершения текущего ответа…',
      };
    }
    return {
      ready: true,
      statusText: isEnglish ? 'Ready to send…' : 'Готово к отправке…',
    };
  }

  // Валидирует и очищает сохранённые группы чатов для мультирассылки.
  function sanitizeBroadcastGroups(rawGroups) {
    if (!Array.isArray(rawGroups)) {
      return [];
    }
    const sanitized = [];
    const seenIds = new Set();
    for (let i = 0; i < rawGroups.length && sanitized.length < 24; i += 1) {
      const group = rawGroups[i];
      if (!group || typeof group !== 'object') {
        continue;
      }
      const cleanName = String(group.name || '').trim().slice(0, 36);
      const rawChatIds = Array.isArray(group.chatIds) ? group.chatIds : [];
      const chatIds = Array.from(
        new Set(rawChatIds.map((id) => String(id || '').trim()).filter((id) => id && id !== '__home__'))
      );
      if (!cleanName || chatIds.length === 0) {
        continue;
      }
      const groupId = String(group.id || `grp-${i + 1}`);
      if (seenIds.has(groupId)) {
        continue;
      }
      seenIds.add(groupId);
      sanitized.push({ id: groupId, name: cleanName, chatIds });
    }
    return sanitized;
  }

  // Проверяет, готов ли первый элемент конкретного чата к отправке в данный тик планировщика.
  function isCandidateReadyForDispatch(chatId, candidate, rules) {
    const isHomeChat = chatId === '__home__';
    if (!rules.canAutoSwitch && !isHomeChat && rules.activeChatId !== chatId) {
      return false;
    }
    if (!rules.canAutoSwitch && isHomeChat && rules.activeChatId !== '') {
      return false;
    }
    if (Number(candidate.nextAttemptAt || 0) > rules.nowMs) {
      return false;
    }
    const mustWaitForIdle = candidate.mode === 'queue' || rules.shouldWaitForIdle;
    if (mustWaitForIdle && !isHomeChat && rules.checkChatRunning(chatId)) {
      return false;
    }
    const lastSentAt = Number(rules.lastSentMap[chatId] || 0);
    if (lastSentAt > 0 && rules.nowMs - lastSentAt < rules.queueGapMs) {
      return false;
    }
    if (candidate.mode === 'queue') {
      return true;
    }
    if (candidate.mode === 'timer') {
      return evaluateScheduledItem(candidate, rules.modSettings, rules.nowMs).ready;
    }
    if (candidate.mode === 'quota-reset') {
      return evaluateQuotaReset(
        candidate,
        rules.quotaSnapshot,
        rules.modSettings,
        rules.nowMs,
        rules.lastPoolSendMap[candidate.pool] || 0
      ).ready;
    }
    return false;
  }

  // Сравнивает два готовых сообщения: приоритет у активного чата, затем — у более раннего по createdAt.
  function shouldPreferCandidateItem(candidate, chosenItem, activeChatId) {
    if (!chosenItem) {
      return true;
    }
    const candidateChatId = String(candidate.cascadeId || '__home__');
    const chosenChatId = String(chosenItem.cascadeId || '__home__');
    const isCandidateActive = (candidateChatId === '__home__' && activeChatId === '') || candidateChatId === activeChatId;
    const isChosenActive = (chosenChatId === '__home__' && activeChatId === '') || chosenChatId === activeChatId;
    if (isCandidateActive && !isChosenActive) {
      return true;
    }
    return isCandidateActive === isChosenActive && (candidate.createdAt || 0) < (chosenItem.createdAt || 0);
  }

  // Выбирает следующее готовое сообщение со строгим FIFO внутри каждого чата и приоритетом активного чата.
  function selectNextDispatchableItem(items, dispatchContext = {}) {
    if (dispatchContext.paused) {
      return null;
    }
    const modSettings = dispatchContext.settings || {};
    const rules = {
      nowMs: Number(dispatchContext.nowMs || Date.now()),
      modSettings,
      quotaSnapshot: dispatchContext.quotaSnap || null,
      shouldWaitForIdle: modSettings.waitForIdleBeforeNext !== false,
      queueGapMs: Math.max(1, Number(modSettings.queueGapSeconds) || DEFAULT_QUEUE_GAP_SEC) * MS_PER_SECOND,
      lastSentMap: dispatchContext.lastSentByChat || {},
      lastPoolSendMap: dispatchContext.lastPoolSendAt || {},
      checkChatRunning: typeof dispatchContext.isChatRunning === 'function'
        ? dispatchContext.isChatRunning
        : () => false,
      canAutoSwitch: modSettings.autoSwitchChat !== false,
      activeChatId: String(dispatchContext.activeChatId || ''),
    };

    // В каждом чате может сработать только первое ожидающее сообщение (FIFO).
    const firstPendingByChat = new Map();
    for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
      const item = items[itemIndex];
      if (!item || item.status !== 'pending') {
        continue;
      }
      const chatId = String(item.cascadeId || '__home__');
      if (!firstPendingByChat.has(chatId)) {
        firstPendingByChat.set(chatId, item);
      }
    }

    let chosenItem = null;
    for (const [chatId, candidate] of firstPendingByChat.entries()) {
      if (!isCandidateReadyForDispatch(chatId, candidate, rules)) {
        continue;
      }
      if (shouldPreferCandidateItem(candidate, chosenItem, rules.activeChatId)) {
        chosenItem = candidate;
      }
    }
    return chosenItem;
  }

  return {
    parseTimestampSec,
    readBucketPct,
    classifyBucketWindow,
    resolvePoolFromName,
    formatPoolDisplayName,
    resolveQuotaThresholds,
    parsePresetString,
    parseClockTimeToTargetMs,
    formatCountdown,
    formatClockLabel,
    computeRadialLayout,
    hitTestRadialPointer,
    parseQuotaSnapshotFromRedux,
    parseQuotaSnapshotFromRpcUserStatus,
    mergeQuotaSnapshots,
    computeRetryBackoffMs,
    resolveChatModelPool,
    evaluatePoolThresholds,
    shouldSendImmediatelyByQuota,
    shouldShowQuotaSendButton,
    buildQuotaBaseline,
    getUserStatusModelQuota,
    isDeliveryConfirmed,
    extractFileBaseName,
    classifyMediaAttachmentKind,
    summarizeComposerAttachments,
    hasQueueablePayload,
    canDeliverViaDirectRpc,
    isQuotaRpcErrorMessage,
    resolveModelValueForChat,
    extractModelConfigValue,
    parseModelFamilyAndEffort,
    formatEffortDisplayLabel,
    formatRelativeAgeShort,
    buildModelFamiliesCatalog,
    resolveModelVariantForEffort,
    resolveBroadcastTargetModel,
    resolveUnifiedSendAction,
    shouldInterceptComposerSubmitForUnifiedQueue,
    evaluateQueuedItem,
    sanitizeBroadcastGroups,
    stripHeavyMediaForLocalStorage,
    evaluateQuotaReset,
    evaluateScheduledItem,
    selectNextDispatchableItem,
  };
}

const extraSendCore = createExtraSendCore();

// Ожидает указанное количество миллисекунд в асинхронных сценариях.
function sleep(durationMs) {
  return new Promise((resolve) => setTimeout(resolve, durationMs));
}

// Нормализует текст для надёжного сравнения черновика и вставленного сообщения (убирает BOM/ZWSP и CRLF).
function normalizeComparableText(text) {
  return String(text || '').replace(/\r\n/g, '\n').replace(/\u200B/g, '').trim();
}

// Читает текст DOM-элемента, разделяя склеенные соседние <span> и стыки латиницы/кириллицы.
function readNormalizedElementText(element) {
  if (!element) {
    return '';
  }
  const textChunks = [];
  try {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let textNode = walker.nextNode();
    while (textNode) {
      const trimmedChunk = String(textNode.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (trimmedChunk) {
        textChunks.push(trimmedChunk);
      }
      textNode = walker.nextNode();
    }
  } catch {
    // Если TreeWalker недоступен для узла, откатываемся к обычному textContent.
    return String(element.textContent || '').replace(/\s+/g, ' ').trim();
  }
  return textChunks
    .join(' ')
    .replace(/([A-Za-z])([А-ЯЁа-яё])/g, '$1 $2')
    .replace(/([0-9])([А-ЯЁ])/g, '$1 $2')
    .replace(/([А-ЯЁа-яё])([A-Za-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

// Проверяет, соответствует ли нажатие клавиши заданной пользователем комбинации (например 'Alt+Enter').
function matchesHotkey(keyboardEvent, hotkeyCombo) {
  const normalizedCombo = String(hotkeyCombo || '').trim();
  if (!normalizedCombo) {
    return false;
  }
  const parts = normalizedCombo.split('+').map((part) => part.trim().toLowerCase()).filter(Boolean);
  if (parts.length === 0) {
    return false;
  }
  const mainKey = parts[parts.length - 1];
  const needsCtrl = parts.includes('ctrl') || parts.includes('control');
  const needsAlt = parts.includes('alt');
  const needsShift = parts.includes('shift');
  const needsMeta = parts.includes('meta') || parts.includes('cmd');
  if (
    keyboardEvent.ctrlKey !== needsCtrl ||
    keyboardEvent.altKey !== needsAlt ||
    keyboardEvent.shiftKey !== needsShift ||
    keyboardEvent.metaKey !== needsMeta
  ) {
    return false;
  }
  return String(keyboardEvent.key || '').toLowerCase() === mainKey;
}

// Формирует значение 'ЧЧ:ММ' по умолчанию на указанное число минут вперёд.
function formatDefaultClockForMinutes(delayMinutes) {
  const futureDate = new Date(Date.now() + Math.max(1, delayMinutes) * 60 * 1000);
  const hoursText = String(futureDate.getHours()).padStart(2, '0');
  const minutesText = String(futureDate.getMinutes()).padStart(2, '0');
  return `${hoursText}:${minutesText}`;
}

// Вычисляет текущую относительную задержку в миллисекундах из полей поповера.
function getPopoverRelativeDelayMs() {
  const clampedHours = Math.max(0, Math.min(MAX_RELATIVE_HOURS, Number(popoverRelativeHours) || 0));
  const clampedMinutes = Math.max(0, Math.min(MAX_RELATIVE_MINUTES, Number(popoverRelativeMinutes) || 0));
  const clampedSeconds = Math.max(0, Math.min(3600, Number(popoverRelativeSeconds) || 0));
  return (clampedHours * 3600 + clampedMinutes * 60 + clampedSeconds) * 1000;
}

// Кодирует бинарный Uint8Array в строку Base64 по чанкам без переполнения стека вызовов.
function uint8ArrayToBase64(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    return '';
  }
  const chunkSize = 8192;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize));
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}

// Декодирует строку Base64 обратно в Uint8Array для восстановления объектов MediaSchema Antigravity.
function base64ToUint8Array(base64String) {
  if (typeof base64String !== 'string' || !base64String) {
    return new Uint8Array();
  }
  try {
    const binary = atob(base64String);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    // Повреждённая строка Base64 не должна ломать восстановление сообщения.
    return new Uint8Array();
  }
}

// Безопасно глубоко клонирует произвольную структуру Redux/protobuf в чистый JSON-совместимый объект.
function cloneJsonSafeValue(rawValue) {
  if (rawValue === null || rawValue === undefined) {
    return rawValue;
  }
  try {
    return JSON.parse(
      JSON.stringify(rawValue, (_key, value) => {
        if (typeof value === 'bigint') {
          return value.toString();
        }
        return value;
      })
    );
  } catch {
    // При циклических ссылках возвращаем null, чтобы не прерывать сохранение очереди.
    return null;
  }
}

// Безопасно преобразует число/строку/BigInt в BigInt для 64-битных полей protobuf (startTimeMs, endTimeMs).
function toSafeBigInt(rawValue) {
  if (typeof rawValue === 'bigint') {
    return rawValue;
  }
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    return BigInt(Math.trunc(rawValue));
  }
  if (typeof rawValue === 'string' && /^-?\d+$/.test(rawValue.trim())) {
    try {
      return BigInt(rawValue.trim());
    } catch {
      // При переполнении строки возвращаем 0n.
    }
  }
  return BigInt(0);
}

// Преобразует живой объект MediaSchema из AgentInputBox в компактный JSON для очереди и миниатюр.
function serializeMediaAttachment(mediaItem) {
  if (!mediaItem || typeof mediaItem !== 'object') {
    return null;
  }
  const mimeType = String(mediaItem.mimeType || 'application/octet-stream');
  const uri = String(mediaItem.uri || '');
  const description = String(mediaItem.description || '');
  const displayName = String(mediaItem.displayName || '');
  const kind = extraSendCore.classifyMediaAttachmentKind(mimeType, displayName || description || uri);

  let thumbnailBase64 = '';
  if (mediaItem.thumbnail instanceof Uint8Array && mediaItem.thumbnail.length > 0 && mediaItem.thumbnail.length <= MAX_SERIALIZED_THUMBNAIL_BYTES) {
    thumbnailBase64 = uint8ArrayToBase64(mediaItem.thumbnail);
  } else if (typeof mediaItem.thumbnailBase64 === 'string') {
    thumbnailBase64 = mediaItem.thumbnailBase64;
  }

  let payloadBase64 = '';
  const hasPersistedDiskUri = Boolean(uri && !uri.startsWith('data:'));
  const inlineBytes = mediaItem.payload?.case === 'inlineData' && mediaItem.payload?.value instanceof Uint8Array
    ? mediaItem.payload.value
    : null;
  if (!hasPersistedDiskUri && inlineBytes && inlineBytes.length > 0 && inlineBytes.length <= MAX_SERIALIZED_INLINE_MEDIA_BYTES) {
    payloadBase64 = uint8ArrayToBase64(inlineBytes);
  } else if (!hasPersistedDiskUri && typeof mediaItem.payloadBase64 === 'string') {
    payloadBase64 = mediaItem.payloadBase64;
  }

  let previewDataUrl = typeof mediaItem.previewDataUrl === 'string' ? mediaItem.previewDataUrl : '';
  if (!previewDataUrl && thumbnailBase64) {
    previewDataUrl = `data:image/png;base64,${thumbnailBase64}`;
  } else if (!previewDataUrl && kind === 'image' && inlineBytes && inlineBytes.length > 0 && inlineBytes.length <= MAX_SERIALIZED_THUMBNAIL_BYTES) {
    previewDataUrl = `data:${mimeType};base64,${uint8ArrayToBase64(inlineBytes)}`;
  }

  return {
    $typeName: String(mediaItem.$typeName || 'exa.codeium_common_pb.Media'),
    mimeType,
    description,
    displayName,
    uri,
    sourceUri: String(mediaItem.sourceUri || ''),
    mediaId: String(mediaItem.mediaId || ''),
    durationSeconds: Number(mediaItem.durationSeconds || 0),
    startTimeMs: String(mediaItem.startTimeMs ?? '0'),
    endTimeMs: String(mediaItem.endTimeMs ?? '0'),
    fps: Number(mediaItem.fps || 0),
    mediaResolution: Number(mediaItem.mediaResolution || 0),
    refOrigin: Number(mediaItem.refOrigin || 0),
    visibleCells: typeof mediaItem.visibleCells === 'string' ? mediaItem.visibleCells : '',
    thumbnailBase64,
    payloadBase64,
    previewDataUrl,
  };
}

// Нормализует любой объект Media в строго совместимую схему exa.codeium_common_pb.Media (visibleCells — string, timestamps — BigInt).
function normalizeProtoMediaObject(mediaItem) {
  if (!mediaItem || typeof mediaItem !== 'object') {
    return null;
  }
  const uri = String(mediaItem.uri || '');
  const hasPersistedDiskUri = Boolean(uri && !uri.startsWith('data:'));
  const thumbnailBytes = mediaItem.thumbnail instanceof Uint8Array
    ? mediaItem.thumbnail
    : (typeof mediaItem.thumbnailBase64 === 'string' && mediaItem.thumbnailBase64
      ? base64ToUint8Array(mediaItem.thumbnailBase64)
      : new Uint8Array());
  let payloadBytes = new Uint8Array();
  if (!hasPersistedDiskUri) {
    if (mediaItem.payload?.case === 'inlineData' && mediaItem.payload?.value instanceof Uint8Array) {
      payloadBytes = mediaItem.payload.value;
    } else if (typeof mediaItem.payloadBase64 === 'string' && mediaItem.payloadBase64) {
      payloadBytes = base64ToUint8Array(mediaItem.payloadBase64);
    }
  }

  return {
    $typeName: String(mediaItem.$typeName || 'exa.codeium_common_pb.Media'),
    mimeType: String(mediaItem.mimeType || 'application/octet-stream'),
    description: String(mediaItem.description || ''),
    displayName: String(mediaItem.displayName || ''),
    uri,
    sourceUri: String(mediaItem.sourceUri || ''),
    mediaId: String(mediaItem.mediaId || ''),
    durationSeconds: Number(mediaItem.durationSeconds || 0),
    startTimeMs: toSafeBigInt(mediaItem.startTimeMs),
    endTimeMs: toSafeBigInt(mediaItem.endTimeMs),
    fps: Number(mediaItem.fps || 0),
    mediaResolution: Number(mediaItem.mediaResolution || 0),
    refOrigin: Number(mediaItem.refOrigin || 0),
    visibleCells: typeof mediaItem.visibleCells === 'string' ? mediaItem.visibleCells : '',
    thumbnail: thumbnailBytes,
    payload: {
      case: 'inlineData',
      value: payloadBytes,
    },
    contentLayers: Array.isArray(mediaItem.contentLayers) ? mediaItem.contentLayers : [],
    documentContentLayers: Array.isArray(mediaItem.documentContentLayers) ? mediaItem.documentContentLayers : [],
    spreadsheetContentLayers: Array.isArray(mediaItem.spreadsheetContentLayers) ? mediaItem.spreadsheetContentLayers : [],
  };
}

// Восстанавливает сериализованное вложение обратно в объект MediaSchema с настоящими Uint8Array и BigInt.
function deserializeMediaAttachment(serializedMedia) {
  return normalizeProtoMediaObject(serializedMedia);
}

// Приводит блок вложений элемента очереди к безопасному нормализованному виду (или null, если вложений нет).
function sanitizeAttachmentsBundle(rawAttachments) {
  if (!rawAttachments || typeof rawAttachments !== 'object') {
    return null;
  }
  const media = Array.isArray(rawAttachments.media)
    ? rawAttachments.media.map(serializeMediaAttachment).filter(Boolean)
    : [];
  const lexicalStateJson =
    rawAttachments.lexicalStateJson &&
    typeof rawAttachments.lexicalStateJson === 'object' &&
    rawAttachments.lexicalStateJson.root
      ? rawAttachments.lexicalStateJson
      : null;
  const reviewComments =
    rawAttachments.reviewComments && typeof rawAttachments.reviewComments === 'object'
      ? rawAttachments.reviewComments
      : null;
  const attachedContext =
    rawAttachments.attachedContext &&
    typeof rawAttachments.attachedContext === 'object' &&
    rawAttachments.attachedContext.entries &&
    typeof rawAttachments.attachedContext.entries === 'object'
      ? rawAttachments.attachedContext
      : null;

  const hasAnyAttachment = Boolean(
    media.length > 0 ||
    lexicalStateJson ||
    reviewComments ||
    attachedContext
  );
  if (!hasAnyAttachment) {
    return null;
  }
  return {
    lexicalStateJson,
    media,
    reviewComments,
    attachedContext,
  };
}

// Валидирует и приводит к безопасному виду сохранённые элементы очереди из хранилища.
function sanitizeStoredItems(rawItems, shouldMarkRecovered = false) {
  if (!Array.isArray(rawItems)) {
    return [];
  }
  const sanitized = [];
  for (let itemIndex = 0; itemIndex < rawItems.length; itemIndex += 1) {
    const rawItem = rawItems[itemIndex];
    if (!rawItem || typeof rawItem !== 'object') {
      continue;
    }
    const itemText = typeof rawItem.text === 'string' ? rawItem.text : '';
    const attachments = sanitizeAttachmentsBundle(rawItem.attachments);
    if (!extraSendCore.hasQueueablePayload(itemText, attachments)) {
      continue;
    }
    let mode = 'timer';
    if (rawItem.mode === 'quota-reset') {
      mode = 'quota-reset';
    } else if (rawItem.mode === 'queue') {
      mode = 'queue';
    }
    const isKnownStatus = ['pending', 'missed', 'failed'].includes(rawItem.status);
    const status = isKnownStatus ? rawItem.status : 'pending';
    let pool = '';
    if (mode === 'quota-reset') {
      pool = rawItem.pool === 'claude' ? 'claude' : 'gemini';
    }
    const baseline = mode === 'quota-reset' && rawItem.baseline && typeof rawItem.baseline === 'object'
      ? rawItem.baseline
      : null;
    const rawEffort = String(rawItem.effortOverride || '').toLowerCase();
    const effortOverride = ['low', 'medium', 'high', 'xhigh'].includes(rawEffort) ? rawEffort : '';
    const modelOverride = rawItem.modelOverride && typeof rawItem.modelOverride === 'object'
      ? {
        modelFamilyKey: String(rawItem.modelOverride.modelFamilyKey || 'keep'),
        plannerFamilyKey: String(rawItem.modelOverride.plannerFamilyKey || ''),
        effortKey: String(rawItem.modelOverride.effortKey || effortOverride || 'keep'),
        label: String(rawItem.modelOverride.label || ''),
      }
      : null;

    sanitized.push({
      id: String(rawItem.id || `es-${Date.now()}-${itemIndex}`),
      text: itemText,
      attachments,
      mode,
      status,
      cascadeId: String(rawItem.cascadeId || HOME_CHAT_ID),
      chatTitle: String(rawItem.chatTitle || ''),
      createdAt: Number(rawItem.createdAt || Date.now()),
      enqueuedAt: Number(rawItem.enqueuedAt || rawItem.createdAt || Date.now()),
      sendAt: mode === 'timer' ? Number(rawItem.sendAt || 0) : 0,
      pool,
      baseline,
      effortOverride,
      modelOverride,
      resetConfirmedAt: Number(rawItem.resetConfirmedAt || 0),
      retries: Number(rawItem.retries || 0),
      lastError: String(rawItem.lastError || ''),
      waitHint: '',
      nextAttemptAt: 0,
      recoveredFromStorage: Boolean(shouldMarkRecovered || rawItem.recoveredFromStorage),
    });
  }
  return sanitized;
}

// ============================================================================
// 4. Хранилище очереди, уведомления и звуковой отклик
// ============================================================================

// Сохраняет очередь, группы мультирассылки и последние предпочтения синхронно в localStorage и с дебаунсом в ctx.storage.
function persistQueue() {
  const payload = {
    version: 3,
    paused: isQueuePaused,
    updatedAt: Date.now(),
    broadcastGroups: broadcastGroups.slice(0, MAX_BROADCAST_GROUPS),
    broadcastPrefs: lastBroadcastPrefs,
    items: queueItems.map((item) => ({
      id: item.id,
      text: item.text,
      attachments: item.attachments || null,
      mode: item.mode,
      status: item.status,
      cascadeId: item.cascadeId,
      chatTitle: item.chatTitle,
      createdAt: item.createdAt,
      enqueuedAt: item.enqueuedAt,
      sendAt: item.sendAt,
      pool: item.pool,
      baseline: item.baseline,
      effortOverride: item.effortOverride || '',
      modelOverride: item.modelOverride || null,
      resetConfirmedAt: item.resetConfirmedAt,
      retries: item.retries,
      lastError: item.lastError,
    })),
  };

  try {
    localStorage.setItem(LOCAL_STORAGE_QUEUE_KEY, JSON.stringify(payload));
  } catch {
    // При переполнении квоты localStorage сохраняем облегчённую копию; полная версия уйдёт в ctx.storage.
    try {
      const compactPayload = {
        ...payload,
        items: extraSendCore.stripHeavyMediaForLocalStorage(payload.items),
      };
      localStorage.setItem(LOCAL_STORAGE_QUEUE_KEY, JSON.stringify(compactPayload));
    } catch {
      // Если localStorage полностью недоступен, полагаемся на файловое хранилище ctx.storage.
    }
  }

  try {
    localStorage.setItem(LOCAL_STORAGE_GROUPS_KEY, JSON.stringify(broadcastGroups));
    localStorage.setItem(LOCAL_STORAGE_BROADCAST_PREFS_KEY, JSON.stringify(lastBroadcastPrefs));
  } catch {
    // Ошибка записи зеркала групп в localStorage не критична — данные дублируются в ctx.storage.
  }

  if (saveQueueTimerId) {
    clearTimeout(saveQueueTimerId);
  }
  saveQueueTimerId = setTimeout(() => {
    saveQueueTimerId = 0;
    if (isDisposed) {
      return;
    }
    ctx.storage.set(payload).catch(() => {
      // Ошибка записи на диск не должна прерывать работу UI; локальное зеркало уже обновлено.
    });
  }, STORAGE_PERSIST_DEBOUNCE_MS);
}

// Нормализует сохранённые предпочтения последнего запуска мультирассылки.
function sanitizeBroadcastPrefs(rawPrefs) {
  const safeChatIds = Array.isArray(rawPrefs?.chatIds)
    ? Array.from(new Set(rawPrefs.chatIds.map((id) => String(id || '').trim()).filter((id) => id && id !== HOME_CHAT_ID)))
    : [];
  const safeModelFamily = String(rawPrefs?.modelFamily || 'keep').trim() || 'keep';
  const safePlannerFamily = String(rawPrefs?.plannerFamily || '').trim();
  const rawEffort = String(rawPrefs?.effort || 'keep').toLowerCase();
  const safeEffort = ['keep', 'low', 'medium', 'high', 'xhigh'].includes(rawEffort) ? rawEffort : 'keep';
  const rawDelivery = String(rawPrefs?.deliveryMode || 'now');
  const safeDelivery = ['now', 'quota-reset', 'timer'].includes(rawDelivery) ? rawDelivery : 'now';
  return {
    chatIds: safeChatIds,
    modelFamily: safeModelFamily,
    plannerFamily: safePlannerFamily,
    effort: safeEffort,
    deliveryMode: safeDelivery,
  };
}

// Загружает наиболее свежую копию очереди и групп мультирассылки из localStorage и ctx.storage при старте мода.
async function loadPersistedQueue() {
  let localStorageData = null;
  try {
    const rawJson = localStorage.getItem(LOCAL_STORAGE_QUEUE_KEY);
    if (rawJson) {
      localStorageData = JSON.parse(rawJson);
    }
  } catch {
    // Повреждённый JSON в localStorage игнорируем и пробуем восстановиться из ctx.storage.
  }

  let hostStorageData = null;
  try {
    hostStorageData = await ctx.storage.get();
  } catch {
    // При недоступности хост-хранилища используем локальное зеркало.
  }

  const localUpdatedAt = Number(localStorageData?.updatedAt || 0);
  const hostUpdatedAt = Number(hostStorageData?.updatedAt || 0);
  let chosenSource = null;
  if (hostUpdatedAt >= localUpdatedAt && Array.isArray(hostStorageData?.items)) {
    chosenSource = hostStorageData;
  } else if (Array.isArray(localStorageData?.items)) {
    chosenSource = localStorageData;
  }

  if (chosenSource) {
    isQueuePaused = Boolean(chosenSource.paused);
    queueItems = sanitizeStoredItems(chosenSource.items, true);
    if (Array.isArray(chosenSource.broadcastGroups)) {
      broadcastGroups = extraSendCore.sanitizeBroadcastGroups(chosenSource.broadcastGroups);
    }
    if (chosenSource.broadcastPrefs && typeof chosenSource.broadcastPrefs === 'object') {
      lastBroadcastPrefs = sanitizeBroadcastPrefs(chosenSource.broadcastPrefs);
    }
    const nowMs = Date.now();
    let hasStatusChanges = false;
    for (let itemIndex = 0; itemIndex < queueItems.length; itemIndex += 1) {
      const item = queueItems[itemIndex];
      if (item.mode === 'timer' && item.status === 'pending') {
        const evaluation = extraSendCore.evaluateScheduledItem(item, settings, nowMs);
        if (evaluation.missed) {
          item.status = 'missed';
          hasStatusChanges = true;
        }
      }
    }
    if (hasStatusChanges) {
      persistQueue();
    }
  }

  if (broadcastGroups.length === 0) {
    try {
      const rawGroupsJson = localStorage.getItem(LOCAL_STORAGE_GROUPS_KEY);
      if (rawGroupsJson) {
        broadcastGroups = extraSendCore.sanitizeBroadcastGroups(JSON.parse(rawGroupsJson));
      }
    } catch {
      // Некорректный JSON групп в localStorage безопасно пропускаем.
    }
  }
  if (lastBroadcastPrefs.chatIds.length === 0) {
    try {
      const rawPrefsJson = localStorage.getItem(LOCAL_STORAGE_BROADCAST_PREFS_KEY);
      if (rawPrefsJson) {
        lastBroadcastPrefs = sanitizeBroadcastPrefs(JSON.parse(rawPrefsJson));
      }
    } catch {
      // Некорректный JSON предпочтений рассылки в localStorage безопасно пропускаем.
    }
  }
  syncQueueBar(true);
}

// Показывает ненавязчивый всплывающий тост в правом нижнем углу окна.
function showToast(message, tone = 'info', durationMs = TOAST_DEFAULT_DURATION_MS) {
  if (isDisposed) {
    return;
  }
  if (toastHideTimerId) {
    clearTimeout(toastHideTimerId);
    toastHideTimerId = 0;
  }
  if (!toastElement || !toastElement.isConnected) {
    toastElement = document.createElement('div');
    toastElement.className = 'ag-cr-es-toast';
    toastElement.setAttribute('data-ag-cr-owned', '1');
    document.body.appendChild(toastElement);
  }
  toastElement.className = `ag-cr-es-toast is-${tone}`;
  toastElement.innerHTML = `<span class="ag-cr-es-toast-dot"></span><span>${escapeHtml(message)}</span>`;
  // Принудительный reflow гарантирует запуск CSS-перехода даже в фоновых вкладках Chromium.
  void toastElement.offsetWidth;
  toastElement.classList.add('is-visible');

  toastHideTimerId = setTimeout(() => {
    toastHideTimerId = 0;
    if (!toastElement) {
      return;
    }
    toastElement.classList.remove('is-visible');
    const staleToast = toastElement;
    setTimeout(() => {
      if (staleToast === toastElement && !toastHideTimerId) {
        try {
          staleToast.remove();
        } catch {
          // Узел мог уже быть удалён при выгрузке мода.
        }
        toastElement = null;
      }
    }, TOAST_HIDE_ANIMATION_MS);
  }, durationMs);
}

// Воспроизводит короткий мягкий звуковой сигнал через Web Audio API (если включено в настройках).
function playSoftChime() {
  if (!settings.soundOnSend) {
    return;
  }
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      return;
    }
    const audioContext = new AudioContextClass();
    const oscillator = audioContext.createOscillator();
    const gainNode = audioContext.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(587.33, audioContext.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(880, audioContext.currentTime + 0.11);
    gainNode.gain.setValueAtTime(0.0001, audioContext.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.06, audioContext.currentTime + 0.02);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + 0.24);
    oscillator.connect(gainNode);
    gainNode.connect(audioContext.destination);
    oscillator.start();
    oscillator.stop(audioContext.currentTime + 0.26);
    setTimeout(() => {
      try {
        audioContext.close();
      } catch {
        // Контекст мог уже закрыться браузером автоматически.
      }
    }, 400);
  } catch {
    // Web Audio может быть заблокирован политикой автовоспроизведения.
  }
}

// Отправляет системное уведомление браузера/Electron, если пользователь выдал разрешение.
function sendDesktopNotice(title, body) {
  if (!settings.desktopNotifyOnSend) {
    return;
  }
  try {
    if (typeof Notification === 'function' && Notification.permission === 'granted') {
      new Notification(title, {
        body: String(body || '').slice(0, DESKTOP_NOTICE_MAX_LENGTH),
        silent: true,
      });
    }
  } catch {
    // Системные уведомления могут быть недоступны в текущей среде webview.
  }
}

// ============================================================================
// 5. Взаимодействие с Antigravity (React Fiber, DOM, Lexical, RPC, навигация)
// ============================================================================

// Находит корневой узел дерева React Fiber, привязанный к #root Antigravity.
function findReactRootFiber() {
  const rootElement = document.getElementById('root') || document.body?.firstElementChild;
  if (!rootElement) {
    return null;
  }
  const reactRootKey = Object.keys(rootElement).find(
    (propKey) => propKey.startsWith('__reactContainer') || propKey.startsWith('__reactFiber')
  );
  if (!reactRootKey) {
    return null;
  }
  return rootElement[reactRootKey]?.current || rootElement[reactRootKey] || null;
}

// Обходит дерево React Fiber от #root, чтобы найти Router, RPC-клиент, модели, траектории и настройки очереди.
function scanAntigravityContexts(force = false) {
  const nowMs = Date.now();
  const hasAllPrimary = Boolean(
    cachedRouter && cachedRpcClient && cachedTrajectoriesContext && cachedPrefStore
  );
  if (!force && hasAllPrimary && nowMs - lastFiberScanAt < FIBER_SCAN_CACHE_TTL_MS) {
    return;
  }
  if (!force && nowMs - lastFiberScanAt < FIBER_SCAN_MIN_INTERVAL_MS) {
    return;
  }
  lastFiberScanAt = nowMs;

  try {
    const startFiber = findReactRootFiber();
    if (!startFiber) {
      return;
    }

    let foundRouter = null;
    let foundRpcClient = null;
    let foundModelContext = null;
    let foundTrajectoriesContext = null;
    let foundPrefStore = null;
    let foundInputComponentConfig = null;
    const stack = [startFiber];
    let visitedCount = 0;

    while (stack.length > 0 && visitedCount < FIBER_SCAN_MAX_STEPS) {
      visitedCount += 1;
      const fiber = stack.pop();
      if (!fiber) {
        continue;
      }
      const contextValue = fiber.memoizedProps?.value;
      if (contextValue && typeof contextValue === 'object') {
        if (!foundRouter && typeof contextValue.navigate === 'function' && contextValue.routesByPath) {
          foundRouter = contextValue;
        }
        if (
          !foundRpcClient &&
          typeof contextValue.getUserStatus === 'function' &&
          typeof contextValue.sendUserCascadeMessage === 'function'
        ) {
          foundRpcClient = contextValue;
        }
        if (!foundModelContext && typeof contextValue.refreshModels === 'function') {
          foundModelContext = contextValue;
        }
        if (
          !foundTrajectoriesContext &&
          typeof contextValue.peek === 'function' &&
          typeof contextValue.subscribe === 'function'
        ) {
          foundTrajectoriesContext = contextValue;
        }
        if (!foundPrefStore) {
          if (typeof contextValue.getPrefValue === 'function') {
            foundPrefStore = contextValue;
          } else if (typeof contextValue.getState === 'function') {
            try {
              const prefState = contextValue.getState();
              if (prefState && typeof prefState.getPrefValue === 'function') {
                foundPrefStore = contextValue;
              }
            } catch {
              // Сторонний store может требовать аргументов; просто пропускаем.
            }
          }
        }
        if (!foundInputComponentConfig && typeof contextValue.get === 'function') {
          try {
            const inputCfg = contextValue.get('inputComponent');
            if (inputCfg && typeof inputCfg === 'object') {
              foundInputComponentConfig = inputCfg;
            }
          } catch {
            // Игнорируем нецелевые Map-подобные контексты.
          }
        }
        if (
          foundRouter &&
          foundRpcClient &&
          foundModelContext &&
          foundTrajectoriesContext &&
          foundPrefStore &&
          foundInputComponentConfig
        ) {
          break;
        }
      }
      if (fiber.child) {
        stack.push(fiber.child);
      }
      if (fiber.sibling) {
        stack.push(fiber.sibling);
      }
    }

    if (foundRouter) {
      cachedRouter = foundRouter;
    }
    if (foundRpcClient) {
      cachedRpcClient = foundRpcClient;
    }
    if (foundModelContext) {
      cachedModelContext = foundModelContext;
    }
    if (foundTrajectoriesContext) {
      cachedTrajectoriesContext = foundTrajectoriesContext;
    }
    if (foundPrefStore) {
      cachedPrefStore = foundPrefStore;
    }
    if (foundInputComponentConfig) {
      cachedInputComponentConfig = foundInputComponentConfig;
    }
  } catch {
    // Структура React Fiber может временно перестраиваться во время горячей перезагрузки.
  }
}

// Возвращает кэшированный экземпляр TanStack Router Antigravity.
function findAntigravityRouter() {
  if (!cachedRouter) {
    scanAntigravityContexts(false);
  }
  return cachedRouter;
}

// Возвращает кэшированный Connect RPC-клиент Antigravity.
function findAntigravityRpcClient() {
  if (!cachedRpcClient) {
    scanAntigravityContexts(false);
  }
  return cachedRpcClient;
}

// Возвращает контекст выбора моделей Antigravity (нужен для программного refreshModels).
function findAntigravityModelContext() {
  scanAntigravityContexts(false);
  return cachedModelContext;
}

// Возвращает TrajectoriesContextProvider для чтения живой нативной очереди pendingAgentMessages любого чата.
function findAntigravityTrajectoriesContext() {
  if (!cachedTrajectoriesContext) {
    scanAntigravityContexts(false);
  }
  return cachedTrajectoriesContext;
}

// Читает активную стратегию доставки нативной очереди Antigravity (2 = WHEN_IDLE, 1 = NEXT_INVOCATION).
function readNativeDeliveryStrategy() {
  if (!cachedPrefStore || !cachedInputComponentConfig) {
    scanAntigravityContexts(false);
  }
  try {
    let rawPrefValue;
    if (cachedPrefStore) {
      if (typeof cachedPrefStore.getPrefValue === 'function') {
        rawPrefValue = cachedPrefStore.getPrefValue('queuedMessageDeliveryStrategy');
      } else if (typeof cachedPrefStore.getState === 'function') {
        rawPrefValue = cachedPrefStore.getState()?.getPrefValue?.('queuedMessageDeliveryStrategy');
      }
    }
    if (rawPrefValue === NATIVE_DELIVERY_WHEN_IDLE || rawPrefValue === 'WHEN_IDLE') {
      return NATIVE_DELIVERY_WHEN_IDLE;
    }
    if (rawPrefValue === NATIVE_DELIVERY_NEXT_INVOCATION || rawPrefValue === 'NEXT_INVOCATION') {
      return NATIVE_DELIVERY_NEXT_INVOCATION;
    }
  } catch {
    // При недоступности хранилища настроек используем системный fallback Antigravity.
  }
  const sendImmediatelyDefault = Boolean(cachedInputComponentConfig?.sendImmediatelyByDefault);
  return sendImmediatelyDefault ? NATIVE_DELIVERY_NEXT_INVOCATION : NATIVE_DELIVERY_WHEN_IDLE;
}

// Проверяет, включена ли в настройках Antigravity нативная очередь сообщений (WHEN_IDLE).
function isNativeQueueEnabled() {
  if (!cachedInputComponentConfig) {
    scanAntigravityContexts(false);
  }
  if (cachedInputComponentConfig?.enableMidTurnQueueing === false) {
    return false;
  }
  return readNativeDeliveryStrategy() === NATIVE_DELIVERY_WHEN_IDLE;
}

// Возвращает массив ожидающих сообщений в нативной очереди Antigravity (WHEN_IDLE) для указанного чата.
function getNativeQueuedMessages(cascadeId) {
  if (!cascadeId || cascadeId === HOME_CHAT_ID) {
    return [];
  }
  const trajCtx = findAntigravityTrajectoriesContext();
  if (!trajCtx || typeof trajCtx.peek !== 'function') {
    return [];
  }
  try {
    const agentState = trajCtx.peek(cascadeId)?.getState?.();
    const pendingList = agentState?.pendingAgentMessages;
    if (!Array.isArray(pendingList) || pendingList.length === 0) {
      return [];
    }
    const whenIdleList = pendingList.filter(
      (msg) => msg && (msg.deliveryStrategy === NATIVE_DELIVERY_WHEN_IDLE || msg.deliveryStrategy === 'WHEN_IDLE')
    );
    if (whenIdleList.length > 0) {
      lastNativeQueueNonEmptyAt[cascadeId] = Date.now();
    }
    return whenIdleList;
  } catch {
    // Контекст траектории мог не успеть гидрироваться для фонового чата.
    return [];
  }
}

// Проверяет, есть ли у указанного чата ожидающие сообщения в очереди Extra Send.
function hasPendingExtraSendItems(cascadeId) {
  const targetId = String(cascadeId || HOME_CHAT_ID);
  return queueItems.some((item) => item.cascadeId === targetId && item.status === 'pending');
}

// Возвращает живой каталог семейств моделей с индивидуальными уровнями размышления из ModelContext/Redux.
function readLiveModelCatalog() {
  const reduxState = ctx.state.getReduxState();
  const userStatus = reduxState?.userStatus?.userStatus || reduxState?.userStatus || null;
  const clientModelConfigs = userStatus?.cascadeModelConfigData?.clientModelConfigs || [];
  const modelCtx = findAntigravityModelContext();
  const modelFamilies = extraSendCore.buildModelFamiliesCatalog(
    modelCtx?.groups || null,
    modelCtx?.effortIndex || null,
    clientModelConfigs,
    modelCtx?.orchestratorPlanners || null
  );
  return { modelFamilies, clientModelConfigs };
}

// Переключает селектор модели и уровня размышления целевого чата в Redux (Вариант Б) и возвращает итоговый planModel.
function applyChatModelAndEffortSelection(cascadeId, selection) {
  const normalizedSelection = typeof selection === 'string'
    ? { modelFamilyKey: 'keep', plannerFamilyKey: '', effortKey: selection }
    : {
      modelFamilyKey: String(selection?.modelFamilyKey || 'keep'),
      plannerFamilyKey: String(selection?.plannerFamilyKey || ''),
      effortKey: String(selection?.effortKey || 'keep').toLowerCase(),
    };

  const reduxStore = ctx.state.findReduxStore();
  const reduxState = reduxStore?.getState?.() || ctx.state.getReduxState();
  const { modelFamilies, clientModelConfigs } = readLiveModelCatalog();
  const currentModelValue = extraSendCore.resolveModelValueForChat(reduxState, cascadeId);
  const currentOrchValue = Number(reduxState?.modelSelection?.orchestratorByConversation?.[cascadeId] || 0);

  const resolution = extraSendCore.resolveBroadcastTargetModel(
    modelFamilies,
    clientModelConfigs,
    currentModelValue,
    currentOrchValue,
    normalizedSelection
  );

  const hasOverride =
    normalizedSelection.modelFamilyKey !== 'keep' ||
    (normalizedSelection.effortKey && normalizedSelection.effortKey !== 'keep');

  if (
    reduxStore &&
    typeof reduxStore.dispatch === 'function' &&
    cascadeId &&
    cascadeId !== HOME_CHAT_ID &&
    hasOverride
  ) {
    try {
      if (resolution.isOrchestrator) {
        if (resolution.modelValue > 0 && resolution.modelValue !== currentModelValue) {
          reduxStore.dispatch({
            type: 'modelSelection/modelPicked',
            payload: {
              conversationId: cascadeId,
              model: resolution.modelValue,
              fallbackConversationId: cascadeId,
            },
          });
        }
        if (resolution.orchestratorModelValue > 0) {
          reduxStore.dispatch({
            type: 'modelSelection/orchestratorModelPicked',
            payload: {
              conversationId: cascadeId,
              model: resolution.orchestratorModelValue,
            },
          });
        }
      } else if (resolution.modelValue > 0) {
        // fallbackConversationId обновляет только byConversation[cascadeId], не затирая глобальный default.
        reduxStore.dispatch({
          type: 'modelSelection/modelPicked',
          payload: {
            conversationId: cascadeId,
            model: resolution.modelValue,
            fallbackConversationId: cascadeId,
          },
        });
      }
    } catch {
      // Если Redux action не принят, всё равно передадим planModel напрямую в RPC-запросе.
    }
  }
  return resolution;
}

// Считывает уже отрендеренные в сайдбаре эмодзи чатов (например от мода Emoji Chat), если они есть.
function readLiveSidebarEmojisMap() {
  const emojiMap = new Map();
  try {
    const prefixes = document.querySelectorAll('[data-ag-cr-ec-prefix="1"][data-ec-cascade-id]');
    for (let i = 0; i < prefixes.length; i += 1) {
      const el = prefixes[i];
      const cascadeId = el.getAttribute('data-ec-cascade-id');
      const emoji = el.getAttribute('data-ec-emoji');
      if (cascadeId && emoji) {
        emojiMap.set(cascadeId, emoji);
      }
    }
  } catch {
    // Отсутствие эмодзи-префиксов безопасно игнорируется.
  }
  return emojiMap;
}

// Возвращает нативную древовидную структуру проектов и чатов сайдбара (без архивных и сабагентов).
function listAvailableBroadcastChats() {
  const reduxState = ctx.state.getReduxState();
  const summariesBundle = ctx.state.getTrajectorySummaries();
  const mergedSummaries = {
    ...(summariesBundle?.fallback || {}),
    ...(summariesBundle?.primary || {}),
  };
  const indexes = reduxState?.trajectorySummaries?.indexes || {};
  const sidebarIndex = indexes.sidebar && typeof indexes.sidebar === 'object' ? indexes.sidebar : null;
  const archivedIndex = indexes.archived && typeof indexes.archived === 'object' ? indexes.archived : null;
  const pinnedIndex = indexes.pinned && typeof indexes.pinned === 'object' ? indexes.pinned : null;
  const hasSidebarFilter = Boolean(sidebarIndex && Object.keys(sidebarIndex).length > 0);

  const projects = Array.isArray(reduxState?.sidebarProjects?.projects) ? reduxState.sidebarProjects.projects : [];
  const projectNameById = new Map();
  const projectOrderById = new Map();
  for (let i = 0; i < projects.length; i += 1) {
    const project = projects[i];
    if (project?.id) {
      projectNameById.set(String(project.id), String(project.name || ''));
      projectOrderById.set(String(project.id), i);
    }
  }

  const activeChatId = getCurrentChatId();
  const activeProjectId = activeChatId && activeChatId !== HOME_CHAT_ID
    ? (resolveProjectIdForChat(activeChatId) || 'outside-of-project')
    : '';
  const { modelFamilies, clientModelConfigs } = readLiveModelCatalog();
  const sidebarEmojis = readLiveSidebarEmojisMap();

  const chats = [];
  for (const [cascadeId, summary] of Object.entries(mergedSummaries)) {
    if (!cascadeId || cascadeId === HOME_CHAT_ID || !summary || typeof summary !== 'object') {
      continue;
    }
    if (archivedIndex && archivedIndex[cascadeId]) {
      continue;
    }
    if (hasSidebarFilter && !sidebarIndex[cascadeId] && cascadeId !== activeChatId) {
      continue;
    }
    const rawTitle = String(summary.summary || '').trim();
    if (!rawTitle) {
      continue;
    }
    const rawProjectId = String(summary.trajectoryMetadata?.projectId || resolveProjectIdForChat(cascadeId) || '');
    const projectId = rawProjectId && rawProjectId !== 'outside-of-project' && projectNameById.has(rawProjectId)
      ? rawProjectId
      : 'outside-of-project';
    const projectName = projectId === 'outside-of-project'
      ? tr('Вне проекта', 'Outside of project')
      : (projectNameById.get(projectId) || tr('Вне проекта', 'Outside of project'));
    const lastModifiedSec = extraSendCore.parseTimestampSec(summary.lastModifiedTime || summary.createdTime);
    const currentModelValue = extraSendCore.resolveModelValueForChat(reduxState, cascadeId);
    const currentOrchValue = Number(reduxState?.modelSelection?.orchestratorByConversation?.[cascadeId] || 0);
    const matchedConfig = clientModelConfigs.find(
      (cfg) => extraSendCore.extractModelConfigValue(cfg) === currentModelValue
    );
    const parsedModel = extraSendCore.parseModelFamilyAndEffort(
      matchedConfig?.label || '',
      matchedConfig?.modelId || ''
    );
    const isRunning = Boolean(ctx.state.isSummaryRunning(summary) || ctx.state.isSummaryWaiting(summary));
    const isPinned = Boolean(pinnedIndex && pinnedIndex[cascadeId]);
    const nativeQueueCount = getNativeQueuedMessages(cascadeId).length;
    const extraSendCount = queueItems.filter(
      (item) => item.cascadeId === cascadeId && item.status === 'pending'
    ).length;

    chats.push({
      cascadeId,
      title: rawTitle.slice(0, CHAT_TITLE_MAX_LENGTH),
      emoji: sidebarEmojis.get(cascadeId) || '',
      projectId,
      projectName,
      isCurrentProject: Boolean(activeProjectId && projectId === activeProjectId),
      isCurrentChat: cascadeId === activeChatId,
      isPinned,
      lastModifiedSec,
      isRunning,
      nativeQueueCount,
      extraSendCount,
      currentModelValue,
      currentOrchValue,
      currentModelLabel: String(matchedConfig?.label || ''),
      familyName: parsedModel.familyName,
      currentEffortKey: parsedModel.effortKey,
      isOrchestrator: parsedModel.isOrchestrator,
    });
  }

  // Группируем чаты по проектам в нативном порядке сайдбара (активный проект первым, «Вне проекта» последним).
  const groupMap = new Map();
  for (let i = 0; i < chats.length; i += 1) {
    const chat = chats[i];
    let group = groupMap.get(chat.projectId);
    if (!group) {
      group = {
        projectId: chat.projectId,
        projectName: chat.projectName,
        isCurrentProject: chat.isCurrentProject,
        isOutsideProject: chat.projectId === 'outside-of-project',
        order: projectOrderById.has(chat.projectId) ? projectOrderById.get(chat.projectId) : 9999,
        latestModifiedSec: 0,
        chats: [],
      };
      groupMap.set(chat.projectId, group);
    }
    group.chats.push(chat);
    if (chat.lastModifiedSec > group.latestModifiedSec) {
      group.latestModifiedSec = chat.lastModifiedSec;
    }
  }

  const projectGroups = Array.from(groupMap.values());
  for (let i = 0; i < projectGroups.length; i += 1) {
    projectGroups[i].chats.sort((first, second) => {
      if (first.isPinned !== second.isPinned) {
        return first.isPinned ? -1 : 1;
      }
      if (first.lastModifiedSec !== second.lastModifiedSec) {
        return second.lastModifiedSec - first.lastModifiedSec;
      }
      return first.title.localeCompare(second.title);
    });
  }

  projectGroups.sort((first, second) => {
    if (first.isCurrentProject !== second.isCurrentProject) {
      return first.isCurrentProject ? -1 : 1;
    }
    if (first.isOutsideProject !== second.isOutsideProject) {
      return first.isOutsideProject ? 1 : -1;
    }
    if (first.latestModifiedSec !== second.latestModifiedSec) {
      return second.latestModifiedSec - first.latestModifiedSec;
    }
    return first.order - second.order;
  });

  return {
    chats,
    projectGroups,
    activeProjectId,
    activeProjectName: projectNameById.get(activeProjectId) || '',
    clientModelConfigs,
    modelFamilies,
  };
}

// Определяет projectId для указанного чата, чтобы TanStack Router открывал правильный проект.
function resolveProjectIdForChat(cascadeId) {
  if (!cascadeId || cascadeId === HOME_CHAT_ID) {
    return '';
  }
  try {
    const reduxState = ctx.state.getReduxState();
    const summary =
      reduxState?.trajectorySummaries?.summaries?.[cascadeId] ||
      reduxState?.cascadeTrajectorySummaries?.[cascadeId];
    const directProjectId = summary?.trajectoryMetadata?.projectId;
    if (directProjectId && String(directProjectId).trim()) {
      return String(directProjectId).trim();
    }

    const workspaceUris = summary?.trajectoryMetadata?.workspaceUris || [];
    const projects = reduxState?.sidebarProjects?.projects;
    if (Array.isArray(projects) && workspaceUris.length > 0) {
      for (let projectIndex = 0; projectIndex < projects.length; projectIndex += 1) {
        const project = projects[projectIndex];
        const folderUris = Array.isArray(project?.folderUris) ? project.folderUris : [];
        if (folderUris.some((folderUri) => workspaceUris.includes(folderUri))) {
          return String(project.id || '');
        }
      }
    }
  } catch {
    // Если метаданные проекта недоступны, переходим в чат без query-параметра project.
  }
  return '';
}

// Проверяет, свёрнуто ли или скрыто окно Antigravity (тогда offsetWidth/offsetHeight равны 0).
function isWindowHiddenOrMinimized() {
  return Boolean(
    document.hidden ||
    (window.innerWidth > 0 && window.innerWidth < WINDOW_MINIMIZED_SIZE_PX) ||
    (window.innerHeight > 0 && window.innerHeight < WINDOW_MINIMIZED_SIZE_PX)
  );
}

// Проверяет, что DOM-узел реально смонтирован в основном окне (работает и при свёрнутом окне).
function isMountedPrimaryElement(element) {
  if (!element || !element.isConnected) {
    return false;
  }
  if (element.hidden || element.getAttribute?.('data-visible') === 'false') {
    return false;
  }
  if (element.closest?.('[hidden], [data-visible="false"]')) {
    return false;
  }
  if (ctx.dom.isSecondaryPaneNode(element)) {
    return false;
  }
  try {
    if (getComputedStyle(element).display === 'none') {
      return false;
    }
  } catch {
    // Элемент мог отмонтироваться в момент чтения стилей.
  }
  return true;
}

// Находит корневой контейнер активного (или конкретно запрошенного) чата, включая фоновый режим.
function findActiveChatRoot(preferredCascadeId = '') {
  const preferredId = preferredCascadeId && preferredCascadeId !== HOME_CHAT_ID
    ? String(preferredCascadeId)
    : '';
  const conversationViews = document.querySelectorAll('[data-testid="conversation-view"]');

  if (preferredId) {
    for (let viewIndex = 0; viewIndex < conversationViews.length; viewIndex += 1) {
      const viewElement = conversationViews[viewIndex];
      if (viewElement.getAttribute('data-cascade-id') !== preferredId) {
        continue;
      }
      if (ctx.dom.isSecondaryPaneNode(viewElement)) {
        continue;
      }
      if (ctx.dom.isVisuallyVisible(viewElement, 160, 140) || isMountedPrimaryElement(viewElement)) {
        return viewElement;
      }
    }
    return null;
  }

  const visibleChatRoot = ctx.dom.findVisibleChatRoot();
  if (visibleChatRoot) {
    return visibleChatRoot;
  }

  // Запасной поиск для свёрнутого окна или когда чат перекрыт боковой страницей мода.
  const routeMatch = String(location?.pathname || '').match(CHAT_ROUTE_PATH_RE);
  const routeChatId = routeMatch ? routeMatch[1] : '';
  let fallbackView = null;
  for (let viewIndex = 0; viewIndex < conversationViews.length; viewIndex += 1) {
    const viewElement = conversationViews[viewIndex];
    if (!isMountedPrimaryElement(viewElement)) {
      continue;
    }
    if (routeChatId && viewElement.getAttribute('data-cascade-id') === routeChatId) {
      return viewElement;
    }
    if (!fallbackView) {
      fallbackView = viewElement;
    }
  }
  return fallbackView;
}

// Возвращает идентификатор текущего открытого чата или HOME_CHAT_ID для стартового экрана.
function getCurrentChatId() {
  const visibleView = ctx.dom.findVisibleChatRoot();
  if (visibleView) {
    const cascadeId = visibleView.getAttribute?.('data-cascade-id');
    if (cascadeId && cascadeId.trim()) {
      return cascadeId.trim();
    }
  }
  const mountedView = findActiveChatRoot();
  if (mountedView) {
    const cascadeId = mountedView.getAttribute?.('data-cascade-id');
    if (cascadeId && cascadeId.trim()) {
      return cascadeId.trim();
    }
  }
  try {
    const routeMatch = String(location?.pathname || '').match(CHAT_ROUTE_PATH_RE);
    if (routeMatch && routeMatch[1]) {
      return routeMatch[1];
    }
  } catch {
    // location.pathname может быть недоступен в нестандартном окружении.
  }
  return ctx.state.getActiveConversationId() || HOME_CHAT_ID;
}

// Определяет пул квот ('gemini' | 'claude') текущей модели выбранного чата.
function resolveCurrentChatPool(cascadeId) {
  const targetChatId = cascadeId || getCurrentChatId();
  return extraSendCore.resolveChatModelPool(
    ctx.state.getReduxState(),
    targetChatId,
    ctx.state.getActiveModelLabel()
  );
}

// Находит контейнер поля ввода ([data-testid="agent-input-box"]) для активного или указанного чата.
function findActiveComposerBox(preferredCascadeId = '') {
  const preferredId = preferredCascadeId ? String(preferredCascadeId) : '';
  const allowHiddenMount =
    isWindowHiddenOrMinimized() ||
    Boolean(document.querySelector('.ag-cr-sidebar-page-host'));

  const isUsableComposerBox = (element) => {
    if (!element || ctx.dom.isSecondaryPaneNode(element)) {
      return false;
    }
    if (ctx.dom.isVisuallyVisible(element, 120, 32)) {
      return true;
    }
    return allowHiddenMount && isMountedPrimaryElement(element);
  };

  if (preferredId && preferredId !== HOME_CHAT_ID) {
    const targetView = findActiveChatRoot(preferredId);
    if (!targetView) {
      return null;
    }
    const composerBox =
      targetView.querySelector?.('[data-testid="agent-input-box"]') ||
      targetView.querySelector?.('.surface-composer-card');
    if (!composerBox) {
      return null;
    }
    const isReady = ctx.dom.isVisuallyVisible(composerBox, 120, 32) || isMountedPrimaryElement(composerBox);
    return isReady ? composerBox : null;
  }

  const rootContainer = findActiveChatRoot() || ctx.dom.findVisibleHomeRoot() || document;
  const directBox =
    rootContainer.querySelector?.('[data-testid="agent-input-box"]') ||
    rootContainer.querySelector?.('.surface-composer-card');
  if (isUsableComposerBox(directBox)) {
    return directBox;
  }

  const allBoxes = document.querySelectorAll('[data-testid="agent-input-box"], .surface-composer-card');
  for (let i = 0; i < allBoxes.length; i += 1) {
    if (isUsableComposerBox(allBoxes[i])) {
      return allBoxes[i];
    }
  }
  return null;
}

// Находит редактируемый Lexical/textarea элемент внутри контейнера composer.
function findComposerEditor(composerBox) {
  const container = composerBox || findActiveComposerBox();
  if (!container) {
    return null;
  }
  return container.querySelector('[contenteditable="true"], textarea');
}

// Проверяет, что DOM целевого чата и его редактор реально смонтированы.
function isChatDomMounted(cascadeId) {
  if (cascadeId === HOME_CHAT_ID) {
    const isChatPath = STRICT_CHAT_PATH_RE.test(String(location?.pathname || ''));
    if (isChatPath) {
      return false;
    }
    const homeComposerBox = findActiveComposerBox(HOME_CHAT_ID);
    return Boolean(
      homeComposerBox &&
      !homeComposerBox.closest?.('[data-testid="conversation-view"]') &&
      findComposerEditor(homeComposerBox)
    );
  }
  const targetView = findActiveChatRoot(cascadeId);
  if (!targetView) {
    return false;
  }
  const composerBox =
    targetView.querySelector?.('[data-testid="agent-input-box"]') ||
    targetView.querySelector?.('.surface-composer-card');
  return Boolean(composerBox && findComposerEditor(composerBox));
}

// Находит кнопку отправки сообщения внутри composer.
function findSendButton(composerBox) {
  const container = composerBox || findActiveComposerBox();
  if (!container) {
    return null;
  }
  return container.querySelector('[data-testid="send-button"], .agy-send-button');
}

// Находит основную кнопку действия в composer (активная ⚡ кнопка, Send, Stop при пустом поле или контейнер).
function findPrimaryActionButton(composerBox) {
  const container = composerBox || findActiveComposerBox();
  if (!container) {
    return null;
  }
  if (quotaSendButtonElement && quotaSendButtonElement.isConnected && container.contains(quotaSendButtonElement)) {
    return quotaSendButtonElement;
  }
  return (
    container.querySelector('[data-testid="send-button"], .agy-send-button') ||
    container.querySelector('[data-testid="input-cancel-button"], .agy-stop-button') ||
    container
  );
}

// Проверяет, попал ли клик/нажатие по кнопке отправки основного чата (включая активную ⚡ кнопку).
function findSendButtonAtPoint(targetElement, clientX, clientY) {
  if (!targetElement || !targetElement.closest) {
    return null;
  }
  let sendButton = targetElement.closest('.ag-cr-es-qsend-btn, [data-testid="send-button"], .agy-send-button');
  if (!sendButton && typeof clientX === 'number' && typeof clientY === 'number') {
    const composerBox = targetElement.closest?.('[data-testid="agent-input-box"], .surface-composer-card');
    const candidateButton = composerBox?.querySelector?.('.ag-cr-es-qsend-btn, [data-testid="send-button"], .agy-send-button');
    if (candidateButton) {
      const rect = candidateButton.getBoundingClientRect?.();
      const isWithinBounds = Boolean(
        rect &&
        clientX >= rect.left - 2 &&
        clientX <= rect.right + 2 &&
        clientY >= rect.top - 2 &&
        clientY <= rect.bottom + 2
      );
      if (isWithinBounds) {
        sendButton = candidateButton;
      }
    }
  }
  if (!sendButton || ctx.dom.isSecondaryPaneNode(sendButton)) {
    return null;
  }
  return sendButton;
}

// Ищет зарегистрированную команду Lexical по имени (например PASTE_COMMAND).
function findLexicalCommand(lexicalEditor, commandName) {
  if (!lexicalEditor || !lexicalEditor._commands || typeof lexicalEditor._commands.entries !== 'function') {
    return null;
  }
  for (const [command] of lexicalEditor._commands.entries()) {
    if (command && (command.type === commandName || String(command) === commandName)) {
      return command;
    }
  }
  return null;
}

// Рекурсивно извлекает плоский текст из JSON-дерева редактора Lexical (включая подписи упоминаний).
function extractTextFromLexicalJson(node) {
  if (!node || typeof node !== 'object') {
    return '';
  }
  if (node.type === 'ghost-text' || node.type === 'dictation-draft-text') {
    return '';
  }
  if (node.type === 'text') {
    return String(node.text || '');
  }
  if (node.type === 'linebreak') {
    return '\n';
  }
  if (node.type === 'tab') {
    return '\t';
  }
  if (node.type === 'contextScopeItemMention' || node.type === 'beautifulMention') {
    if (String(node.data?.autoContext ?? '') === 'true') {
      return '';
    }
    const trigger = typeof node.trigger === 'string' ? node.trigger : '@';
    const rawValue = typeof node.value === 'string' ? node.value : '';
    const mentionLabel =
      node.data?.mentionText ||
      node.data?.displayName ||
      node.data?.label ||
      node.data?.name ||
      extraSendCore.extractFileBaseName(node.data?.uri || node.data?.absoluteUri) ||
      (rawValue && rawValue !== 'contextScopeItemMention' ? rawValue : '');
    return mentionLabel ? `${trigger}${mentionLabel}` : '';
  }
  if (Array.isArray(node.children)) {
    const separator = node.type === 'root' ? '\n' : '';
    return node.children.map(extractTextFromLexicalJson).join(separator);
  }
  if (typeof node.text === 'string') {
    return node.text;
  }
  if (typeof node.mentionName === 'string') {
    return node.mentionName;
  }
  if (typeof node.label === 'string') {
    return node.label;
  }
  return '';
}

// Проверяет, содержит ли JSON-дерево Lexical текст или значимые встроенные узлы (упоминания, цитаты, ссылки).
function hasNonEmptyLexicalNodes(node) {
  if (!node || typeof node !== 'object') {
    return false;
  }
  if (node.type === 'ghost-text' || node.type === 'dictation-draft-text') {
    return false;
  }
  if (node.type === 'text') {
    return String(node.text || '').replace(/\u200B/g, '').trim().length > 0;
  }
  if (node.type === 'contextScopeItemMention' || node.type === 'beautifulMention') {
    return String(node.data?.autoContext ?? '') !== 'true';
  }
  if (Array.isArray(node.children)) {
    return node.children.some(hasNonEmptyLexicalNodes);
  }
  return false;
}

// Проверяет, присутствуют ли в JSON-дереве Lexical богатые узлы (упоминания файлов, цитаты, списки, ссылки).
function hasRichLexicalNodes(node) {
  if (!node || typeof node !== 'object') {
    return false;
  }
  if (node.type === 'contextScopeItemMention' || node.type === 'beautifulMention') {
    return String(node.data?.autoContext ?? '') !== 'true';
  }
  if (node.type === 'autolink' || node.type === 'list' || node.type === 'listitem') {
    return true;
  }
  if (Array.isArray(node.children)) {
    return node.children.some(hasRichLexicalNodes);
  }
  return false;
}

// Проверяет, пуст ли редактор Lexical (учитывает и обычный текст, и чипы упоминаний/цитат).
function isLexicalEditorEmpty(editorElement) {
  const lexicalEditor = editorElement?.__lexicalEditor;
  if (!lexicalEditor || typeof lexicalEditor.getEditorState !== 'function') {
    return !readComposerText(editorElement).trim();
  }
  try {
    const editorJson = lexicalEditor.getEditorState().toJSON();
    if (editorJson && editorJson.root) {
      return !hasNonEmptyLexicalNodes(editorJson.root);
    }
  } catch {
    // При временном промежуточном состоянии Lexical опираемся на чтение DOM.
  }
  return !readComposerText(editorElement).trim();
}

// Читает текущий текст из поля ввода чата (с приоритетом точного Lexical EditorState).
function readComposerText(editorElement) {
  const editor = editorElement || findComposerEditor();
  if (!editor) {
    return '';
  }
  if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
    return String(editor.value || '');
  }
  const lexicalEditor = editor.__lexicalEditor;
  if (lexicalEditor && typeof lexicalEditor.getEditorState === 'function') {
    try {
      const editorJson = lexicalEditor.getEditorState().toJSON();
      if (editorJson && editorJson.root) {
        const extractedText = extractTextFromLexicalJson(editorJson.root).replace(/\u200B/g, '');
        if (extractedText.trim().length > 0) {
          return extractedText;
        }
      }
    } catch {
      // Если Lexical временно в промежуточном состоянии, читаем напрямую из DOM.
    }
  }
  const rawText = String(editor.innerText ?? editor.textContent ?? '').replace(/\u200B/g, '');
  return rawText === '\n' ? '' : rawText;
}

// Устанавливает значение стандартного textarea/input с оповещением React через событие input.
function setNativeInputValue(inputElement, targetText) {
  const prototype = inputElement.tagName === 'TEXTAREA'
    ? HTMLTextAreaElement.prototype
    : HTMLInputElement.prototype;
  const valueSetter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  if (valueSetter) {
    valueSetter.call(inputElement, targetText);
  } else {
    inputElement.value = targetText;
  }
  inputElement.dispatchEvent(new Event('input', { bubbles: true }));
}

// Способ 1 очистки Lexical (основной и проверенный в Antigravity): очищает корневой RootNode внутри lex.update().
async function clearLexicalEditorRoot(lexicalEditor, editorElement) {
  if (!lexicalEditor || typeof lexicalEditor.update !== 'function') {
    return false;
  }
  for (let attemptIndex = 0; attemptIndex < 2; attemptIndex += 1) {
    try {
      await new Promise((resolve) => {
        let isSettled = false;
        const finishUpdate = () => {
          if (!isSettled) {
            isSettled = true;
            resolve();
          }
        };
        try {
          lexicalEditor.update(() => {
            const rootNode = lexicalEditor._pendingEditorState?._nodeMap?.get('root');
            if (rootNode && typeof rootNode.clear === 'function') {
              rootNode.clear();
            }
          }, { onUpdate: finishUpdate });
        } catch {
          finishUpdate();
        }
        setTimeout(finishUpdate, LEXICAL_UPDATE_TIMEOUT_MS);
      });
      await sleep(LEXICAL_CLEAR_SETTLE_MS);
      if (!readComposerText(editorElement).trim() && isLexicalEditorEmpty(editorElement)) {
        return true;
      }
    } catch {
      // Переходим к следующей попытке или запасному способу очистки.
    }
  }
  return false;
}

// Способ 2 очистки Lexical: через команды SELECT_ALL + DELETE_CHARACTER или CLEAR_EDITOR_COMMAND.
async function clearLexicalViaCommands(lexicalEditor, editorElement) {
  if (!lexicalEditor || typeof lexicalEditor.dispatchCommand !== 'function') {
    return false;
  }
  try {
    editorElement.focus({ preventScroll: true });
    const selectAllCommand = findLexicalCommand(lexicalEditor, 'SELECT_ALL_COMMAND');
    const deleteCommand = findLexicalCommand(lexicalEditor, 'DELETE_CHARACTER_COMMAND');
    if (selectAllCommand && deleteCommand) {
      lexicalEditor.dispatchCommand(selectAllCommand, new KeyboardEvent('keydown', { key: 'a', ctrlKey: true }));
      await sleep(LEXICAL_COMMAND_DELAY_MS);
      lexicalEditor.dispatchCommand(deleteCommand, false);
      await sleep(LEXICAL_DELETE_SETTLE_MS);
      if (!readComposerText(editorElement).trim()) {
        return true;
      }
    }
    const clearEditorCommand = findLexicalCommand(lexicalEditor, 'CLEAR_EDITOR_COMMAND');
    if (clearEditorCommand) {
      lexicalEditor.dispatchCommand(clearEditorCommand, undefined);
      await sleep(LEXICAL_DELETE_SETTLE_MS);
      if (!readComposerText(editorElement).trim()) {
        return true;
      }
    }
  } catch {
    // Команды Lexical могут быть недоступны в конкретной сборке редактора.
  }
  return false;
}

// Способ 3 очистки: выделение всего содержимого DOM + document.execCommand('delete').
async function clearEditorViaDomSelection(editorElement) {
  try {
    editorElement.focus({ preventScroll: true });
    const selection = window.getSelection();
    if (selection) {
      const range = document.createRange();
      range.selectNodeContents(editorElement);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    document.execCommand('delete', false, null);
    await sleep(LEXICAL_DELETE_SETTLE_MS);
  } catch {
    // execCommand может выбросить исключение при потере фокуса окна.
  }
  return !readComposerText(editorElement).trim();
}

// Полностью очищает поле ввода чата (предотвращает дублирование текста при постановке в очередь и ретраях).
async function clearComposerText(editorElement) {
  const editor = editorElement || findComposerEditor();
  if (!editor) {
    return false;
  }
  if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
    setNativeInputValue(editor, '');
    return true;
  }
  if (!readComposerText(editor).trim() && isLexicalEditorEmpty(editor)) {
    return true;
  }

  const lexicalEditor = editor.__lexicalEditor;
  if (await clearLexicalEditorRoot(lexicalEditor, editor)) {
    return true;
  }
  if (await clearLexicalViaCommands(lexicalEditor, editor)) {
    return true;
  }
  return clearEditorViaDomSelection(editor);
}

// Ждёт, пока асинхронная вставка в Lexical зафиксируется в состоянии редактора.
async function waitForEditorTextCommit(editorElement, maxPolls) {
  for (let pollIndex = 0; pollIndex < maxPolls; pollIndex += 1) {
    await sleep(EDITOR_PASTE_POLL_MS);
    const currentText = normalizeComparableText(readComposerText(editorElement));
    if (currentText.length > 0) {
      return currentText;
    }
  }
  return '';
}

// Создаёт синтетическое ClipboardEvent('paste') с чистым plain-text (сохраняет переносы строк в Lexical).
function createPlainTextPasteEvent(targetText) {
  const dataTransfer = new DataTransfer();
  dataTransfer.setData('text/plain', targetText);
  return new ClipboardEvent('paste', {
    bubbles: true,
    cancelable: true,
    clipboardData: dataTransfer,
  });
}

// Вставляет текст в Lexical через PASTE_COMMAND, DOM paste или execCommand('insertText').
async function pasteTextIntoRichEditor(editor, targetText, expectedText) {
  const lexicalEditor = editor.__lexicalEditor;
  if (lexicalEditor && typeof lexicalEditor.dispatchCommand === 'function') {
    const pasteCommand = findLexicalCommand(lexicalEditor, 'PASTE_COMMAND');
    if (pasteCommand) {
      try {
        lexicalEditor.dispatchCommand(pasteCommand, createPlainTextPasteEvent(targetText));
        const committedText = await waitForEditorTextCommit(editor, 6);
        if (committedText) {
          return committedText === expectedText;
        }
      } catch {
        // При сбое команды Lexical пробуем нативное DOM-событие paste ниже.
      }
    }
  }

  if (!readComposerText(editor).trim()) {
    try {
      editor.dispatchEvent(createPlainTextPasteEvent(targetText));
      const committedText = await waitForEditorTextCommit(editor, 5);
      if (committedText) {
        return committedText === expectedText;
      }
    } catch {
      // Переходим к запасному insertText.
    }
  }

  if (!readComposerText(editor).trim()) {
    try {
      editor.focus({ preventScroll: true });
      document.execCommand('insertText', false, targetText);
      const committedText = await waitForEditorTextCommit(editor, 4);
      if (committedText) {
        return committedText === expectedText;
      }
    } catch {
      // Если все способы не сработали, финальная проверка вернёт false.
    }
  }

  return normalizeComparableText(readComposerText(editor)) === expectedText;
}

// Атомарно очищает поле ввода и вставляет ровно один экземпляр текста (защита от «тексттекст»).
async function setComposerText(editorElement, text) {
  const editor = editorElement || findComposerEditor();
  if (!editor) {
    return false;
  }
  const targetText = String(text || '');
  const isCleared = await clearComposerText(editor);
  if (!targetText) {
    return isCleared;
  }
  // Жёсткая защита: никогда не вставляем поверх неочищенного текста.
  if (!isCleared) {
    return false;
  }

  if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
    setNativeInputValue(editor, targetText);
    return normalizeComparableText(readComposerText(editor)) === normalizeComparableText(targetText);
  }

  try {
    editor.focus({ preventScroll: true });
  } catch {
    // В свёрнутом окне focus может игнорироваться, но Lexical PASTE_COMMAND всё равно работает.
  }
  await sleep(EDITOR_FOCUS_DELAY_MS);
  return pasteTextIntoRichEditor(editor, targetText, normalizeComparableText(targetText));
}

// Находит React Fiber компонента AgentInputBox и его императивный ref (getMediaAttachments / setMediaAttachments).
function findAgentInputBoxFiber(composerBox) {
  const container = composerBox || findActiveComposerBox();
  if (!container) {
    return null;
  }
  const fiberKey = Object.keys(container).find((key) => key.startsWith('__reactFiber$'));
  if (!fiberKey) {
    return null;
  }
  let currentFiber = container[fiberKey];
  for (let depth = 0; depth < 12 && currentFiber; depth += 1) {
    const handle = currentFiber.ref?.current;
    const hasMediaApi = Boolean(
      handle &&
      typeof handle.getMediaAttachments === 'function' &&
      typeof handle.setMediaAttachments === 'function'
    );
    if (hasMediaApi) {
      return {
        fiber: currentFiber,
        handle,
        props: currentFiber.memoizedProps || {},
      };
    }
    currentFiber = currentFiber.return;
  }
  return null;
}

// Вычисляет ключи областей Redux (drafts, comments, attachedContext) для указанного поля ввода и чата.
function resolveComposerScopes(composerBox, cascadeId) {
  const inputBoxInfo = findAgentInputBoxFiber(composerBox);
  const props = inputBoxInfo?.props || {};
  const resolvedChatId = String(cascadeId || props.cascadeId || getCurrentChatId() || HOME_CHAT_ID);
  const isRealChat = Boolean(resolvedChatId && resolvedChatId !== HOME_CHAT_ID);
  const draftScope = String(props.draftScopeKey || (isRealChat ? resolvedChatId : ''));
  const commentScope = isRealChat ? resolvedChatId : (draftScope || 'home');
  const contextScope = isRealChat ? resolvedChatId : (draftScope || 'new-conversation');
  return {
    inputBoxInfo,
    resolvedChatId,
    isRealChat,
    draftScope,
    commentScope,
    contextScope,
  };
}

// Читает из Redux все активные ревью-комментарии (файлы, артефакты/веб-страницы, диффы), привязанные к этому чату.
function readLiveReviewComments(reduxState, cascadeId, commentScope) {
  const commentsSlice = reduxState?.comments;
  if (!commentsSlice || typeof commentsSlice !== 'object') {
    return null;
  }

  const filesMap = {};
  const scopeFiles = commentsSlice.files?.[commentScope];
  if (scopeFiles && typeof scopeFiles === 'object') {
    const fileEntries = Object.entries(scopeFiles);
    for (let i = 0; i < fileEntries.length; i += 1) {
      const [fileUri, commentsList] = fileEntries[i];
      if (Array.isArray(commentsList) && commentsList.length > 0) {
        filesMap[fileUri] = cloneJsonSafeValue(commentsList) || [];
      }
    }
  }

  const artifactsList = [];
  if (commentsSlice.artifacts && typeof commentsSlice.artifacts === 'object') {
    const artifactEntries = Object.entries(commentsSlice.artifacts);
    for (let i = 0; i < artifactEntries.length; i += 1) {
      const [artifactSourceUri, artifactBucket] = artifactEntries[i];
      const bucketComments = Array.isArray(artifactBucket?.comments) ? artifactBucket.comments : [];
      const matchingComments = bucketComments.filter((commentItem) => commentItem?.cascadeId === commentScope);
      if (matchingComments.length > 0) {
        artifactsList.push({
          artifactSourceUri,
          comments: cloneJsonSafeValue(matchingComments) || [],
        });
      }
    }
  }

  const diffsMap = {};
  const chatDiffs = cascadeId && cascadeId !== HOME_CHAT_ID ? commentsSlice.diffs?.[cascadeId] : null;
  if (chatDiffs && typeof chatDiffs === 'object') {
    const diffEntries = Object.entries(chatDiffs);
    for (let i = 0; i < diffEntries.length; i += 1) {
      const [fileUri, diffBucket] = diffEntries[i];
      if (Array.isArray(diffBucket?.comments) && diffBucket.comments.length > 0) {
        diffsMap[fileUri] = {
          comments: cloneJsonSafeValue(diffBucket.comments) || [],
        };
      }
    }
  }

  const hasAnyComments =
    Object.keys(filesMap).length > 0 ||
    artifactsList.length > 0 ||
    Object.keys(diffsMap).length > 0;
  if (!hasAnyComments) {
    return null;
  }
  return {
    scope: commentScope,
    files: filesMap,
    artifacts: artifactsList,
    diffs: diffsMap,
  };
}

// Читает из Redux все прикреплённые блоки контекста (attachedContext) для текущего чата.
function readLiveAttachedContext(reduxState, contextScope) {
  const scopeEntries = reduxState?.attachedContext?.[contextScope];
  if (!scopeEntries || typeof scopeEntries !== 'object') {
    return null;
  }
  const clonedEntries = {};
  const entries = Object.entries(scopeEntries);
  for (let i = 0; i < entries.length; i += 1) {
    const [sourceKey, entryValue] = entries[i];
    if (Array.isArray(entryValue?.blocks) && entryValue.blocks.length > 0) {
      clonedEntries[sourceKey] = cloneJsonSafeValue(entryValue);
    }
  }
  if (Object.keys(clonedEntries).length === 0) {
    return null;
  }
  return {
    scopeKey: contextScope,
    entries: clonedEntries,
  };
}

// Снимает полный снимок поля ввода: текст, богатые узлы Lexical (@файлы/цитаты), медиа, контекст и комментарии.
function captureComposerSnapshot(composerBox, cascadeId) {
  const container = composerBox || findActiveComposerBox(cascadeId);
  const editorElement = findComposerEditor(container);
  const text = readComposerText(editorElement);
  const scopes = resolveComposerScopes(container, cascadeId);
  const reduxState = ctx.state.getReduxState();

  let lexicalStateJson = null;
  const lexicalEditor = editorElement?.__lexicalEditor;
  if (lexicalEditor && typeof lexicalEditor.getEditorState === 'function') {
    try {
      const rawEditorJson = lexicalEditor.getEditorState().toJSON();
      if (rawEditorJson?.root && hasRichLexicalNodes(rawEditorJson.root)) {
        lexicalStateJson = cloneJsonSafeValue(rawEditorJson);
      }
    } catch {
      // Если состояние Lexical недоступно, сохраняем обычный текст без JSON-дерева.
    }
  }

  const rawLiveMedia = scopes.inputBoxInfo?.handle?.getMediaAttachments?.();
  const liveMedia = Array.isArray(rawLiveMedia) ? rawLiveMedia.slice() : [];
  const serializedMedia = liveMedia.map(serializeMediaAttachment).filter(Boolean);
  const reviewComments = readLiveReviewComments(reduxState, scopes.resolvedChatId, scopes.commentScope);
  const attachedContext = readLiveAttachedContext(reduxState, scopes.contextScope);

  const attachments = sanitizeAttachmentsBundle({
    lexicalStateJson,
    media: serializedMedia,
    reviewComments,
    attachedContext,
  });
  const summary = extraSendCore.summarizeComposerAttachments(attachments);

  return {
    text,
    attachments,
    liveMedia,
    summary,
    hasContent: extraSendCore.hasQueueablePayload(text, attachments),
  };
}

// Подсчитывает число активных вложений в composer (для строгой проверки очистки и подтверждения доставки).
function countLiveComposerAttachments(composerBox, cascadeId) {
  const container = composerBox || findActiveComposerBox(cascadeId);
  const scopes = resolveComposerScopes(container, cascadeId);
  const reduxState = ctx.state.getReduxState();

  const rawLiveMedia = scopes.inputBoxInfo?.handle?.getMediaAttachments?.();
  const mediaCount = Array.isArray(rawLiveMedia) ? rawLiveMedia.length : 0;
  const reviewComments = readLiveReviewComments(reduxState, scopes.resolvedChatId, scopes.commentScope);
  const attachedContext = readLiveAttachedContext(reduxState, scopes.contextScope);
  const summary = extraSendCore.summarizeComposerAttachments({
    reviewComments,
    attachedContext,
  });

  const editorElement = findComposerEditor(container);
  const hasLexicalRichOnly = editorElement ? !isLexicalEditorEmpty(editorElement) && !readComposerText(editorElement).trim() : false;
  return mediaCount + summary.commentCount + summary.contextCount + (hasLexicalRichOnly ? 1 : 0);
}

// Атомарно очищает поле ввода целиком: текст/упоминания, медиа-файлы (без удаления с диска), комментарии, контекст и черновик.
async function clearComposerAll(composerBox, cascadeId) {
  const container = composerBox || findActiveComposerBox(cascadeId);
  const editorElement = findComposerEditor(container);
  const scopes = resolveComposerScopes(container, cascadeId);
  const reduxStore = ctx.state.findReduxStore();
  const reduxState = reduxStore?.getState?.();

  // 1. Сначала отвязываем трекер загрузок r2b, чтобы очистка медиа НЕ удалила файлы из tempmediaStorage на диске.
  const inputHandle = scopes.inputBoxInfo?.handle;
  if (inputHandle) {
    try {
      const currentMedia = inputHandle.getMediaAttachments();
      if (Array.isArray(currentMedia) && currentMedia.length > 0) {
        if (typeof inputHandle.forgetTrackedUploads === 'function') {
          inputHandle.forgetTrackedUploads();
        }
        inputHandle.setMediaAttachments([]);
      }
    } catch {
      // Если компонент поля ввода размонтировался в процессе очистки, продолжаем очистку остальных слоёв.
    }
  }

  // 2. Очищаем ревью-комментарии и прикреплённый контекст этого чата в Redux, чтобы они не оставались в окне.
  if (reduxStore && typeof reduxStore.dispatch === 'function' && reduxState) {
    const liveComments = readLiveReviewComments(reduxState, scopes.resolvedChatId, scopes.commentScope);
    if (liveComments) {
      try {
        if (Object.keys(liveComments.files).length > 0) {
          reduxStore.dispatch({ type: 'comments/clearFileComments', payload: scopes.commentScope });
        }
        if (liveComments.artifacts.length > 0) {
          reduxStore.dispatch({ type: 'comments/clearArtifactComments', payload: scopes.commentScope });
        }
        if (scopes.isRealChat && Object.keys(liveComments.diffs).length > 0) {
          reduxStore.dispatch({ type: 'comments/clearDiffComments', payload: scopes.resolvedChatId });
        }
      } catch {
        // Игнорируем ошибку диспатча, если структура редьюсера comments изменилась.
      }
    }

    const liveContext = readLiveAttachedContext(reduxState, scopes.contextScope);
    if (liveContext) {
      try {
        reduxStore.dispatch({
          type: 'attachedContext/clearAttachedContext',
          payload: { cascadeId: scopes.contextScope },
        });
      } catch {
        // Игнорируем ошибку диспатча при изменении редьюсера attachedContext.
      }
    }

    // Удаляем временный черновик без markDeleted, чтобы при смене чата не всплыли старые картинки и текст.
    if (scopes.draftScope && reduxState.inputDrafts?.drafts?.[scopes.draftScope] !== undefined) {
      try {
        reduxStore.dispatch({
          type: 'inputDrafts/clearInputDraft',
          payload: { scope: scopes.draftScope },
        });
      } catch {
        // Очистка черновика носит вспомогательный характер.
      }
    }
  }

  // 3. Очищаем текст и встроенные узлы (@упоминания, цитаты) в редакторе Lexical.
  const isTextCleared = editorElement ? await clearComposerText(editorElement) : true;
  await sleep(LEXICAL_CLEAR_SETTLE_MS);
  return isTextCleared;
}

// Рекурсивно импортирует сериализованный узел Lexical через зарегистрированные классы editor._nodes.
function importLexicalNodeFromJson(lexicalEditor, nodeJson) {
  if (!nodeJson || typeof nodeJson !== 'object') {
    return null;
  }
  const nodeRegistryEntry = lexicalEditor._nodes?.get?.(nodeJson.type);
  const nodeClass = nodeRegistryEntry?.klass;
  if (!nodeClass || typeof nodeClass.importJSON !== 'function') {
    return null;
  }
  const importedNode = nodeClass.importJSON(nodeJson);
  if (Array.isArray(nodeJson.children) && typeof importedNode.append === 'function') {
    for (let i = 0; i < nodeJson.children.length; i += 1) {
      const childNode = importLexicalNodeFromJson(lexicalEditor, nodeJson.children[i]);
      if (childNode) {
        importedNode.append(childNode);
      }
    }
  }
  return importedNode;
}

// Восстанавливает богатое JSON-дерево Lexical (@файлы, @[Quote], списки) с безопасным фоллбэком на plain-text.
async function restoreLexicalJsonIntoEditor(editorElement, lexicalStateJson, fallbackText) {
  const lexicalEditor = editorElement?.__lexicalEditor;
  const rootChildren = lexicalStateJson?.root?.children;
  if (!lexicalEditor || !Array.isArray(rootChildren) || rootChildren.length === 0 || typeof lexicalEditor.update !== 'function') {
    return fallbackText ? setComposerText(editorElement, fallbackText) : true;
  }

  try {
    let importedCount = 0;
    await new Promise((resolve) => {
      let isSettled = false;
      const finishUpdate = () => {
        if (!isSettled) {
          isSettled = true;
          resolve();
        }
      };
      try {
        lexicalEditor.update(() => {
          const rootNode = lexicalEditor._pendingEditorState?._nodeMap?.get('root');
          if (!rootNode || typeof rootNode.clear !== 'function') {
            return;
          }
          rootNode.clear();
          for (let i = 0; i < rootChildren.length; i += 1) {
            const importedChild = importLexicalNodeFromJson(lexicalEditor, rootChildren[i]);
            if (importedChild) {
              rootNode.append(importedChild);
              importedCount += 1;
            }
          }
        }, { discrete: true, onUpdate: finishUpdate });
      } catch {
        finishUpdate();
      }
      setTimeout(finishUpdate, LEXICAL_UPDATE_TIMEOUT_MS);
    });
    await sleep(COMPOSER_RESTORE_SETTLE_MS);
    if (importedCount > 0 && !isLexicalEditorEmpty(editorElement)) {
      return true;
    }
  } catch {
    // При несовместимости типа узла Lexical мягко откатываемся на вставку обычного текста.
  }

  return fallbackText ? setComposerText(editorElement, fallbackText) : false;
}

// Восстанавливает ревью-комментарии (файлы, артефакты, диффы) обратно в Redux-слайс comments.
function restoreReviewCommentsToRedux(reduxStore, reviewComments, targetCascadeId, targetCommentScope) {
  if (!reduxStore || typeof reduxStore.dispatch !== 'function' || !reviewComments) {
    return false;
  }
  let restoredCount = 0;
  try {
    if (reviewComments.files && typeof reviewComments.files === 'object') {
      const fileEntries = Object.entries(reviewComments.files);
      for (let i = 0; i < fileEntries.length; i += 1) {
        const [fileUri, commentsList] = fileEntries[i];
        if (!Array.isArray(commentsList)) {
          continue;
        }
        for (let j = 0; j < commentsList.length; j += 1) {
          const commentItem = commentsList[j];
          if (!commentItem) {
            continue;
          }
          reduxStore.dispatch({
            type: 'comments/addFileComment',
            payload: {
              ...commentItem,
              fileUri: commentItem.sourceUri || fileUri,
              scope: targetCommentScope,
            },
          });
          restoredCount += 1;
        }
      }
    }

    if (Array.isArray(reviewComments.artifacts)) {
      for (let i = 0; i < reviewComments.artifacts.length; i += 1) {
        const artifactEntry = reviewComments.artifacts[i];
        if (!artifactEntry?.artifactSourceUri || !Array.isArray(artifactEntry.comments) || artifactEntry.comments.length === 0) {
          continue;
        }
        const scopedComments = artifactEntry.comments.map((commentItem) => ({
          ...commentItem,
          cascadeId: targetCommentScope,
        }));
        reduxStore.dispatch({
          type: 'comments/updateArtifactComments',
          payload: {
            type: 'deltaComments',
            artifactSourceUri: artifactEntry.artifactSourceUri,
            toAdd: scopedComments,
          },
        });
        restoredCount += scopedComments.length;
      }
    }

    if (targetCascadeId && targetCascadeId !== HOME_CHAT_ID && reviewComments.diffs && typeof reviewComments.diffs === 'object') {
      const diffEntries = Object.entries(reviewComments.diffs);
      for (let i = 0; i < diffEntries.length; i += 1) {
        const [fileUri, diffBucket] = diffEntries[i];
        if (!Array.isArray(diffBucket?.comments) || diffBucket.comments.length === 0) {
          continue;
        }
        reduxStore.dispatch({
          type: 'comments/updateDiffComments',
          payload: {
            type: 'deltaComments',
            cascadeId: targetCascadeId,
            fileUri,
            toAdd: diffBucket.comments,
          },
        });
        restoredCount += diffBucket.comments.length;
      }
    }
  } catch {
    // Ошибка восстановления комментариев не должна приводить к необработанному исключению.
  }
  return restoredCount > 0;
}

// Атомарно очищает composer и восстанавливает полный снимок сообщения (текст/упоминания, медиа, комментарии, контекст).
async function restoreComposerSnapshot(composerBox, cascadeId, payloadSource, liveMediaOverride = null) {
  const container = composerBox || findActiveComposerBox(cascadeId);
  const editorElement = findComposerEditor(container);
  if (!container || !editorElement) {
    return false;
  }

  const isCleared = await clearComposerAll(container, cascadeId);
  if (!isCleared) {
    return false;
  }

  const text = String(payloadSource?.text || '');
  const attachments = payloadSource?.attachments || null;
  const scopes = resolveComposerScopes(container, cascadeId);
  const reduxStore = ctx.state.findReduxStore();

  let hasRestoredAny = false;
  if (attachments?.lexicalStateJson) {
    const isRichRestored = await restoreLexicalJsonIntoEditor(editorElement, attachments.lexicalStateJson, text);
    if (!isRichRestored) {
      return false;
    }
    hasRestoredAny = true;
  } else if (text.trim()) {
    const isTextInserted = await setComposerText(editorElement, text);
    if (!isTextInserted) {
      return false;
    }
    hasRestoredAny = true;
  }

  const rawMediaToRestore = Array.isArray(liveMediaOverride) && liveMediaOverride.length > 0
    ? liveMediaOverride
    : (Array.isArray(attachments?.media) ? attachments.media : []);
  const mediaToRestore = rawMediaToRestore.map(normalizeProtoMediaObject).filter(Boolean);
  if (mediaToRestore.length > 0) {
    const inputHandle = scopes.inputBoxInfo?.handle;
    if (!inputHandle || typeof inputHandle.setMediaAttachments !== 'function') {
      return false;
    }
    inputHandle.setMediaAttachments(mediaToRestore);
    hasRestoredAny = true;
  }

  if (attachments?.reviewComments && reduxStore) {
    if (restoreReviewCommentsToRedux(reduxStore, attachments.reviewComments, scopes.resolvedChatId, scopes.commentScope)) {
      hasRestoredAny = true;
    }
  }

  if (attachments?.attachedContext?.entries && reduxStore) {
    try {
      reduxStore.dispatch({
        type: 'attachedContext/restoreAttachedContext',
        payload: {
          cascadeId: scopes.contextScope,
          entries: attachments.attachedContext.entries,
        },
      });
      hasRestoredAny = true;
    } catch {
      // Ошибка восстановления attachedContext не должна ломать остальные части сообщения.
    }
  }

  await sleep(COMPOSER_RESTORE_SETTLE_MS);
  return hasRestoredAny;
}

// Проверяет, совпадает ли текущий черновик в composer с очередным элементом (чтобы не восстанавливать дубликат).
function isComposerSnapshotMatchingItem(snapshot, item) {
  if (!snapshot || !item) {
    return false;
  }
  const isSameText = normalizeComparableText(snapshot.text) === normalizeComparableText(item.text);
  const snapshotSummary = snapshot.summary || extraSendCore.summarizeComposerAttachments(snapshot.attachments);
  const itemSummary = extraSendCore.summarizeComposerAttachments(item.attachments);
  return (
    isSameText &&
    snapshotSummary.mediaCount === itemSummary.mediaCount &&
    snapshotSummary.commentCount === itemSummary.commentCount &&
    snapshotSummary.contextCount === itemSummary.contextCount
  );
}

// Формирует финальный сериализуемый блок вложений на момент постановки в очередь (подхватывая завершённые загрузки r2b).
function buildFinalAttachmentsForEnqueue(capturedSnapshot, finalText) {
  if (!capturedSnapshot) {
    return { attachments: null, liveMedia: [] };
  }
  const liveMedia = Array.isArray(capturedSnapshot.liveMedia) ? capturedSnapshot.liveMedia.slice() : [];
  const refreshedMedia = liveMedia.length > 0
    ? liveMedia.map(serializeMediaAttachment).filter(Boolean)
    : (Array.isArray(capturedSnapshot.attachments?.media) ? capturedSnapshot.attachments.media : []);

  // Если пользователь изменил текст в поповере, не тащим устаревшее JSON-дерево Lexical.
  const isTextUnchanged = normalizeComparableText(finalText) === normalizeComparableText(capturedSnapshot.text);
  const lexicalStateJson = isTextUnchanged ? (capturedSnapshot.attachments?.lexicalStateJson || null) : null;

  const attachments = sanitizeAttachmentsBundle({
    lexicalStateJson,
    media: refreshedMedia,
    reviewComments: capturedSnapshot.attachments?.reviewComments || null,
    attachedContext: capturedSnapshot.attachments?.attachedContext || null,
  });
  return { attachments, liveMedia };
}

// Возвращает человекочитаемую подпись сообщения для тостов и уведомлений (учитывает сообщения только с вложениями).
function formatItemPreviewForNotice(item) {
  const trimmedText = String(item?.text || '').trim().replace(/\s+/g, ' ');
  const summary = extraSendCore.summarizeComposerAttachments(item?.attachments, activeLocale);
  if (trimmedText) {
    const clipped = trimmedText.slice(0, TOAST_PREVIEW_MAX_LENGTH);
    const ellipsis = trimmedText.length > TOAST_PREVIEW_MAX_LENGTH ? '…' : '';
    const suffix = summary.shortLabel ? ` (${summary.shortLabel})` : '';
    return activeLocale === 'en'
      ? `"${clipped}${ellipsis}"${suffix}`
      : `«${clipped}${ellipsis}»${suffix}`;
  }
  if (summary.shortLabel) {
    return tr(`вложения (${summary.shortLabel})`, `attachments (${summary.shortLabel})`);
  }
  return tr('сообщение', 'message');
}

// Возвращает отображаемое название чата из Redux summaries или из строки сайдбара.
function getChatTitleForId(cascadeId) {
  if (!cascadeId || cascadeId === HOME_CHAT_ID) {
    return tr('Новый разговор', 'New conversation');
  }
  try {
    const summaries = ctx.state.getTrajectorySummaries();
    const summary = summaries?.primary?.[cascadeId] || summaries?.fallback?.[cascadeId];
    if (summary?.summary && String(summary.summary).trim()) {
      return String(summary.summary).trim().slice(0, CHAT_TITLE_MAX_LENGTH);
    }
  } catch {
    // Пробуем запасное чтение заголовка из DOM сайдбара.
  }
  try {
    const sidebarRow = document.querySelector(
      `[data-testid="conversation-row-sidebar"][data-cascade-id="${CSS.escape(cascadeId)}"]`
    );
    if (sidebarRow) {
      const cleanedTitle = readNormalizedElementText(sidebarRow).replace(/Ctrl\+\d+.*$/i, '').trim();
      if (cleanedTitle) {
        return cleanedTitle.slice(0, CHAT_TITLE_MAX_LENGTH);
      }
    }
  } catch {
    // Строка чата может быть не отрендерена в виртуализированном сайдбаре.
  }
  return tr(`Чат ${cascadeId.slice(0, 6)}`, `Chat ${cascadeId.slice(0, 6)}`);
}

// Проверяет, занят ли указанный чат (генерация ответа, ожидание подтверждения или нативная очередь Antigravity).
function isChatBusy(cascadeId) {
  if (!cascadeId || cascadeId === HOME_CHAT_ID) {
    return false;
  }
  try {
    const summaries = ctx.state.getTrajectorySummaries();
    const summary = summaries?.primary?.[cascadeId] || summaries?.fallback?.[cascadeId];
    if (summary && (ctx.state.isSummaryRunning(summary) || ctx.state.isSummaryWaiting(summary))) {
      return true;
    }
  } catch {
    // Если Redux summaries временно недоступны, проверяем наличие кнопки Stop в активном чате.
  }
  if (getNativeQueuedMessages(cascadeId).length > 0) {
    return true;
  }
  const lastNativeSeenAt = Number(lastNativeQueueNonEmptyAt[cascadeId] || 0);
  if (lastNativeSeenAt > 0 && Date.now() - lastNativeSeenAt < NATIVE_QUEUE_SETTLE_COOLDOWN_MS) {
    // Короткая пауза после опустошения нативной очереди, пока сервер переводит чат в статус RUNNING.
    return true;
  }
  if (ctx.state.getActiveConversationId() === cascadeId) {
    const composerBox = findActiveComposerBox(cascadeId);
    if (composerBox?.querySelector?.('[data-testid="input-cancel-button"], .agy-stop-button')) {
      return true;
    }
  }
  return false;
}

// Ждёт, пока целевой чат и его поле ввода полностью смонтируются после навигации.
async function waitForChatMount(targetChatId, maxSteps, stepMs = CHAT_NAVIGATE_STEP_MS) {
  for (let stepIndex = 0; stepIndex < maxSteps; stepIndex += 1) {
    await sleep(stepMs);
    if (isChatDomMounted(targetChatId) && getCurrentChatId() === targetChatId) {
      return true;
    }
  }
  return isChatDomMounted(targetChatId) && getCurrentChatId() === targetChatId;
}

// Способ 1 навигации: через внутренний TanStack Router (работает для любого чата вне видимого сайдбара).
async function tryNavigateViaRouter(targetChatId) {
  try {
    const router = findAntigravityRouter();
    if (!router || typeof router.navigate !== 'function') {
      return false;
    }
    if (targetChatId === HOME_CHAT_ID) {
      await router.navigate({ to: '/' });
    } else {
      const projectId = resolveProjectIdForChat(targetChatId);
      await router.navigate({
        to: '/c/$cascadeId',
        params: { cascadeId: targetChatId },
        search: projectId ? { project: projectId } : {},
      });
    }
    return waitForChatMount(targetChatId, ROUTER_NAVIGATE_MAX_STEPS);
  } catch {
    return false;
  }
}

// Способ 2 навигации: прямой push в историю TanStack Router.
async function tryNavigateViaRouterHistory(targetChatId) {
  try {
    const router = findAntigravityRouter();
    if (!router?.history || typeof router.history.push !== 'function') {
      return false;
    }
    if (targetChatId === HOME_CHAT_ID) {
      router.history.push('/');
    } else {
      const projectId = resolveProjectIdForChat(targetChatId);
      const targetPath = projectId
        ? `/c/${targetChatId}?project=${encodeURIComponent(projectId)}`
        : `/c/${targetChatId}`;
      router.history.push(targetPath);
    }
    return waitForChatMount(targetChatId, ROUTER_HISTORY_MAX_STEPS);
  } catch {
    return false;
  }
}

// Способ 3 навигации: клик по строке чата или кнопке нового чата в DOM сайдбара.
async function tryNavigateViaSidebarClick(targetChatId) {
  try {
    if (targetChatId === HOME_CHAT_ID) {
      const newChatButton = document.querySelector('[data-testid="new-conversation-button"]');
      if (!newChatButton || typeof newChatButton.click !== 'function') {
        return false;
      }
      newChatButton.click();
      return waitForChatMount(targetChatId, FALLBACK_NAVIGATE_MAX_STEPS);
    }
    const sidebarRow = document.querySelector(
      `[data-testid="conversation-row-sidebar"][data-cascade-id="${CSS.escape(targetChatId)}"]`
    );
    if (!sidebarRow) {
      return false;
    }
    const clickTarget = sidebarRow.querySelector('a[href]') || sidebarRow;
    clickTarget.click();
    return waitForChatMount(targetChatId, SIDEBAR_NAVIGATE_MAX_STEPS);
  } catch {
    return false;
  }
}

// Способ 4 навигации (крайний резерв): чистый History API без переноса чужого ?project=.
async function tryNavigateViaWindowHistory(targetChatId) {
  try {
    const nextUrl = targetChatId === HOME_CHAT_ID ? '/' : `/c/${targetChatId}`;
    window.history.pushState({}, '', nextUrl);
    window.dispatchEvent(new PopStateEvent('popstate'));
    return waitForChatMount(targetChatId, FALLBACK_NAVIGATE_MAX_STEPS);
  } catch {
    return false;
  }
}

// Автономно открывает целевой чат, даже если он скрыт в другом проекте, сайдбар свёрнут или окно в фоне.
async function navigateToChat(cascadeId) {
  const targetChatId = String(cascadeId || HOME_CHAT_ID);
  if (isChatDomMounted(targetChatId) && getCurrentChatId() === targetChatId) {
    return true;
  }
  if (await tryNavigateViaRouter(targetChatId)) {
    return true;
  }
  if (await tryNavigateViaRouterHistory(targetChatId)) {
    return true;
  }
  if (await tryNavigateViaSidebarClick(targetChatId)) {
    return true;
  }
  if (await tryNavigateViaWindowHistory(targetChatId)) {
    return true;
  }
  return isChatDomMounted(targetChatId) && getCurrentChatId() === targetChatId;
}

// ============================================================================
// 6. Сверка лимитов с сервером, разблокировка баннера квоты и доставка
// ============================================================================

// Читает объединённый актуальный снимок лимитов из Redux и последнего headless RPC-ответа.
function readLiveQuotaSnapshot() {
  const reduxSnapshot = extraSendCore.parseQuotaSnapshotFromRedux(ctx.state.getReduxState(), Date.now());
  return extraSendCore.mergeQuotaSnapshots(reduxSnapshot, lastRpcQuotaSnapshot);
}

// Запрашивает свежую квоту напрямую через Connect RPC без кликов по DOM (работает при свёрнутом окне).
async function refreshQuotaViaRpc(isManual = false) {
  const nowMs = Date.now();
  if (!isManual && nowMs - lastRpcRefreshAt < RPC_REFRESH_COOLDOWN_MS) {
    return { status: 'cooldown' };
  }
  const rpcClient = findAntigravityRpcClient();
  if (!rpcClient || typeof rpcClient.getUserStatus !== 'function') {
    return { status: 'no-rpc' };
  }
  lastRpcRefreshAt = nowMs;

  try {
    const response = await Promise.race([
      rpcClient.getUserStatus({ forceRefresh: true }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('rpc-timeout')), RPC_REQUEST_TIMEOUT_MS)),
    ]);
    const parsedSnapshot = extraSendCore.parseQuotaSnapshotFromRpcUserStatus(response, Date.now());
    if (parsedSnapshot.updatedAt > 0) {
      lastRpcQuotaSnapshot = parsedSnapshot;
      syncQueueBar(true);
      return { status: 'rpc-refreshed', snap: parsedSnapshot };
    }
    return { status: 'rpc-empty' };
  } catch {
    return { status: 'rpc-error' };
  }
}

// Проверяет, открыт ли поверх интерфейса чужой диалог или меню, чтобы не мешать пользователю кликом.
function hasVisibleBlockingOverlay() {
  const overlays = document.querySelectorAll(
    '[role="menu"], [role="listbox"], [role="dialog"], [data-popover-popup], [data-testid="context-usage-popover"]'
  );
  for (let overlayIndex = 0; overlayIndex < overlays.length; overlayIndex += 1) {
    const element = overlays[overlayIndex];
    if (!element || !element.isConnected) {
      continue;
    }
    if (
      element.closest?.('.ag-cr-es-menu') ||
      element.closest?.('.ag-cr-es-radial') ||
      element.closest?.('.ag-cr-qd-pop')
    ) {
      continue;
    }
    if (element.hidden || element.getAttribute?.('aria-hidden') === 'true') {
      continue;
    }
    const rect = element.getBoundingClientRect?.();
    if (!rect || rect.width < 6 || rect.height < 6) {
      continue;
    }
    try {
      const computedStyle = getComputedStyle(element);
      const isVisible =
        computedStyle.display !== 'none' &&
        computedStyle.visibility !== 'hidden' &&
        parseFloat(computedStyle.opacity) >= 0.05;
      if (isVisible) {
        return true;
      }
    } catch {
      // Узел мог исчезнуть во время проверки видимости.
    }
  }
  return false;
}

// Проверяет, раскрыт ли сейчас нативный поповер индикатора контекста/квоты.
function isTriggerExpanded(triggerButton) {
  if (!triggerButton || !triggerButton.isConnected) {
    return false;
  }
  return (
    triggerButton.getAttribute('aria-expanded') === 'true' ||
    triggerButton.getAttribute('data-state') === 'open' ||
    triggerButton.hasAttribute('data-popup-open')
  );
}

// Временно скрывает нативный поповер context-usage-popover через динамический CSS (без конфликтов в style.css).
function setQuietPopoverSuppression(isEnabled) {
  if (isEnabled) {
    document.documentElement.setAttribute('data-ag-cr-es-quiet', '1');
    if (!quietStyleHandle) {
      quietStyleHandle = ctx.injectCss(
        `html[data-ag-cr-es-quiet="1"] [data-radix-popper-content-wrapper],
         html[data-ag-cr-es-quiet="1"] [data-testid="context-usage-popover"],
         html[data-ag-cr-es-quiet="1"] [data-popover-popup]:has([data-testid="context-usage-popover"]),
         html[data-ag-cr-es-quiet="1"] [data-base-ui-portal]:has([data-testid="context-usage-popover"]),
         html[data-ag-cr-es-quiet="1"] div:has(> [data-testid="context-usage-popover"]) {
           opacity: 0 !important;
           visibility: hidden !important;
           pointer-events: none !important;
           transition: none !important;
         }`,
        'quiet-sync'
      );
    }
    return;
  }
  document.documentElement.removeAttribute('data-ag-cr-es-quiet');
  if (quietStyleHandle) {
    quietStyleHandle.dispose();
    quietStyleHandle = null;
  }
}

// Находит кнопку [data-testid="context-usage-indicator"] внутри активного чата.
function findContextUsageTriggerButton() {
  const chatRoot = findActiveChatRoot();
  const composerCard = chatRoot?.querySelector?.('.surface-composer-card, [data-testid="agent-input-box"]') || null;
  const indicatorElement =
    composerCard?.querySelector?.('[data-testid="context-usage-indicator"]') ||
    chatRoot?.querySelector?.('[data-testid="context-usage-indicator"]') ||
    null;
  if (!indicatorElement) {
    return null;
  }
  if (indicatorElement.matches?.('button, [role="button"]')) {
    return indicatorElement;
  }
  return indicatorElement.querySelector?.('button, [role="button"]') || indicatorElement;
}

// Возвращает максимальный fulfilledTimeStamp среди всех кэшей modelQuotaApi в Redux.
function readMaxFulfilledQuotaTimestamp(reduxStore) {
  let maxTimestamp = 0;
  try {
    const quotaQueries = reduxStore?.getState?.()?.modelQuotaApi?.queries || {};
    for (const queryEntry of Object.values(quotaQueries)) {
      if (queryEntry?.fulfilledTimeStamp > maxTimestamp) {
        maxTimestamp = queryEntry.fulfilledTimeStamp;
      }
    }
  } catch {
    // Redux-хранилище может быть ещё не инициализировано.
  }
  return maxTimestamp;
}

// Закрывает нативный поповер context-usage-indicator и возвращает фокус пользователю.
function dismissQuietContextPopover(triggerButton, previousFocusElement) {
  try {
    if (isTriggerExpanded(triggerButton) || document.querySelector('[data-testid="context-usage-popover"]')) {
      triggerButton.click();
    }
  } catch {
    // Триггер мог исчезнуть при переключении экрана.
  }
  if (previousFocusElement && previousFocusElement.isConnected && document.activeElement !== previousFocusElement) {
    try {
      previousFocusElement.focus({ preventScroll: true });
    } catch {
      // Возврат фокуса может быть отклонён для скрытых элементов.
    }
  }
}

// Выполняет невидимый клик по context-usage-indicator и ждёт свежего ответа getModelQuota в Redux.
function executeQuietPopoverRefresh(triggerButton, reduxStore, startMaxTimestamp) {
  const previousFocusElement = document.activeElement;

  return new Promise((resolve) => {
    let isFinished = false;
    let isPopoverClosed = false;
    let unsubscribeStore = null;
    let closePopoverTimerId = 0;
    let unhideTimerId = 0;
    let deadlineTimerId = 0;

    const closeNativePopover = () => {
      if (isPopoverClosed) {
        return;
      }
      isPopoverClosed = true;
      if (closePopoverTimerId) {
        clearTimeout(closePopoverTimerId);
        closePopoverTimerId = 0;
      }
      dismissQuietContextPopover(triggerButton, previousFocusElement);
      if (!unhideTimerId) {
        unhideTimerId = setTimeout(() => {
          unhideTimerId = 0;
          setQuietPopoverSuppression(false);
        }, QUIET_SUPPRESSION_RELEASE_MS);
      }
    };

    const finishRefresh = (status) => {
      if (isFinished) {
        return;
      }
      isFinished = true;
      if (unsubscribeStore) {
        try {
          unsubscribeStore();
        } catch {
          // Подписка могла быть уже снята.
        }
        unsubscribeStore = null;
      }
      closeNativePopover();
      if (deadlineTimerId) {
        clearTimeout(deadlineTimerId);
        deadlineTimerId = 0;
      }
      quietRefreshPromise = null;
      syncQueueBar(true);
      resolve({ status });
    };

    setQuietPopoverSuppression(true);
    if (typeof reduxStore?.subscribe === 'function') {
      unsubscribeStore = reduxStore.subscribe(() => {
        try {
          const quotaQueries = reduxStore.getState()?.modelQuotaApi?.queries || {};
          for (const queryEntry of Object.values(quotaQueries)) {
            if (queryEntry?.status === 'pending' && !isPopoverClosed) {
              setTimeout(closeNativePopover, QUIET_POPOVER_PENDING_CLOSE_MS);
            }
            if (queryEntry?.status === 'fulfilled' && queryEntry.fulfilledTimeStamp > startMaxTimestamp) {
              finishRefresh('refreshed');
              return;
            }
          }
        } catch {
          // Пропускаем промежуточное состояние Redux при смене стора.
        }
      });
    }

    try {
      triggerButton.click();
    } catch {
      finishRefresh('unavailable');
      return;
    }
    closePopoverTimerId = setTimeout(closeNativePopover, QUIET_POPOVER_CLOSE_DELAY_MS);
    deadlineTimerId = setTimeout(() => finishRefresh('timeout'), QUIET_REFRESH_TIMEOUT_MS);
  });
}

// Тихо обновляет лимиты с сервера: сначала через нативный modelQuotaApi, с откатом на прямой RPC.
async function refreshQuotaFromServerQuietly(isManual = false, allowRpcFallback = true) {
  if (quietRefreshPromise) {
    return quietRefreshPromise;
  }
  const nowMs = Date.now();
  if (!isManual && nowMs - lastQuietRefreshAt < QUIET_REFRESH_COOLDOWN_MS) {
    return { status: 'cooldown' };
  }

  const isOverlayBlocked =
    !isManual &&
    (document.documentElement.hasAttribute('data-ag-cr-qd-quiet') || hasVisibleBlockingOverlay());
  const triggerButton = findContextUsageTriggerButton();
  const isTriggerUnavailable =
    isOverlayBlocked ||
    !triggerButton ||
    typeof triggerButton.click !== 'function' ||
    triggerButton.disabled ||
    isTriggerExpanded(triggerButton);

  if (isTriggerUnavailable) {
    let baseStatus = 'no-chat';
    if (isOverlayBlocked) {
      baseStatus = 'busy';
    } else if (triggerButton && isTriggerExpanded(triggerButton)) {
      baseStatus = 'panel-open';
    }
    if (allowRpcFallback) {
      const rpcResult = await refreshQuotaViaRpc(isManual);
      if (rpcResult?.status === 'rpc-refreshed') {
        return rpcResult;
      }
    }
    return { status: baseStatus };
  }

  const reduxStore = ctx.state.findReduxStore();
  const startMaxTimestamp = readMaxFulfilledQuotaTimestamp(reduxStore);
  lastQuietRefreshAt = nowMs;
  quietRefreshPromise = executeQuietPopoverRefresh(triggerButton, reduxStore, startMaxTimestamp);
  syncQueueBar(true);

  const refreshResult = await quietRefreshPromise;
  if (allowRpcFallback && refreshResult?.status !== 'refreshed') {
    const rpcResult = await refreshQuotaViaRpc(isManual);
    if (rpcResult?.status === 'rpc-refreshed') {
      return rpcResult;
    }
  }
  return refreshResult;
}

// Ищет баннер Antigravity «Baseline model quota reached» и его нативную кнопку Refresh.
function findQuotaBannerInfo(composerBox) {
  const allowHiddenMount =
    isWindowHiddenOrMinimized() ||
    Boolean(document.querySelector('.ag-cr-sidebar-page-host'));
  const searchScopes = [composerBox, findActiveChatRoot(), ctx.dom.findVisibleHomeRoot()].filter(Boolean);

  for (let scopeIndex = 0; scopeIndex < searchScopes.length; scopeIndex += 1) {
    const scope = searchScopes[scopeIndex];
    const buttons = scope.querySelectorAll('button, [role="button"]');
    for (let buttonIndex = 0; buttonIndex < buttons.length; buttonIndex += 1) {
      const buttonElement = buttons[buttonIndex];
      if (!buttonElement || !buttonElement.isConnected || buttonElement.closest?.('[data-ag-cr-owned="1"]')) {
        continue;
      }
      const buttonText = readNormalizedElementText(buttonElement);
      const ariaLabel = String(buttonElement.getAttribute?.('aria-label') || '').trim();
      if (!REFRESH_BUTTON_LABEL_RE.test(buttonText) && !REFRESH_BUTTON_LABEL_RE.test(ariaLabel)) {
        continue;
      }

      let ancestor = buttonElement.parentElement;
      for (let depth = 0; depth < QUOTA_BANNER_MAX_ANCESTOR_DEPTH && ancestor && ancestor !== scope.parentElement; depth += 1) {
        const containerText = readNormalizedElementText(ancestor);
        if (containerText.length > QUOTA_BANNER_MAX_TEXT_LENGTH) {
          break;
        }
        const isBannerVisible =
          ctx.dom.isVisuallyVisible(ancestor, 120, 36) ||
          (allowHiddenMount && isMountedPrimaryElement(ancestor));
        if (QUOTA_BANNER_TEXT_RE.test(containerText) && isBannerVisible) {
          return { bannerEl: ancestor, refreshBtn: buttonElement };
        }
        ancestor = ancestor.parentElement;
      }
    }
  }
  return null;
}

// Нажимает Refresh в баннере квоты и вызывает нативное обновление моделей Antigravity с учётом cooldown.
function triggerQuotaUnlockRefresh(bannerInfo) {
  let didTriggerRefresh = false;
  const nowMs = Date.now();
  if (
    bannerInfo?.refreshBtn &&
    !bannerInfo.refreshBtn.disabled &&
    nowMs - lastBannerRefreshClickAt >= BANNER_REFRESH_COOLDOWN_MS
  ) {
    lastBannerRefreshClickAt = nowMs;
    try {
      bannerInfo.refreshBtn.click();
      didTriggerRefresh = true;
    } catch {
      // Кнопка баннера могла исчезнуть прямо в момент клика.
    }
  }

  if (nowMs - lastModelRefreshAt >= MODEL_REFRESH_COOLDOWN_MS) {
    lastModelRefreshAt = nowMs;
    try {
      const modelContext = findAntigravityModelContext();
      if (typeof modelContext?.refreshModels === 'function') {
        modelContext.refreshModels();
        didTriggerRefresh = true;
      }
    } catch {
      // Контекст моделей может отсутствовать на служебных экранах.
    }
  }
  return didTriggerRefresh;
}

// Снимает блокировку кнопки отправки, обновляя баннер квоты, React-кэш моделей и userStatus.
async function ensureComposerUnlockedForQuota(item, composerBox) {
  const bannerInfo = findQuotaBannerInfo(composerBox);
  const userStatusQuota = extraSendCore.getUserStatusModelQuota(
    ctx.state.getReduxState(),
    item.cascadeId,
    item.pool
  );
  if (!bannerInfo && !userStatusQuota.blocked) {
    return { unlocked: true, clickedRefresh: false, hasBanner: false, userStatusBlocked: false };
  }

  const didTriggerRefresh = triggerQuotaUnlockRefresh(bannerInfo);
  if (didTriggerRefresh) {
    for (let pollIndex = 0; pollIndex < BANNER_UNLOCK_MAX_POLLS; pollIndex += 1) {
      await sleep(BANNER_UNLOCK_POLL_STEP_MS);
      const stillHasBanner = findQuotaBannerInfo(composerBox);
      const updatedUserStatus = extraSendCore.getUserStatusModelQuota(
        ctx.state.getReduxState(),
        item.cascadeId,
        item.pool
      );
      if (!stillHasBanner && !updatedUserStatus.blocked) {
        return { unlocked: true, clickedRefresh: true, hasBanner: false, userStatusBlocked: false };
      }
    }
  }

  const finalBanner = findQuotaBannerInfo(composerBox);
  const finalUserStatus = extraSendCore.getUserStatusModelQuota(
    ctx.state.getReduxState(),
    item.cascadeId,
    item.pool
  );
  // Если баннер уже исчез, а Redux userStatus остался старым — перепроверяем напрямую через серверный RPC.
  if (!finalBanner && finalUserStatus.blocked) {
    const rpcResult = await refreshQuotaViaRpc(false);
    if (rpcResult?.status === 'rpc-refreshed' && rpcResult.snap) {
      const rpcThresholdCheck = extraSendCore.evaluatePoolThresholds(rpcResult.snap, item.pool, settings);
      if (rpcThresholdCheck.hasData && rpcThresholdCheck.ok) {
        return { unlocked: true, clickedRefresh: didTriggerRefresh, hasBanner: false, userStatusBlocked: false };
      }
    }
  }

  return {
    unlocked: !finalBanner && !finalUserStatus.blocked,
    clickedRefresh: didTriggerRefresh,
    hasBanner: Boolean(finalBanner),
    userStatusBlocked: Boolean(finalUserStatus.blocked),
  };
}

// Записывает состояние повторной попытки доставки с экспоненциальным backoff и сохраняет очередь.
function scheduleItemRetry(item, options = {}) {
  const { waitHint = '', lastError = '', maxRetries = 0, fixedDelayMs = 0 } = options;
  item.waitHint = waitHint;
  item.lastError = lastError;
  if (fixedDelayMs > 0) {
    item.nextAttemptAt = Date.now() + fixedDelayMs;
  } else {
    item.retries = (item.retries || 0) + 1;
    item.nextAttemptAt = Date.now() + extraSendCore.computeRetryBackoffMs(item.retries - 1);
    if (maxRetries > 0 && item.retries >= maxRetries) {
      item.status = 'failed';
    }
  }
  persistQueue();
  syncQueueBar(true);
}

// Выполняет финальную проверку порогов 5h/7d перед самой вставкой текста для quota-сообщения.
async function verifyQuotaBeforeDelivery(item) {
  const initialSnapshot = readLiveQuotaSnapshot();
  // Если свежий сигнал пришёл только от RPC без разбивки 5h/7d, уточняем полный modelQuotaApi в открытом чате.
  if (initialSnapshot.source === 'rpc-user-status') {
    await refreshQuotaFromServerQuietly(false, false);
  }
  const latestSnapshot = readLiveQuotaSnapshot();
  const thresholdCheck = extraSendCore.evaluatePoolThresholds(latestSnapshot, item.pool, settings);
  if (thresholdCheck.hasData && thresholdCheck.ok) {
    return true;
  }

  item.resetConfirmedAt = 0;
  item.enqueuedAt = Date.now();
  item.waitHint = '';
  item.baseline = extraSendCore.buildQuotaBaseline(latestSnapshot, item.pool, settings);
  persistQueue();
  syncQueueBar(true);

  const windowTag = formatWindowTag(thresholdCheck.blockedWindow, activeLocale);
  const poolDisplay = extraSendCore.formatPoolDisplayName(item.pool);
  const percentText = Math.round(thresholdCheck.blockedPct);
  showToast(
    tr(
      `${poolDisplay} ${windowTag}: ${percentText}% (< ${thresholdCheck.blockedThreshold}%), остаётся в очереди`,
      `${poolDisplay} ${windowTag}: ${percentText}% (< ${thresholdCheck.blockedThreshold}%), staying in queue`
    ),
    'warn'
  );
  return false;
}

// Ждёт появления активной (не disabled) кнопки отправки после вставки текста в Lexical.
async function waitForEnabledSendButton(composerBox) {
  for (let pollIndex = 0; pollIndex < SEND_BUTTON_MAX_POLLS; pollIndex += 1) {
    const sendButton = findSendButton(composerBox);
    if (sendButton && !sendButton.disabled && sendButton.getAttribute('aria-disabled') !== 'true') {
      return sendButton;
    }
    await sleep(SEND_BUTTON_POLL_STEP_MS);
  }
  return null;
}

// Выполняет программный клик по кнопке отправки, временно отключая перехватчик кликов Extra Send.
function clickSendButtonProgrammatically(sendButton) {
  isProgrammaticSend = true;
  try {
    sendButton.click();
  } finally {
    setTimeout(() => {
      isProgrammaticSend = false;
    }, PROGRAMMATIC_SEND_GUARD_MS);
  }
}

// Ждёт строгого подтверждения отправки: очищения текста и вложений в composer или перехода чата в генерацию.
async function waitForDeliveryConfirmation(composerBox, editorElement, cascadeId, wasBusyBefore) {
  for (let pollIndex = 0; pollIndex < DELIVERY_CONFIRM_MAX_POLLS; pollIndex += 1) {
    await sleep(DELIVERY_CONFIRM_POLL_STEP_MS);
    const afterText = readComposerText(editorElement);
    const afterAttachmentCount = countLiveComposerAttachments(composerBox, cascadeId);
    const isBusyAfter = isChatBusy(cascadeId);
    if (extraSendCore.isDeliveryConfirmed({ wasBusyBefore, isBusyAfter, afterText, afterAttachmentCount })) {
      return true;
    }
  }
  return false;
}

// Гарантирует, что все медиа-вложения сохранены на диске (tempmediaStorage) и готовы к protobuf-кодированию.
async function ensureMediaPersistedViaRpc(rpcClient, mediaList) {
  if (!Array.isArray(mediaList) || mediaList.length === 0) {
    return [];
  }
  const normalizedList = mediaList.map(normalizeProtoMediaObject).filter(Boolean);
  const canSaveArtifact = Boolean(rpcClient && typeof rpcClient.saveMediaAsArtifact === 'function');

  for (let i = 0; i < normalizedList.length; i += 1) {
    const mediaItem = normalizedList[i];
    const hasDiskUri = Boolean(mediaItem.uri && !mediaItem.uri.startsWith('data:'));
    const hasInlineBytes = mediaItem.payload?.case === 'inlineData' && mediaItem.payload?.value instanceof Uint8Array && mediaItem.payload.value.length > 0;
    if (hasDiskUri) {
      // Файл уже лежит в tempmediaStorage: очищаем inlineData, как делает нативный r2b.getMedia().
      mediaItem.payload = { case: 'inlineData', value: new Uint8Array() };
      continue;
    }
    if (!hasInlineBytes || !canSaveArtifact) {
      continue;
    }
    try {
      const saveResponse = await Promise.race([
        rpcClient.saveMediaAsArtifact({ media: mediaItem }),
        sleep(RPC_REQUEST_TIMEOUT_MS).then(() => null),
      ]);
      if (saveResponse?.uri) {
        mediaItem.uri = String(saveResponse.uri);
        mediaItem.payload = { case: 'inlineData', value: new Uint8Array() };
      }
    } catch {
      // Если сохранение артефакта временно не удалось, оставляем inlineData — сервер примет его напрямую.
    }
  }
  return normalizedList;
}

// В фоне сохраняет на диск ещё не загруженные медиа только что поставленного в очередь элемента.
async function persistQueuedItemMediaInBackground(itemId) {
  const targetItem = queueItems.find((queuedItem) => queuedItem.id === itemId);
  if (!targetItem) {
    return;
  }
  const rawMedia = liveMediaByItemId.get(itemId) || targetItem.attachments?.media || [];
  if (!Array.isArray(rawMedia) || rawMedia.length === 0) {
    return;
  }
  const hasUnsavedMedia = rawMedia.some((mediaItem) => !mediaItem?.uri || String(mediaItem.uri).startsWith('data:'));
  if (!hasUnsavedMedia) {
    return;
  }
  const rpcClient = findAntigravityRpcClient();
  if (!rpcClient || typeof rpcClient.saveMediaAsArtifact !== 'function') {
    return;
  }
  const persistedMedia = await ensureMediaPersistedViaRpc(rpcClient, rawMedia);
  if (isDisposed) {
    return;
  }
  const stillQueuedItem = queueItems.find((queuedItem) => queuedItem.id === itemId);
  if (!stillQueuedItem) {
    return;
  }
  liveMediaByItemId.set(itemId, persistedMedia);
  stillQueuedItem.attachments = sanitizeAttachmentsBundle({
    ...(stillQueuedItem.attachments || {}),
    media: persistedMedia.map(serializeMediaAttachment).filter(Boolean),
  });
  persistQueue();
}

// Считывает базовые параметры CascadeConfig (политику команд, useAiCredits) из смонтированного дерева Fiber.
function readBaseCascadePolicyFromFiber() {
  const fallbackPolicy = {
    autoExecutionPolicy: 3,
    useAiCredits: false,
    isGoogle: false,
  };
  try {
    const composerBox = findActiveComposerBox();
    if (!composerBox) {
      return fallbackPolicy;
    }
    const fiberKey = Object.keys(composerBox).find((key) => key.startsWith('__reactFiber$'));
    if (!fiberKey) {
      return fallbackPolicy;
    }
    let currentFiber = composerBox[fiberKey];
    for (let depth = 0; depth < 8 && currentFiber; depth += 1) {
      let hook = currentFiber.memoizedState;
      let hookIndex = 0;
      while (hook && hookIndex < 3200) {
        const stateValue = hook.memoizedState;
        const candidate = Array.isArray(stateValue) ? stateValue[0] : stateValue;
        if (candidate && typeof candidate === 'object') {
          if (candidate.$typeName === 'exa.cortex_pb.CascadeConfig' && candidate.plannerConfig) {
            const autoPolicy = candidate.plannerConfig.toolConfig?.runCommand?.autoCommandConfig?.autoExecutionPolicy;
            return {
              autoExecutionPolicy: typeof autoPolicy === 'number' ? autoPolicy : 3,
              useAiCredits: Boolean(candidate.plannerConfig.useAiCredits),
              isGoogle: false,
            };
          }
        }
        hook = hook.next;
        hookIndex += 1;
      }
      currentFiber = currentFiber.return;
    }
  } catch {
    // При недоступности хуков возвращаем стандартные значения политики Antigravity.
  }
  return fallbackPolicy;
}

// Собирает минимальный валидный cascadeConfig и customAgentSpec для прямого RPC sendUserCascadeMessage.
function buildDirectRpcSendConfig(cascadeId, overridePlanModel = 0) {
  const reduxState = ctx.state.getReduxState();
  const planModel = Number(overridePlanModel || 0) > 0
    ? Number(overridePlanModel)
    : extraSendCore.resolveModelValueForChat(reduxState, cascadeId);
  const basePolicy = readBaseCascadePolicyFromFiber();

  const plannerConfig = {
    supportsLatexRendering: true,
    useAiCredits: basePolicy.useAiCredits,
    toolConfig: {
      runCommand: {
        autoCommandConfig: {
          autoExecutionPolicy: basePolicy.autoExecutionPolicy,
        },
      },
    },
  };
  if (planModel > 0) {
    plannerConfig.planModel = planModel;
  }

  return {
    cascadeConfig: {
      plannerConfig,
      executorConfig: {
        useCoreDirect: true,
      },
      conversationHistoryConfig: {},
    },
    customAgentSpec: {
      config: {
        case: 'builtinAgent',
        value: {
          agentType: {
            case: 'defaultAgent',
            value: {
              surface: 3,
              isGoogle: basePolicy.isGoogle,
              isInteractive: true,
            },
          },
          model: 0,
        },
      },
    },
  };
}

// Отправляет сообщение (текст и/или фото/файлы) напрямую в нужный чат через RPC без переключения интерфейса.
async function deliverQueueItemViaRpc(item, rpcClient, manualForce, options = {}) {
  if (!manualForce && item.mode === 'quota-reset') {
    const isQuotaStillReady = await verifyQuotaBeforeDelivery(item);
    if (!isQuotaStillReady) {
      return { status: 'rearmed' };
    }
  }

  let resolvedPlanModel = 0;
  if (item.modelOverride || (item.effortOverride && item.effortOverride !== 'keep')) {
    const selection = item.modelOverride || {
      modelFamilyKey: 'keep',
      plannerFamilyKey: '',
      effortKey: item.effortOverride,
    };
    const modelResult = applyChatModelAndEffortSelection(item.cascadeId, selection);
    resolvedPlanModel = modelResult.isOrchestrator
      ? (modelResult.orchestratorModelValue || modelResult.modelValue || 0)
      : (modelResult.modelValue || 0);
  }

  const trimmedText = String(item.text || '').trim();
  const itemsPayload = trimmedText
    ? [{ chunk: { case: 'text', value: trimmedText } }]
    : [];
  const rawMedia = liveMediaByItemId.get(item.id) || item.attachments?.media || [];
  const mediaPayload = await ensureMediaPersistedViaRpc(rpcClient, rawMedia);
  if (itemsPayload.length === 0 && mediaPayload.length === 0) {
    return { status: 'fallback' };
  }

  const { cascadeConfig, customAgentSpec } = buildDirectRpcSendConfig(item.cascadeId, resolvedPlanModel);
  const requestPayload = {
    cascadeId: item.cascadeId,
    items: itemsPayload,
    media: mediaPayload,
    cascadeConfig,
    customAgentSpec,
  };
  if (Number(options.deliveryStrategy || 0) > 0) {
    requestPayload.deliveryStrategy = Number(options.deliveryStrategy);
  }

  try {
    let didTimeout = false;
    await Promise.race([
      rpcClient.sendUserCascadeMessage(requestPayload),
      sleep(RPC_SEND_TIMEOUT_MS).then(() => {
        didTimeout = true;
      }),
    ]);
    if (didTimeout) {
      scheduleItemRetry(item, {
        lastError: tr('Таймаут прямой RPC-отправки (повтор)', 'Direct RPC send timed out (retrying)'),
        maxRetries: MAX_DELIVERY_RETRIES,
      });
      return { status: 'retry' };
    }
    return { status: 'sent' };
  } catch (error) {
    if (extraSendCore.isQuotaRpcErrorMessage(error)) {
      scheduleItemRetry(item, {
        waitHint: tr('Сервер ещё не разблокировал лимит — повтор…', 'Server has not unlocked the limit yet — retrying…'),
        fixedDelayMs: QUOTA_UNLOCK_RETRY_DELAY_MS,
      });
      return { status: 'quota-blocked' };
    }
    // Если прямой RPC отклонил формат запроса, безопасно откатываемся на UI-доставку.
    return { status: 'fallback', error };
  }
}

// Удаляет успешно доставленное сообщение из очереди, мгновенно запускает следующий чат пачки и уведомляет пользователя.
function finalizeDeliveredItem(item) {
  const chatId = String(item.cascadeId || HOME_CHAT_ID);
  const sentAt = Date.now();
  lastSentByChat[chatId] = sentAt;
  if (item.mode === 'quota-reset' && item.pool) {
    lastPoolSendAt[item.pool] = sentAt;
  }

  liveMediaByItemId.delete(item.id);
  queueItems = queueItems.filter((queuedItem) => queuedItem.id !== item.id);
  if (editingItemId === item.id) {
    editingItemId = '';
  }

  const hasMorePendingOtherChats = queueItems.some(
    (queuedItem) => queuedItem.status === 'pending' && String(queuedItem.cascadeId || HOME_CHAT_ID) !== chatId
  );
  const hasMoreInSamePool =
    item.mode === 'quota-reset' &&
    Boolean(item.pool) &&
    queueItems.some(
      (queuedItem) =>
        queuedItem.status === 'pending' &&
        queuedItem.mode === 'quota-reset' &&
        queuedItem.pool === item.pool
    );

  if (hasMoreInSamePool) {
    // Быстро перепроверяем лимит по RPC без 6-секундного кулдауна, чтобы вся пачка чатов стартовала за доли секунды.
    nextQuotaPollAt = sentAt + FAST_BATCH_CHAIN_DELAY_MS;
    ctx.setTimeout(() => {
      if (isDisposed || isQueuePaused) {
        return;
      }
      void refreshQuotaViaRpc(true).then(() => {
        if (!isDisposed) {
          void schedulerTick();
        }
      });
    }, FAST_BATCH_CHAIN_DELAY_MS);
  } else if (hasMorePendingOtherChats) {
    ctx.setTimeout(() => {
      if (!isDisposed && !isQueuePaused) {
        void schedulerTick();
      }
    }, FAST_BATCH_CHAIN_DELAY_MS);
  }

  persistQueue();
  syncQueueBar(true);

  const previewLabel = formatItemPreviewForNotice(item);
  let deliveryLabel = tr('Запланированное сообщение отправлено', 'Scheduled message sent');
  if (item.mode === 'quota-reset') {
    deliveryLabel = tr('Лимиты сбросились — отправлено', 'Limits reset — sent');
  } else if (item.mode === 'queue') {
    deliveryLabel = tr('Сообщение из очереди отправлено', 'Queued message sent');
  }
  showToast(`${deliveryLabel}: ${previewLabel}`, 'success', 3600);
  playSoftChime();
  sendDesktopNotice('Extra Send', `${deliveryLabel}: ${previewLabel}`);
}

// Открывает целевой чат, проверяет квоту и разблокирует поле ввода перед вставкой сообщения.
async function prepareTargetChatForDelivery(item, manualForce) {
  const previousChatId = getCurrentChatId();
  const isNavigated = await navigateToChat(item.cascadeId);
  if (!isNavigated || !isChatDomMounted(item.cascadeId) || getCurrentChatId() !== item.cascadeId) {
    scheduleItemRetry(item, { waitHint: tr('Открытие целевого чата (повтор)…', 'Opening target chat (retrying)…') });
    return null;
  }
  if (previousChatId !== item.cascadeId) {
    // Даём React и редактору Lexical завершить гидрацию в только что открытом чате.
    await sleep(CHAT_HYDRATION_WAIT_MS);
  }

  if (!manualForce && item.mode === 'quota-reset') {
    const isQuotaStillReady = await verifyQuotaBeforeDelivery(item);
    if (!isQuotaStillReady) {
      return null;
    }
  }

  const composerBox = findActiveComposerBox(item.cascadeId);
  const editorElement = findComposerEditor(composerBox);
  if (!composerBox || !editorElement) {
    scheduleItemRetry(item, { waitHint: tr('Ожидание поля ввода чата…', 'Waiting for chat input box…') });
    return null;
  }

  const unlockResult = await ensureComposerUnlockedForQuota(item, composerBox);
  if (!unlockResult.unlocked) {
    const unlockHint = unlockResult.hasBanner
      ? tr('Нажимаем «Обновить» в баннере квоты…', 'Clicking Refresh on quota banner…')
      : tr('Ждём разблокировки модели в Antigravity…', 'Waiting for model unlock in Antigravity…');
    scheduleItemRetry(item, { waitHint: unlockHint, fixedDelayMs: QUOTA_UNLOCK_RETRY_DELAY_MS });
    return null;
  }
  item.waitHint = '';

  if (getCurrentChatId() !== item.cascadeId) {
    scheduleItemRetry(item, { fixedDelayMs: CHAT_CHANGED_RETRY_DELAY_MS });
    return null;
  }
  return { composerBox, editorElement };
}

// Обрабатывает ситуацию, когда кнопка отправки осталась заблокированной после вставки текста и вложений.
async function handleDisabledSendButtonRetry(item, composerBox, restoreComposerCleanly) {
  await restoreComposerCleanly(composerBox);
  const retryBannerInfo = findQuotaBannerInfo(composerBox);
  if (
    retryBannerInfo?.refreshBtn &&
    !retryBannerInfo.refreshBtn.disabled &&
    Date.now() - lastBannerRefreshClickAt >= BANNER_REFRESH_COOLDOWN_MS
  ) {
    lastBannerRefreshClickAt = Date.now();
    try {
      retryBannerInfo.refreshBtn.click();
    } catch {
      // Баннер мог уже скрыться во время повторного клика.
    }
  }
  const waitHint = retryBannerInfo
    ? tr('Кнопка заблокирована баннером квоты — нажимаем «Обновить»…', 'Send blocked by quota banner — clicking Refresh…')
    : tr('Кнопка отправки неактивна — ждём разблокировки…', 'Send button is disabled — waiting for unlock…');
  scheduleItemRetry(item, { waitHint, fixedDelayMs: QUOTA_UNLOCK_RETRY_DELAY_MS });
}

// Обрабатывает ситуацию, когда клик по Send не подтвердился очищением поля или стартом генерации.
async function handleUnconfirmedDeliveryRetry(item, composerBox, restoreComposerCleanly) {
  await restoreComposerCleanly(composerBox);
  const postSendBanner = findQuotaBannerInfo(composerBox);
  if (postSendBanner?.refreshBtn && !postSendBanner.refreshBtn.disabled) {
    lastBannerRefreshClickAt = Date.now();
    try {
      postSendBanner.refreshBtn.click();
    } catch {
      // Игнорируем ошибку клика, если баннер уже отмонтировался.
    }
    scheduleItemRetry(item, {
      waitHint: tr('Сервер ещё не разблокировал модель — повтор…', 'Server has not unlocked the model yet — retrying…'),
      fixedDelayMs: POST_BANNER_RETRY_DELAY_MS,
    });
    return;
  }
  scheduleItemRetry(item, {
    lastError: tr('Отправка не подтверждена (повтор)', 'Delivery not confirmed (retrying)'),
    maxRetries: MAX_DELIVERY_RETRIES,
  });
}

// Доставляет сообщение через нативный UI-композер (используется для __home__, комментариев, @упоминаний и как фоллбэк).
async function deliverQueueItemViaUi(item, manualForce) {
  let savedUserDraftSnapshot = null;
  let didDisplaceDraft = false;
  let hasInsertedQueuedPayload = false;

  const restoreComposerCleanly = async (composerBox) => {
    const targetBox = composerBox || findActiveComposerBox(item.cascadeId);
    if (!targetBox || !hasInsertedQueuedPayload) {
      return;
    }
    hasInsertedQueuedPayload = false;
    if (didDisplaceDraft && savedUserDraftSnapshot) {
      await restoreComposerSnapshot(
        targetBox,
        item.cascadeId,
        savedUserDraftSnapshot,
        savedUserDraftSnapshot.liveMedia
      );
    } else {
      await clearComposerAll(targetBox, item.cascadeId);
    }
  };

  try {
    const preparedChat = await prepareTargetChatForDelivery(item, manualForce);
    if (!preparedChat) {
      return false;
    }
    const { composerBox, editorElement } = preparedChat;

    if (item.modelOverride || (item.effortOverride && item.effortOverride !== 'keep')) {
      applyChatModelAndEffortSelection(
        item.cascadeId,
        item.modelOverride || { modelFamilyKey: 'keep', plannerFamilyKey: '', effortKey: item.effortOverride }
      );
    }

    const existingDraftSnapshot = captureComposerSnapshot(composerBox, item.cascadeId);
    const shouldPreserveDraft =
      settings.preserveDraftOnSend !== false &&
      existingDraftSnapshot.hasContent &&
      !isComposerSnapshotMatchingItem(existingDraftSnapshot, item);
    if (shouldPreserveDraft) {
      savedUserDraftSnapshot = existingDraftSnapshot;
      didDisplaceDraft = true;
    }

    const isRestored = await restoreComposerSnapshot(
      composerBox,
      item.cascadeId,
      item,
      liveMediaByItemId.get(item.id) || null
    );
    if (!isRestored) {
      hasInsertedQueuedPayload = true;
      await restoreComposerCleanly(composerBox);
      scheduleItemRetry(item, {
        lastError: tr(
          'Не удалось чисто вставить сообщение и вложения в поле ввода',
          'Could not cleanly insert message and attachments into input'
        ),
        maxRetries: MAX_DELIVERY_RETRIES,
      });
      return false;
    }
    hasInsertedQueuedPayload = true;

    const sendButton = await waitForEnabledSendButton(composerBox);
    if (!sendButton || getCurrentChatId() !== item.cascadeId) {
      await handleDisabledSendButtonRetry(item, composerBox, restoreComposerCleanly);
      return false;
    }

    const wasBusyBefore = isChatBusy(item.cascadeId);
    clickSendButtonProgrammatically(sendButton);
    const isConfirmed = await waitForDeliveryConfirmation(composerBox, editorElement, item.cascadeId, wasBusyBefore);
    if (!isConfirmed) {
      await handleUnconfirmedDeliveryRetry(item, composerBox, restoreComposerCleanly);
      return false;
    }

    hasInsertedQueuedPayload = false;
    if (didDisplaceDraft && savedUserDraftSnapshot) {
      await sleep(DRAFT_RESTORE_DELAY_MS);
      const isComposerNowEmpty =
        !readComposerText(editorElement).trim() &&
        countLiveComposerAttachments(composerBox, item.cascadeId) === 0;
      if (isComposerNowEmpty) {
        await restoreComposerSnapshot(
          composerBox,
          item.cascadeId,
          savedUserDraftSnapshot,
          savedUserDraftSnapshot.liveMedia
        );
      }
    }

    finalizeDeliveredItem(item);
    return true;
  } catch (error) {
    try {
      await restoreComposerCleanly(findActiveComposerBox(item.cascadeId));
    } catch {
      // Восстановление поля ввода при неожиданной ошибке не должно маскировать исходный сбой.
    }
    scheduleItemRetry(item, {
      lastError: String(error?.message || error || tr('Ошибка отправки', 'Send error')),
      maxRetries: MAX_DELIVERY_RETRIES,
    });
    return false;
  }
}

// Доставляет сообщение из очереди: мгновенно напрямую через RPC (без смены чата) или через UI-фоллбэк.
async function deliverQueueItem(item, options = {}) {
  const { manualForce = false } = options;
  if (isDisposed || isDispatching || !item) {
    return false;
  }
  isDispatching = true;

  try {
    const rpcClient = findAntigravityRpcClient();
    const shouldTryDirectRpc =
      extraSendCore.canDeliverViaDirectRpc(item) &&
      Boolean(rpcClient && typeof rpcClient.sendUserCascadeMessage === 'function');

    if (shouldTryDirectRpc) {
      const rpcOutcome = await deliverQueueItemViaRpc(item, rpcClient, manualForce);
      if (rpcOutcome.status === 'sent') {
        finalizeDeliveredItem(item);
        return true;
      }
      if (rpcOutcome.status === 'rearmed' || rpcOutcome.status === 'retry' || rpcOutcome.status === 'quota-blocked') {
        return false;
      }
    }

    return await deliverQueueItemViaUi(item, manualForce);
  } finally {
    isDispatching = false;
    syncQuotaSendButton(false);
  }
}

// Оценивает все ожидающие элементы очереди, обновляет подтверждения сброса и флаги пропусков.
function evaluatePendingQueueItems(pendingItems, quotaSnapshot, nowMs) {
  let hasStateChanged = false;
  let needsQuotaRefresh = false;
  let soonestPollMs = Infinity;
  const newlyConfirmedPools = new Set();

  for (let itemIndex = 0; itemIndex < pendingItems.length; itemIndex += 1) {
    const item = pendingItems[itemIndex];
    if (item.mode === 'queue') {
      continue;
    }
    if (item.mode === 'timer') {
      const timerEval = extraSendCore.evaluateScheduledItem(item, settings, nowMs);
      if (timerEval.missed) {
        item.status = 'missed';
        hasStateChanged = true;
      }
      continue;
    }

    const quotaEval = extraSendCore.evaluateQuotaReset(
      item,
      quotaSnapshot,
      settings,
      nowMs,
      lastPoolSendAt[item.pool] || 0
    );
    if (quotaEval.nextPollMs < soonestPollMs) {
      soonestPollMs = quotaEval.nextPollMs;
    }

    if (quotaEval.rearm) {
      item.resetConfirmedAt = 0;
      item.enqueuedAt = nowMs;
      item.waitHint = '';
      item.baseline = extraSendCore.buildQuotaBaseline(quotaSnapshot, item.pool, settings);
      hasStateChanged = true;
    } else if (quotaEval.ready && !item.resetConfirmedAt) {
      newlyConfirmedPools.add(item.pool);
    } else if (!quotaEval.ready) {
      const fetchAgeMs = quotaSnapshot.updatedAt > 0 ? (nowMs - quotaSnapshot.updatedAt) : Infinity;
      if (quotaEval.needsRefresh || fetchAgeMs >= quotaEval.nextPollMs) {
        needsQuotaRefresh = true;
      }
    }
  }

  // Помечаем сброс подтверждённым для всей пачки сообщений пула, поставленных до этого серверного снимка.
  if (newlyConfirmedPools.size > 0) {
    for (let itemIndex = 0; itemIndex < pendingItems.length; itemIndex += 1) {
      const item = pendingItems[itemIndex];
      const shouldConfirm =
        item.mode === 'quota-reset' &&
        newlyConfirmedPools.has(item.pool) &&
        !item.resetConfirmedAt &&
        item.enqueuedAt <= quotaSnapshot.updatedAt;
      if (shouldConfirm) {
        item.resetConfirmedAt = quotaSnapshot.updatedAt || nowMs;
        hasStateChanged = true;
      }
    }
  }

  if (hasStateChanged) {
    persistQueue();
  }
  return { needsQuotaRefresh, soonestPollMs };
}

// Выполняет фоновый опрос квот с сервера, не прерывая активный ввод пользователя.
async function triggerBackgroundQuotaRefreshIfNeeded(pendingItems, soonestPollMs, nowMs) {
  if (isQueuePaused || quietRefreshPromise || nowMs < nextQuotaPollAt) {
    return;
  }
  const isUserTypingNow = lastTypingAt > 0 && nowMs - lastTypingAt < USER_TYPING_POLL_GUARD_MS;
  if (isUserTypingNow || isRadialMenuOpen || isPopoverOpen || isBroadcastModalOpen) {
    return;
  }

  const targetIntervalMs = Number.isFinite(soonestPollMs) ? soonestPollMs : QUOTA_POLL_FALLBACK_INTERVAL_MS;
  nextQuotaPollAt = nowMs + QUOTA_POLL_RETRY_DELAY_MS;
  const refreshResult = await refreshQuotaFromServerQuietly(false, true);
  if (refreshResult?.status === 'refreshed' || refreshResult?.status === 'rpc-refreshed') {
    nextQuotaPollAt = Date.now() + Math.max(QUOTA_POLL_MIN_NEXT_MS, targetIntervalMs - 500);
    return;
  }

  const isUserIdleForSwitch = !lastUserInputAt || nowMs - lastUserInputAt > USER_IDLE_AUTOSWITCH_GUARD_MS;
  if (refreshResult?.status !== 'no-chat' || settings.autoSwitchChat === false || !isUserIdleForSwitch) {
    return;
  }

  const firstQuotaItem = pendingItems.find(
    (item) => item.mode === 'quota-reset' && item.cascadeId && item.cascadeId !== HOME_CHAT_ID
  );
  if (!firstQuotaItem) {
    return;
  }
  const didNavigate = await navigateToChat(firstQuotaItem.cascadeId);
  if (!didNavigate) {
    return;
  }
  const retryRefreshResult = await refreshQuotaFromServerQuietly(false, true);
  if (retryRefreshResult?.status === 'refreshed' || retryRefreshResult?.status === 'rpc-refreshed') {
    nextQuotaPollAt = Date.now() + Math.max(QUOTA_POLL_MIN_NEXT_MS, targetIntervalMs - 500);
  }
}

// Запускает доставку следующего готового сообщения (для прямого RPC не ждёт окончания ввода текста пользователем).
function dispatchNextReadyItemIfIdle(nowMs) {
  if (isDispatching || isQueuePaused || isRadialMenuOpen || isPopoverOpen || isBroadcastModalOpen) {
    return;
  }

  const freshSnapshot = readLiveQuotaSnapshot();
  const currentChatId = getCurrentChatId();
  const activeChatId = currentChatId === HOME_CHAT_ID ? '' : currentChatId;
  const nextItem = extraSendCore.selectNextDispatchableItem(queueItems, {
    paused: isQueuePaused,
    nowMs: Date.now(),
    settings,
    quotaSnap: freshSnapshot,
    lastSentByChat,
    lastPoolSendAt,
    isChatRunning: isChatBusy,
    activeChatId,
  });
  if (!nextItem) {
    return;
  }

  const canSendHeadless =
    extraSendCore.canDeliverViaDirectRpc(nextItem) &&
    Boolean(findAntigravityRpcClient()?.sendUserCascadeMessage);
  const isUserActivelyTyping = lastTypingAt > 0 && nowMs - lastTypingAt < USER_TYPING_DISPATCH_GUARD_MS;
  if (!canSendHeadless && isUserActivelyTyping) {
    return;
  }

  void deliverQueueItem(nextItem, { manualForce: false });
}

// Главный тик фонового планировщика: проверяет статусы, опрашивает квоты и запускает доставку.
async function schedulerTick() {
  if (isDisposed) {
    return;
  }
  if (queueItems.length === 0 && !queueBarElement) {
    return;
  }

  const nowMs = Date.now();
  const pendingItems = queueItems.filter((item) => item.status === 'pending');
  if (pendingItems.length === 0) {
    if (!document.hidden) {
      syncQueueBar(false);
    }
    return;
  }

  const quotaSnapshot = readLiveQuotaSnapshot();
  const { needsQuotaRefresh, soonestPollMs } = evaluatePendingQueueItems(pendingItems, quotaSnapshot, nowMs);
  if (needsQuotaRefresh) {
    await triggerBackgroundQuotaRefreshIfNeeded(pendingItems, soonestPollMs, nowMs);
  }
  dispatchNextReadyItemIfIdle(nowMs);
  syncQueueBar(false);
}

// ============================================================================
// 7. Действия постановки в очередь и немедленной отправки по квоте
// ============================================================================

// Ставит сообщение в очередь Extra Send (режим 'queue') для сохранения строгого порядка с нативной очередью.
async function enqueueUnifiedQueueMessage(rawText, isFromComposer, capturedSnapshot = null, options = {}) {
  const cleanText = String(rawText || '').trim();
  const { attachments, liveMedia } = buildFinalAttachmentsForEnqueue(capturedSnapshot, cleanText);
  if (!extraSendCore.hasQueueablePayload(cleanText, attachments)) {
    return false;
  }

  const nowMs = Date.now();
  const chatId = String(options.cascadeId || getCurrentChatId() || HOME_CHAT_ID);
  const itemId = `es-${nowMs}-${Math.random().toString(36).slice(2, 7)}`;
  const rawEffort = String(options.effortOverride || '').toLowerCase();
  const effortOverride = ['low', 'medium', 'high', 'xhigh'].includes(rawEffort) ? rawEffort : '';

  const queuedItem = {
    id: itemId,
    text: cleanText,
    attachments,
    mode: 'queue',
    status: 'pending',
    cascadeId: chatId,
    chatTitle: getChatTitleForId(chatId),
    createdAt: nowMs,
    enqueuedAt: nowMs,
    sendAt: 0,
    pool: '',
    baseline: null,
    effortOverride,
    resetConfirmedAt: 0,
    retries: 0,
    lastError: '',
    waitHint: '',
    nextAttemptAt: 0,
    recoveredFromStorage: false,
  };

  if (liveMedia.length > 0) {
    liveMediaByItemId.set(itemId, liveMedia.map(normalizeProtoMediaObject).filter(Boolean));
  }
  queueItems.push(queuedItem);
  isQueueBarExpanded = true;
  persistQueue();
  void persistQueuedItemMediaInBackground(itemId);
  if (isFromComposer) {
    await clearComposerAll(findActiveComposerBox(chatId), chatId);
  }
  syncQueueBar(true);

  if (!options.silent) {
    showToast(
      tr(
        'Добавлено в очередь после сообщений Extra Send',
        'Queued after pending Extra Send messages'
      ),
      'info',
      2400
    );
  }
  return true;
}

// Отправляет сообщение в один целевой чат мультирассылки по прямому RPC (сразу или в нативную очередь WHEN_IDLE).
async function sendDirectBroadcastToChat(
  rpcClient,
  targetChatId,
  cleanText,
  persistedMedia,
  modelSelection,
  deliveryStrategy
) {
  let resolvedPlanModel = 0;
  const hasSelectionOverride =
    modelSelection &&
    (modelSelection.modelFamilyKey !== 'keep' || (modelSelection.effortKey && modelSelection.effortKey !== 'keep'));
  if (hasSelectionOverride) {
    const modelResult = applyChatModelAndEffortSelection(targetChatId, modelSelection);
    resolvedPlanModel = modelResult.isOrchestrator
      ? (modelResult.orchestratorModelValue || modelResult.modelValue || 0)
      : (modelResult.modelValue || 0);
  }

  const itemsPayload = cleanText ? [{ chunk: { case: 'text', value: cleanText } }] : [];
  const mediaPayload = Array.isArray(persistedMedia) ? persistedMedia.map(normalizeProtoMediaObject).filter(Boolean) : [];
  const { cascadeConfig, customAgentSpec } = buildDirectRpcSendConfig(targetChatId, resolvedPlanModel);
  const requestPayload = {
    cascadeId: targetChatId,
    items: itemsPayload,
    media: mediaPayload,
    cascadeConfig,
    customAgentSpec,
  };
  if (deliveryStrategy > 0) {
    requestPayload.deliveryStrategy = deliveryStrategy;
  }

  try {
    let didTimeout = false;
    await Promise.race([
      rpcClient.sendUserCascadeMessage(requestPayload),
      sleep(RPC_SEND_TIMEOUT_MS).then(() => {
        didTimeout = true;
      }),
    ]);
    if (didTimeout) {
      return { status: 'timeout' };
    }
    lastSentByChat[targetChatId] = Date.now();
    return { status: 'sent' };
  } catch (error) {
    if (extraSendCore.isQuotaRpcErrorMessage(error)) {
      return { status: 'quota-blocked', error };
    }
    return { status: 'error', error };
  }
}

// Добавляет один элемент мультирассылки в очередь Extra Send для указанного чата ('timer', 'quota-reset' или 'queue').
function enqueueBroadcastItemForChat({
  targetChatId,
  cleanText,
  serializedAttachments,
  persistedMedia,
  mode,
  sendAtMs,
  effortOverride,
  modelOverride,
  quotaSnapshot,
}) {
  const nowMs = Date.now();
  const itemId = `es-${nowMs}-${Math.random().toString(36).slice(2, 7)}`;
  const pool = mode === 'quota-reset' ? resolveCurrentChatPool(targetChatId) : '';
  const baseline = mode === 'quota-reset'
    ? extraSendCore.buildQuotaBaseline(quotaSnapshot, pool, settings)
    : null;

  const queuedItem = {
    id: itemId,
    text: cleanText,
    attachments: serializedAttachments,
    mode,
    status: 'pending',
    cascadeId: targetChatId,
    chatTitle: getChatTitleForId(targetChatId),
    createdAt: nowMs,
    enqueuedAt: nowMs,
    sendAt: mode === 'timer' ? sendAtMs : 0,
    pool,
    baseline,
    effortOverride,
    modelOverride: modelOverride || null,
    resetConfirmedAt: 0,
    retries: 0,
    lastError: '',
    waitHint: '',
    nextAttemptAt: 0,
    recoveredFromStorage: false,
  };
  if (Array.isArray(persistedMedia) && persistedMedia.length > 0) {
    liveMediaByItemId.set(itemId, persistedMedia.map(normalizeProtoMediaObject).filter(Boolean));
  }
  queueItems.push(queuedItem);
}

// Собирает полный пакет вложений мультирассылки (фото/файлы, комментарии, контекст, упоминания) перед отправкой.
async function prepareBroadcastAttachmentsPayload(rpcClient, cleanText, stateSnapshot) {
  const rawMedia = Array.isArray(stateSnapshot.liveMedia) ? stateSnapshot.liveMedia : [];
  const persistedMedia = rawMedia.length > 0
    ? await ensureMediaPersistedViaRpc(rpcClient, rawMedia)
    : [];
  const isTextUnchanged = normalizeComparableText(cleanText) === normalizeComparableText(stateSnapshot.originalText);
  const lexicalStateJson = isTextUnchanged ? (stateSnapshot.lexicalStateJson || null) : null;
  const serializedAttachments = sanitizeAttachmentsBundle({
    lexicalStateJson,
    media: persistedMedia.map(serializeMediaAttachment).filter(Boolean),
    reviewComments: stateSnapshot.reviewComments || null,
    attachedContext: stateSnapshot.attachedContext || null,
  });
  const requiresRichUiComposer = Boolean(
    serializedAttachments?.lexicalStateJson ||
    serializedAttachments?.reviewComments ||
    serializedAttachments?.attachedContext
  );
  return { persistedMedia, serializedAttachments, requiresRichUiComposer };
}

// Формирует краткий итоговый тост по результатам мультирассылки.
function formatBroadcastSummaryToast(totalCount, stats) {
  const parts = [];
  if (stats.sent > 0) {
    parts.push(tr(`отправлено: ${stats.sent}`, `sent: ${stats.sent}`));
  }
  if (stats.nativeQueued > 0) {
    parts.push(tr(`в очереди Antigravity: ${stats.nativeQueued}`, `Antigravity queue: ${stats.nativeQueued}`));
  }
  if (stats.extraQueued > 0) {
    parts.push(tr(`в очереди Extra Send: ${stats.extraQueued}`, `Extra Send queue: ${stats.extraQueued}`));
  }
  if (stats.quotaQueued > 0) {
    parts.push(tr(`ждут лимитов: ${stats.quotaQueued}`, `waiting for limits: ${stats.quotaQueued}`));
  }
  if (stats.timerQueued > 0) {
    parts.push(tr(`запланировано: ${stats.timerQueued}`, `scheduled: ${stats.timerQueued}`));
  }
  if (stats.failed > 0) {
    parts.push(tr(`ошибок: ${stats.failed}`, `failed: ${stats.failed}`));
  }
  const details = parts.join(' · ');
  return tr(
    `Рассылка (${totalCount}): ${details}`,
    `Broadcast (${totalCount}): ${details}`
  );
}

// Проверяет, есть ли в окне мультирассылки текст или хотя бы одно вложение (фото, файл, комментарий, контекст).
function hasBroadcastPayload() {
  if (String(broadcastDraftText || '').trim().length > 0) {
    return true;
  }
  if (broadcastLiveMedia.length > 0) {
    return true;
  }
  const summary = extraSendCore.summarizeComposerAttachments({
    media: [],
    reviewComments: broadcastReviewComments,
    attachedContext: broadcastAttachedContext,
    lexicalStateJson: broadcastLexicalStateJson,
  }, activeLocale);
  return summary.totalCount > 0;
}

// Выполняет мультирассылку в выбранные чаты (текст + все вложения + нативная модель/усилие + объединённая очередь).
async function executeBroadcastSend() {
  if (isBroadcastSending || isDisposed) {
    return;
  }
  const targetChatIds = Array.from(broadcastSelectedIds).filter((id) => id && id !== HOME_CHAT_ID);
  if (targetChatIds.length === 0) {
    showToast(tr('Выберите хотя бы один чат для рассылки', 'Select at least one chat to send to'), 'warn', 2400);
    return;
  }
  if (!hasBroadcastPayload()) {
    showToast(tr('Введите текст или прикрепите вложение', 'Enter text or attach a file'), 'warn', 2200);
    return;
  }

  let sendAtMs = 0;
  if (broadcastDeliveryMode === 'timer') {
    const timerPreview = buildBroadcastTimerPreviewState(Date.now());
    if (timerPreview.targetMs <= 0) {
      showToast(tr('Укажите корректное время отправки', 'Specify a valid send time'), 'warn', 2400);
      return;
    }
    sendAtMs = Math.max(Date.now() + MIN_ENQUEUE_TARGET_OFFSET_MS, timerPreview.targetMs);
  }

  isBroadcastSending = true;
  const cleanText = String(broadcastDraftText || '').trim();
  const chosenModelFamily = broadcastModelFamily || 'keep';
  const chosenPlannerFamily = broadcastPlannerFamily || '';
  const chosenEffort = broadcastEffort || 'keep';
  const chosenMode = broadcastDeliveryMode;
  const shouldClearComposer = Boolean(wasBroadcastDraftFromComposer && broadcastClearComposer);
  const sourceChatId = getCurrentChatId();

  const stateSnapshot = {
    liveMedia: broadcastLiveMedia.slice(),
    reviewComments: broadcastReviewComments,
    attachedContext: broadcastAttachedContext,
    lexicalStateJson: broadcastLexicalStateJson,
    originalText: broadcastOriginalText,
  };
  const modelSelection = {
    modelFamilyKey: chosenModelFamily,
    plannerFamilyKey: chosenPlannerFamily,
    effortKey: chosenEffort,
  };
  const hasModelOverride = chosenModelFamily !== 'keep' || chosenEffort !== 'keep';
  const modelOverrideObj = hasModelOverride
    ? {
      modelFamilyKey: chosenModelFamily,
      plannerFamilyKey: chosenPlannerFamily,
      effortKey: chosenEffort,
      label: buildSelectedModelSummaryLabel(),
    }
    : null;

  lastBroadcastPrefs = sanitizeBroadcastPrefs({
    chatIds: targetChatIds,
    modelFamily: chosenModelFamily,
    plannerFamily: chosenPlannerFamily,
    effort: chosenEffort,
    deliveryMode: chosenMode,
  });
  persistQueue();
  closeBroadcastModal(true);

  if (shouldClearComposer) {
    await clearComposerAll(findActiveComposerBox(sourceChatId), sourceChatId);
  }

  const rpcClient = findAntigravityRpcClient();
  const canUseRpc = Boolean(rpcClient && typeof rpcClient.sendUserCascadeMessage === 'function');
  const {
    persistedMedia,
    serializedAttachments,
    requiresRichUiComposer,
  } = await prepareBroadcastAttachmentsPayload(rpcClient, cleanText, stateSnapshot);

  let quotaSnapshot = readLiveQuotaSnapshot();
  if (chosenMode === 'quota-reset') {
    const isStale =
      !quotaSnapshot.updatedAt ||
      quotaSnapshot.isFallback ||
      Date.now() - quotaSnapshot.updatedAt > QUOTA_ACTION_FRESH_MAX_AGE_MS;
    if (isStale) {
      await refreshQuotaFromServerQuietly(false, true);
      quotaSnapshot = readLiveQuotaSnapshot();
    }
  }

  const nativeQueueOn = isNativeQueueEnabled();
  const unifyQueue = settings.unifyNativeQueue !== false;
  const effortOverride = chosenEffort === 'keep' ? '' : chosenEffort;
  const stats = { sent: 0, nativeQueued: 0, extraQueued: 0, quotaQueued: 0, timerQueued: 0, failed: 0 };

  try {
    for (let i = 0; i < targetChatIds.length; i += 1) {
      const targetChatId = targetChatIds[i];

      if (chosenMode === 'timer') {
        if (hasModelOverride) {
          applyChatModelAndEffortSelection(targetChatId, modelSelection);
        }
        enqueueBroadcastItemForChat({
          targetChatId,
          cleanText,
          serializedAttachments,
          persistedMedia,
          mode: 'timer',
          sendAtMs,
          effortOverride,
          modelOverride: modelOverrideObj,
          quotaSnapshot,
        });
        stats.timerQueued += 1;
        continue;
      }

      if (chosenMode === 'quota-reset') {
        if (hasModelOverride) {
          applyChatModelAndEffortSelection(targetChatId, modelSelection);
        }
        const pool = resolveCurrentChatPool(targetChatId);
        const isUserStatusBlocked = extraSendCore.getUserStatusModelQuota(
          ctx.state.getReduxState(),
          targetChatId,
          pool
        ).blocked;
        const hasExistingQuotaQueue = queueItems.some(
          (item) => item.cascadeId === targetChatId && item.mode === 'quota-reset' && item.status === 'pending'
        );
        const decision = extraSendCore.shouldSendImmediatelyByQuota(quotaSnapshot, pool, settings, {
          userStatusBlocked: isUserStatusBlocked,
          hasBanner: false,
          hasNoQuotaOrCredits: false,
          hasExistingChatQuotaQueue: hasExistingQuotaQueue,
        });

        if (!decision.immediate) {
          enqueueBroadcastItemForChat({
            targetChatId,
            cleanText,
            serializedAttachments,
            persistedMedia,
            mode: 'quota-reset',
            sendAtMs: 0,
            effortOverride,
            modelOverride: modelOverrideObj,
            quotaSnapshot,
          });
          nextQuotaPollAt = 0;
          stats.quotaQueued += 1;
          continue;
        }
      }

      // Если есть комментарии, attachedContext или @упоминания Lexical — доставляем через нативный UI-конвейер очереди,
      // чтобы гарантированно сохранить каждое вложение.
      const nativeQueuedCount = getNativeQueuedMessages(targetChatId).length;
      const chatBusyNow = isChatBusy(targetChatId);
      const sendAction = extraSendCore.resolveUnifiedSendAction({
        hasExtraSendQueue: hasPendingExtraSendItems(targetChatId),
        isChatBusy: chatBusyNow,
        hasNativeQueueItems: nativeQueuedCount > 0,
        isNativeQueueEnabled: nativeQueueOn,
        unifyNativeQueue: unifyQueue,
      });

      if (requiresRichUiComposer || sendAction === 'enqueue-extra-send' || !canUseRpc) {
        if (hasModelOverride) {
          applyChatModelAndEffortSelection(targetChatId, modelSelection);
        }
        enqueueBroadcastItemForChat({
          targetChatId,
          cleanText,
          serializedAttachments,
          persistedMedia,
          mode: 'queue',
          sendAtMs: 0,
          effortOverride,
          modelOverride: modelOverrideObj,
          quotaSnapshot,
        });
        stats.extraQueued += 1;
        continue;
      }

      let deliveryStrategy = 0;
      if (sendAction === 'send-native-queue') {
        deliveryStrategy = NATIVE_DELIVERY_WHEN_IDLE;
      } else if (chatBusyNow || nativeQueuedCount > 0) {
        deliveryStrategy = NATIVE_DELIVERY_NEXT_INVOCATION;
      }

      const rpcOutcome = await sendDirectBroadcastToChat(
        rpcClient,
        targetChatId,
        cleanText,
        persistedMedia,
        modelSelection,
        deliveryStrategy
      );
      if (rpcOutcome.status === 'sent') {
        if (sendAction === 'send-native-queue') {
          stats.nativeQueued += 1;
        } else {
          stats.sent += 1;
        }
      } else if (rpcOutcome.status === 'quota-blocked') {
        enqueueBroadcastItemForChat({
          targetChatId,
          cleanText,
          serializedAttachments,
          persistedMedia,
          mode: 'quota-reset',
          sendAtMs: 0,
          effortOverride,
          modelOverride: modelOverrideObj,
          quotaSnapshot,
        });
        nextQuotaPollAt = 0;
        stats.quotaQueued += 1;
      } else {
        enqueueBroadcastItemForChat({
          targetChatId,
          cleanText,
          serializedAttachments,
          persistedMedia,
          mode: 'queue',
          sendAtMs: 0,
          effortOverride,
          modelOverride: modelOverrideObj,
          quotaSnapshot,
        });
        stats.extraQueued += 1;
      }

      if (i < targetChatIds.length - 1) {
        await sleep(BROADCAST_RPC_STAGGER_MS);
      }
    }
  } finally {
    isBroadcastSending = false;
    persistQueue();
    syncQueueBar(true);
    if (stats.extraQueued > 0) {
      ctx.setTimeout(() => {
        if (!isDisposed && !isQueuePaused) {
          void schedulerTick();
        }
      }, FAST_BATCH_CHAIN_DELAY_MS);
    }
    const toastTone = stats.failed > 0 ? 'warn' : 'success';
    showToast(formatBroadcastSummaryToast(targetChatIds.length, stats), toastTone, 3800);
    if (stats.sent > 0 || stats.nativeQueued > 0) {
      playSoftChime();
    }
  }
}

// Ставит сообщение (с текстом и/или вложениями) в очередь текущего чата на отправку по таймеру или к точному времени.
async function enqueueTimerMessage(rawText, targetTimestampMs, isFromComposer, capturedSnapshot = null) {
  const cleanText = String(rawText || '').trim();
  const { attachments, liveMedia } = buildFinalAttachmentsForEnqueue(capturedSnapshot, cleanText);
  if (!extraSendCore.hasQueueablePayload(cleanText, attachments)) {
    showToast(tr('Введите текст или прикрепите вложение', 'Enter text or attach a file'), 'warn', 2200);
    return false;
  }

  const nowMs = Date.now();
  const safeTargetMs = Math.max(nowMs + MIN_ENQUEUE_TARGET_OFFSET_MS, Number(targetTimestampMs || 0));
  const chatId = getCurrentChatId();
  const itemId = `es-${nowMs}-${Math.random().toString(36).slice(2, 7)}`;
  const scheduledItem = {
    id: itemId,
    text: cleanText,
    attachments,
    mode: 'timer',
    status: 'pending',
    cascadeId: chatId,
    chatTitle: getChatTitleForId(chatId),
    createdAt: nowMs,
    enqueuedAt: nowMs,
    sendAt: safeTargetMs,
    pool: '',
    baseline: null,
    resetConfirmedAt: 0,
    retries: 0,
    lastError: '',
    waitHint: '',
    nextAttemptAt: 0,
    recoveredFromStorage: false,
  };

  if (liveMedia.length > 0) {
    liveMediaByItemId.set(itemId, liveMedia.map(normalizeProtoMediaObject).filter(Boolean));
  }
  queueItems.push(scheduledItem);
  isQueueBarExpanded = true;
  persistQueue();
  void persistQueuedItemMediaInBackground(itemId);
  closePopover(true);
  closeRadialMenu(true);
  if (isFromComposer) {
    await clearComposerAll(findActiveComposerBox(chatId), chatId);
  }
  syncQueueBar(true);

  const clockText = extraSendCore.formatClockLabel(safeTargetMs, nowMs, activeLocale);
  const countdownText = extraSendCore.formatCountdown(safeTargetMs - nowMs, activeLocale);
  const summary = extraSendCore.summarizeComposerAttachments(attachments, activeLocale);
  const attachmentSuffix = summary.shortLabel ? ` · ${summary.shortLabel}` : '';
  showToast(
    tr(
      `Запланировано на ${clockText} (через ${countdownText})${attachmentSuffix}`,
      `Scheduled for ${clockText} (in ${countdownText})${attachmentSuffix}`
    ),
    'info',
    2800
  );
  return true;
}

// Немедленно отправляет сообщение при достаточном запасе 5h/7d лимитов.
async function sendMessageImmediatelyFromQuotaAction(
  cleanText,
  chatId,
  pool,
  decision,
  composerBox,
  isFromComposer,
  capturedSnapshot = null
) {
  closeRadialMenu(true);
  closePopover(true);

  const fiveHourTag = formatWindowTag('5h', activeLocale);
  const weeklyTag = formatWindowTag('weekly', activeLocale);
  let okSummary = `${weeklyTag} ${Math.round(decision.pct7d ?? 100)}%`;
  if (decision.pct5h !== null) {
    const weeklyPart = decision.pct7d !== null ? `, ${weeklyTag} ${Math.round(decision.pct7d)}%` : '';
    okSummary = `${fiveHourTag} ${Math.round(decision.pct5h)}%${weeklyPart}`;
  }

  const editorElement = findComposerEditor(composerBox);
  const isTextUnchanged = !capturedSnapshot || normalizeComparableText(cleanText) === normalizeComparableText(capturedSnapshot.text);
  if (isFromComposer && isTextUnchanged && editorElement) {
    const sendButton = findSendButton(composerBox);
    if (sendButton && !sendButton.disabled && sendButton.getAttribute('aria-disabled') !== 'true') {
      clickSendButtonProgrammatically(sendButton);
      showToast(
        tr(
          `Лимиты в норме (${okSummary}) — отправлено сразу`,
          `Limits OK (${okSummary}) — sent immediately`
        ),
        'success',
        2600
      );
      return true;
    }
  }

  const nowMs = Date.now();
  const immediateId = `es-now-${nowMs}`;
  const { attachments, liveMedia } = buildFinalAttachmentsForEnqueue(capturedSnapshot, cleanText);
  if (liveMedia.length > 0) {
    liveMediaByItemId.set(immediateId, liveMedia.map(normalizeProtoMediaObject).filter(Boolean));
  }
  const immediateItem = {
    id: immediateId,
    text: cleanText,
    attachments,
    mode: 'timer',
    status: 'pending',
    cascadeId: chatId,
    chatTitle: getChatTitleForId(chatId),
    createdAt: nowMs,
    enqueuedAt: nowMs,
    sendAt: nowMs,
    pool,
    baseline: null,
    resetConfirmedAt: 0,
    retries: 0,
    lastError: '',
    waitHint: '',
    nextAttemptAt: 0,
    recoveredFromStorage: false,
  };
  await deliverQueueItem(immediateItem, { manualForce: true });
  return true;
}

// Ставит сообщение (с текстом и/или вложениями) в очередь ожидания реального сброса лимитов.
async function enqueueQuotaWaitMessage(
  cleanText,
  chatId,
  pool,
  quotaSnapshot,
  decision,
  hasExistingChatQuotaQueue,
  isFromComposer,
  capturedSnapshot = null
) {
  const nowMs = Date.now();
  const baseline = extraSendCore.buildQuotaBaseline(quotaSnapshot, pool, settings);
  const itemId = `es-${nowMs}-${Math.random().toString(36).slice(2, 7)}`;
  const { attachments, liveMedia } = buildFinalAttachmentsForEnqueue(capturedSnapshot, cleanText);
  const queuedItem = {
    id: itemId,
    text: cleanText,
    attachments,
    mode: 'quota-reset',
    status: 'pending',
    cascadeId: chatId,
    chatTitle: getChatTitleForId(chatId),
    createdAt: nowMs,
    enqueuedAt: nowMs,
    sendAt: 0,
    pool,
    baseline,
    resetConfirmedAt: 0,
    retries: 0,
    lastError: '',
    waitHint: '',
    nextAttemptAt: 0,
    recoveredFromStorage: false,
  };

  if (liveMedia.length > 0) {
    liveMediaByItemId.set(itemId, liveMedia.map(normalizeProtoMediaObject).filter(Boolean));
  }
  queueItems.push(queuedItem);
  isQueueBarExpanded = true;
  nextQuotaPollAt = 0;
  persistQueue();
  void persistQueuedItemMediaInBackground(itemId);
  closeRadialMenu(true);
  closePopover(true);
  if (isFromComposer) {
    await clearComposerAll(findActiveComposerBox(chatId), chatId);
  }
  syncQueueBar(true);

  const windowTag = formatWindowTag(decision.blockedWindow, activeLocale);
  const currentPercentRounded = Math.round(decision.blockedPct);
  const thresholdRounded = decision.blockedThreshold;
  const summary = extraSendCore.summarizeComposerAttachments(attachments, activeLocale);
  const attachmentSuffix = summary.shortLabel ? ` (${summary.shortLabel})` : '';
  let toastMessage = tr(
    `${windowTag} лимит ${currentPercentRounded}% (< ${thresholdRounded}%) — ждёт сброса до ≥ ${thresholdRounded}%${attachmentSuffix}`,
    `${windowTag} limit ${currentPercentRounded}% (< ${thresholdRounded}%) — waiting for reset to ≥ ${thresholdRounded}%${attachmentSuffix}`
  );
  if (hasExistingChatQuotaQueue) {
    toastMessage = tr(
      `Добавлено в очередь этого чата до сброса лимитов${attachmentSuffix}`,
      `Added to this chat's queue until limits reset${attachmentSuffix}`
    );
  } else if (decision.reason === 'composer-locked' && currentPercentRounded >= thresholdRounded) {
    toastMessage = tr(
      `Лимиты исчерпаны — сообщение поставлено в очередь до появления лимитов${attachmentSuffix}`,
      `Limits reached — queued until limits become available${attachmentSuffix}`
    );
  }
  showToast(toastMessage, 'info', 3000);
  return true;
}

// Обрабатывает выбор правого узла «При лимитах»: проверяет актуальные лимиты текущей модели чата.
async function handleQuotaNodeAction(rawText, isFromComposer, capturedSnapshot = null) {
  const cleanText = String(rawText || '').trim();
  const hasPayload = extraSendCore.hasQueueablePayload(cleanText, capturedSnapshot?.attachments);
  if (!hasPayload) {
    // Поле ввода и вложения пустые — открываем компактное окно, чтобы пользователь мог набрать текст.
    openCompactPopover('quota-draft', radialAnchorButton || findPrimaryActionButton(), '', false, null);
    return false;
  }

  const chatId = getCurrentChatId();
  const pool = resolveCurrentChatPool(chatId);

  // Сверяем квоту с сервером, если кэш старше 25 секунд или отсутствует.
  let quotaSnapshot = readLiveQuotaSnapshot();
  const isSnapshotStale =
    !quotaSnapshot.updatedAt ||
    quotaSnapshot.isFallback ||
    Date.now() - quotaSnapshot.updatedAt > QUOTA_ACTION_FRESH_MAX_AGE_MS;
  if (isSnapshotStale) {
    await refreshQuotaFromServerQuietly(false, true);
    quotaSnapshot = readLiveQuotaSnapshot();
  }

  const composerBox = findActiveComposerBox();
  const inputBoxProps = findAgentInputBoxFiber(composerBox)?.props || null;
  const hasNoQuotaOrCredits = inputBoxProps?.hasQuotaOrCredits === false;
  const hasBanner = Boolean(findQuotaBannerInfo(composerBox));
  const isUserStatusBlocked = extraSendCore.getUserStatusModelQuota(
    ctx.state.getReduxState(),
    chatId,
    pool
  ).blocked;
  const hasExistingChatQuotaQueue = queueItems.some(
    (item) => item.cascadeId === chatId && item.mode === 'quota-reset' && item.status === 'pending'
  );

  const decision = extraSendCore.shouldSendImmediatelyByQuota(quotaSnapshot, pool, settings, {
    userStatusBlocked: isUserStatusBlocked,
    hasBanner,
    hasNoQuotaOrCredits,
    hasExistingChatQuotaQueue,
  });

  if (decision.immediate) {
    return sendMessageImmediatelyFromQuotaAction(
      cleanText,
      chatId,
      pool,
      decision,
      composerBox,
      isFromComposer,
      capturedSnapshot
    );
  }
  return enqueueQuotaWaitMessage(
    cleanText,
    chatId,
    pool,
    quotaSnapshot,
    decision,
    hasExistingChatQuotaQueue,
    isFromComposer,
    capturedSnapshot
  );
}

// ============================================================================
// 8. UI: радиальное меню с тремя узлами и подавление нативных тултипов
// ============================================================================

// Включает или выключает CSS-подавление нативных тултипов Antigravity на время открытого радиального меню.
function setTooltipSuppression(isActive) {
  if (isActive) {
    document.documentElement.setAttribute('data-ag-cr-es-radial-open', '1');
  } else {
    document.documentElement.removeAttribute('data-ag-cr-es-radial-open');
  }
  if (quotaSendButtonElement && quotaSendButtonElement.isConnected) {
    syncQuotaSendButton(true);
  }
}

// Закрывает уже открытый нативный тултип (например «Send Message Enter») через синтетический pointerout.
function dismissNativeTooltips(targetButton) {
  const triggerElements = [];
  if (targetButton && targetButton.isConnected) {
    triggerElements.push(targetButton);
  }
  const composerBox = findActiveComposerBox();
  if (composerBox) {
    const tooltipTriggers = composerBox.querySelectorAll('[data-tooltip-id]');
    for (let i = 0; i < tooltipTriggers.length; i += 1) {
      if (!triggerElements.includes(tooltipTriggers[i])) {
        triggerElements.push(tooltipTriggers[i]);
      }
    }
  }
  for (let i = 0; i < triggerElements.length; i += 1) {
    try {
      triggerElements[i].dispatchEvent(new PointerEvent('pointerout', {
        bubbles: true,
        cancelable: true,
        relatedTarget: document.body,
      }));
    } catch {
      // Элемент мог исчезнуть до отправки события.
    }
  }
}

// Подсвечивает активный спутник, его подпись и соединительную линию SVG в 3-узловом радиальном меню.
function updateRadialHighlight(nodeKey) {
  radialHoveredNode = nodeKey || '';
  if (!radialMenuElement) {
    return;
  }
  const nodeKeys = ['timer', 'broadcast', 'quota'];
  for (let i = 0; i < nodeKeys.length; i += 1) {
    const key = nodeKeys[i];
    const isActive = radialHoveredNode === key;
    const isDim = Boolean(radialHoveredNode) && !isActive;
    const lineEl = radialMenuElement.querySelector(`[data-es-rline="${key}"]`);
    const buttonEl = radialMenuElement.querySelector(`[data-es-rnode="${key}"]`);
    const labelEl = radialMenuElement.querySelector(`[data-es-rlabel="${key}"]`);

    lineEl?.classList.toggle('is-active', isActive);
    lineEl?.classList.toggle('is-dim', isDim);
    buttonEl?.classList.toggle('is-active', isActive);
    labelEl?.classList.toggle('is-active', isActive);
  }
}

// Закрывает радиальное меню (мгновенно или с плавным исчезновением) и возвращает нативные тултипы.
function closeRadialMenu(isImmediate = false) {
  isRadialMenuOpen = false;
  radialHoveredNode = '';
  radialMenuLayout = null;
  radialCapturedSnapshot = null;
  if (!(activeHoldGesture && activeHoldGesture.isHoldEngaged)) {
    setTooltipSuppression(false);
  }
  if (!radialMenuElement) {
    return;
  }
  if (isImmediate) {
    try {
      radialMenuElement.remove();
    } catch {
      // Узел мог уже быть удалён.
    }
    radialMenuElement = null;
    return;
  }

  radialMenuElement.classList.remove('is-visible');
  const closingElement = radialMenuElement;
  setTimeout(() => {
    if (!isRadialMenuOpen && closingElement === radialMenuElement) {
      try {
        closingElement.remove();
      } catch {
        // Узел мог уже быть удалён при выгрузке.
      }
      radialMenuElement = null;
    }
  }, RADIAL_CLOSE_ANIMATION_MS);
}

// Выполняет действие выбранного узла радиального меню ('timer', 'broadcast' или 'quota').
function activateRadialNode(nodeKey) {
  const anchorButton = radialAnchorButton || findPrimaryActionButton();
  const draftText = radialDraftText;
  const isFromComposer = wasRadialDraftFromComposer;
  const capturedSnapshot = radialCapturedSnapshot;
  closeRadialMenu(true);

  if (nodeKey === 'timer') {
    openCompactPopover('timer', anchorButton, draftText, isFromComposer, capturedSnapshot);
  } else if (nodeKey === 'broadcast') {
    openBroadcastModal(draftText, isFromComposer, capturedSnapshot);
  } else if (nodeKey === 'quota') {
    void handleQuotaNodeAction(draftText, isFromComposer, capturedSnapshot);
  }
}

// Создаёт и привязывает DOM-контейнер радиального меню при первом открытии.
function ensureRadialContainerElement() {
  if (radialMenuElement && radialMenuElement.isConnected) {
    return radialMenuElement;
  }
  radialMenuElement = document.createElement('div');
  radialMenuElement.className = 'ag-cr-es-radial';
  radialMenuElement.setAttribute('data-ag-cr-owned', '1');
  radialMenuElement.addEventListener('click', (event) => {
    const nodeButton = event.target?.closest?.('[data-es-rnode]');
    if (!nodeButton) {
      return;
    }
    event.stopPropagation();
    activateRadialNode(nodeButton.getAttribute('data-es-rnode'));
  });
  radialMenuElement.addEventListener('pointerenter', (event) => {
    const nodeButton = event.target?.closest?.('[data-es-rnode]');
    if (nodeButton) {
      updateRadialHighlight(nodeButton.getAttribute('data-es-rnode'));
    }
  }, true);
  radialMenuElement.addEventListener('pointerleave', (event) => {
    if (event.target?.closest?.('[data-es-rnode]') && !activeHoldGesture?.isTriggered) {
      updateRadialHighlight('');
    }
  }, true);
  document.body.appendChild(radialMenuElement);
  return radialMenuElement;
}

// Формирует HTML-разметку 3-узлового радиального меню: якорное кольцо, 3 линии SVG и 3 спутника.
function buildRadialMenuMarkup(layout) {
  const timerLine = layout.timer.line;
  const broadcastLine = layout.broadcast.line;
  const quotaLine = layout.quota.line;
  const timerLabelTop = layout.timer.y - RADIAL_LABEL_VERTICAL_OFFSET_PX;
  const broadcastLabelTop = layout.broadcast.y - RADIAL_LABEL_VERTICAL_OFFSET_PX;
  const quotaLabelTop = layout.quota.y - RADIAL_LABEL_VERTICAL_OFFSET_PX;

  const timerShortLabel = tr('Через время', 'Send later');
  const timerAriaLabel = tr('Отправить через время', 'Send after a delay');
  const broadcastShortLabel = tr('В чаты', 'Multi-chat');
  const broadcastAriaLabel = tr('Отправить в несколько чатов', 'Send to multiple chats');
  const quotaShortLabel = tr('При лимитах', 'On limits');
  const quotaAriaLabel = tr('Отправить при лимитах', 'Send when limits reset');

  return `
    <svg class="ag-cr-es-radial-svg" aria-hidden="true">
      <circle class="ag-cr-es-radial-anchor" cx="${layout.cx}" cy="${layout.cy}" r="${layout.anchorR}"/>
      <line class="ag-cr-es-radial-line" data-es-rline="timer" x1="${timerLine.x1}" y1="${timerLine.y1}" x2="${timerLine.x2}" y2="${timerLine.y2}" stroke-dasharray="${timerLine.len}" stroke-dashoffset="${timerLine.len}"/>
      <line class="ag-cr-es-radial-line is-broadcast" data-es-rline="broadcast" x1="${broadcastLine.x1}" y1="${broadcastLine.y1}" x2="${broadcastLine.x2}" y2="${broadcastLine.y2}" stroke-dasharray="${broadcastLine.len}" stroke-dashoffset="${broadcastLine.len}"/>
      <line class="ag-cr-es-radial-line is-quota" data-es-rline="quota" x1="${quotaLine.x1}" y1="${quotaLine.y1}" x2="${quotaLine.x2}" y2="${quotaLine.y2}" stroke-dasharray="${quotaLine.len}" stroke-dashoffset="${quotaLine.len}"/>
      <circle class="ag-cr-es-radial-dot" cx="${timerLine.x1}" cy="${timerLine.y1}" r="2.6"/>
      <circle class="ag-cr-es-radial-dot is-broadcast" cx="${broadcastLine.x1}" cy="${broadcastLine.y1}" r="2.6"/>
      <circle class="ag-cr-es-radial-dot is-quota" cx="${quotaLine.x1}" cy="${quotaLine.y1}" r="2.6"/>
    </svg>
    <div class="ag-cr-es-radial-label is-timer" data-es-rlabel="timer" style="left:${layout.timer.x}px;top:${timerLabelTop}px;">
      <span>${escapeHtml(timerShortLabel)}</span>
    </div>
    <button type="button" class="ag-cr-es-radial-node" data-es-rnode="timer" aria-label="${escapeHtml(timerAriaLabel)}" style="left:${layout.timer.x}px;top:${layout.timer.y}px;--ag-cr-es-from-x:${layout.timer.fromX}px;--ag-cr-es-from-y:${layout.timer.fromY}px;">
      ${ICON_CLOCK}
    </button>
    <div class="ag-cr-es-radial-label is-broadcast" data-es-rlabel="broadcast" style="left:${layout.broadcast.x}px;top:${broadcastLabelTop}px;">
      <span>${escapeHtml(broadcastShortLabel)}</span>
    </div>
    <button type="button" class="ag-cr-es-radial-node is-broadcast" data-es-rnode="broadcast" aria-label="${escapeHtml(broadcastAriaLabel)}" style="left:${layout.broadcast.x}px;top:${layout.broadcast.y}px;--ag-cr-es-from-x:${layout.broadcast.fromX}px;--ag-cr-es-from-y:${layout.broadcast.fromY}px;">
      ${ICON_BROADCAST}
    </button>
    <div class="ag-cr-es-radial-label is-quota" data-es-rlabel="quota" style="left:${layout.quota.x}px;top:${quotaLabelTop}px;">
      <span>${escapeHtml(quotaShortLabel)}</span>
    </div>
    <button type="button" class="ag-cr-es-radial-node is-quota" data-es-rnode="quota" aria-label="${escapeHtml(quotaAriaLabel)}" style="left:${layout.quota.x}px;top:${layout.quota.y}px;--ag-cr-es-from-x:${layout.quota.fromX}px;--ag-cr-es-from-y:${layout.quota.fromY}px;">
      ${ICON_BOLT}
    </button>
  `;
}

// Раскрывает радиальное меню над кнопкой отправки и при необходимости тихо освежает квоты в фоне.
function openRadialMenu(anchorButton) {
  if (isDisposed) {
    return;
  }
  closePopover(true);
  closeBroadcastModal(true);
  const targetButton = anchorButton && anchorButton.isConnected ? anchorButton : findPrimaryActionButton();
  if (!targetButton) {
    return;
  }
  radialAnchorButton = targetButton;

  const currentChatId = getCurrentChatId();
  const composerSnapshot = captureComposerSnapshot(findActiveComposerBox(currentChatId), currentChatId);
  radialCapturedSnapshot = composerSnapshot.hasContent ? composerSnapshot : null;
  wasRadialDraftFromComposer = composerSnapshot.hasContent;
  radialDraftText = composerSnapshot.text;
  radialHoveredNode = '';

  const buttonRect = targetButton.getBoundingClientRect();
  const isWideAnchor = buttonRect.width > WIDE_ANCHOR_THRESHOLD_PX;
  const centerX = isWideAnchor ? (buttonRect.right - WIDE_ANCHOR_INSET_PX) : (buttonRect.left + buttonRect.width * 0.5);
  const centerY = isWideAnchor ? (buttonRect.bottom - WIDE_ANCHOR_INSET_PX) : (buttonRect.top + buttonRect.height * 0.5);
  radialMenuLayout = extraSendCore.computeRadialLayout(
    centerX,
    centerY,
    window.innerWidth || 1280,
    window.innerHeight || 720
  );

  const containerElement = ensureRadialContainerElement();
  dismissNativeTooltips(targetButton);
  setTooltipSuppression(true);
  containerElement.innerHTML = buildRadialMenuMarkup(radialMenuLayout);

  isRadialMenuOpen = true;
  // Принудительный reflow запускает плавное раскрытие линий и кругов без задержки rAF.
  void containerElement.offsetWidth;
  containerElement.classList.add('is-visible');

  const quotaSnapshot = readLiveQuotaSnapshot();
  if (!quotaSnapshot.updatedAt || Date.now() - quotaSnapshot.updatedAt > QUOTA_ACTION_FRESH_MAX_AGE_MS) {
    void refreshQuotaFromServerQuietly(false, true);
  }
}

// ============================================================================
// 9. UI: компактный поповер выбора времени (или ввода текста для пустого поля)
// ============================================================================

// Позиционирует поповер ровно над кнопкой отправки в пределах видимой области окна.
function positionPopover() {
  if (!popoverElement || !popoverElement.isConnected) {
    return;
  }
  const composerBox = findActiveComposerBox();
  const anchorElement = (popoverAnchorButton && popoverAnchorButton.isConnected)
    ? popoverAnchorButton
    : findPrimaryActionButton(composerBox);
  if (!anchorElement) {
    return;
  }

  const anchorRect = anchorElement.getBoundingClientRect();
  const viewportWidth = window.innerWidth || 1280;
  const popoverWidth = popoverElement.offsetWidth || MENU_DEFAULT_WIDTH_PX;
  const popoverHeight = popoverElement.offsetHeight || MENU_DEFAULT_HEIGHT_PX;

  let leftPx = Math.round(anchorRect.right - popoverWidth);
  if (leftPx < MENU_VIEWPORT_PADDING_PX) {
    leftPx = MENU_VIEWPORT_PADDING_PX;
  }
  if (leftPx + popoverWidth > viewportWidth - MENU_VIEWPORT_PADDING_PX) {
    leftPx = Math.max(MENU_VIEWPORT_PADDING_PX, viewportWidth - popoverWidth - MENU_VIEWPORT_PADDING_PX);
  }

  let topPx = Math.round(anchorRect.top - popoverHeight - MENU_VIEWPORT_PADDING_PX);
  if (topPx < MENU_VIEWPORT_PADDING_PX) {
    topPx = MENU_VIEWPORT_PADDING_PX;
  }

  const isWideAnchor = anchorRect.width > WIDE_ANCHOR_THRESHOLD_PX;
  const anchorCenterX = isWideAnchor
    ? (anchorRect.right - WIDE_ANCHOR_INSET_PX)
    : (anchorRect.left + anchorRect.width * 0.5);
  const caretRightPx = Math.max(
    MENU_VIEWPORT_PADDING_PX,
    Math.min(popoverWidth - WIDE_ANCHOR_INSET_PX, Math.round((leftPx + popoverWidth) - anchorCenterX - 5))
  );
  popoverElement.style.setProperty('--ag-cr-es-caret-right', `${caretRightPx}px`);
  popoverElement.style.left = `${leftPx}px`;
  popoverElement.style.top = `${topPx}px`;
}

// Закрывает компактный поповер (мгновенно или с анимацией).
function closePopover(isImmediate = false) {
  isPopoverOpen = false;
  popoverAnchorButton = null;
  popoverCapturedSnapshot = null;
  if (!popoverElement) {
    return;
  }
  if (isImmediate) {
    try {
      popoverElement.remove();
    } catch {
      // Узел мог уже быть удалён.
    }
    popoverElement = null;
    return;
  }

  popoverElement.classList.remove('is-visible');
  const closingElement = popoverElement;
  setTimeout(() => {
    if (!isPopoverOpen && closingElement === popoverElement) {
      try {
        closingElement.remove();
      } catch {
        // Узел мог уже быть удалён при выгрузке.
      }
      popoverElement = null;
    }
  }, MENU_CLOSE_ANIMATION_MS);
}

// Рассчитывает целевой timestamp и HTML-подсказку для текущей вкладки таймера.
function buildTimerPreviewState(nowMs) {
  if (popoverTimerTab === 'relative') {
    const delayMs = getPopoverRelativeDelayMs();
    const targetMs = delayMs >= MIN_RELATIVE_DELAY_MS ? nowMs + delayMs : 0;
    const clockFormatted = targetMs > 0 ? escapeHtml(extraSendCore.formatClockLabel(targetMs, nowMs, activeLocale)) : '';
    const countdownFormatted = targetMs > 0 ? escapeHtml(extraSendCore.formatCountdown(delayMs, activeLocale)) : '';
    const html = targetMs > 0
      ? tr(
        `Отправка в <strong>${clockFormatted}</strong> (через ${countdownFormatted})`,
        `Send at <strong>${clockFormatted}</strong> (in ${countdownFormatted})`
      )
      : tr('Укажите время не меньше 5 секунд', 'Enter at least 5 seconds');
    return { targetMs, html };
  }

  const targetMs = extraSendCore.parseClockTimeToTargetMs(popoverClockValue, nowMs);
  const clockFormatted = targetMs > 0 ? escapeHtml(extraSendCore.formatClockLabel(targetMs, nowMs, activeLocale)) : '';
  const countdownFormatted = targetMs > 0 ? escapeHtml(extraSendCore.formatCountdown(targetMs - nowMs, activeLocale)) : '';
  const html = targetMs > 0
    ? tr(
      `Отправка: <strong>${clockFormatted}</strong> (через ${countdownFormatted})`,
      `Send: <strong>${clockFormatted}</strong> (in ${countdownFormatted})`
    )
    : tr('Укажите корректное время ЧЧ:ММ', 'Enter a valid HH:MM time');
  return { targetMs, html };
}

// Формирует тело поповера для режима ввода текста при пустом поле отправки по лимитам.
function buildQuotaDraftPopoverBodyHtml() {
  const pool = resolveCurrentChatPool();
  const thresholdCheck = extraSendCore.evaluatePoolThresholds(readLiveQuotaSnapshot(), pool, settings);
  const fiveHourTag = formatWindowTag('5h', activeLocale);
  const weeklyTag = formatWindowTag('weekly', activeLocale);
  const fiveHourText = thresholdCheck.pct5h !== null ? `${fiveHourTag}: ${Math.round(thresholdCheck.pct5h)}%` : '';
  const weeklyText = thresholdCheck.pct7d !== null ? `${weeklyTag}: ${Math.round(thresholdCheck.pct7d)}%` : '';
  const currentQuotaText = [fiveHourText, weeklyText].filter(Boolean).join(', ') || '…';
  const poolDisplayName = extraSendCore.formatPoolDisplayName(pool);
  const hintHtml = tr(
    `Модель чата: <strong>${escapeHtml(poolDisplayName)}</strong> (${escapeHtml(currentQuotaText)}).<br/>` +
      `Пороги: ${fiveHourTag} ≥ <strong>${thresholdCheck.t5h}%</strong>, ${weeklyTag} ≥ <strong>${thresholdCheck.t7d}%</strong>. Ниже — ждёт сброса, выше — отправит сразу.`,
    `Chat model: <strong>${escapeHtml(poolDisplayName)}</strong> (${escapeHtml(currentQuotaText)}).<br/>` +
      `Thresholds: ${fiveHourTag} ≥ <strong>${thresholdCheck.t5h}%</strong>, ${weeklyTag} ≥ <strong>${thresholdCheck.t7d}%</strong>. Below — waits for reset; above — sends now.`
  );
  const confirmButtonLabel = tr('Отправить / В очередь', 'Send / Queue');

  return `
    <div class="ag-cr-es-hint-box">
      ${hintHtml}
    </div>
    <div class="ag-cr-es-actions">
      <button type="button" class="ag-cr-es-btn is-primary" data-es-act="confirm-quota-draft">${escapeHtml(confirmButtonLabel)}</button>
    </div>
  `;
}

// Формирует тело поповера для настройки таймера (пресеты, часы/минуты/секунды или точное время).
function buildTimerPopoverBodyHtml() {
  const presets = extraSendCore.parsePresetString(settings.quickPresets, activeLocale);
  const preview = buildTimerPreviewState(Date.now());
  const currentDelayMs = getPopoverRelativeDelayMs();

  const presetsHtml = presets.map((preset) => {
    const isActivePreset = popoverTimerTab === 'relative' && currentDelayMs === preset.ms;
    const activeClass = isActivePreset ? ' is-active' : '';
    return `<button type="button" class="ag-cr-es-preset-btn${activeClass}" data-es-preset="${preset.ms}">+${escapeHtml(preset.label)}</button>`;
  }).join('');

  const hoursLabel = tr('Часы', 'Hours');
  const minutesLabel = tr('Минуты', 'Minutes');
  const secondsLabel = tr('Секунды', 'Seconds');
  const inputsHtml = popoverTimerTab === 'relative'
    ? `<div class="ag-cr-es-presets">${presetsHtml}</div>
       <div class="ag-cr-es-num-grid">
         <div class="ag-cr-es-num-field">
           <label>${escapeHtml(hoursLabel)}</label>
           <input type="number" class="ag-cr-es-input" data-es-field="rel-h" min="0" max="${MAX_RELATIVE_HOURS}" value="${popoverRelativeHours}">
         </div>
         <div class="ag-cr-es-num-field">
           <label>${escapeHtml(minutesLabel)}</label>
           <input type="number" class="ag-cr-es-input" data-es-field="rel-m" min="0" max="${MAX_RELATIVE_MINUTES}" value="${popoverRelativeMinutes}">
         </div>
         <div class="ag-cr-es-num-field">
           <label>${escapeHtml(secondsLabel)}</label>
           <input type="number" class="ag-cr-es-input" data-es-field="rel-s" min="0" max="${MAX_RELATIVE_SECONDS}" value="${popoverRelativeSeconds}">
         </div>
       </div>`
    : `<div class="ag-cr-es-clock-row">
         <input type="time" class="ag-cr-es-input" data-es-field="clock" value="${escapeHtml(popoverClockValue)}">
       </div>`;

  const relativeTabClass = popoverTimerTab === 'relative' ? ' is-active' : '';
  const clockTabClass = popoverTimerTab === 'clock' ? ' is-active' : '';
  const disabledAttr = preview.targetMs > 0 ? '' : 'disabled';
  const relativeTabLabel = tr('Через время', 'After delay');
  const clockTabLabel = tr('В точное время', 'At exact time');
  const scheduleButtonLabel = tr('Запланировать отправку', 'Schedule send');

  return `
    <div class="ag-cr-es-tabs">
      <button type="button" class="ag-cr-es-tab${relativeTabClass}" data-es-tab="relative">${escapeHtml(relativeTabLabel)}</button>
      <button type="button" class="ag-cr-es-tab${clockTabClass}" data-es-tab="clock">${escapeHtml(clockTabLabel)}</button>
    </div>
    ${inputsHtml}
    <div class="ag-cr-es-hint-box" data-es-preview="1">${preview.html}</div>
    <div class="ag-cr-es-actions">
      <button type="button" class="ag-cr-es-btn is-primary" data-es-act="confirm-timer" ${disabledAttr}>${escapeHtml(scheduleButtonLabel)}</button>
    </div>
  `;
}

// Формирует HTML-элементы миниатюр изображений и чипов файлов из массива media.
function renderMediaAttachmentChipsHtml(rawMediaList, summary, itemId, allowRemove, zoomMode = 'queue') {
  const parts = [];
  let renderedImages = 0;
  let renderedFiles = 0;
  const fallbackAttachmentName = tr('Вложение', 'Attachment');
  const removeAttachmentTitle = tr('Убрать вложение', 'Remove attachment');
  const zoomHintTitle = tr('Нажмите, чтобы увеличить', 'Click to enlarge');

  for (let mediaIndex = 0; mediaIndex < rawMediaList.length; mediaIndex += 1) {
    const mediaItem = rawMediaList[mediaIndex];
    const name = String(
      mediaItem?.displayName ||
      mediaItem?.description ||
      extraSendCore.extractFileBaseName(mediaItem?.uri || mediaItem?.sourceUri) ||
      fallbackAttachmentName
    ).trim();
    const kind = extraSendCore.classifyMediaAttachmentKind(mediaItem?.mimeType, name);
    const removeButtonHtml = allowRemove && itemId
      ? `<button type="button" class="ag-cr-es-att-rm" data-es-qact="remove-media" data-es-id="${escapeHtml(itemId)}" data-es-media-idx="${mediaIndex}" title="${escapeHtml(removeAttachmentTitle)}">×</button>`
      : '';

    if (kind === 'image') {
      if (renderedImages < MAX_QUEUE_INLINE_THUMBNAILS) {
        renderedImages += 1;
        const previewSrc = resolveSerializedThumbDataUrl(mediaItem);
        if (previewSrc) {
          let zoomAttrs = '';
          if (zoomMode === 'queue' && itemId) {
            zoomAttrs = ` data-es-qact="zoom-media" data-es-id="${escapeHtml(itemId)}" data-es-media-idx="${mediaIndex}"`;
          } else if (zoomMode === 'popover') {
            zoomAttrs = ` data-es-act="zoom-popover-media" data-es-media-idx="${mediaIndex}"`;
          }
          const zoomClass = zoomAttrs ? ' is-zoomable' : '';
          const thumbTitle = zoomAttrs ? `${name} · ${zoomHintTitle}` : name;
          parts.push(
            `<span class="ag-cr-es-att-thumb-wrap${zoomClass}"${zoomAttrs} title="${escapeHtml(thumbTitle)}">` +
              `<img class="ag-cr-es-att-thumb" src="${escapeHtml(previewSrc)}" alt="${escapeHtml(name)}" />` +
              `${removeButtonHtml}` +
            `</span>`
          );
        } else {
          parts.push(
            `<span class="ag-cr-es-att-chip is-image" title="${escapeHtml(name)}">` +
              `${ICON_IMAGE}<span class="ag-cr-es-att-chip-text">${escapeHtml(name)}</span>${removeButtonHtml}` +
            `</span>`
          );
        }
      }
      continue;
    }

    if (renderedFiles < MAX_QUEUE_ATTACHMENT_CHIPS) {
      renderedFiles += 1;
      parts.push(
        `<span class="ag-cr-es-att-chip is-file" title="${escapeHtml(name)}">` +
          `${ICON_FILE}<span class="ag-cr-es-att-chip-text">${escapeHtml(name)}</span>${removeButtonHtml}` +
        `</span>`
      );
    }
  }

  if (summary.imageCount > renderedImages) {
    const morePhotos = summary.imageCount - renderedImages;
    const morePhotosLabel = tr(`+${morePhotos} фото`, `+${morePhotos} photo${morePhotos === 1 ? '' : 's'}`);
    parts.push(`<span class="ag-cr-es-att-chip is-image">${escapeHtml(morePhotosLabel)}</span>`);
  }
  if (summary.fileCount > renderedFiles) {
    const moreFiles = summary.fileCount - renderedFiles;
    const moreFilesLabel = tr(`+${moreFiles} файл.`, `+${moreFiles} file${moreFiles === 1 ? '' : 's'}`);
    parts.push(`<span class="ag-cr-es-att-chip is-file">${escapeHtml(moreFilesLabel)}</span>`);
  }
  return parts;
}

// Формирует HTML-чипы для ревью-комментариев, блоков attachedContext и упоминаний/цитат Lexical.
function renderContextAndCommentChipsHtml(summary, itemId, allowRemove) {
  const parts = [];
  if (summary.commentCount > 0) {
    const commentSourcesText = summary.commentSources.length > 0
      ? tr(`Комментарии: ${summary.commentSources.join(', ')}`, `Comments: ${summary.commentSources.join(', ')}`)
      : tr(`Комментариев: ${summary.commentCount}`, `Comments: ${summary.commentCount}`);
    const removeCommentsTitle = tr('Убрать комментарии', 'Remove comments');
    const removeCommentsHtml = allowRemove && itemId
      ? `<button type="button" class="ag-cr-es-att-rm" data-es-qact="remove-comments" data-es-id="${escapeHtml(itemId)}" title="${escapeHtml(removeCommentsTitle)}">×</button>`
      : '';
    const commentShortText = tr(
      `${summary.commentCount} комм.`,
      summary.commentCount === 1 ? '1 comment' : `${summary.commentCount} comments`
    );
    parts.push(
      `<span class="ag-cr-es-att-chip is-comment" title="${escapeHtml(commentSourcesText)}">` +
        `${ICON_COMMENT}<span>${escapeHtml(commentShortText)}</span>${removeCommentsHtml}` +
      `</span>`
    );
  }

  if (summary.contextCount > 0) {
    const contextLabels = summary.contexts.map((entry) => entry.label).join(', ');
    const displayContext = summary.contexts.length === 1
      ? summary.contexts[0].label
      : tr(`${summary.contextCount} конт.`, `${summary.contextCount} ctx`);
    const removeContextTitle = tr('Убрать контекст', 'Remove context');
    const removeContextHtml = allowRemove && itemId
      ? `<button type="button" class="ag-cr-es-att-rm" data-es-qact="remove-context" data-es-id="${escapeHtml(itemId)}" title="${escapeHtml(removeContextTitle)}">×</button>`
      : '';
    const contextTitle = tr(`Контекст: ${contextLabels}`, `Context: ${contextLabels}`);
    parts.push(
      `<span class="ag-cr-es-att-chip is-context" title="${escapeHtml(contextTitle)}">` +
        `${ICON_CONTEXT}<span class="ag-cr-es-att-chip-text">${escapeHtml(displayContext)}</span>${removeContextHtml}` +
      `</span>`
    );
  }

  const maxVisibleMentions = 3;
  const quoteLabel = tr('Цитата', 'Quote');
  for (let i = 0; i < Math.min(summary.mentions.length, maxVisibleMentions); i += 1) {
    const mentionItem = summary.mentions[i];
    const mentionText = mentionItem.isQuote ? quoteLabel : mentionItem.label;
    parts.push(
      `<span class="ag-cr-es-att-chip is-mention" title="${escapeHtml(mentionText)}">` +
        `${ICON_MENTION}<span class="ag-cr-es-att-chip-text">${escapeHtml(mentionText)}</span>` +
      `</span>`
    );
  }
  if (summary.mentions.length > maxVisibleMentions) {
    parts.push(`<span class="ag-cr-es-att-chip is-mention">+${summary.mentions.length - maxVisibleMentions}</span>`);
  }
  return parts;
}

// Формирует HTML-ленту миниатюр изображений и бейджей файлов/комментариев/контекста/упоминаний.
function renderAttachmentsStripHtml(attachments, options = {}) {
  const { itemId = '', allowRemove = false, compact = false, zoomMode = 'queue' } = options;
  const summary = extraSendCore.summarizeComposerAttachments(attachments, activeLocale);
  if (summary.totalCount === 0) {
    return '';
  }

  const rawMediaList = Array.isArray(attachments?.media) ? attachments.media : [];
  const parts = [
    ...renderMediaAttachmentChipsHtml(rawMediaList, summary, itemId, allowRemove, zoomMode),
    ...renderContextAndCommentChipsHtml(summary, itemId, allowRemove),
  ];
  const compactClass = compact ? ' is-compact' : '';
  return `<div class="ag-cr-es-att-strip${compactClass}">${parts.join('')}</div>`;
}

// Перерисовывает содержимое открытого поповера и корректирует его позицию.
function renderPopover() {
  if (!popoverElement || !isPopoverOpen) {
    return;
  }
  const titleText = popoverMode === 'quota-draft'
    ? tr('Отправить при лимитах', 'Send when limits reset')
    : tr('Отправить через время', 'Send after a delay');
  const trimmedDraft = popoverDraftText.trim();
  const attachmentsStripHtml = renderAttachmentsStripHtml(popoverCapturedSnapshot?.attachments, {
    compact: true,
    zoomMode: 'popover',
  });
  const hasAttachments = Boolean(attachmentsStripHtml);

  let draftHtml = '';
  if (wasPopoverDraftFromComposer && trimmedDraft) {
    const textHeading = tr('Текст:', 'Text:');
    draftHtml = `<div class="ag-cr-es-draft-preview" title="${escapeHtml(trimmedDraft)}">` +
      `<div class="ag-cr-es-draft-preview-line"><strong>${escapeHtml(textHeading)}</strong> ${escapeHtml(trimmedDraft.replace(/\s+/g, ' '))}</div>` +
      `${attachmentsStripHtml}` +
    `</div>`;
  } else if (wasPopoverDraftFromComposer && hasAttachments) {
    const attachmentsHeading = tr('Вложения из чата:', 'Chat attachments:');
    const captionPlaceholder = tr('Добавить подпись (необязательно)…', 'Add a caption (optional)…');
    draftHtml = `<div class="ag-cr-es-draft-preview">` +
      `<div class="ag-cr-es-draft-preview-line"><strong>${escapeHtml(attachmentsHeading)}</strong></div>` +
      `${attachmentsStripHtml}` +
    `</div>` +
    `<div class="ag-cr-es-inline-input-wrap">` +
      `<textarea class="ag-cr-es-inline-textarea" data-es-field="draft" placeholder="${escapeHtml(captionPlaceholder)}">${escapeHtml(popoverDraftText)}</textarea>` +
    `</div>`;
  } else {
    const messagePlaceholder = tr('Введите текст сообщения…', 'Enter message text…');
    draftHtml = `<div class="ag-cr-es-inline-input-wrap">` +
      `<textarea class="ag-cr-es-inline-textarea" data-es-field="draft" placeholder="${escapeHtml(messagePlaceholder)}">${escapeHtml(popoverDraftText)}</textarea>` +
    `</div>`;
  }

  const bodyHtml = popoverMode === 'quota-draft'
    ? buildQuotaDraftPopoverBodyHtml()
    : buildTimerPopoverBodyHtml();
  const closeTitle = tr('Закрыть', 'Close');

  popoverElement.innerHTML = `
    <div class="ag-cr-es-menu-head">
      <div class="ag-cr-es-menu-title-wrap">
        <span class="ag-cr-es-menu-title">${escapeHtml(titleText)}</span>
      </div>
      <button type="button" class="ag-cr-es-menu-close" data-es-act="close" title="${escapeHtml(closeTitle)}">${ICON_CLOSE}</button>
    </div>
    ${draftHtml}
    <div class="ag-cr-es-menu-body">${bodyHtml}</div>
  `;
  positionPopover();
}

// Точечно обновляет строку предпросмотра времени без перерисовки инпутов (сохраняет фокус и курсор).
function updateTimerPreviewInPlace() {
  if (!popoverElement || popoverMode !== 'timer') {
    return;
  }
  const previewBox = popoverElement.querySelector('[data-es-preview="1"]');
  const confirmButton = popoverElement.querySelector('button[data-es-act="confirm-timer"]');
  const preview = buildTimerPreviewState(Date.now());
  if (previewBox) {
    previewBox.innerHTML = preview.html;
  }
  if (confirmButton) {
    confirmButton.disabled = !(preview.targetMs > 0);
  }
}

// Подтверждает и ставит в очередь таймерное сообщение из открытого поповера.
function submitTimerFromPopover() {
  const { targetMs } = buildTimerPreviewState(Date.now());
  if (targetMs > 0) {
    void enqueueTimerMessage(popoverDraftText, targetMs, wasPopoverDraftFromComposer, popoverCapturedSnapshot);
  }
}

// Обрабатывает клики внутри компактного поповера (кнопки подтверждения, вкладки, быстрые пресеты).
function handlePopoverClick(event) {
  event.stopPropagation();
  const actionButton = event.target?.closest?.('[data-es-act]');
  if (actionButton) {
    const actionName = actionButton.getAttribute('data-es-act');
    if (actionName === 'close') {
      closePopover();
      return;
    }
    if (actionName === 'confirm-timer') {
      submitTimerFromPopover();
      return;
    }
    if (actionName === 'confirm-quota-draft') {
      void handleQuotaNodeAction(popoverDraftText, wasPopoverDraftFromComposer, popoverCapturedSnapshot);
      return;
    }
    if (actionName === 'zoom-popover-media') {
      const idx = parseInt(actionButton.getAttribute('data-es-media-idx') || '0', 10);
      const rawMedia = popoverCapturedSnapshot?.liveMedia?.length
        ? popoverCapturedSnapshot.liveMedia
        : (popoverCapturedSnapshot?.attachments?.media || []);
      openLightboxForMediaList(rawMedia, idx);
      return;
    }
  }

  const tabButton = event.target?.closest?.('[data-es-tab]');
  if (tabButton) {
    popoverTimerTab = tabButton.getAttribute('data-es-tab') === 'clock' ? 'clock' : 'relative';
    renderPopover();
    return;
  }

  const presetButton = event.target?.closest?.('[data-es-preset]');
  if (presetButton) {
    const durationMs = Number(presetButton.getAttribute('data-es-preset') || 0);
    if (durationMs >= MIN_RELATIVE_DELAY_MS) {
      const totalSeconds = Math.round(durationMs / 1000);
      popoverRelativeHours = Math.floor(totalSeconds / 3600);
      popoverRelativeMinutes = Math.floor((totalSeconds % 3600) / 60);
      popoverRelativeSeconds = totalSeconds % 60;
      popoverTimerTab = 'relative';
      renderPopover();
    }
  }
}

// Обрабатывает ввод в поля поповера (черновик, часы/минуты/секунды, точное время).
function handlePopoverInput(event) {
  const fieldName = event.target?.getAttribute?.('data-es-field');
  if (!fieldName) {
    return;
  }
  if (fieldName === 'draft') {
    popoverDraftText = event.target.value;
    return;
  }
  if (fieldName === 'rel-h') {
    popoverRelativeHours = Math.max(0, Math.min(MAX_RELATIVE_HOURS, parseInt(event.target.value, 10) || 0));
    updateTimerPreviewInPlace();
    return;
  }
  if (fieldName === 'rel-m') {
    popoverRelativeMinutes = Math.max(0, Math.min(MAX_RELATIVE_MINUTES, parseInt(event.target.value, 10) || 0));
    updateTimerPreviewInPlace();
    return;
  }
  if (fieldName === 'rel-s') {
    popoverRelativeSeconds = Math.max(0, Math.min(MAX_RELATIVE_SECONDS, parseInt(event.target.value, 10) || 0));
    updateTimerPreviewInPlace();
    return;
  }
  if (fieldName === 'clock') {
    popoverClockValue = event.target.value;
    updateTimerPreviewInPlace();
  }
}

// Обрабатывает Escape и Enter внутри поповера.
function handlePopoverKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closePopover();
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey && event.target?.tagName === 'INPUT') {
    event.preventDefault();
    event.stopPropagation();
    if (popoverMode === 'timer') {
      submitTimerFromPopover();
    }
  }
}

// Привязывает события к DOM-элементу компактного поповера.
function bindPopoverEvents(containerElement) {
  containerElement.addEventListener('click', handlePopoverClick);
  containerElement.addEventListener('input', handlePopoverInput);
  containerElement.addEventListener('keydown', handlePopoverKeydown);
}

// Открывает компактный поповер над кнопкой отправки в режиме 'timer' или 'quota-draft'.
function openCompactPopover(mode, anchorButton, draftText, isFromComposer, capturedSnapshot = null) {
  if (isDisposed) {
    return;
  }
  popoverMode = mode === 'quota-draft' ? 'quota-draft' : 'timer';
  popoverAnchorButton = anchorButton || findPrimaryActionButton();
  popoverDraftText = String(draftText || '');
  popoverCapturedSnapshot = capturedSnapshot || null;
  const hasComposerContent = extraSendCore.hasQueueablePayload(popoverDraftText, popoverCapturedSnapshot?.attachments);
  wasPopoverDraftFromComposer = Boolean(isFromComposer && hasComposerContent);
  popoverTimerTab = 'relative';

  const defaultMinutes = Math.max(1, Number(settings.defaultDelayMinutes) || DEFAULT_DELAY_MINUTES);
  popoverRelativeHours = Math.floor(defaultMinutes / 60);
  popoverRelativeMinutes = defaultMinutes % 60;
  popoverRelativeSeconds = 0;
  popoverClockValue = formatDefaultClockForMinutes(defaultMinutes);
  isPopoverOpen = true;

  if (!popoverElement || !popoverElement.isConnected) {
    popoverElement = document.createElement('div');
    popoverElement.className = 'ag-cr-es-menu';
    popoverElement.setAttribute('role', 'dialog');
    popoverElement.setAttribute('aria-label', 'Extra Send');
    popoverElement.setAttribute('data-ag-cr-owned', '1');
    bindPopoverEvents(popoverElement);
    document.body.appendChild(popoverElement);
  }
  renderPopover();
  positionPopover();
  void popoverElement.offsetWidth;
  popoverElement.classList.add('is-visible');
}

// ============================================================================
// 9B. UI: просмотрщик изображений (Lightbox) и нативное окно мультирассылки («В чаты»)
// ============================================================================

// Освобождает временные ObjectURL, созданные для полноразмерного просмотра изображений.
function revokeLightboxObjectUrls() {
  while (lightboxObjectUrls.length > 0) {
    const url = lightboxObjectUrls.pop();
    try {
      URL.revokeObjectURL(url);
    } catch {
      // URL мог уже быть освобождён браузером.
    }
  }
}

// Закрывает полноэкранный просмотрщик изображений.
function closeImageLightbox() {
  lightboxImages = [];
  lightboxIndex = 0;
  revokeLightboxObjectUrls();
  if (!lightboxElement) {
    return;
  }
  try {
    lightboxElement.remove();
  } catch {
    // Элемент мог уже быть удалён из DOM.
  }
  lightboxElement = null;
}

// Получает наилучший доступный URL изображения (полный inline Blob или data URL превью).
function resolveImagePreviewUrlForLightbox(mediaItem) {
  if (!mediaItem || typeof mediaItem !== 'object') {
    return '';
  }
  const mimeType = String(mediaItem.mimeType || 'image/png');
  const inlineBytes = mediaItem.payload?.case === 'inlineData' && mediaItem.payload?.value instanceof Uint8Array
    ? mediaItem.payload.value
    : null;
  if (inlineBytes && inlineBytes.length > 0) {
    try {
      const objectUrl = URL.createObjectURL(new Blob([inlineBytes], { type: mimeType }));
      lightboxObjectUrls.push(objectUrl);
      return objectUrl;
    } catch {
      // Откатываемся на Base64/previewDataUrl, если Blob URL недоступен.
    }
  }
  if (typeof mediaItem.payloadBase64 === 'string' && mediaItem.payloadBase64) {
    return `data:${mimeType};base64,${mediaItem.payloadBase64}`;
  }
  if (typeof mediaItem.previewDataUrl === 'string' && mediaItem.previewDataUrl) {
    return mediaItem.previewDataUrl;
  }
  if (mediaItem.thumbnail instanceof Uint8Array && mediaItem.thumbnail.length > 0) {
    try {
      const thumbUrl = URL.createObjectURL(new Blob([mediaItem.thumbnail], { type: 'image/png' }));
      lightboxObjectUrls.push(thumbUrl);
      return thumbUrl;
    } catch {
      return `data:image/png;base64,${uint8ArrayToBase64(mediaItem.thumbnail)}`;
    }
  }
  if (typeof mediaItem.thumbnailBase64 === 'string' && mediaItem.thumbnailBase64) {
    return `data:image/png;base64,${mediaItem.thumbnailBase64}`;
  }
  return '';
}

// Перерисовывает активный кадр в открытом просмотрщике изображений.
function renderImageLightbox() {
  if (!lightboxElement || lightboxImages.length === 0) {
    return;
  }
  const clampedIdx = Math.max(0, Math.min(lightboxImages.length - 1, lightboxIndex));
  lightboxIndex = clampedIdx;
  const activeImg = lightboxImages[clampedIdx];
  const hasMultiple = lightboxImages.length > 1;
  const counterHtml = hasMultiple
    ? `<span class="ag-cr-es-lb-counter">${clampedIdx + 1} / ${lightboxImages.length}</span>`
    : '';
  const prevBtnHtml = hasMultiple
    ? `<button type="button" class="ag-cr-es-lb-nav is-prev" data-es-lb-act="prev" title="${escapeHtml(tr('Предыдущее', 'Previous'))}">${ICON_LEFT}</button>`
    : '';
  const nextBtnHtml = hasMultiple
    ? `<button type="button" class="ag-cr-es-lb-nav is-next" data-es-lb-act="next" title="${escapeHtml(tr('Следующее', 'Next'))}">${ICON_RIGHT}</button>`
    : '';

  lightboxElement.innerHTML = `
    <div class="ag-cr-es-lb-stage">
      <div class="ag-cr-es-lb-top">
        <span class="ag-cr-es-lb-name" title="${escapeHtml(activeImg.name)}">${escapeHtml(activeImg.name)}</span>
        <div class="ag-cr-es-lb-top-right">
          ${counterHtml}
          <button type="button" class="ag-cr-es-menu-close" data-es-lb-act="close" title="${escapeHtml(tr('Закрыть (Esc)', 'Close (Esc)'))}">${ICON_CLOSE}</button>
        </div>
      </div>
      <div class="ag-cr-es-lb-img-wrap">
        ${prevBtnHtml}
        <img class="ag-cr-es-lb-img" src="${escapeHtml(activeImg.src)}" alt="${escapeHtml(activeImg.name)}" />
        ${nextBtnHtml}
      </div>
    </div>
  `;
}

// Открывает полноразмерный просмотрщик для списка изображений по выбранному индексу.
function openImageLightbox(imagesList, startIndex = 0) {
  if (isDisposed || !Array.isArray(imagesList) || imagesList.length === 0) {
    return;
  }
  const validImages = imagesList.filter((entry) => entry && entry.src);
  if (validImages.length === 0) {
    return;
  }
  lightboxImages = validImages;
  lightboxIndex = Math.max(0, Math.min(validImages.length - 1, Number(startIndex) || 0));

  if (!lightboxElement || !lightboxElement.isConnected) {
    lightboxElement = document.createElement('div');
    lightboxElement.className = 'ag-cr-es-lb-backdrop';
    lightboxElement.setAttribute('data-ag-cr-owned', '1');
    lightboxElement.addEventListener('click', (event) => {
      event.stopPropagation();
      if (event.target === lightboxElement || event.target?.classList?.contains('ag-cr-es-lb-img-wrap')) {
        closeImageLightbox();
        return;
      }
      const actionEl = event.target?.closest?.('[data-es-lb-act]');
      const actionName = actionEl?.getAttribute?.('data-es-lb-act');
      if (actionName === 'close') {
        closeImageLightbox();
      } else if (actionName === 'prev' && lightboxImages.length > 1) {
        lightboxIndex = (lightboxIndex - 1 + lightboxImages.length) % lightboxImages.length;
        renderImageLightbox();
      } else if (actionName === 'next' && lightboxImages.length > 1) {
        lightboxIndex = (lightboxIndex + 1) % lightboxImages.length;
        renderImageLightbox();
      }
    });
    document.body.appendChild(lightboxElement);
  }
  renderImageLightbox();
  void lightboxElement.offsetWidth;
  lightboxElement.classList.add('is-visible');
}

// Собирает кликабельный список изображений из массива mediaItem для открытия в Lightbox.
function openLightboxForMediaList(rawMediaList, targetMediaIndex = 0) {
  revokeLightboxObjectUrls();
  const images = [];
  let startImageIdx = 0;
  for (let i = 0; i < rawMediaList.length; i += 1) {
    const mediaItem = rawMediaList[i];
    const name = String(
      mediaItem?.displayName ||
      mediaItem?.description ||
      extraSendCore.extractFileBaseName(mediaItem?.uri || mediaItem?.sourceUri) ||
      tr('Изображение', 'Image')
    ).trim();
    const kind = extraSendCore.classifyMediaAttachmentKind(mediaItem?.mimeType, name);
    if (kind !== 'image') {
      continue;
    }
    const src = resolveImagePreviewUrlForLightbox(mediaItem);
    if (!src) {
      continue;
    }
    if (i === targetMediaIndex) {
      startImageIdx = images.length;
    }
    images.push({ name, src });
  }
  if (images.length > 0) {
    openImageLightbox(images, startImageIdx);
  }
}

// Вычисляет относительную задержку таймера мультирассылки в миллисекундах.
function getBroadcastRelativeDelayMs() {
  const clampedHours = Math.max(0, Math.min(MAX_RELATIVE_HOURS, Number(broadcastRelativeHours) || 0));
  const clampedMinutes = Math.max(0, Math.min(MAX_RELATIVE_MINUTES, Number(broadcastRelativeMinutes) || 0));
  const clampedSeconds = Math.max(0, Math.min(3600, Number(broadcastRelativeSeconds) || 0));
  return (clampedHours * 3600 + clampedMinutes * 60 + clampedSeconds) * 1000;
}

// Вычисляет целевой timestamp и подсказку для вкладки «Через время» внутри окна мультирассылки.
function buildBroadcastTimerPreviewState(nowMs) {
  if (broadcastTimerTab === 'relative') {
    const delayMs = getBroadcastRelativeDelayMs();
    const targetMs = delayMs >= MIN_RELATIVE_DELAY_MS ? nowMs + delayMs : 0;
    const clockFormatted = targetMs > 0 ? escapeHtml(extraSendCore.formatClockLabel(targetMs, nowMs, activeLocale)) : '';
    const countdownFormatted = targetMs > 0 ? escapeHtml(extraSendCore.formatCountdown(delayMs, activeLocale)) : '';
    const html = targetMs > 0
      ? tr(
        `Отправка в <strong>${clockFormatted}</strong> (через ${countdownFormatted})`,
        `Send at <strong>${clockFormatted}</strong> (in ${countdownFormatted})`
      )
      : tr('Укажите задержку не меньше 5 секунд', 'Enter a delay of at least 5 seconds');
    return { targetMs, html };
  }

  const targetMs = extraSendCore.parseClockTimeToTargetMs(broadcastClockValue, nowMs);
  const clockFormatted = targetMs > 0 ? escapeHtml(extraSendCore.formatClockLabel(targetMs, nowMs, activeLocale)) : '';
  const countdownFormatted = targetMs > 0 ? escapeHtml(extraSendCore.formatCountdown(targetMs - nowMs, activeLocale)) : '';
  const html = targetMs > 0
    ? tr(
      `Отправка: <strong>${clockFormatted}</strong> (через ${countdownFormatted})`,
      `Send: <strong>${clockFormatted}</strong> (in ${countdownFormatted})`
    )
    : tr('Укажите корректное время ЧЧ:ММ', 'Enter a valid HH:MM time');
  return { targetMs, html };
}

// Закрывает модальное окно мультирассылки (мгновенно или с анимацией).
function closeBroadcastModal(isImmediate = false) {
  isBroadcastModalOpen = false;
  isCreatingBroadcastGroup = false;
  broadcastNewGroupName = '';
  broadcastOpenDropdown = '';
  broadcastCapturedSnapshot = null;
  broadcastLiveMedia = [];
  broadcastReviewComments = null;
  broadcastAttachedContext = null;
  broadcastLexicalStateJson = null;
  broadcastOriginalText = '';
  closeImageLightbox();
  if (!broadcastModalElement) {
    return;
  }
  if (isImmediate) {
    try {
      broadcastModalElement.remove();
    } catch {
      // Узел мог уже быть удалён из DOM.
    }
    broadcastModalElement = null;
    return;
  }

  broadcastModalElement.classList.remove('is-visible');
  const closingElement = broadcastModalElement;
  setTimeout(() => {
    if (!isBroadcastModalOpen && closingElement === broadcastModalElement) {
      try {
        closingElement.remove();
      } catch {
        // Узел мог уже исчезнуть при выгрузке мода.
      }
      broadcastModalElement = null;
    }
  }, MENU_CLOSE_ANIMATION_MS);
}

// Возвращает короткую подпись выбранной пары Модель + Усилие для бейджа в очереди.
function buildSelectedModelSummaryLabel() {
  const { modelFamilies } = readLiveModelCatalog();
  if (broadcastModelFamily === 'keep') {
    return broadcastEffort === 'keep'
      ? ''
      : extraSendCore.formatEffortDisplayLabel(broadcastEffort, activeLocale);
  }
  const family = modelFamilies.find((entry) => entry.familyKey === broadcastModelFamily);
  if (!family) {
    return '';
  }
  if (family.isOrchestrator) {
    const planner = family.planners.find((p) => p.familyKey === broadcastPlannerFamily) || family.planners[0];
    const effLabel = extraSendCore.formatEffortDisplayLabel(broadcastEffort, activeLocale);
    const plannerShort = planner ? planner.displayName.replace(/^Gemini\s+/i, '') : '';
    return ['Orch', plannerShort, effLabel].filter(Boolean).join(' · ');
  }
  const shortName = family.displayName.replace(/^Gemini\s+/i, '');
  const effLabel = family.efforts.length > 0
    ? extraSendCore.formatEffortDisplayLabel(broadcastEffort, activeLocale)
    : '';
  return [shortName, effLabel].filter(Boolean).join(' · ');
}

// Вычисляет доступные уровни размышления строго для текущей выбранной модели (или планировщика Orchestrator).
function resolveAvailableBroadcastEfforts(modelFamilies) {
  if (broadcastModelFamily === 'keep') {
    const availableSet = new Set();
    for (let i = 0; i < modelFamilies.length; i += 1) {
      const fam = modelFamilies[i];
      for (let j = 0; j < (fam.efforts || []).length; j += 1) {
        availableSet.add(fam.efforts[j].effortKey);
      }
    }
    const ordered = ['xhigh', 'high', 'medium', 'low'].filter((k) => availableSet.has(k));
    const list = ['keep', ...(ordered.length > 0 ? ordered : ['xhigh', 'high', 'medium', 'low'])];
    return { family: null, planner: null, effortKeys: list, supportsEffort: true };
  }

  const family = modelFamilies.find((entry) => entry.familyKey === broadcastModelFamily) || null;
  if (!family) {
    return { family: null, planner: null, effortKeys: ['keep'], supportsEffort: false };
  }

  if (family.isOrchestrator) {
    const planner =
      family.planners.find((p) => p.familyKey === broadcastPlannerFamily) ||
      family.planners[0] ||
      null;
    const effortKeys = planner ? planner.efforts.map((entry) => entry.effortKey) : [];
    return {
      family,
      planner,
      effortKeys,
      supportsEffort: effortKeys.length > 0,
    };
  }

  const effortKeys = (family.efforts || []).map((entry) => entry.effortKey);
  return {
    family,
    planner: null,
    effortKeys,
    supportsEffort: effortKeys.length > 0,
  };
}

// Согласует broadcastEffort при смене модели: если нового уровня нет у этой модели — мягко подбирает ближайший.
function reconcileBroadcastEffortForModel(modelFamilies) {
  const { family, planner, effortKeys, supportsEffort } = resolveAvailableBroadcastEfforts(modelFamilies);
  if (broadcastModelFamily === 'keep') {
    if (!effortKeys.includes(broadcastEffort)) {
      broadcastEffort = 'keep';
    }
    return;
  }
  if (!supportsEffort || effortKeys.length === 0) {
    broadcastEffort = 'keep';
    return;
  }
  if (effortKeys.includes(broadcastEffort)) {
    return;
  }
  if (broadcastEffort === 'keep') {
    const defaultKey = family?.isOrchestrator
      ? (planner?.efforts?.[0]?.effortKey || effortKeys[0])
      : (family?.defaultEffort || effortKeys[0]);
    broadcastEffort = effortKeys.includes(defaultKey) ? defaultKey : effortKeys[0];
    return;
  }
  const rankMap = { low: 1, medium: 2, high: 3, xhigh: 4 };
  const targetRank = rankMap[broadcastEffort] || 3;
  let bestKey = effortKeys[0];
  let bestDist = Math.abs((rankMap[bestKey] || 0) - targetRank);
  for (let i = 1; i < effortKeys.length; i += 1) {
    const candidateKey = effortKeys[i];
    const dist = Math.abs((rankMap[candidateKey] || 0) - targetRank);
    if (dist < bestDist || (dist === bestDist && (rankMap[candidateKey] || 0) < (rankMap[bestKey] || 0))) {
      bestKey = candidateKey;
      bestDist = dist;
    }
  }
  broadcastEffort = bestKey;
}

// Читает выбранные или вставленные пользователем файлы и добавляет их в вложения мультирассылки.
async function addFilesToBroadcastMedia(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) {
    return;
  }
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    if (!file) {
      continue;
    }
    try {
      const arrayBuffer = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      const mimeType = String(file.type || 'application/octet-stream');
      const displayName = String(file.name || (mimeType.startsWith('image/') ? `image-${Date.now()}.png` : 'file'));
      const kind = extraSendCore.classifyMediaAttachmentKind(mimeType, displayName);
      let previewDataUrl = '';
      if (kind === 'image' && bytes.length > 0 && bytes.length <= MAX_SERIALIZED_INLINE_MEDIA_BYTES * 3) {
        previewDataUrl = `data:${mimeType};base64,${uint8ArrayToBase64(bytes)}`;
      }
      const mediaObj = normalizeProtoMediaObject({
        mimeType,
        displayName,
        description: displayName,
        payload: { case: 'inlineData', value: bytes },
      });
      if (mediaObj) {
        mediaObj.previewDataUrl = previewDataUrl;
        broadcastLiveMedia.push(mediaObj);
      }
    } catch {
      // Недоступный файл пропускаем, не прерывая остальные вложения.
    }
  }
  refreshBroadcastComposerAttachmentsInPlace();
}

// Строит HTML-строку сохранённых групп получателей и кнопку создания новой группы.
function buildBroadcastGroupsBarHtml(availableChatIdSet) {
  const pillsHtml = broadcastGroups.map((group) => {
    const validChatIds = group.chatIds.filter((id) => availableChatIdSet.has(id));
    const isAllSelected = validChatIds.length > 0 && validChatIds.every((id) => broadcastSelectedIds.has(id));
    const activeClass = isAllSelected ? ' is-active' : '';
    const deleteTitle = tr('Удалить группу', 'Delete group');
    return `
      <span class="ag-cr-es-bc-group-pill${activeClass}" data-es-bc-act="toggle-group" data-es-bc-gid="${escapeHtml(group.id)}" title="${escapeHtml(group.name)} (${validChatIds.length})">
        <span class="ag-cr-es-bc-group-name">${escapeHtml(group.name)}</span>
        <span class="ag-cr-es-bc-group-cnt">${validChatIds.length}</span>
        <button type="button" class="ag-cr-es-bc-group-rm" data-es-bc-act="delete-group" data-es-bc-gid="${escapeHtml(group.id)}" title="${escapeHtml(deleteTitle)}">×</button>
      </span>
    `;
  }).join('');

  if (isCreatingBroadcastGroup) {
    const namePlaceholder = tr('Название группы (напр. Моды)…', 'Group name (e.g. Mods)…');
    const saveLabel = tr('Сохранить', 'Save');
    const cancelLabel = tr('Отмена', 'Cancel');
    return `
      <div class="ag-cr-es-bc-groups-row">
        ${pillsHtml}
        <div class="ag-cr-es-bc-group-form">
          <input type="text" class="ag-cr-es-input ag-cr-es-bc-group-input" data-es-bc-field="group-name" maxlength="${MAX_BROADCAST_GROUP_NAME_LENGTH}" placeholder="${escapeHtml(namePlaceholder)}" value="${escapeHtml(broadcastNewGroupName)}">
          <button type="button" class="ag-cr-es-preset-btn is-active" data-es-bc-act="save-group">${escapeHtml(saveLabel)}</button>
          <button type="button" class="ag-cr-es-preset-btn" data-es-bc-act="cancel-group">${escapeHtml(cancelLabel)}</button>
        </div>
      </div>
    `;
  }

  const canSaveGroup = broadcastSelectedIds.size > 0 && broadcastGroups.length < MAX_BROADCAST_GROUPS;
  const saveGroupBtn = canSaveGroup
    ? `<button type="button" class="ag-cr-es-bc-group-add" data-es-bc-act="start-save-group">${ICON_PLUS}<span>${escapeHtml(tr('Сохранить группу', 'Save group'))}</span></button>`
    : '';
  if (!pillsHtml && !saveGroupBtn) {
    return '';
  }
  return `<div class="ag-cr-es-bc-groups-row">${pillsHtml}${saveGroupBtn}</div>`;
}

// Формирует HTML одной нативной строки чата внутри папки проекта.
function buildBroadcastChatRowHtml(chatInfo, catalog, nowMs) {
  const isSelected = broadcastSelectedIds.has(chatInfo.cascadeId);
  const selectedClass = isSelected ? ' is-selected' : '';
  const emojiHtml = chatInfo.emoji
    ? `<span class="ag-cr-es-bc-emoji">${escapeHtml(chatInfo.emoji)}</span>`
    : '';
  const pinHtml = chatInfo.isPinned
    ? `<span class="ag-cr-es-bc-pin" title="${escapeHtml(tr('Закреплён', 'Pinned'))}">${ICON_PIN}</span>`
    : '';
  const currentTagHtml = chatInfo.isCurrentChat
    ? `<span class="ag-cr-es-bc-badge is-muted">${escapeHtml(tr('текущий', 'current'))}</span>`
    : '';
  const ageText = extraSendCore.formatRelativeAgeShort(chatInfo.lastModifiedSec, nowMs, activeLocale);
  const ageHtml = ageText
    ? `<span class="ag-cr-es-bc-age">${escapeHtml(ageText)}</span>`
    : '';

  const statusBadges = [];
  if (chatInfo.isRunning) {
    statusBadges.push(`<span class="ag-cr-es-bc-running-dot" title="${escapeHtml(tr('Генерирует ответ', 'Running'))}"></span>`);
  }
  if (chatInfo.nativeQueueCount > 0) {
    statusBadges.push(
      `<span class="ag-cr-es-bc-badge is-queue" title="${escapeHtml(tr('В нативной очереди Antigravity', 'In Antigravity native queue'))}">Q:${chatInfo.nativeQueueCount}</span>`
    );
  }
  if (chatInfo.extraSendCount > 0) {
    statusBadges.push(
      `<span class="ag-cr-es-bc-badge is-es-queue" title="${escapeHtml(tr('В очереди Extra Send', 'In Extra Send queue'))}">ES:${chatInfo.extraSendCount}</span>`
    );
  }

  // Показываем итоговую модель + усилие (с учётом выбранной внизу пары Модель/Усилие).
  const hasOverride = broadcastModelFamily !== 'keep' || broadcastEffort !== 'keep';
  let modelBadgeText = '';
  let modelBadgeClass = '';
  if (hasOverride && isSelected) {
    const resolved = extraSendCore.resolveBroadcastTargetModel(
      catalog.modelFamilies,
      catalog.clientModelConfigs,
      chatInfo.currentModelValue,
      chatInfo.currentOrchValue,
      {
        modelFamilyKey: broadcastModelFamily,
        plannerFamilyKey: broadcastPlannerFamily,
        effortKey: broadcastEffort,
      }
    );
    const shortFamily = String(resolved.familyName || chatInfo.familyName || '').replace(/^Gemini\s+/i, '');
    const effLabel = extraSendCore.formatEffortDisplayLabel(resolved.resolvedEffort, activeLocale);
    modelBadgeText = shortFamily && effLabel ? `${shortFamily} · ${effLabel}` : (shortFamily || effLabel);
    if (!resolved.isExactMatch && resolved.resolvedEffort) {
      modelBadgeText += ' ↓';
      modelBadgeClass = ' is-fallback';
    } else if (resolved.changed) {
      modelBadgeClass = ' is-changed';
    }
  } else {
    const shortFamily = String(chatInfo.familyName || '').replace(/^Gemini\s+/i, '');
    const effLabel = extraSendCore.formatEffortDisplayLabel(chatInfo.currentEffortKey, activeLocale);
    modelBadgeText = shortFamily && effLabel ? `${shortFamily} · ${effLabel}` : (shortFamily || effLabel);
  }

  const modelBadgeHtml = modelBadgeText
    ? `<span class="ag-cr-es-bc-badge is-model${modelBadgeClass}" title="${escapeHtml(chatInfo.currentModelLabel || modelBadgeText)}">${escapeHtml(modelBadgeText)}</span>`
    : '';

  return `
    <button type="button" class="ag-cr-es-bc-chat-row${selectedClass}" data-es-bc-act="toggle-chat" data-es-bc-cid="${escapeHtml(chatInfo.cascadeId)}">
      <span class="ag-cr-es-bc-check">${isSelected ? ICON_CHECK : ''}</span>
      <span class="ag-cr-es-bc-chat-info">
        ${emojiHtml}
        <span class="ag-cr-es-bc-chat-title" title="${escapeHtml(chatInfo.title)}">${escapeHtml(chatInfo.title)}</span>
        ${pinHtml}
        ${currentTagHtml}
      </span>
      <span class="ag-cr-es-bc-chat-meta">
        ${statusBadges.join('')}
        ${modelBadgeHtml}
        ${ageHtml}
      </span>
    </button>
  `;
}

// Формирует нативное сворачиваемое дерево проектов и чатов (как в боковой панели Antigravity).
function buildBroadcastProjectTreeHtml(catalog) {
  const query = broadcastSearchQuery.trim().toLowerCase();
  const nowMs = Date.now();
  const folderBlocks = [];

  for (let i = 0; i < catalog.projectGroups.length; i += 1) {
    const group = catalog.projectGroups[i];
    const matchingChats = query
      ? group.chats.filter((chat) => (
        chat.title.toLowerCase().includes(query) ||
        group.projectName.toLowerCase().includes(query) ||
        chat.cascadeId.toLowerCase().includes(query)
      ))
      : group.chats;

    if (matchingChats.length === 0) {
      continue;
    }

    const isExpanded = Boolean(query) || broadcastExpandedProjects.has(group.projectId);
    const selectableChats = matchingChats.filter((chat) => !chat.isCurrentChat);
    const targetForFolderToggle = selectableChats.length > 0 ? selectableChats : matchingChats;
    const selectedInFolderCount = matchingChats.filter((chat) => broadcastSelectedIds.has(chat.cascadeId)).length;
    const isAllFolderSelected =
      targetForFolderToggle.length > 0 &&
      targetForFolderToggle.every((chat) => broadcastSelectedIds.has(chat.cascadeId));
    const isPartialFolder = selectedInFolderCount > 0 && !isAllFolderSelected;

    const chevronStyle = isExpanded ? '' : 'transform:rotate(-90deg);';
    const checkStateClass = isAllFolderSelected
      ? ' is-checked'
      : (isPartialFolder ? ' is-partial' : '');
    const countText = selectedInFolderCount > 0
      ? `${selectedInFolderCount}/${matchingChats.length}`
      : String(matchingChats.length);
    const folderCheckTitle = isAllFolderSelected
      ? tr('Снять все чаты проекта', 'Deselect project chats')
      : tr('Выбрать все чаты проекта', 'Select all project chats');

    const rowsHtml = isExpanded
      ? `<div class="ag-cr-es-bc-folder-children">${matchingChats.map((chat) => buildBroadcastChatRowHtml(chat, catalog, nowMs)).join('')}</div>`
      : '';

    folderBlocks.push(`
      <div class="ag-cr-es-bc-folder${isExpanded ? ' is-open' : ''}">
        <div class="ag-cr-es-bc-folder-head" data-es-bc-act="toggle-folder" data-es-bc-pid="${escapeHtml(group.projectId)}">
          <span class="ag-cr-es-bc-folder-chev" style="${chevronStyle}">${ICON_CHEVRON_DOWN}</span>
          <button type="button" class="ag-cr-es-bc-check ag-cr-es-bc-folder-check${checkStateClass}" data-es-bc-act="toggle-folder-select" data-es-bc-pid="${escapeHtml(group.projectId)}" title="${escapeHtml(folderCheckTitle)}">
            ${isAllFolderSelected ? ICON_CHECK : (isPartialFolder ? '<span class="ag-cr-es-bc-partial-bar"></span>' : '')}
          </button>
          <span class="ag-cr-es-bc-folder-icon">${ICON_FOLDER}</span>
          <span class="ag-cr-es-bc-folder-name" title="${escapeHtml(group.projectName)}">${escapeHtml(group.projectName)}</span>
          <span class="ag-cr-es-bc-folder-cnt${selectedInFolderCount > 0 ? ' is-has-sel' : ''}">${escapeHtml(countText)}</span>
        </div>
        ${rowsHtml}
      </div>
    `);
  }

  if (folderBlocks.length === 0) {
    const emptyText = query
      ? tr('По запросу чаты не найдены', 'No chats match your search')
      : tr('Нет доступных чатов для рассылки', 'No available chats found');
    return `<div class="ag-cr-es-bc-empty">${escapeHtml(emptyText)}</div>`;
  }
  return folderBlocks.join('');
}

// Формирует верхнюю ленту вложений НАД текстовым полем (кликабельные фото с зумом, файлы, комментарии, контекст, @упоминания).
function buildBroadcastAttachmentsAboveHtml() {
  const parts = [];
  const removeTitle = tr('Убрать вложение', 'Remove attachment');
  const zoomTitle = tr('Нажмите, чтобы увеличить', 'Click to enlarge');

  for (let i = 0; i < broadcastLiveMedia.length; i += 1) {
    const mediaItem = broadcastLiveMedia[i];
    const name = String(
      mediaItem?.displayName ||
      mediaItem?.description ||
      extraSendCore.extractFileBaseName(mediaItem?.uri || mediaItem?.sourceUri) ||
      tr('Вложение', 'Attachment')
    ).trim();
    const kind = extraSendCore.classifyMediaAttachmentKind(mediaItem?.mimeType, name);
    const removeBtn = `<button type="button" class="ag-cr-es-bc-att-rm" data-es-bc-act="rm-media" data-es-bc-idx="${i}" title="${escapeHtml(removeTitle)}">×</button>`;

    if (kind === 'image') {
      const thumbSrc = resolveSerializedThumbDataUrl(mediaItem);
      if (thumbSrc) {
        parts.push(`
          <div class="ag-cr-es-bc-img-card" data-es-bc-act="zoom-media" data-es-bc-idx="${i}" title="${escapeHtml(`${name} · ${zoomTitle}`)}">
            <img class="ag-cr-es-bc-img-thumb" src="${escapeHtml(thumbSrc)}" alt="${escapeHtml(name)}" />
            <span class="ag-cr-es-bc-img-zoom">${ICON_ZOOM}</span>
            ${removeBtn}
          </div>
        `);
      } else {
        parts.push(`
          <span class="ag-cr-es-att-chip is-image" title="${escapeHtml(name)}">
            ${ICON_IMAGE}<span class="ag-cr-es-att-chip-text">${escapeHtml(name)}</span>${removeBtn}
          </span>
        `);
      }
      continue;
    }

    parts.push(`
      <span class="ag-cr-es-att-chip is-file" title="${escapeHtml(name)}">
        ${ICON_FILE}<span class="ag-cr-es-att-chip-text">${escapeHtml(name)}</span>${removeBtn}
      </span>
    `);
  }

  const richSummary = extraSendCore.summarizeComposerAttachments({
    media: [],
    reviewComments: broadcastReviewComments,
    attachedContext: broadcastAttachedContext,
    lexicalStateJson: broadcastLexicalStateJson,
  }, activeLocale);

  if (richSummary.commentCount > 0) {
    const tipText = richSummary.commentSources.length > 0
      ? tr(`Комментарии: ${richSummary.commentSources.join(', ')}`, `Comments: ${richSummary.commentSources.join(', ')}`)
      : tr(`Комментариев: ${richSummary.commentCount}`, `Comments: ${richSummary.commentCount}`);
    const label = tr(
      `${richSummary.commentCount} комм.`,
      richSummary.commentCount === 1 ? '1 comment' : `${richSummary.commentCount} comments`
    );
    parts.push(`
      <span class="ag-cr-es-att-chip is-comment" title="${escapeHtml(tipText)}">
        ${ICON_COMMENT}<span>${escapeHtml(label)}</span>
        <button type="button" class="ag-cr-es-att-rm" data-es-bc-act="rm-comments" title="${escapeHtml(tr('Убрать комментарии', 'Remove comments'))}">×</button>
      </span>
    `);
  }

  if (richSummary.contextCount > 0) {
    const labels = richSummary.contexts.map((c) => c.label).join(', ');
    const displayCtx = richSummary.contexts.length === 1
      ? richSummary.contexts[0].label
      : tr(`${richSummary.contextCount} конт.`, `${richSummary.contextCount} ctx`);
    parts.push(`
      <span class="ag-cr-es-att-chip is-context" title="${escapeHtml(tr(`Контекст: ${labels}`, `Context: ${labels}`))}">
        ${ICON_CONTEXT}<span class="ag-cr-es-att-chip-text">${escapeHtml(displayCtx)}</span>
        <button type="button" class="ag-cr-es-att-rm" data-es-bc-act="rm-context" title="${escapeHtml(tr('Убрать контекст', 'Remove context'))}">×</button>
      </span>
    `);
  }

  if (richSummary.mentions.length > 0) {
    const quoteLabel = tr('Цитата', 'Quote');
    const previewNames = richSummary.mentions.map((m) => (m.isQuote ? quoteLabel : m.label)).join(', ');
    const firstMention = richSummary.mentions[0].isQuote ? quoteLabel : richSummary.mentions[0].label;
    const mentionBadgeText = richSummary.mentions.length === 1
      ? firstMention
      : `${firstMention} +${richSummary.mentions.length - 1}`;
    parts.push(`
      <span class="ag-cr-es-att-chip is-mention" title="${escapeHtml(previewNames)}">
        ${ICON_MENTION}<span class="ag-cr-es-att-chip-text">${escapeHtml(mentionBadgeText)}</span>
        <button type="button" class="ag-cr-es-att-rm" data-es-bc-act="rm-mentions" title="${escapeHtml(tr('Убрать упоминания', 'Remove mentions'))}">×</button>
      </span>
    `);
  }

  if (parts.length === 0) {
    return '';
  }
  return `<div class="ag-cr-es-bc-att-bar">${parts.join('')}</div>`;
}

// Возвращает data:image/... URL миниатюры из живого или сериализованного Media-объекта.
function resolveSerializedThumbDataUrl(mediaItem) {
  if (!mediaItem || typeof mediaItem !== 'object') {
    return '';
  }
  if (typeof mediaItem.previewDataUrl === 'string' && mediaItem.previewDataUrl.startsWith('data:image/')) {
    return mediaItem.previewDataUrl;
  }
  if (mediaItem.thumbnail instanceof Uint8Array && mediaItem.thumbnail.length > 0) {
    return `data:image/png;base64,${uint8ArrayToBase64(mediaItem.thumbnail)}`;
  }
  if (typeof mediaItem.thumbnailBase64 === 'string' && mediaItem.thumbnailBase64) {
    return `data:image/png;base64,${mediaItem.thumbnailBase64}`;
  }
  const mimeType = String(mediaItem.mimeType || 'image/png');
  const inlineBytes = mediaItem.payload?.case === 'inlineData' && mediaItem.payload?.value instanceof Uint8Array
    ? mediaItem.payload.value
    : null;
  if (inlineBytes && inlineBytes.length > 0 && inlineBytes.length <= MAX_SERIALIZED_INLINE_MEDIA_BYTES * 3) {
    return `data:${mimeType};base64,${uint8ArrayToBase64(inlineBytes)}`;
  }
  if (typeof mediaItem.payloadBase64 === 'string' && mediaItem.payloadBase64) {
    return `data:${mimeType};base64,${mediaItem.payloadBase64}`;
  }
  return '';
}

// Формирует нативные выпадающие селекторы [Модель ⌄] [Планировщик ⌄] [Уровень ⌄] с динамическими усилиями под модель.
function buildBroadcastNativeModelControlsHtml(modelFamilies) {
  reconcileBroadcastEffortForModel(modelFamilies);
  const { family, planner, effortKeys, supportsEffort } = resolveAvailableBroadcastEfforts(modelFamilies);

  const modelIconHtml = family?.iconUri
    ? `<img class="ag-cr-es-bc-model-ico" src="${escapeHtml(family.iconUri)}" alt="" />`
    : '';
  const modelBtnLabel = family ? family.displayName : tr('Модель чата', 'Chat model');
  const modelMenuOpen = broadcastOpenDropdown === 'model';

  // Меню выбора модели (нативные группы + иконки + бейдж New + «Модель чата»).
  let modelMenuHtml = '';
  if (modelMenuOpen) {
    const keepActive = broadcastModelFamily === 'keep';
    const itemsHtml = [
      `<button type="button" class="ag-cr-es-bc-dd-item${keepActive ? ' is-active' : ''}" data-es-bc-pick-model="keep">
         <span class="ag-cr-es-bc-dd-main">
           <span class="ag-cr-es-bc-dd-title">${escapeHtml(tr('Как в чате', 'Keep chat model'))}</span>
           <span class="ag-cr-es-bc-dd-sub">${escapeHtml(tr('Каждый чат сохраняет свою модель', 'Each chat keeps its model'))}</span>
         </span>
         <span class="ag-cr-es-bc-dd-check">${keepActive ? ICON_CHECK : ''}</span>
       </button>`,
    ];
    let lastGroupName = '';
    for (let i = 0; i < modelFamilies.length; i += 1) {
      const fam = modelFamilies[i];
      if (fam.groupName && fam.groupName !== lastGroupName) {
        lastGroupName = fam.groupName;
        itemsHtml.push(`<div class="ag-cr-es-bc-dd-group">${escapeHtml(fam.groupName)}</div>`);
      }
      const isActive = broadcastModelFamily === fam.familyKey;
      const ico = fam.iconUri ? `<img class="ag-cr-es-bc-model-ico" src="${escapeHtml(fam.iconUri)}" alt="" />` : '';
      const tag = fam.tagTitle ? `<span class="ag-cr-es-bc-dd-tag">${escapeHtml(fam.tagTitle)}</span>` : '';
      const effortCountHint = fam.efforts.length > 0
        ? `<span class="ag-cr-es-bc-dd-sub">${fam.efforts.map((e) => extraSendCore.formatEffortDisplayLabel(e.effortKey, activeLocale)).join(' · ')}</span>`
        : '';
      itemsHtml.push(`
        <button type="button" class="ag-cr-es-bc-dd-item${isActive ? ' is-active' : ''}" data-es-bc-pick-model="${escapeHtml(fam.familyKey)}">
          ${ico}
          <span class="ag-cr-es-bc-dd-main">
            <span class="ag-cr-es-bc-dd-title">${escapeHtml(fam.displayName)}${tag}</span>
            ${effortCountHint}
          </span>
          <span class="ag-cr-es-bc-dd-check">${isActive ? ICON_CHECK : ''}</span>
        </button>
      `);
    }
    modelMenuHtml = `<div class="ag-cr-es-bc-dd-menu is-model-menu">${itemsHtml.join('')}</div>`;
  }

  // Селектор планировщика (показывается только если выбрана модель Orchestrator).
  let plannerControlHtml = '';
  if (family?.isOrchestrator && family.planners.length > 0) {
    const plannerBtnLabel = planner ? planner.displayName : family.planners[0].displayName;
    const plannerMenuOpen = broadcastOpenDropdown === 'planner';
    let plannerMenuHtml = '';
    if (plannerMenuOpen) {
      const pItems = family.planners.map((p) => {
        const isActive = planner && planner.familyKey === p.familyKey;
        return `
          <button type="button" class="ag-cr-es-bc-dd-item${isActive ? ' is-active' : ''}" data-es-bc-pick-planner="${escapeHtml(p.familyKey)}">
            <span class="ag-cr-es-bc-dd-main"><span class="ag-cr-es-bc-dd-title">${escapeHtml(p.displayName)}</span></span>
            <span class="ag-cr-es-bc-dd-check">${isActive ? ICON_CHECK : ''}</span>
          </button>
        `;
      }).join('');
      plannerMenuHtml = `<div class="ag-cr-es-bc-dd-menu">${pItems}</div>`;
    }
    plannerControlHtml = `
      <div class="ag-cr-es-bc-dd-wrap">
        <button type="button" class="ag-cr-es-bc-pill-btn${plannerMenuOpen ? ' is-open' : ''}" data-es-bc-dd="planner" title="${escapeHtml(tr('Модель планировщика', 'Planner model'))}">
          <span>${escapeHtml(plannerBtnLabel)}</span>
          ${ICON_CHEVRON_DOWN}
        </button>
        ${plannerMenuHtml}
      </div>
    `;
  }

  // Селектор уровня размышления (динамически показывает ТОЛЬКО реальные уровни выбранной модели!).
  let effortControlHtml = '';
  if (supportsEffort && effortKeys.length > 0) {
    const effortBtnLabel = broadcastEffort === 'keep'
      ? tr('Уровень: как в чате', 'Effort: keep')
      : extraSendCore.formatEffortDisplayLabel(broadcastEffort, activeLocale);
    const effortMenuOpen = broadcastOpenDropdown === 'effort';
    let effortMenuHtml = '';
    if (effortMenuOpen) {
      const eItems = effortKeys.map((key) => {
        const isActive = broadcastEffort === key;
        const label = extraSendCore.formatEffortDisplayLabel(key, activeLocale);
        return `
          <button type="button" class="ag-cr-es-bc-dd-item${isActive ? ' is-active' : ''}" data-es-bc-pick-effort="${escapeHtml(key)}">
            <span class="ag-cr-es-bc-dd-main"><span class="ag-cr-es-bc-dd-title">${escapeHtml(label)}</span></span>
            <span class="ag-cr-es-bc-dd-check">${isActive ? ICON_CHECK : ''}</span>
          </button>
        `;
      }).join('');
      effortMenuHtml = `<div class="ag-cr-es-bc-dd-menu is-effort-menu">${eItems}</div>`;
    }
    effortControlHtml = `
      <div class="ag-cr-es-bc-dd-wrap">
        <button type="button" class="ag-cr-es-bc-pill-btn${effortMenuOpen ? ' is-open' : ''}${broadcastEffort !== 'keep' ? ' is-set' : ''}" data-es-bc-dd="effort" title="${escapeHtml(tr('Уровень размышления', 'Reasoning effort'))}">
          <span>${escapeHtml(effortBtnLabel)}</span>
          ${ICON_CHEVRON_DOWN}
        </button>
        ${effortMenuHtml}
      </div>
    `;
  }

  return `
    <div class="ag-cr-es-bc-model-bar">
      <div class="ag-cr-es-bc-dd-wrap">
        <button type="button" class="ag-cr-es-bc-pill-btn${modelMenuOpen ? ' is-open' : ''}${broadcastModelFamily !== 'keep' ? ' is-set' : ''}" data-es-bc-dd="model" title="${escapeHtml(tr('Модель для выбранных чатов', 'Model for selected chats'))}">
          ${modelIconHtml}
          <span>${escapeHtml(modelBtnLabel)}</span>
          ${ICON_CHEVRON_DOWN}
        </button>
        ${modelMenuHtml}
      </div>
      ${plannerControlHtml}
      ${effortControlHtml}
    </div>
  `;
}

// Формирует HTML-секцию режима доставки внутри окна мультирассылки ('now' | 'quota-reset' | 'timer').
function buildBroadcastDeliverySectionHtml() {
  const modes = [
    { key: 'now', label: tr('Сейчас', 'Now') },
    { key: 'quota-reset', label: tr('При лимитах', 'On limits') },
    { key: 'timer', label: tr('Через время', 'Later') },
  ];
  const tabsHtml = modes.map((modeInfo) => {
    const activeClass = broadcastDeliveryMode === modeInfo.key ? ' is-active' : '';
    return `<button type="button" class="ag-cr-es-bc-seg-btn${activeClass}" data-es-bc-dmode="${modeInfo.key}">${escapeHtml(modeInfo.label)}</button>`;
  }).join('');

  let extraBodyHtml = '';
  if (broadcastDeliveryMode === 'now') {
    const nativeQueueOn = isNativeQueueEnabled();
    const unifyOn = settings.unifyNativeQueue !== false;
    let queueNote = tr(
      'Свободные чаты стартуют сразу в фоне; занятые без очереди получат сообщение мгновенно.',
      'Idle chats start immediately in the background; busy chats without a queue receive it immediately.'
    );
    if (unifyOn && nativeQueueOn) {
      queueNote = tr(
        'Свободные чаты стартуют сразу, занятые — в нативную очередь Antigravity, с очередью Extra Send — в её хвост.',
        'Idle chats start immediately, busy chats join Antigravity’s native queue, and Extra Send queues append in FIFO order.'
      );
    }
    extraBodyHtml = `<div class="ag-cr-es-bc-subhint">${escapeHtml(queueNote)}</div>`;
  } else if (broadcastDeliveryMode === 'quota-reset') {
    const thresholds = extraSendCore.resolveQuotaThresholds(settings);
    const fiveTag = formatWindowTag('5h', activeLocale);
    const weekTag = formatWindowTag('weekly', activeLocale);
    const quotaNote = tr(
      `Проверит пороги (${fiveTag} ≥ ${thresholds.t5h}%, ${weekTag} ≥ ${thresholds.t7d}%) для каждого чата: ниже — ждёт сброса, выше — отправит сразу.`,
      `Checks thresholds (${fiveTag} ≥ ${thresholds.t5h}%, ${weekTag} ≥ ${thresholds.t7d}%) per chat: below waits for reset; above sends now.`
    );
    extraBodyHtml = `<div class="ag-cr-es-bc-subhint">${escapeHtml(quotaNote)}</div>`;
  } else if (broadcastDeliveryMode === 'timer') {
    const presets = extraSendCore.parsePresetString(settings.quickPresets, activeLocale);
    const currentDelayMs = getBroadcastRelativeDelayMs();
    const preview = buildBroadcastTimerPreviewState(Date.now());
    const presetsHtml = presets.map((preset) => {
      const activeClass = broadcastTimerTab === 'relative' && currentDelayMs === preset.ms ? ' is-active' : '';
      return `<button type="button" class="ag-cr-es-preset-btn${activeClass}" data-es-bc-preset="${preset.ms}">+${escapeHtml(preset.label)}</button>`;
    }).join('');
    const relActive = broadcastTimerTab === 'relative' ? ' is-active' : '';
    const clkActive = broadcastTimerTab === 'clock' ? ' is-active' : '';
    const timerInputs = broadcastTimerTab === 'relative'
      ? `<div class="ag-cr-es-presets">${presetsHtml}</div>
         <div class="ag-cr-es-num-grid">
           <div class="ag-cr-es-num-field">
             <label>${escapeHtml(tr('Часы', 'Hours'))}</label>
             <input type="number" class="ag-cr-es-input" data-es-bc-field="rel-h" min="0" max="${MAX_RELATIVE_HOURS}" value="${broadcastRelativeHours}">
           </div>
           <div class="ag-cr-es-num-field">
             <label>${escapeHtml(tr('Минуты', 'Minutes'))}</label>
             <input type="number" class="ag-cr-es-input" data-es-bc-field="rel-m" min="0" max="${MAX_RELATIVE_MINUTES}" value="${broadcastRelativeMinutes}">
           </div>
           <div class="ag-cr-es-num-field">
             <label>${escapeHtml(tr('Секунды', 'Seconds'))}</label>
             <input type="number" class="ag-cr-es-input" data-es-bc-field="rel-s" min="0" max="${MAX_RELATIVE_SECONDS}" value="${broadcastRelativeSeconds}">
           </div>
         </div>`
      : `<div class="ag-cr-es-clock-row">
           <input type="time" class="ag-cr-es-input" data-es-bc-field="clock" value="${escapeHtml(broadcastClockValue)}">
         </div>`;
    extraBodyHtml = `
      <div class="ag-cr-es-bc-timer-box">
        <div class="ag-cr-es-tabs">
          <button type="button" class="ag-cr-es-tab${relActive}" data-es-bc-ttab="relative">${escapeHtml(tr('Через время', 'After delay'))}</button>
          <button type="button" class="ag-cr-es-tab${clkActive}" data-es-bc-ttab="clock">${escapeHtml(tr('В точное время', 'At exact time'))}</button>
        </div>
        ${timerInputs}
        <div class="ag-cr-es-hint-box" data-es-bc-tpreview="1">${preview.html}</div>
      </div>
    `;
  }

  return `
    <div class="ag-cr-es-bc-section">
      <div class="ag-cr-es-bc-label">${escapeHtml(tr('Когда отправить', 'Delivery mode'))}</div>
      <div class="ag-cr-es-bc-seg">${tabsHtml}</div>
      ${extraBodyHtml}
    </div>
  `;
}

// Вычисляет текст и доступность главной кнопки отправки в модальном окне мультирассылки.
function computeBroadcastSubmitButtonState() {
  const selectedCount = broadcastSelectedIds.size;
  const isTimerValid = broadcastDeliveryMode !== 'timer' || buildBroadcastTimerPreviewState(Date.now()).targetMs > 0;
  const isDisabled = isBroadcastSending || selectedCount === 0 || !hasBroadcastPayload() || !isTimerValid;

  let label = tr(`Отправить (${selectedCount})`, `Send (${selectedCount})`);
  if (broadcastDeliveryMode === 'timer') {
    label = tr(`Запланировать (${selectedCount})`, `Schedule (${selectedCount})`);
  } else if (broadcastDeliveryMode === 'quota-reset') {
    label = tr(`При лимитах (${selectedCount})`, `Send on limits (${selectedCount})`);
  }
  return { isDisabled, label };
}

// Точечно обновляет кнопку отправки и предпросмотр таймера, не трогая поля ввода и скролл списка.
function updateBroadcastControlsInPlace() {
  if (!broadcastModalElement || !isBroadcastModalOpen) {
    return;
  }
  const submitButton = broadcastModalElement.querySelector('[data-es-bc-act="submit"]');
  const submitState = computeBroadcastSubmitButtonState();
  if (submitButton) {
    submitButton.disabled = submitState.isDisabled;
    submitButton.textContent = submitState.label;
  }
  if (broadcastDeliveryMode === 'timer') {
    const previewEl = broadcastModalElement.querySelector('[data-es-bc-tpreview="1"]');
    if (previewEl) {
      previewEl.innerHTML = buildBroadcastTimerPreviewState(Date.now()).html;
    }
  }
}

// Точечно обновляет верхнюю ленту вложений НАД полем ввода, не сбрасывая фокус и текст.
function refreshBroadcastComposerAttachmentsInPlace() {
  if (!broadcastModalElement || !isBroadcastModalOpen) {
    return;
  }
  const attHost = broadcastModalElement.querySelector('[data-es-bc-att-host="1"]');
  if (attHost) {
    attHost.innerHTML = buildBroadcastAttachmentsAboveHtml();
  }
  updateBroadcastControlsInPlace();
}

// Точечно перерисовывает дерево проектов, группы и счётчик выбранных, сохраняя скролл и фокус поиска.
function refreshBroadcastChatsSectionInPlace() {
  if (!broadcastModalElement || !isBroadcastModalOpen) {
    return;
  }
  const catalog = listAvailableBroadcastChats();
  const availableIdSet = new Set(catalog.chats.map((chat) => chat.cascadeId));
  const listContainer = broadcastModalElement.querySelector('[data-es-bc-list="1"]');
  const groupsHost = broadcastModalElement.querySelector('[data-es-bc-groups="1"]');
  const countBadge = broadcastModalElement.querySelector('[data-es-bc-selected-count="1"]');
  const savedScrollTop = listContainer ? listContainer.scrollTop : 0;

  if (groupsHost) {
    groupsHost.innerHTML = buildBroadcastGroupsBarHtml(availableIdSet);
  }
  if (listContainer) {
    listContainer.innerHTML = buildBroadcastProjectTreeHtml(catalog);
    listContainer.scrollTop = savedScrollTop;
  }
  if (countBadge) {
    countBadge.textContent = tr(`Выбрано: ${broadcastSelectedIds.size}`, `Selected: ${broadcastSelectedIds.size}`);
  }
  updateBroadcastControlsInPlace();
}

// Полностью перерисовывает модальное окно мультирассылки.
function renderBroadcastModal() {
  if (!broadcastModalElement || !isBroadcastModalOpen) {
    return;
  }
  const existingList = broadcastModalElement.querySelector('[data-es-bc-list="1"]');
  const savedScrollTop = existingList ? existingList.scrollTop : 0;
  const catalog = listAvailableBroadcastChats();
  const availableIdSet = new Set(catalog.chats.map((chat) => chat.cascadeId));

  // Убираем из текущего выделения только реально удалённые чаты.
  for (const selectedId of Array.from(broadcastSelectedIds)) {
    if (!availableIdSet.has(selectedId)) {
      broadcastSelectedIds.delete(selectedId);
    }
  }

  const clearSelectionBtnHtml = `<button type="button" class="ag-cr-es-bc-quick-btn" data-es-bc-act="clear-selection">${escapeHtml(tr('Снять все', 'Clear'))}</button>`;
  const clearComposerCheckboxHtml = wasBroadcastDraftFromComposer
    ? `<label class="ag-cr-es-bc-checkbox-row">
         <input type="checkbox" data-es-bc-field="clear-composer" ${broadcastClearComposer ? 'checked' : ''}>
         <span>${escapeHtml(tr('Очистить поле ввода текущего чата после рассылки', 'Clear current chat input after broadcast'))}</span>
       </label>`
    : '';
  const submitState = computeBroadcastSubmitButtonState();
  const titleText = tr('Отправить в несколько чатов', 'Send to multiple chats');
  const closeTitle = tr('Закрыть', 'Close');
  const searchPlaceholder = tr('Поиск чата или проекта…', 'Search chat or project…');
  const draftPlaceholder = tr('Введите или вставьте сообщение (поддерживается Ctrl+V для скриншотов)…', 'Enter or paste a message (Ctrl+V works for screenshots)…');
  const attachTitle = tr('Прикрепить фото или файл', 'Attach image or file');
  const cancelLabel = tr('Отмена', 'Cancel');

  broadcastModalElement.innerHTML = `
    <div class="ag-cr-es-bc-dialog" role="dialog" aria-modal="true" aria-label="${escapeHtml(titleText)}">
      <div class="ag-cr-es-menu-head">
        <div class="ag-cr-es-menu-title-wrap">
          <span class="ag-cr-es-bc-head-icon">${ICON_BROADCAST}</span>
          <span class="ag-cr-es-menu-title">${escapeHtml(titleText)}</span>
        </div>
        <button type="button" class="ag-cr-es-menu-close" data-es-bc-act="close" title="${escapeHtml(closeTitle)}">${ICON_CLOSE}</button>
      </div>

      <div class="ag-cr-es-bc-body">
        <div class="ag-cr-es-bc-section">
          <div class="ag-cr-es-bc-toolbar">
            <div class="ag-cr-es-bc-search-wrap">
              ${ICON_SEARCH}
              <input type="text" class="ag-cr-es-bc-search-input" data-es-bc-field="search" placeholder="${escapeHtml(searchPlaceholder)}" value="${escapeHtml(broadcastSearchQuery)}">
            </div>
            <div class="ag-cr-es-bc-quick-actions">
              ${clearSelectionBtnHtml}
            </div>
          </div>
          <div data-es-bc-groups="1">${buildBroadcastGroupsBarHtml(availableIdSet)}</div>
          <div class="ag-cr-es-bc-list" data-es-bc-list="1">${buildBroadcastProjectTreeHtml(catalog)}</div>
        </div>

        <div class="ag-cr-es-bc-section">
          <div class="ag-cr-es-bc-composer" data-es-bc-dropzone="1">
            <div data-es-bc-att-host="1">${buildBroadcastAttachmentsAboveHtml()}</div>
            <textarea class="ag-cr-es-bc-composer-textarea" data-es-bc-field="draft" placeholder="${escapeHtml(draftPlaceholder)}">${escapeHtml(broadcastDraftText)}</textarea>
            <div class="ag-cr-es-bc-composer-bar">
              <div class="ag-cr-es-bc-composer-left">
                <button type="button" class="ag-cr-es-bc-attach-btn" data-es-bc-act="pick-files" title="${escapeHtml(attachTitle)}">${ICON_PLUS}</button>
                <input type="file" multiple class="ag-cr-es-bc-file-input" data-es-bc-field="file-picker" tabindex="-1" />
              </div>
              <div class="ag-cr-es-bc-composer-right">
                ${buildBroadcastNativeModelControlsHtml(catalog.modelFamilies)}
              </div>
            </div>
          </div>
          ${clearComposerCheckboxHtml}
        </div>

        ${buildBroadcastDeliverySectionHtml()}
      </div>

      <div class="ag-cr-es-bc-footer">
        <span class="ag-cr-es-bc-selected-cnt" data-es-bc-selected-count="1">${escapeHtml(tr(`Выбрано: ${broadcastSelectedIds.size}`, `Selected: ${broadcastSelectedIds.size}`))}</span>
        <div class="ag-cr-es-bc-footer-btns">
          <button type="button" class="ag-cr-es-btn ag-cr-es-bc-btn-auto" data-es-bc-act="close">${escapeHtml(cancelLabel)}</button>
          <button type="button" class="ag-cr-es-btn is-primary ag-cr-es-bc-btn-auto" data-es-bc-act="submit" ${submitState.isDisabled ? 'disabled' : ''}>${escapeHtml(submitState.label)}</button>
        </div>
      </div>
    </div>
  `;

  const restoredList = broadcastModalElement.querySelector('[data-es-bc-list="1"]');
  if (restoredList && savedScrollTop > 0) {
    restoredList.scrollTop = savedScrollTop;
  }
}

// Сохраняет текущую выборку чатов как именованный пресет-группу.
function commitNewBroadcastGroup() {
  const cleanName = String(broadcastNewGroupName || '').trim().slice(0, MAX_BROADCAST_GROUP_NAME_LENGTH);
  const selectedIds = Array.from(broadcastSelectedIds).filter((id) => id && id !== HOME_CHAT_ID);
  if (!cleanName) {
    showToast(tr('Введите название группы', 'Enter a group name'), 'warn', 2000);
    return;
  }
  if (selectedIds.length === 0) {
    showToast(tr('Выберите хотя бы один чат', 'Select at least one chat'), 'warn', 2000);
    return;
  }
  const existingIdx = broadcastGroups.findIndex(
    (group) => group.name.toLowerCase() === cleanName.toLowerCase()
  );
  if (existingIdx >= 0) {
    broadcastGroups[existingIdx] = { ...broadcastGroups[existingIdx], name: cleanName, chatIds: selectedIds };
  } else {
    broadcastGroups.push({
      id: `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      chatIds: selectedIds,
    });
  }
  broadcastGroups = extraSendCore.sanitizeBroadcastGroups(broadcastGroups);
  isCreatingBroadcastGroup = false;
  broadcastNewGroupName = '';
  persistQueue();
  refreshBroadcastChatsSectionInPlace();
  showToast(
    tr(`Группа «${cleanName}» сохранена (${selectedIds.length})`, `Group "${cleanName}" saved (${selectedIds.length})`),
    'success',
    2200
  );
}

// Обрабатывает выбор в нативных выпадающих меню Модели / Планировщика / Уровня размышления.
function handleBroadcastDropdownClick(event) {
  const pickModelBtn = event.target?.closest?.('[data-es-bc-pick-model]');
  if (pickModelBtn) {
    const nextFamily = pickModelBtn.getAttribute('data-es-bc-pick-model') || 'keep';
    broadcastModelFamily = nextFamily;
    broadcastOpenDropdown = '';
    const { modelFamilies } = readLiveModelCatalog();
    if (nextFamily === 'orchestrator') {
      const orchFam = modelFamilies.find((f) => f.isOrchestrator);
      if (orchFam && orchFam.planners.length > 0 && !orchFam.planners.some((p) => p.familyKey === broadcastPlannerFamily)) {
        broadcastPlannerFamily = orchFam.planners[0].familyKey;
      }
    }
    reconcileBroadcastEffortForModel(modelFamilies);
    renderBroadcastModal();
    return true;
  }

  const pickPlannerBtn = event.target?.closest?.('[data-es-bc-pick-planner]');
  if (pickPlannerBtn) {
    broadcastPlannerFamily = pickPlannerBtn.getAttribute('data-es-bc-pick-planner') || '';
    broadcastOpenDropdown = '';
    reconcileBroadcastEffortForModel(readLiveModelCatalog().modelFamilies);
    renderBroadcastModal();
    return true;
  }

  const pickEffortBtn = event.target?.closest?.('[data-es-bc-pick-effort]');
  if (pickEffortBtn) {
    broadcastEffort = pickEffortBtn.getAttribute('data-es-bc-pick-effort') || 'keep';
    broadcastOpenDropdown = '';
    renderBroadcastModal();
    return true;
  }

  const toggleDdBtn = event.target?.closest?.('[data-es-bc-dd]');
  if (toggleDdBtn) {
    const ddKey = toggleDdBtn.getAttribute('data-es-bc-dd') || '';
    broadcastOpenDropdown = broadcastOpenDropdown === ddKey ? '' : ddKey;
    renderBroadcastModal();
    return true;
  }

  if (broadcastOpenDropdown && !event.target?.closest?.('.ag-cr-es-bc-dd-wrap')) {
    broadcastOpenDropdown = '';
    renderBroadcastModal();
  }
  return false;
}

// Обрабатывает клики внутри модального окна мультирассылки.
function handleBroadcastModalClick(event) {
  if (event.target === broadcastModalElement) {
    closeBroadcastModal();
    return;
  }
  event.stopPropagation();

  if (handleBroadcastDropdownClick(event)) {
    return;
  }

  const deliveryButton = event.target?.closest?.('[data-es-bc-dmode]');
  if (deliveryButton) {
    broadcastDeliveryMode = deliveryButton.getAttribute('data-es-bc-dmode') || 'now';
    renderBroadcastModal();
    return;
  }

  const timerTabButton = event.target?.closest?.('[data-es-bc-ttab]');
  if (timerTabButton) {
    broadcastTimerTab = timerTabButton.getAttribute('data-es-bc-ttab') === 'clock' ? 'clock' : 'relative';
    renderBroadcastModal();
    return;
  }

  const presetButton = event.target?.closest?.('[data-es-bc-preset]');
  if (presetButton) {
    const durationMs = Number(presetButton.getAttribute('data-es-bc-preset') || 0);
    if (durationMs >= MIN_RELATIVE_DELAY_MS) {
      const totalSeconds = Math.round(durationMs / 1000);
      broadcastRelativeHours = Math.floor(totalSeconds / 3600);
      broadcastRelativeMinutes = Math.floor((totalSeconds % 3600) / 60);
      broadcastRelativeSeconds = totalSeconds % 60;
      broadcastTimerTab = 'relative';
      renderBroadcastModal();
    }
    return;
  }

  const actionEl = event.target?.closest?.('[data-es-bc-act]');
  if (!actionEl) {
    return;
  }
  const actionName = actionEl.getAttribute('data-es-bc-act');

  if (actionName === 'close') {
    closeBroadcastModal();
    return;
  }
  if (actionName === 'submit') {
    void executeBroadcastSend();
    return;
  }
  if (actionName === 'pick-files') {
    const fileInput = broadcastModalElement?.querySelector('[data-es-bc-field="file-picker"]');
    fileInput?.click();
    return;
  }
  if (actionName === 'rm-media') {
    const idx = parseInt(actionEl.getAttribute('data-es-bc-idx') || '-1', 10);
    if (idx >= 0 && idx < broadcastLiveMedia.length) {
      broadcastLiveMedia.splice(idx, 1);
      refreshBroadcastComposerAttachmentsInPlace();
    }
    return;
  }
  if (actionName === 'zoom-media') {
    const idx = parseInt(actionEl.getAttribute('data-es-bc-idx') || '0', 10);
    openLightboxForMediaList(broadcastLiveMedia, idx);
    return;
  }
  if (actionName === 'rm-comments') {
    broadcastReviewComments = null;
    refreshBroadcastComposerAttachmentsInPlace();
    return;
  }
  if (actionName === 'rm-context') {
    broadcastAttachedContext = null;
    refreshBroadcastComposerAttachmentsInPlace();
    return;
  }
  if (actionName === 'rm-mentions') {
    broadcastLexicalStateJson = null;
    refreshBroadcastComposerAttachmentsInPlace();
    return;
  }
  if (actionName === 'toggle-folder-select') {
    const projectId = actionEl.getAttribute('data-es-bc-pid') || '';
    const catalog = listAvailableBroadcastChats();
    const folder = catalog.projectGroups.find((g) => g.projectId === projectId);
    if (!folder) {
      return;
    }
    const nonCurrent = folder.chats.filter((c) => !c.isCurrentChat);
    const targets = nonCurrent.length > 0 ? nonCurrent : folder.chats;
    const isAllSelected = targets.length > 0 && targets.every((c) => broadcastSelectedIds.has(c.cascadeId));
    if (isAllSelected) {
      folder.chats.forEach((c) => broadcastSelectedIds.delete(c.cascadeId));
    } else {
      targets.forEach((c) => broadcastSelectedIds.add(c.cascadeId));
    }
    refreshBroadcastChatsSectionInPlace();
    return;
  }
  if (actionName === 'toggle-folder') {
    const projectId = actionEl.getAttribute('data-es-bc-pid') || '';
    if (broadcastExpandedProjects.has(projectId)) {
      broadcastExpandedProjects.delete(projectId);
    } else {
      broadcastExpandedProjects.add(projectId);
    }
    refreshBroadcastChatsSectionInPlace();
    return;
  }
  if (actionName === 'toggle-chat') {
    const chatId = actionEl.getAttribute('data-es-bc-cid');
    if (chatId) {
      if (broadcastSelectedIds.has(chatId)) {
        broadcastSelectedIds.delete(chatId);
      } else {
        broadcastSelectedIds.add(chatId);
      }
      refreshBroadcastChatsSectionInPlace();
    }
    return;
  }
  if (actionName === 'clear-selection') {
    broadcastSelectedIds.clear();
    refreshBroadcastChatsSectionInPlace();
    return;
  }
  if (actionName === 'delete-group') {
    const groupId = actionEl.getAttribute('data-es-bc-gid');
    broadcastGroups = broadcastGroups.filter((group) => group.id !== groupId);
    persistQueue();
    refreshBroadcastChatsSectionInPlace();
    return;
  }
  if (actionName === 'toggle-group') {
    const groupId = actionEl.getAttribute('data-es-bc-gid');
    const group = broadcastGroups.find((entry) => entry.id === groupId);
    if (!group) {
      return;
    }
    const catalog = listAvailableBroadcastChats();
    const availableIdSet = new Set(catalog.chats.map((chat) => chat.cascadeId));
    const validIds = group.chatIds.filter((id) => availableIdSet.has(id));
    const isAllSelected = validIds.length > 0 && validIds.every((id) => broadcastSelectedIds.has(id));
    if (isAllSelected) {
      validIds.forEach((id) => broadcastSelectedIds.delete(id));
    } else {
      validIds.forEach((id) => broadcastSelectedIds.add(id));
    }
    refreshBroadcastChatsSectionInPlace();
    return;
  }
  if (actionName === 'start-save-group') {
    isCreatingBroadcastGroup = true;
    broadcastNewGroupName = '';
    refreshBroadcastChatsSectionInPlace();
    const nameInput = broadcastModalElement?.querySelector('[data-es-bc-field="group-name"]');
    nameInput?.focus();
    return;
  }
  if (actionName === 'cancel-group') {
    isCreatingBroadcastGroup = false;
    broadcastNewGroupName = '';
    refreshBroadcastChatsSectionInPlace();
    return;
  }
  if (actionName === 'save-group') {
    commitNewBroadcastGroup();
  }
}

// Обрабатывает ввод текста, поиска, выбор файлов, настроек таймера и имени новой группы в окне мультирассылки.
function handleBroadcastModalInput(event) {
  const fieldName = event.target?.getAttribute?.('data-es-bc-field');
  if (!fieldName) {
    return;
  }
  if (fieldName === 'file-picker') {
    const files = event.target.files;
    if (files && files.length > 0) {
      void addFilesToBroadcastMedia(files);
    }
    event.target.value = '';
    return;
  }
  if (fieldName === 'search') {
    broadcastSearchQuery = event.target.value;
    refreshBroadcastChatsSectionInPlace();
    return;
  }
  if (fieldName === 'draft') {
    broadcastDraftText = event.target.value;
    updateBroadcastControlsInPlace();
    return;
  }
  if (fieldName === 'group-name') {
    broadcastNewGroupName = event.target.value;
    return;
  }
  if (fieldName === 'clear-composer') {
    broadcastClearComposer = Boolean(event.target.checked);
    return;
  }
  if (fieldName === 'rel-h') {
    broadcastRelativeHours = Math.max(0, Math.min(MAX_RELATIVE_HOURS, parseInt(event.target.value, 10) || 0));
    updateBroadcastControlsInPlace();
    return;
  }
  if (fieldName === 'rel-m') {
    broadcastRelativeMinutes = Math.max(0, Math.min(MAX_RELATIVE_MINUTES, parseInt(event.target.value, 10) || 0));
    updateBroadcastControlsInPlace();
    return;
  }
  if (fieldName === 'rel-s') {
    broadcastRelativeSeconds = Math.max(0, Math.min(MAX_RELATIVE_SECONDS, parseInt(event.target.value, 10) || 0));
    updateBroadcastControlsInPlace();
    return;
  }
  if (fieldName === 'clock') {
    broadcastClockValue = event.target.value;
    updateBroadcastControlsInPlace();
  }
}

// Обрабатывает вставку изображений (Ctrl+V) прямо в композер мультирассылки.
function handleBroadcastModalPaste(event) {
  const clipboardItems = event.clipboardData?.items;
  if (!clipboardItems || clipboardItems.length === 0) {
    return;
  }
  const pastedFiles = [];
  for (let i = 0; i < clipboardItems.length; i += 1) {
    const item = clipboardItems[i];
    if (item && item.kind === 'file') {
      const file = item.getAsFile();
      if (file) {
        pastedFiles.push(file);
      }
    }
  }
  if (pastedFiles.length > 0) {
    event.preventDefault();
    void addFilesToBroadcastMedia(pastedFiles);
  }
}

// Обрабатывает Escape, Enter для сохранения группы и Ctrl+Enter для отправки внутри окна мультирассылки.
function handleBroadcastModalKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    if (lightboxElement) {
      closeImageLightbox();
    } else if (broadcastOpenDropdown) {
      broadcastOpenDropdown = '';
      renderBroadcastModal();
    } else if (isCreatingBroadcastGroup) {
      isCreatingBroadcastGroup = false;
      broadcastNewGroupName = '';
      refreshBroadcastChatsSectionInPlace();
    } else {
      closeBroadcastModal();
    }
    return;
  }
  if (event.key === 'Enter' && event.target?.getAttribute?.('data-es-bc-field') === 'group-name') {
    event.preventDefault();
    event.stopPropagation();
    commitNewBroadcastGroup();
    return;
  }
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    event.stopPropagation();
    void executeBroadcastSend();
  }
}

// Открывает модальное окно мультирассылки, восстанавливая нативное дерево проектов, все вложения и модель/усилие.
function openBroadcastModal(draftText = '', isFromComposer = false, capturedSnapshot = null) {
  if (isDisposed) {
    return;
  }
  closeRadialMenu(true);
  closePopover(true);

  broadcastDraftText = String(draftText || '');
  broadcastOriginalText = broadcastDraftText;
  broadcastCapturedSnapshot = capturedSnapshot || null;

  // Переносим в окно мультирассылки ВСЕ вложения текущего композера: фото, файлы, комментарии, контекст, @упоминания.
  const rawMedia = capturedSnapshot?.liveMedia?.length
    ? capturedSnapshot.liveMedia
    : (capturedSnapshot?.attachments?.media || []);
  broadcastLiveMedia = rawMedia.map((mediaItem) => {
    const normalized = normalizeProtoMediaObject(mediaItem);
    if (normalized) {
      normalized.previewDataUrl = resolveSerializedThumbDataUrl(mediaItem);
    }
    return normalized;
  }).filter(Boolean);
  broadcastReviewComments = capturedSnapshot?.attachments?.reviewComments || null;
  broadcastAttachedContext = capturedSnapshot?.attachments?.attachedContext || null;
  broadcastLexicalStateJson = capturedSnapshot?.attachments?.lexicalStateJson || null;

  wasBroadcastDraftFromComposer = Boolean(isFromComposer && hasBroadcastPayload());
  broadcastClearComposer = true;
  broadcastSearchQuery = '';
  broadcastOpenDropdown = '';
  isCreatingBroadcastGroup = false;
  broadcastNewGroupName = '';

  const catalog = listAvailableBroadcastChats();
  const availableIdSet = new Set(catalog.chats.map((chat) => chat.cascadeId));
  broadcastSelectedIds = new Set(lastBroadcastPrefs.chatIds.filter((id) => availableIdSet.has(id)));
  broadcastExpandedProjects = new Set();
  if (catalog.activeProjectId) {
    broadcastExpandedProjects.add(catalog.activeProjectId);
  } else if (catalog.projectGroups.length > 0) {
    broadcastExpandedProjects.add(catalog.projectGroups[0].projectId);
  }

  broadcastModelFamily = lastBroadcastPrefs.modelFamily || 'keep';
  broadcastPlannerFamily = lastBroadcastPrefs.plannerFamily || '';
  broadcastEffort = lastBroadcastPrefs.effort || 'keep';
  reconcileBroadcastEffortForModel(catalog.modelFamilies);

  broadcastDeliveryMode = lastBroadcastPrefs.deliveryMode || 'now';
  broadcastTimerTab = 'relative';

  const defaultMinutes = Math.max(1, Number(settings.defaultDelayMinutes) || DEFAULT_DELAY_MINUTES);
  broadcastRelativeHours = Math.floor(defaultMinutes / 60);
  broadcastRelativeMinutes = defaultMinutes % 60;
  broadcastRelativeSeconds = 0;
  broadcastClockValue = formatDefaultClockForMinutes(defaultMinutes);
  isBroadcastModalOpen = true;

  if (!broadcastModalElement || !broadcastModalElement.isConnected) {
    broadcastModalElement = document.createElement('div');
    broadcastModalElement.className = 'ag-cr-es-bc-backdrop';
    broadcastModalElement.setAttribute('data-ag-cr-owned', '1');
    broadcastModalElement.addEventListener('click', handleBroadcastModalClick);
    broadcastModalElement.addEventListener('input', handleBroadcastModalInput);
    broadcastModalElement.addEventListener('change', handleBroadcastModalInput);
    broadcastModalElement.addEventListener('keydown', handleBroadcastModalKeydown);
    broadcastModalElement.addEventListener('paste', handleBroadcastModalPaste);
    broadcastModalElement.addEventListener('dragover', (event) => {
      if (event.target?.closest?.('[data-es-bc-dropzone="1"]')) {
        event.preventDefault();
        event.target.closest('[data-es-bc-dropzone="1"]')?.classList.add('is-dragover');
      }
    });
    broadcastModalElement.addEventListener('dragleave', (event) => {
      event.target?.closest?.('[data-es-bc-dropzone="1"]')?.classList.remove('is-dragover');
    });
    broadcastModalElement.addEventListener('drop', (event) => {
      const zone = event.target?.closest?.('[data-es-bc-dropzone="1"]');
      if (!zone) {
        return;
      }
      event.preventDefault();
      zone.classList.remove('is-dragover');
      if (event.dataTransfer?.files?.length) {
        void addFilesToBroadcastMedia(event.dataTransfer.files);
      }
    });
    document.body.appendChild(broadcastModalElement);
  }
  renderBroadcastModal();
  void broadcastModalElement.offsetWidth;
  broadcastModalElement.classList.add('is-visible');

  if (!broadcastDraftText.trim()) {
    const textareaEl = broadcastModalElement.querySelector('[data-es-bc-field="draft"]');
    textareaEl?.focus();
  }
}

// ============================================================================
// 10. UI: панель очереди над полем ввода (жёстко привязанная к чату)
// ============================================================================

// Монтирует или удаляет контейнер панели очереди непосредственно над карточкой composer.
function ensureQueueBarMounted(shouldShow) {
  if (!shouldShow) {
    if (queueBarElement) {
      try {
        queueBarElement.remove();
      } catch {
        // Панель могла уже исчезнуть при переключении чата.
      }
      queueBarElement = null;
      lastQueueBarSignature = '';
    }
    return false;
  }

  const composerBox = findActiveComposerBox();
  if (!composerBox || !composerBox.isConnected) {
    return false;
  }
  const composerFrame =
    composerBox.querySelector('.surface-composer') ||
    composerBox.querySelector('.surface-composer-card') ||
    composerBox.firstElementChild;
  const parentElement = (composerFrame && composerFrame.parentElement === composerBox)
    ? composerBox
    : (composerFrame?.parentElement || composerBox);
  if (!parentElement || !parentElement.isConnected) {
    return false;
  }

  if (!queueBarElement || !queueBarElement.isConnected) {
    queueBarElement = document.createElement('div');
    queueBarElement.className = 'ag-cr-es-queue-bar';
    queueBarElement.setAttribute('data-ag-cr-owned', '1');
    bindQueueBarEvents(queueBarElement);
  }
  const anchorNode = (composerFrame && composerFrame.parentElement === parentElement)
    ? composerFrame
    : parentElement.firstChild;
  if (queueBarElement.parentElement !== parentElement || (anchorNode && queueBarElement.nextElementSibling !== anchorNode)) {
    parentElement.insertBefore(queueBarElement, anchorNode);
  }
  return true;
}

// Формирует бейдж и подзаголовок статуса для одной строки очереди.
function buildItemStatusView(item, quotaSnapshot, nowMs, chatContext = {}) {
  if (item.status === 'missed') {
    const missedClock = extraSendCore.formatClockLabel(item.sendAt, nowMs, activeLocale);
    return {
      tag: tr('Пропущено', 'Missed'),
      tagClassName: 'is-warn',
      subtitle: tr(`Было на ${missedClock}`, `Scheduled for ${missedClock}`),
    };
  }
  if (item.status === 'failed') {
    return {
      tag: tr('Ошибка', 'Error'),
      tagClassName: 'is-error',
      subtitle: item.lastError || tr('Не удалось отправить', 'Failed to send'),
    };
  }
  if (item.mode === 'queue') {
    const queueEval = extraSendCore.evaluateQueuedItem(item, {
      nativeQueueCount: chatContext.nativeQueueCount || 0,
      aheadExtraSendCount: chatContext.aheadPendingCount || 0,
      isChatRunning: Boolean(chatContext.isChatRunning),
    }, activeLocale);
    return {
      tag: tr('↳ В очереди', '↳ Queued'),
      tagClassName: 'is-queue',
      subtitle: item.waitHint || queueEval.statusText,
    };
  }
  if (item.mode === 'timer') {
    const timerEval = extraSendCore.evaluateScheduledItem(item, settings, nowMs, activeLocale);
    const sendClock = extraSendCore.formatClockLabel(item.sendAt, nowMs, activeLocale);
    return {
      tag: `⏱ ${extraSendCore.formatCountdown(timerEval.remainingMs, activeLocale)}`,
      tagClassName: '',
      subtitle: item.waitHint || tr(`в ${sendClock}`, `at ${sendClock}`),
    };
  }

  const quotaEval = extraSendCore.evaluateQuotaReset(
    item,
    quotaSnapshot,
    settings,
    nowMs,
    lastPoolSendAt[item.pool] || 0,
    activeLocale
  );
  if (item.resetConfirmedAt > 0) {
    const busyText = isChatBusy(item.cascadeId)
      ? tr('Ждёт завершения ответа в чате…', 'Waiting for chat response to finish…')
      : tr('Готово к отправке…', 'Ready to send…');
    return {
      tag: tr('⚡ Сброс OK', '⚡ Reset OK'),
      tagClassName: 'is-quota',
      subtitle: item.waitHint || busyText,
    };
  }
  return {
    tag: `⚡ ${extraSendCore.formatPoolDisplayName(item.pool)}`,
    tagClassName: 'is-quota',
    subtitle: quotaEval.statusText,
  };
}

// Выбирает цвет индикаторной точки в шапке панели очереди.
function resolveQueueHeaderDotClass(hasErrors, firstPendingItem) {
  if (hasErrors) {
    return 'is-error';
  }
  if (isQueuePaused) {
    return 'is-paused';
  }
  if (firstPendingItem?.mode === 'quota-reset') {
    return 'is-quota';
  }
  return '';
}

// Формирует HTML-форму встроенного редактирования сообщения в очереди.
function renderQueueEditFormHtml(item) {
  let clockValue = '';
  if (item.mode === 'timer' && item.sendAt > 0) {
    const scheduledDate = new Date(item.sendAt);
    const hoursText = String(scheduledDate.getHours()).padStart(2, '0');
    const minutesText = String(scheduledDate.getMinutes()).padStart(2, '0');
    clockValue = `${hoursText}:${minutesText}`;
  }
  const timeLabel = tr('Время:', 'Time:');
  const clockFieldHtml = item.mode === 'timer'
    ? `<div class="ag-cr-es-clock-row"><span style="font-size:11px;color:var(--muted-foreground);">${escapeHtml(timeLabel)}</span><input type="time" class="ag-cr-es-input" data-es-edit-field="clock" value="${escapeHtml(clockValue)}"></div>`
    : '';
  const attachmentsEditHtml = renderAttachmentsStripHtml(item.attachments, {
    itemId: item.id,
    allowRemove: true,
    compact: false,
  });
  const textPlaceholder = tr('Текст сообщения…', 'Message text…');
  const cancelLabel = tr('Отмена', 'Cancel');
  const saveLabel = tr('Сохранить', 'Save');

  return `<div class="ag-cr-es-qbar-edit" data-es-edit-id="${escapeHtml(item.id)}">
    <textarea class="ag-cr-es-inline-textarea" data-es-edit-field="text" placeholder="${escapeHtml(textPlaceholder)}">${escapeHtml(item.text)}</textarea>
    ${attachmentsEditHtml}
    ${clockFieldHtml}
    <div class="ag-cr-es-qbar-edit-row">
      <button type="button" class="ag-cr-es-btn" data-es-qact="edit-cancel">${escapeHtml(cancelLabel)}</button>
      <button type="button" class="ag-cr-es-btn is-primary" style="width:auto;" data-es-qact="edit-save" data-es-id="${escapeHtml(item.id)}">${escapeHtml(saveLabel)}</button>
    </div>
  </div>`;
}

// Формирует HTML одной строки очереди с вложениями, статусом и кнопками управления.
function renderQueueItemRowHtml(item, statusView, itemIndex, totalCount) {
  if (editingItemId === item.id) {
    return renderQueueEditFormHtml(item);
  }
  const previewText = item.text.trim().replace(/\s+/g, ' ');
  const summary = extraSendCore.summarizeComposerAttachments(item.attachments, activeLocale);
  const fallbackTitle = summary.shortLabel
    ? tr(`Вложения: ${summary.shortLabel}`, `Attachments: ${summary.shortLabel}`)
    : tr('Сообщение', 'Message');
  const displayTitle = previewText || fallbackTitle;
  const titleClassName = previewText ? 'ag-cr-es-qitem-text' : 'ag-cr-es-qitem-text is-muted';
  const attachmentsRowHtml = renderAttachmentsStripHtml(item.attachments, { itemId: item.id, compact: true });
  const moveUpTitle = tr('Выше в очереди', 'Move up in queue');
  const moveDownTitle = tr('Ниже в очереди', 'Move down in queue');
  const sendNowTitle = tr('Отправить сейчас', 'Send now');
  const editTitle = tr('Редактировать', 'Edit');
  const removeTitle = tr('Удалить из очереди', 'Remove from queue');
  const moveUpButtonHtml = itemIndex > 0
    ? `<button type="button" class="ag-cr-es-qicon-btn" data-es-qact="up" data-es-id="${escapeHtml(item.id)}" title="${escapeHtml(moveUpTitle)}">${ICON_UP}</button>`
    : '';
  const moveDownButtonHtml = itemIndex < totalCount - 1
    ? `<button type="button" class="ag-cr-es-qicon-btn" data-es-qact="down" data-es-id="${escapeHtml(item.id)}" title="${escapeHtml(moveDownTitle)}">${ICON_DOWN}</button>`
    : '';

  const modelBadgeText = item.modelOverride?.label
    || (item.effortOverride ? extraSendCore.formatEffortDisplayLabel(item.effortOverride, activeLocale) : '');
  const effortTagHtml = modelBadgeText
    ? `<span class="ag-cr-es-qtag is-effort">✦ ${escapeHtml(modelBadgeText)}</span>`
    : '';

  return `<div class="ag-cr-es-qitem">
    <div class="ag-cr-es-qitem-main">
      <div class="ag-cr-es-qitem-top">
        <span class="ag-cr-es-qitem-num">#${itemIndex + 1}</span>
        <span class="${titleClassName}" title="${escapeHtml(item.text || displayTitle)}">${escapeHtml(displayTitle)}</span>
      </div>
      ${attachmentsRowHtml}
      <div class="ag-cr-es-qitem-sub">
        <span class="ag-cr-es-qtag ${statusView.tagClassName}">${escapeHtml(statusView.tag)}</span>
        ${effortTagHtml}
        <span>${escapeHtml(statusView.subtitle)}</span>
      </div>
    </div>
    <div class="ag-cr-es-qitem-actions">
      <button type="button" class="ag-cr-es-qicon-btn" data-es-qact="send-now" data-es-id="${escapeHtml(item.id)}" title="${escapeHtml(sendNowTitle)}">${ICON_PLAY}</button>
      <button type="button" class="ag-cr-es-qicon-btn" data-es-qact="edit" data-es-id="${escapeHtml(item.id)}" title="${escapeHtml(editTitle)}">${ICON_EDIT}</button>
      ${moveUpButtonHtml}
      ${moveDownButtonHtml}
      <button type="button" class="ag-cr-es-qicon-btn is-danger" data-es-qact="remove" data-es-id="${escapeHtml(item.id)}" title="${escapeHtml(removeTitle)}">${ICON_CLOSE}</button>
    </div>
  </div>`;
}

// Вычисляет сигнатуру видимого состояния панели очереди для пропуска лишних перерендеров.
function buildQueueBarSignature(activeChatId, itemViews, nativeQueueCount = 0) {
  return JSON.stringify({
    locale: activeLocale,
    chatId: activeChatId,
    nativeQueueCount,
    isExpanded: isQueueBarExpanded,
    isPaused: isQueuePaused,
    editingItemId,
    isRefreshing: Boolean(quietRefreshPromise),
    count: itemViews.length,
    rows: itemViews.map(({ item, statusView }) => {
      const summary = extraSendCore.summarizeComposerAttachments(item.attachments, activeLocale);
      return [
        item.id,
        item.status,
        item.effortOverride || '',
        item.modelOverride?.label || '',
        item.text.slice(0, 40),
        summary.imageCount,
        summary.fileCount,
        summary.commentCount,
        summary.contextCount,
        summary.mentionCount,
        summary.quoteCount,
        statusView.tag,
        statusView.subtitle,
      ];
    }),
  });
}

// Формирует HTML-шапку панели очереди (статусная точка, счётчик и кнопки управления).
function buildQueueBarHeaderHtml(itemCount, hasErrors, hasPendingQuota, firstPendingItem, firstStatusView, nativeQueueCount = 0) {
  const dotClassName = resolveQueueHeaderDotClass(hasErrors, firstPendingItem);
  const summaryTitle = tr(
    `Extra Send · в очереди: ${itemCount}`,
    `Extra Send · queued: ${itemCount}`
  );
  // В развёрнутом состоянии не дублируем таймер первой строки в заголовке.
  let headerMetaText = '';
  if (isQueuePaused) {
    headerMetaText = tr('На паузе', 'Paused');
  } else if (nativeQueueCount > 0) {
    headerMetaText = tr(`После очереди чата (${nativeQueueCount})`, `After chat queue (${nativeQueueCount})`);
  } else if (!isQueueBarExpanded && firstStatusView) {
    headerMetaText = `${firstStatusView.tag} · ${firstStatusView.subtitle}`;
  }

  const refreshTitle = tr('Проверить лимиты с сервера', 'Check limits from server');
  const refreshBtnHtml = hasPendingQuota
    ? `<button type="button" class="ag-cr-es-qicon-btn${quietRefreshPromise ? ' ag-cr-es-spinning' : ''}" data-es-qact="refresh" title="${escapeHtml(refreshTitle)}">${ICON_REFRESH}</button>`
    : '';
  const pauseActiveClass = isQueuePaused ? ' is-active' : '';
  const pauseTitle = isQueuePaused
    ? tr('Возобновить очередь', 'Resume queue')
    : tr('Приостановить очередь', 'Pause queue');
  const pauseIcon = isQueuePaused ? ICON_PLAY : ICON_PAUSE;
  const addTitle = tr('Добавить сообщение в очередь', 'Add message to queue');
  const expandTitle = isQueueBarExpanded
    ? tr('Свернуть', 'Collapse')
    : tr('Развернуть', 'Expand');
  const expandRotateStyle = isQueueBarExpanded ? '' : 'transform:rotate(-90deg);';

  return `
    <div class="ag-cr-es-qbar-head" data-es-qact="toggle-expand">
      <div class="ag-cr-es-qbar-left">
        <span class="ag-cr-es-qbar-dot ${dotClassName}"></span>
        <span class="ag-cr-es-qbar-summary">${escapeHtml(summaryTitle)}</span>
        ${headerMetaText ? `<span class="ag-cr-es-qbar-meta">${escapeHtml(headerMetaText)}</span>` : ''}
      </div>
      <div class="ag-cr-es-qbar-ctrls">
        ${refreshBtnHtml}
        <button type="button" class="ag-cr-es-qicon-btn${pauseActiveClass}" data-es-qact="pause" title="${escapeHtml(pauseTitle)}">${pauseIcon}</button>
        <button type="button" class="ag-cr-es-qicon-btn" data-es-qact="add" title="${escapeHtml(addTitle)}">${ICON_PLUS}</button>
        <button type="button" class="ag-cr-es-qicon-btn" data-es-qact="toggle-expand" title="${escapeHtml(expandTitle)}" style="${expandRotateStyle}">${ICON_CHEVRON_DOWN}</button>
      </div>
    </div>
  `;
}

// Синхронизирует панель очереди строго для текущего активного чата (сообщения чужих чатов никогда не показываются).
function syncQueueBar(force = false) {
  if (isDisposed) {
    return;
  }
  const activeChatId = getCurrentChatId();
  const currentChatItems = queueItems.filter((item) => item.cascadeId === activeChatId);
  if (!ensureQueueBarMounted(currentChatItems.length > 0)) {
    return;
  }

  const nowMs = Date.now();
  const quotaSnapshot = readLiveQuotaSnapshot();
  const nativeQueueCount = getNativeQueuedMessages(activeChatId).length;
  const isActiveChatRunning = isChatBusy(activeChatId);
  const hasPendingQuota = currentChatItems.some(
    (item) => item.mode === 'quota-reset' && item.status === 'pending'
  );
  const hasErrors = currentChatItems.some(
    (item) => item.status === 'failed' || item.status === 'missed'
  );

  let seenPendingCount = 0;
  const itemViews = currentChatItems.map((item) => {
    const aheadPendingCount = seenPendingCount;
    if (item.status === 'pending') {
      seenPendingCount += 1;
    }
    return {
      item,
      statusView: buildItemStatusView(item, quotaSnapshot, nowMs, {
        nativeQueueCount,
        aheadPendingCount,
        isChatRunning: isActiveChatRunning,
      }),
    };
  });
  const renderSignature = buildQueueBarSignature(activeChatId, itemViews, nativeQueueCount);
  if (!force && renderSignature === lastQueueBarSignature) {
    return;
  }
  // Не сбрасываем фокус, пока пользователь редактирует текст внутри формы очереди.
  if (!force && editingItemId && queueBarElement?.contains(document.activeElement)) {
    return;
  }
  lastQueueBarSignature = renderSignature;

  const firstPendingView = itemViews.find((entry) => entry.item.status === 'pending') || null;
  const firstPendingItem = firstPendingView?.item || null;
  const firstStatusView = firstPendingView?.statusView || null;
  const headerHtml = buildQueueBarHeaderHtml(
    currentChatItems.length,
    hasErrors,
    hasPendingQuota,
    firstPendingItem,
    firstStatusView,
    nativeQueueCount
  );

  let bodyHtml = '';
  if (isQueueBarExpanded) {
    const rowsHtml = itemViews
      .map(({ item, statusView }, itemIndex) => renderQueueItemRowHtml(item, statusView, itemIndex, itemViews.length))
      .join('');
    bodyHtml = `<div class="ag-cr-es-qbar-list">${rowsHtml}</div>`;
  }
  queueBarElement.innerHTML = `${headerHtml}${bodyHtml}`;
}

// Перемещает элемент очереди выше или ниже в пределах очереди того же самого чата.
function moveQueueItemInChat(itemId, directionDelta) {
  const currentIndex = queueItems.findIndex((item) => item.id === itemId);
  if (currentIndex < 0) {
    return;
  }
  const targetItem = queueItems[currentIndex];
  let destinationIndex = currentIndex + directionDelta;
  while (
    destinationIndex >= 0 &&
    destinationIndex < queueItems.length &&
    queueItems[destinationIndex].cascadeId !== targetItem.cascadeId
  ) {
    destinationIndex += directionDelta;
  }
  if (destinationIndex < 0 || destinationIndex >= queueItems.length) {
    return;
  }

  const reordered = queueItems.slice();
  const [movedItem] = reordered.splice(currentIndex, 1);
  reordered.splice(destinationIndex, 0, movedItem);
  queueItems = reordered;
  persistQueue();
  syncQueueBar(true);
}

// Сохраняет изменённый текст и время элемента очереди из формы встроенного редактирования.
function saveEditedQueueItem(queueBarRoot, itemId) {
  const editBox = queueBarRoot.querySelector(`[data-es-edit-id="${CSS.escape(itemId)}"]`);
  const targetItem = queueItems.find((item) => item.id === itemId);
  if (!editBox || !targetItem) {
    return;
  }
  const updatedText = String(editBox.querySelector('[data-es-edit-field="text"]')?.value || '').trim();
  if (!extraSendCore.hasQueueablePayload(updatedText, targetItem.attachments)) {
    showToast(
      tr('Добавьте текст или оставьте хотя бы одно вложение', 'Add text or keep at least one attachment'),
      'warn',
      2200
    );
    return;
  }
  if (normalizeComparableText(updatedText) !== normalizeComparableText(targetItem.text)) {
    targetItem.text = updatedText;
    // При ручном изменении текста сбрасываем прежнее JSON-дерево Lexical, сохраняя медиа, контекст и комментарии.
    if (targetItem.attachments?.lexicalStateJson) {
      targetItem.attachments = sanitizeAttachmentsBundle({
        ...targetItem.attachments,
        lexicalStateJson: null,
      });
    }
  }
  if (targetItem.mode === 'timer') {
    const clockInputValue = editBox.querySelector('[data-es-edit-field="clock"]')?.value;
    const parsedTargetMs = extraSendCore.parseClockTimeToTargetMs(clockInputValue, Date.now());
    if (parsedTargetMs > 0) {
      targetItem.sendAt = parsedTargetMs;
      targetItem.status = 'pending';
      targetItem.recoveredFromStorage = false;
    }
  }
  editingItemId = '';
  persistQueue();
  syncQueueBar(true);
}

// Удаляет отдельное вложение (медиа, комментарии или контекст) из редактируемого элемента очереди.
function removeAttachmentFromQueueItem(itemId, actionName, mediaIndex) {
  const targetItem = queueItems.find((item) => item.id === itemId);
  if (!targetItem || !targetItem.attachments) {
    return;
  }

  const nextAttachments = {
    ...targetItem.attachments,
    media: Array.isArray(targetItem.attachments.media) ? targetItem.attachments.media.slice() : [],
  };
  let nextLiveMedia = liveMediaByItemId.has(itemId) ? liveMediaByItemId.get(itemId).slice() : null;

  if (actionName === 'remove-media' && Number.isInteger(mediaIndex) && mediaIndex >= 0 && mediaIndex < nextAttachments.media.length) {
    nextAttachments.media.splice(mediaIndex, 1);
    if (nextLiveMedia && mediaIndex < nextLiveMedia.length) {
      nextLiveMedia.splice(mediaIndex, 1);
    }
  } else if (actionName === 'remove-comments') {
    nextAttachments.reviewComments = null;
  } else if (actionName === 'remove-context') {
    nextAttachments.attachedContext = null;
  }

  const sanitizedNext = sanitizeAttachmentsBundle(nextAttachments);
  if (!extraSendCore.hasQueueablePayload(targetItem.text, sanitizedNext)) {
    showToast(
      tr(
        'Нельзя убрать последнее вложение без текста — удалите сообщение целиком',
        'Cannot remove the last attachment without text — delete the message instead'
      ),
      'warn',
      2400
    );
    return;
  }

  targetItem.attachments = sanitizedNext;
  if (nextLiveMedia) {
    if (nextLiveMedia.length > 0) {
      liveMediaByItemId.set(itemId, nextLiveMedia);
    } else {
      liveMediaByItemId.delete(itemId);
    }
  }
  persistQueue();
  syncQueueBar(true);
}

// Немедленно запускает отправку выбранного элемента очереди по ручной кнопке Play.
function triggerImmediateQueueSend(itemId) {
  const targetItem = queueItems.find((item) => item.id === itemId);
  if (!targetItem) {
    return;
  }
  targetItem.status = 'pending';
  targetItem.retries = 0;
  targetItem.lastError = '';
  targetItem.nextAttemptAt = 0;
  void deliverQueueItem(targetItem, { manualForce: true });
}

// Выполняет действие по кнопке внутри панели очереди.
function handleQueueBarAction(queueBarRoot, actionName, itemId, mediaIndex = -1) {
  if (actionName === 'toggle-expand') {
    isQueueBarExpanded = !isQueueBarExpanded;
    syncQueueBar(true);
    return;
  }
  if (actionName === 'pause') {
    isQueuePaused = !isQueuePaused;
    persistQueue();
    syncQueueBar(true);
    const pauseToast = isQueuePaused
      ? tr('Очередь Extra Send на паузе', 'Extra Send queue paused')
      : tr('Очередь Extra Send возобновлена', 'Extra Send queue resumed');
    showToast(pauseToast, 'info', 2200);
    return;
  }
  if (actionName === 'add') {
    openRadialMenu(findPrimaryActionButton());
    return;
  }
  if (actionName === 'refresh') {
    nextQuotaPollAt = 0;
    void refreshQuotaFromServerQuietly(true, true).then((refreshResult) => {
      if (refreshResult?.status === 'refreshed' || refreshResult?.status === 'rpc-refreshed') {
        showToast(tr('Лимиты обновлены с сервера', 'Limits refreshed from server'), 'info', 1800);
      }
    });
    return;
  }
  if (actionName === 'remove') {
    liveMediaByItemId.delete(itemId);
    queueItems = queueItems.filter((item) => item.id !== itemId);
    if (editingItemId === itemId) {
      editingItemId = '';
    }
    persistQueue();
    syncQueueBar(true);
    return;
  }
  if (actionName === 'zoom-media') {
    const targetItem = queueItems.find((entry) => entry.id === itemId);
    if (targetItem) {
      const mediaSource = liveMediaByItemId.get(itemId)?.length
        ? liveMediaByItemId.get(itemId)
        : (targetItem.attachments?.media || []);
      openLightboxForMediaList(mediaSource, mediaIndex);
    }
    return;
  }
  if (actionName === 'remove-media' || actionName === 'remove-comments' || actionName === 'remove-context') {
    removeAttachmentFromQueueItem(itemId, actionName, mediaIndex);
    return;
  }
  if (actionName === 'up' || actionName === 'down') {
    moveQueueItemInChat(itemId, actionName === 'up' ? -1 : 1);
    return;
  }
  if (actionName === 'edit' || actionName === 'edit-cancel') {
    editingItemId = actionName === 'edit' ? itemId : '';
    syncQueueBar(true);
    return;
  }
  if (actionName === 'edit-save') {
    saveEditedQueueItem(queueBarRoot, itemId);
    return;
  }
  if (actionName === 'send-now') {
    triggerImmediateQueueSend(itemId);
  }
}

// Подключает делегированный обработчик кликов для панели очереди.
function bindQueueBarEvents(queueBarRoot) {
  queueBarRoot.addEventListener('click', (event) => {
    const actionButton = event.target?.closest?.('[data-es-qact]');
    if (!actionButton) {
      return;
    }
    event.stopPropagation();
    const actionName = actionButton.getAttribute('data-es-qact');
    const itemId = actionButton.getAttribute('data-es-id') || '';
    const mediaIndexRaw = actionButton.getAttribute('data-es-media-idx');
    const mediaIndex = mediaIndexRaw !== null ? parseInt(mediaIndexRaw, 10) : -1;
    handleQueueBarAction(queueBarRoot, actionName, itemId, mediaIndex);
  });
}

// Снимает активную кнопку ⚡ поверх неактивной отправки и возвращает исходное состояние обёртки.
function unmountQuotaSendButton() {
  if (quotaSendButtonElement) {
    try {
      quotaSendButtonElement.remove();
    } catch {
      // Элемент мог уже отмонтироваться вместе с чатом.
    }
    quotaSendButtonElement = null;
  }
  if (quotaSendHostElement) {
    try {
      quotaSendHostElement.classList.remove('ag-cr-es-qsend-host');
    } catch {
      // Контейнер мог уже быть удалён из DOM.
    }
    quotaSendHostElement = null;
  }
  quotaSendTargetButton = null;
  lastQuotaSendSignature = '';
}

// Проверяет, активна ли сейчас кнопка ⚡ («Отправить при появлении лимитов») в текущем чате.
function isQuotaSendButtonActive() {
  return Boolean(quotaSendButtonElement && quotaSendButtonElement.isConnected);
}

// Обрабатывает короткий клик по активной кнопке ⚡: сразу ставит сообщение в очередь до сброса лимитов.
function handleQuotaSendButtonClick(event) {
  event.preventDefault();
  event.stopPropagation();
  if (isDisposed || Date.now() < suppressNextSendClickUntil) {
    return;
  }
  const chatId = getCurrentChatId();
  const composerBox = findActiveComposerBox(chatId);
  const snapshot = captureComposerSnapshot(composerBox, chatId);
  if (!snapshot.hasContent) {
    openCompactPopover('quota-draft', quotaSendButtonElement || findPrimaryActionButton(composerBox), '', false, null);
    return;
  }
  void handleQuotaNodeAction(snapshot.text, true, snapshot);
}

// Вычисляет, должна ли отображаться активная кнопка ⚡ поверх текущей неактивной кнопки отправки.
function evaluateActiveQuotaSendState() {
  const chatId = getCurrentChatId();
  const composerBox = findActiveComposerBox();
  const nativeSendButton = findSendButton(composerBox);
  const isSendButtonDisabled = Boolean(
    nativeSendButton &&
    (nativeSendButton.disabled || nativeSendButton.getAttribute('aria-disabled') === 'true')
  );
  const inputBoxProps = findAgentInputBoxFiber(composerBox)?.props || null;
  const pool = resolveCurrentChatPool(chatId);
  const hasBanner = Boolean(findQuotaBannerInfo(composerBox));
  const isUserStatusBlocked = extraSendCore.getUserStatusModelQuota(
    ctx.state.getReduxState(),
    chatId,
    pool
  ).blocked;
  const quotaSnapshot = readLiveQuotaSnapshot();

  const shouldShow = extraSendCore.shouldShowQuotaSendButton({
    enabled: settings.replaceDisabledSendOnNoQuota !== false,
    hasSendButton: Boolean(nativeSendButton && nativeSendButton.isConnected),
    isSendButtonDisabled,
    isSignedIn: inputBoxProps?.isSignedIn !== false,
    isConvoLoading: Boolean(inputBoxProps?.isConvoLoading),
    isCreatingEnvironment: Boolean(inputBoxProps?.isCreatingEnvironment),
    hasQuotaOrCredits: inputBoxProps?.hasQuotaOrCredits !== false,
    hasBanner,
    userStatusBlocked: isUserStatusBlocked,
    quotaSnapshot,
    pool,
  });
  return { shouldShow, chatId, pool, nativeSendButton };
}

// Заменяет серую неактивную кнопку отправки на яркую кнопку ⚡, когда у текущей модели исчерпаны лимиты.
function syncQuotaSendButton(force = false) {
  if (isDisposed || isDispatching) {
    unmountQuotaSendButton();
    return;
  }
  const { shouldShow, chatId, pool, nativeSendButton } = evaluateActiveQuotaSendState();
  if (!shouldShow) {
    unmountQuotaSendButton();
    return;
  }

  const hostParent = nativeSendButton.parentElement;
  if (!hostParent || !hostParent.isConnected) {
    unmountQuotaSendButton();
    return;
  }

  const isTooltipSuppressed = Boolean(isRadialMenuOpen || (activeHoldGesture && activeHoldGesture.isHoldEngaged));
  const poolDisplayName = extraSendCore.formatPoolDisplayName(pool);
  const tooltipText = isTooltipSuppressed
    ? ''
    : tr(
      `Лимиты ${poolDisplayName} исчерпаны · Клик или Enter — отправить при появлении лимитов (удержание — меню)`,
      `${poolDisplayName} limits reached · Click or press Enter to send when limits reset (hold for menu)`
    );
  const ariaLabelText = tr('Отправить при появлении лимитов', 'Send when limits become available');
  const nextSignature = `${activeLocale}|${chatId}|${pool}|${isTooltipSuppressed ? 1 : 0}`;

  if (
    !force &&
    quotaSendButtonElement &&
    quotaSendButtonElement.isConnected &&
    quotaSendTargetButton === nativeSendButton &&
    quotaSendHostElement === hostParent &&
    nextSignature === lastQuotaSendSignature
  ) {
    return;
  }

  if (quotaSendHostElement && quotaSendHostElement !== hostParent) {
    unmountQuotaSendButton();
  }
  hostParent.classList.add('ag-cr-es-qsend-host');
  quotaSendHostElement = hostParent;
  quotaSendTargetButton = nativeSendButton;
  lastQuotaSendSignature = nextSignature;

  if (!quotaSendButtonElement || !quotaSendButtonElement.isConnected) {
    quotaSendButtonElement = document.createElement('button');
    quotaSendButtonElement.type = 'button';
    quotaSendButtonElement.className = 'ag-cr-es-qsend-btn';
    quotaSendButtonElement.setAttribute('data-ag-cr-owned', '1');
    quotaSendButtonElement.innerHTML = ICON_BOLT_SOLID;
    quotaSendButtonElement.addEventListener('click', handleQuotaSendButtonClick);
    hostParent.appendChild(quotaSendButtonElement);
  }
  quotaSendButtonElement.setAttribute('aria-label', ariaLabelText);
  if (tooltipText) {
    quotaSendButtonElement.setAttribute('title', tooltipText);
  } else {
    quotaSendButtonElement.removeAttribute('title');
  }
}

// ============================================================================
// 11. Жест удержания кнопки отправки, обработчики событий и жизненный цикл
// ============================================================================

// Завершает текущее удержание, снимает анимацию кольца и возвращает нативные тултипы при закрытом меню.
function clearHoldGesture() {
  if (!activeHoldGesture) {
    return;
  }
  if (activeHoldGesture.timerId) {
    clearTimeout(activeHoldGesture.timerId);
  }
  if (activeHoldGesture.ringRafId) {
    cancelAnimationFrame(activeHoldGesture.ringRafId);
  }
  if (activeHoldGesture.ringElement) {
    try {
      activeHoldGesture.ringElement.remove();
    } catch {
      // Кольцо могло уже быть удалено из DOM.
    }
  }
  activeHoldGesture = null;
  if (!isRadialMenuOpen) {
    setTooltipSuppression(false);
  }
}

// Монтирует круговой SVG-индикатор заполнения поверх удерживаемой кнопки отправки.
function mountHoldRing(sendButton) {
  if (!settings.showHoldRing || !sendButton?.isConnected) {
    return null;
  }
  const rect = sendButton.getBoundingClientRect();
  const ringSizePx = Math.max(rect.width, rect.height) + 10;
  const radius = (ringSizePx - 4) / 2;
  const circumference = 2 * Math.PI * radius;

  const ringElement = document.createElement('div');
  ringElement.className = 'ag-cr-es-hold-ring';
  ringElement.setAttribute('data-ag-cr-owned', '1');
  ringElement.style.width = `${ringSizePx}px`;
  ringElement.style.height = `${ringSizePx}px`;
  ringElement.style.left = `${Math.round(rect.left + rect.width / 2 - ringSizePx / 2)}px`;
  ringElement.style.top = `${Math.round(rect.top + rect.height / 2 - ringSizePx / 2)}px`;
  ringElement.innerHTML = `<svg width="${ringSizePx}" height="${ringSizePx}" viewBox="0 0 ${ringSizePx} ${ringSizePx}">
    <circle class="ag-cr-es-hold-ring-track" cx="${ringSizePx / 2}" cy="${ringSizePx / 2}" r="${radius}"/>
    <circle class="ag-cr-es-hold-ring-arc" cx="${ringSizePx / 2}" cy="${ringSizePx / 2}" r="${radius}" stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${circumference.toFixed(2)}"/>
  </svg>`;
  document.body.appendChild(ringElement);
  void ringElement.offsetWidth;
  ringElement.classList.add('is-active');
  return {
    element: ringElement,
    circumference,
    arcElement: ringElement.querySelector('.ag-cr-es-hold-ring-arc'),
  };
}

// Срабатывает по истечении времени удержания: снимает кольцо прогресса и раскрывает радиальное меню.
function completeHoldGestureTrigger(gestureState) {
  if (activeHoldGesture !== gestureState || isDisposed) {
    return;
  }
  gestureState.isTriggered = true;
  if (gestureState.ringRafId) {
    cancelAnimationFrame(gestureState.ringRafId);
    gestureState.ringRafId = 0;
  }
  if (gestureState.ringElement) {
    try {
      gestureState.ringElement.remove();
    } catch {
      // Элемент кольца мог уже быть снят.
    }
    gestureState.ringElement = null;
  }
  suppressNextSendClickUntil = Date.now() + SUPPRESS_CLICK_AFTER_HOLD_MS;
  openRadialMenu(gestureState.button);
}

// Запускает цикл анимации кольца прогресса и отсчёт удержания на кнопке отправки.
function startHoldGesture(sendButton, pointerEvent) {
  clearHoldGesture();
  const holdDurationMs = Math.max(
    MIN_HOLD_DURATION_MS,
    Math.min(MAX_HOLD_DURATION_MS, Number(settings.holdDurationMs) || DEFAULT_HOLD_DURATION_MS)
  );
  const gestureState = {
    button: sendButton,
    pointerId: pointerEvent.pointerId,
    startX: pointerEvent.clientX,
    startY: pointerEvent.clientY,
    startedAt: performance.now(),
    holdDurationMs,
    timerId: 0,
    ringRafId: 0,
    ringElement: null,
    ringHandle: null,
    isHoldEngaged: false,
    isTriggered: false,
  };
  activeHoldGesture = gestureState;

  const stepRingAnimation = () => {
    if (activeHoldGesture !== gestureState || gestureState.isTriggered || isDisposed) {
      return;
    }
    const elapsedMs = performance.now() - gestureState.startedAt;
    if (elapsedMs >= HOLD_RING_REVEAL_DELAY_MS && !gestureState.isHoldEngaged) {
      gestureState.isHoldEngaged = true;
      dismissNativeTooltips(gestureState.button);
      setTooltipSuppression(true);
    }
    if (elapsedMs >= HOLD_RING_REVEAL_DELAY_MS && !gestureState.ringHandle && settings.showHoldRing) {
      gestureState.ringHandle = mountHoldRing(gestureState.button);
      gestureState.ringElement = gestureState.ringHandle?.element || null;
    }
    if (gestureState.ringHandle?.arcElement) {
      const spanMs = Math.max(HOLD_RING_MIN_SPAN_MS, gestureState.holdDurationMs - HOLD_RING_PROGRESS_OFFSET_MS);
      const progress = Math.max(0, Math.min(1, (elapsedMs - HOLD_RING_PROGRESS_OFFSET_MS) / spanMs));
      const dashOffset = gestureState.ringHandle.circumference * (1 - progress);
      gestureState.ringHandle.arcElement.style.strokeDashoffset = dashOffset.toFixed(2);
    }
    gestureState.ringRafId = requestAnimationFrame(stepRingAnimation);
  };

  gestureState.ringRafId = requestAnimationFrame(stepRingAnimation);
  gestureState.timerId = setTimeout(() => completeHoldGestureTrigger(gestureState), holdDurationMs);
}

// Запускает Web Worker heartbeat (2.5с), который не тормозится Chromium в свёрнутых и фоновых окнах.
function startBackgroundWorkerHeartbeat() {
  if (backgroundWorker || isDisposed || typeof Worker !== 'function' || typeof Blob !== 'function') {
    return;
  }
  try {
    const workerBlob = new Blob(
      [`setInterval(() => postMessage(1), ${WORKER_HEARTBEAT_INTERVAL_MS});`],
      { type: 'application/javascript' }
    );
    backgroundWorkerUrl = URL.createObjectURL(workerBlob);
    backgroundWorker = new Worker(backgroundWorkerUrl);
    backgroundWorker.onmessage = () => {
      if (!isDisposed && queueItems.length > 0) {
        void schedulerTick();
      }
    };
  } catch {
    backgroundWorker = null;
  }
}

// Подписывается на Redux store, чтобы реагировать на любое обновление modelQuotaApi за ~220 мс.
function attachReduxQuotaWatcher() {
  if (unsubscribeReduxWatcher || isDisposed) {
    return;
  }
  try {
    const reduxStore = ctx.state.findReduxStore();
    if (!reduxStore || typeof reduxStore.subscribe !== 'function') {
      return;
    }
    unsubscribeReduxWatcher = reduxStore.subscribe(() => {
      if (isDisposed || queueItems.length === 0) {
        return;
      }
      const maxTimestamp = readMaxFulfilledQuotaTimestamp(reduxStore);
      if (maxTimestamp <= lastObservedQuotaTimestamp) {
        return;
      }
      lastObservedQuotaTimestamp = maxTimestamp;
      if (!reduxTickTimerId) {
        // Склеиваем серию частых обновлений Redux в один запуск планировщика через 220 мс.
        reduxTickTimerId = setTimeout(() => {
          reduxTickTimerId = 0;
          if (!isDisposed) {
            void schedulerTick();
          }
        }, REDUX_TICK_DEBOUNCE_MS);
      }
    });
  } catch {
    // Повторим попытку подключения подписки через REDUX_WATCHER_RETRY_MS после гидрации приложения.
  }
}

// Регистрируем эксклюзивные слоты мода для детектора конфликтов Antigravity Creative.
ctx.claim('composer:send-hold');
ctx.claim('composer:queue-bar');

// Блокируем нативный Tooltip Provider Antigravity только при удержании или открытом радиальном меню.
ctx.addEventListener(window, 'pointerover', (event) => {
  if (!isRadialMenuOpen && !(activeHoldGesture && activeHoldGesture.isHoldEngaged)) {
    return;
  }
  if (event.target instanceof Element && event.target.closest('[data-tooltip-id]')) {
    event.stopPropagation();
  }
}, true);

ctx.addEventListener(window, 'focusin', (event) => {
  if (!isRadialMenuOpen && !(activeHoldGesture && activeHoldGesture.isHoldEngaged)) {
    return;
  }
  if (event.target instanceof Element && event.target.closest('[data-tooltip-id]')) {
    event.stopPropagation();
  }
}, true);

// Отслеживаем начало удержания на кнопке отправки и закрытие открытых окон по клику снаружи.
ctx.addEventListener(document, 'pointerdown', (event) => {
  if (isDisposed) {
    return;
  }
  if (event.isTrusted) {
    lastUserInputAt = Date.now();
  }
  const hitSendButton = findSendButtonAtPoint(event.target, event.clientX, event.clientY);
  if (isPopoverOpen && popoverElement && !popoverElement.contains(event.target) && !hitSendButton) {
    closePopover();
  }
  if (isRadialMenuOpen && radialMenuElement && !radialMenuElement.contains(event.target) && !hitSendButton) {
    closeRadialMenu();
  }
  if (event.button !== 0 || !hitSendButton) {
    return;
  }
  startHoldGesture(hitSendButton, event);
}, true);

// Отслеживаем движение указателя: отмена удержания до срабатывания или выбор узла перетаскиванием после.
ctx.addEventListener(document, 'pointermove', (event) => {
  if (!activeHoldGesture || event.pointerId !== activeHoldGesture.pointerId) {
    return;
  }
  if (!activeHoldGesture.isTriggered) {
    const deltaX = event.clientX - activeHoldGesture.startX;
    const deltaY = event.clientY - activeHoldGesture.startY;
    if (deltaX * deltaX + deltaY * deltaY > HOLD_MOVE_CANCEL_RADIUS_PX * HOLD_MOVE_CANCEL_RADIUS_PX) {
      clearHoldGesture();
    }
    return;
  }
  if (isRadialMenuOpen && radialMenuLayout) {
    const hitNodeKey = extraSendCore.hitTestRadialPointer(event.clientX, event.clientY, radialMenuLayout);
    updateRadialHighlight(hitNodeKey);
  }
}, true);

// Завершаем жест удержания и при отпускании над узлом сразу активируем его.
ctx.addEventListener(document, 'pointerup', (event) => {
  if (!activeHoldGesture || event.pointerId !== activeHoldGesture.pointerId) {
    return;
  }
  const wasTriggered = activeHoldGesture.isTriggered;
  const draggedNodeKey = wasTriggered && isRadialMenuOpen && radialMenuLayout
    ? extraSendCore.hitTestRadialPointer(event.clientX, event.clientY, radialMenuLayout)
    : '';
  clearHoldGesture();
  if (wasTriggered) {
    suppressNextSendClickUntil = Date.now() + SUPPRESS_CLICK_AFTER_RELEASE_MS;
    if (draggedNodeKey) {
      activateRadialNode(draggedNodeKey);
    }
  }
}, true);

ctx.addEventListener(document, 'pointercancel', () => {
  clearHoldGesture();
}, true);

// Подавляем клик отправки после удержания, перехватываем нативную очередь для строгого порядка и синхронизируем панель.
ctx.addEventListener(document, 'click', (event) => {
  if (isProgrammaticSend) {
    return;
  }
  const hitSendBtn = findSendButtonAtPoint(event.target, event.clientX, event.clientY);
  if (Date.now() < suppressNextSendClickUntil && hitSendBtn) {
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }
  // Объединение с нативной очередью Antigravity: если чат занят и в Extra Send уже есть очередь,
  // новая постановка в очередь идёт ПОСЛЕ сообщений Extra Send, а не впереди них.
  if (
    hitSendBtn &&
    hitSendBtn !== quotaSendButtonElement &&
    !isRadialMenuOpen &&
    !isPopoverOpen &&
    !isBroadcastModalOpen
  ) {
    const chatId = getCurrentChatId();
    const shouldIntercept = extraSendCore.shouldInterceptComposerSubmitForUnifiedQueue({
      unifyNativeQueue: settings.unifyNativeQueue !== false,
      isChatBusy: isChatBusy(chatId),
      hasExtraSendQueue: hasPendingExtraSendItems(chatId),
      isNativeQueueEnabled: isNativeQueueEnabled(),
      isAltModified: Boolean(event.altKey),
    });
    if (shouldIntercept) {
      const composerBox = findActiveComposerBox(chatId);
      const snapshot = captureComposerSnapshot(composerBox, chatId);
      if (snapshot.hasContent) {
        event.preventDefault();
        event.stopImmediatePropagation();
        void enqueueUnifiedQueueMessage(snapshot.text, true, snapshot, { cascadeId: chatId });
        return;
      }
    }
  }
  if (event.target?.closest?.('[data-testid="conversation-row-sidebar"], [data-testid="new-conversation-button"]')) {
    closeRadialMenu(true);
    closePopover(true);
    closeBroadcastModal(true);
    ctx.setTimeout(() => {
      if (!isDisposed) {
        syncQueueBar(true);
        syncQuotaSendButton(true);
      }
    }, SIDEBAR_CLICK_SYNC_FAST_MS);
    ctx.setTimeout(() => {
      if (!isDisposed) {
        syncQueueBar(true);
        syncQuotaSendButton(true);
      }
    }, SIDEBAR_CLICK_SYNC_SLOW_MS);
  }
}, true);

// Правый клик (ПКМ) по кнопке отправки мгновенно открывает радиальное меню.
ctx.addEventListener(document, 'contextmenu', (event) => {
  if (isDisposed || !settings.rightClickOpensMenu) {
    return;
  }
  const sendButton = findSendButtonAtPoint(event.target, event.clientX, event.clientY);
  if (!sendButton) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  clearHoldGesture();
  openRadialMenu(sendButton);
}, true);

// Глобальные горячие клавиши (Escape для закрытия и пользовательская комбинация для открытия меню).
ctx.addEventListener(document, 'keydown', (event) => {
  if (isDisposed) {
    return;
  }
  if (event.isTrusted) {
    lastUserInputAt = Date.now();
    if (event.target?.closest?.('[data-testid="agent-input-box"], .surface-composer-card')) {
      lastTypingAt = Date.now();
    }
  }
  if (event.key === 'Escape') {
    if (lightboxElement) {
      event.preventDefault();
      event.stopPropagation();
      closeImageLightbox();
      return;
    }
    if (isBroadcastModalOpen) {
      event.preventDefault();
      event.stopPropagation();
      if (broadcastOpenDropdown) {
        broadcastOpenDropdown = '';
        renderBroadcastModal();
      } else {
        closeBroadcastModal();
      }
      return;
    }
    if (isRadialMenuOpen) {
      event.preventDefault();
      event.stopPropagation();
      closeRadialMenu();
      return;
    }
    if (isPopoverOpen) {
      event.preventDefault();
      event.stopPropagation();
      closePopover();
      return;
    }
  }
  if (settings.broadcastHotkey && matchesHotkey(event, settings.broadcastHotkey)) {
    const isInsideComposer = Boolean(event.target?.closest?.('[data-testid="agent-input-box"], .surface-composer-card'));
    const isInsideChatOrHome = Boolean(ctx.dom.findVisibleChatRoot() || ctx.dom.findVisibleHomeRoot());
    if (isInsideComposer || isInsideChatOrHome) {
      event.preventDefault();
      event.stopPropagation();
      if (isBroadcastModalOpen) {
        closeBroadcastModal();
      } else {
        const currentChatId = getCurrentChatId();
        const snapshot = captureComposerSnapshot(findActiveComposerBox(currentChatId), currentChatId);
        openBroadcastModal(snapshot.text, snapshot.hasContent, snapshot.hasContent ? snapshot : null);
      }
    }
    return;
  }
  if (settings.menuHotkey && matchesHotkey(event, settings.menuHotkey)) {
    const isInsideComposer = Boolean(event.target?.closest?.('[data-testid="agent-input-box"], .surface-composer-card'));
    const isInsideChatOrHome = Boolean(ctx.dom.findVisibleChatRoot() || ctx.dom.findVisibleHomeRoot());
    if (isInsideComposer || isInsideChatOrHome) {
      event.preventDefault();
      event.stopPropagation();
      if (isRadialMenuOpen) {
        closeRadialMenu();
      } else if (isPopoverOpen) {
        closePopover();
      } else {
        openRadialMenu(findPrimaryActionButton());
      }
    }
    return;
  }

  const targetElement = event.target instanceof Element ? event.target : null;
  const isInsideOwnUi = Boolean(
    targetElement?.closest?.('.ag-cr-es-queue-bar, .ag-cr-es-menu, .ag-cr-es-bc-backdrop')
  );
  const isEnterKey =
    event.key === 'Enter' &&
    !event.shiftKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.isComposing;

  if (isEnterKey && !isInsideOwnUi && !isRadialMenuOpen && !isPopoverOpen && !isBroadcastModalOpen) {
    const composerBox = findActiveComposerBox();
    const editorElement = composerBox ? findComposerEditor(composerBox) : null;
    const isInsideEditor = Boolean(editorElement && targetElement && editorElement.contains(targetElement));
    const isAutocompleteOpen = editorElement?.getAttribute?.('aria-expanded') === 'true';

    if (isInsideEditor && !isAutocompleteOpen) {
      const chatId = getCurrentChatId();
      // 1. Когда активна кнопка ⚡ (лимиты исчерпаны), обычный Enter сразу ставит сообщение в очередь лимитов.
      if (!event.altKey && isQuotaSendButtonActive()) {
        const snapshot = captureComposerSnapshot(composerBox, chatId);
        if (snapshot.hasContent) {
          event.preventDefault();
          event.stopImmediatePropagation();
          void handleQuotaNodeAction(snapshot.text, true, snapshot);
          return;
        }
      }

      // 2. Объединение с нативной очередью Antigravity: постановка в очередь при занятом чате и наличии Extra Send
      //    идёт в хвост Extra Send, чтобы порядок «Antigravity Queue -> Extra Send -> Antigravity Queue» не ломался.
      const shouldInterceptQueue = extraSendCore.shouldInterceptComposerSubmitForUnifiedQueue({
        unifyNativeQueue: settings.unifyNativeQueue !== false,
        isChatBusy: isChatBusy(chatId),
        hasExtraSendQueue: hasPendingExtraSendItems(chatId),
        isNativeQueueEnabled: isNativeQueueEnabled(),
        isAltModified: Boolean(event.altKey),
      });
      if (shouldInterceptQueue) {
        const snapshot = captureComposerSnapshot(composerBox, chatId);
        if (snapshot.hasContent) {
          event.preventDefault();
          event.stopImmediatePropagation();
          void enqueueUnifiedQueueMessage(snapshot.text, true, snapshot, { cascadeId: chatId });
        }
      }
    }
  }
}, true);

ctx.addEventListener(window, 'resize', () => {
  if (isRadialMenuOpen) {
    closeRadialMenu(true);
  }
  if (isPopoverOpen) {
    positionPopover();
  }
});

ctx.addEventListener(window, 'popstate', () => {
  if (isDisposed) {
    return;
  }
  closeRadialMenu(true);
  closePopover(true);
  closeBroadcastModal(true);
  ctx.setTimeout(() => {
    if (!isDisposed) {
      syncQueueBar(true);
      syncQuotaSendButton(true);
    }
  }, SIDEBAR_CLICK_SYNC_FAST_MS);
});

// Реакция на смену языка Antigravity без перезагрузки окна (подписка автоочищается ядром).
ctx.i18n?.onChange?.((nextLocale) => {
  if (isDisposed) {
    return;
  }
  activeLocale = nextLocale === 'en' ? 'en' : 'ru';
  if (isRadialMenuOpen && radialMenuElement && radialMenuLayout) {
    radialMenuElement.innerHTML = buildRadialMenuMarkup(radialMenuLayout);
    updateRadialHighlight(radialHoveredNode);
  }
  if (isPopoverOpen) {
    renderPopover();
  }
  if (isBroadcastModalOpen) {
    renderBroadcastModal();
  }
  syncQueueBar(true);
  syncQuotaSendButton(true);
});

// Реакция на живое изменение настроек и кнопку полной очистки очереди в Settings.
ctx.settings.onChange((nextSettings) => {
  settings = { ...nextSettings };
  if (isPopoverOpen) {
    renderPopover();
  }
  if (isBroadcastModalOpen) {
    renderBroadcastModal();
  }
  syncQueueBar(true);
  syncQuotaSendButton(true);
});

ctx.settings.onAction('clearAllQueue', () => {
  const removedCount = queueItems.length;
  queueItems = [];
  editingItemId = '';
  persistQueue();
  syncQueueBar(true);
  const toastMessage = removedCount > 0
    ? tr(`Очередь очищена (удалено: ${removedCount})`, `Queue cleared (removed: ${removedCount})`)
    : tr('Очередь уже пуста', 'Queue is already empty');
  showToast(toastMessage, 'info', 2400);
});

// Быстрая проверка смены чата и статуса лимитов (250 мс) для панели очереди и активной кнопки ⚡.
ctx.setInterval(() => {
  if (document.hidden) {
    return;
  }
  syncQuotaSendButton(false);
  if (queueItems.length === 0 && !queueBarElement) {
    return;
  }
  const currentChatId = getCurrentChatId();
  if (currentChatId !== lastObservedChatId) {
    lastObservedChatId = currentChatId;
    syncQueueBar(true);
  }
}, CHAT_WATCH_INTERVAL_MS);

// Основной секундный тик планировщика.
ctx.setInterval(() => {
  void schedulerTick();
}, SCHEDULER_TICK_INTERVAL_MS);

startBackgroundWorkerHeartbeat();
attachReduxQuotaWatcher();
ctx.setTimeout(() => {
  if (!isDisposed && !unsubscribeReduxWatcher) {
    attachReduxQuotaWatcher();
  }
}, REDUX_WATCHER_RETRY_MS);

ctx.addEventListener(document, 'visibilitychange', () => {
  if (!isDisposed && !document.hidden) {
    ctx.setTimeout(() => {
      if (!isDisposed) {
        void schedulerTick();
      }
    }, VISIBILITY_RESUME_DELAY_MS);
  }
});

ctx.addEventListener(window, 'focus', () => {
  if (!isDisposed && queueItems.length > 0) {
    ctx.setTimeout(() => {
      if (!isDisposed) {
        void schedulerTick();
      }
    }, VISIBILITY_RESUME_DELAY_MS);
  }
});

void loadPersistedQueue().then(() => {
  if (!isDisposed) {
    syncQuotaSendButton(true);
  }
  if (!isDisposed && queueItems.length > 0) {
    ctx.setTimeout(() => {
      if (!isDisposed) {
        void schedulerTick();
      }
    }, INITIAL_QUEUE_DISPATCH_DELAY_MS);
  }
});

// Полная очистка всех таймеров, воркера, подписок и DOM-элементов при выключении или перезагрузке мода.
ctx.onDispose(() => {
  isDisposed = true;
  liveMediaByItemId.clear();
  radialCapturedSnapshot = null;
  popoverCapturedSnapshot = null;
  broadcastCapturedSnapshot = null;
  clearHoldGesture();
  closeRadialMenu(true);
  closePopover(true);
  closeBroadcastModal(true);
  closeImageLightbox();
  unmountQuotaSendButton();
  setTooltipSuppression(false);
  setQuietPopoverSuppression(false);

  if (backgroundWorker) {
    try {
      backgroundWorker.terminate();
    } catch {
      // Воркер мог уже завершиться ранее.
    }
    backgroundWorker = null;
  }
  if (backgroundWorkerUrl) {
    try {
      URL.revokeObjectURL(backgroundWorkerUrl);
    } catch {
      // Игнорируем ошибку освобождения blob URL.
    }
    backgroundWorkerUrl = '';
  }
  if (unsubscribeReduxWatcher) {
    try {
      unsubscribeReduxWatcher();
    } catch {
      // Подписка Redux могла уже быть снята.
    }
    unsubscribeReduxWatcher = null;
  }
  if (reduxTickTimerId) {
    clearTimeout(reduxTickTimerId);
    reduxTickTimerId = 0;
  }
  if (saveQueueTimerId) {
    clearTimeout(saveQueueTimerId);
    saveQueueTimerId = 0;
  }
  if (toastHideTimerId) {
    clearTimeout(toastHideTimerId);
    toastHideTimerId = 0;
  }
  if (toastElement) {
    try {
      toastElement.remove();
    } catch {
      // Тост мог уже исчезнуть.
    }
    toastElement = null;
  }
  if (queueBarElement) {
    try {
      queueBarElement.remove();
    } catch {
      // Панель очереди могла уже быть удалена вместе с чатом.
    }
    queueBarElement = null;
  }
});

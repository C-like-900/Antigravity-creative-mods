// ============================================================================
// Antigravity Creative Mod: Accounts (Renderer)
// Регистрирует страницу «Accounts» в левом сайдбаре и рендерит дашборд внутри
// изолированного Shadow DOM (0 утечек стилей, 0 токенов контекста).
// Взаимодействует с Node-бэкендом через `ctx.rpc.call(...)` и с живым Redux
// Antigravity (`modelQuotaApi`) для синхронизации квот активного аккаунта.
// ============================================================================

// ============================================================================
// 1. Константы, словари локализации, иконки и стили Shadow DOM
// ============================================================================

const SIDEBAR_PAGE_ORDER = 10;
const TOAST_DURATION_MS = 4_200;
const RELOAD_RETRY_EMPTY_DELAY_MS = 400;
const RELOAD_RETRY_ERROR_DELAY_MS = 500;
const OAUTH_POLL_INTERVAL_MS = 4_000;
const OAUTH_MAX_POLL_TICKS = 30;
const COUNTDOWN_TICK_INTERVAL_MS = 30_000;
const MIN_AUTO_REFRESH_SECONDS = 10;
const DEFAULT_AUTO_REFRESH_SECONDS = 300;
const MIN_AUTO_REFRESH_GAP_MS = 9_000;
const STALE_GRACE_MS = 1_000;
const REDUX_FRESHNESS_TOLERANCE_MS = 5_000;
const REDUX_SYNC_DEBOUNCE_MS = 600;
const REDUX_ATTACH_RETRY_MS = 3_000;
const QUOTA_DOCK_SNAPSHOT_KEY = 'ag-cr-qd-full-snap-v2';
const QUOTA_DOCK_SNAPSHOT_MAX_AGE_MS = 30 * 60 * 1_000;
const RPC_REFRESH_TIMEOUT_MS = 45_000;
const RPC_SWITCH_TIMEOUT_MS = 30_000;
const OAUTH_NOT_CONFIGURED_CODE = 'OAUTH_NOT_CONFIGURED';

const QUOTA_HIGH_THRESHOLD_PCT = 60;
const QUOTA_MID_THRESHOLD_PCT = 25;
const FIVE_HOUR_CLASSIFICATION_LIMIT_MS = 6.5 * 3_600 * 1_000;
const WEEKLY_CLASSIFICATION_MIN_MS = 12 * 3_600 * 1_000;
const EPOCH_SECONDS_THRESHOLD = 1e11;
const LIGHT_LUMINANCE_THRESHOLD = 0.55;
const SECONDS_PER_DAY = 86_400;
const SECONDS_PER_HOUR = 3_600;
const SECONDS_PER_MINUTE = 60;

const DEFAULT_SIDEBAR_LABELS = {
  ru: 'Аккаунты',
  en: 'Accounts',
};

// Unicode-границы вместо `\b`, т.к. в JS `\b` работает только для ASCII и ломается на кириллице
const REDUX_FIVE_HOUR_SLOT_PATTERN =
  /(?:^|[^\p{L}\p{N}])(?:5\s*[hч]|5\s*hours?|5\s*час(?:а|ов)?|five\s*hours?|short|session|сесси[яию]|коротк\p{L}*)(?=$|[^\p{L}\p{N}])/iu;
const REDUX_WEEKLY_SLOT_PATTERN =
  /(?:^|[^\p{L}\p{N}])(?:7\s*[dд]|7\s*days?|7\s*дн(?:я|ей)|week(?:ly)?|недел\p{L}*|month(?:ly)?|месяц\p{L}*)(?=$|[^\p{L}\p{N}])/iu;

const I18N = {
  ru: {
    title: 'Аккаунты',
    online: 'Автономный режим',
    offline: 'Локальный кэш',
    launch: 'Добавить аккаунт',
    launching: 'Запуск...',
    refreshAll: 'Обновить все',
    refreshing: 'Обновление...',
    addAccount: 'Добавить (OAuth)',
    searchPlaceholder: 'Поиск по email, имени, тарифу...',
    sortCurrent: 'Текущий сначала',
    sortGemini5h: 'Gemini 5ч ↓',
    sortGeminiW: 'Gemini Неделя ↓',
    sortClaudeW: 'Claude Неделя ↓',
    sortEmail: 'Email A–Z',
    offlineBanner: 'Показаны последние сохранённые лимиты из локального кэша.',
    oauthBanner: 'Открыто окно входа Google OAuth. Завершите авторизацию в браузере — новый аккаунт появится автоматически.',
    checkNow: 'Проверить сейчас',
    dismiss: 'Скрыть',
    current: 'Текущий',
    activeAccount: 'Активный аккаунт',
    switchAccount: 'Сменить аккаунт',
    updated: 'Обновление',
    fiveHour: '5ч',
    weekly: 'Неделя',
    resetDone: 'Сброшено',
    regionRestricted: 'Регион / доступ ограничен',
    staleQuota: 'Данные могли устареть',
    modelsTitle: 'Квоты по моделям',
    showModels: 'Подробно по моделям',
    refreshOne: 'Обновить лимиты аккаунта',
    deleteAccount: 'Удалить аккаунт',
    deleteModalTitle: 'Удалить аккаунт?',
    deleteModalSub: 'Сохранённая сессия и локальный кэш этого аккаунта будут удалены с этого устройства.',
    confirmDelete: 'Удалить',
    deleting: 'Удаление...',
    deleteSuccess: (email) => `Аккаунт ${email} удалён.`,
    emptyTitle: 'Нет сохранённых аккаунтов',
    emptyDesc: 'Нажмите «Добавить (OAuth)», чтобы подключить новый Google-аккаунт через OAuth.',
    noMatches: 'По запросу ничего не найдено',
    copiedEmail: 'Email скопирован',
    modalTitle: 'Переключить аккаунт Antigravity',
    modalSub: 'Автономный модуль применит сохранённую OAuth-сессию выбранного аккаунта для Antigravity.',
    modalRestartLabel: 'Перезапустить Antigravity автоматически',
    modalRestartHint: 'Если снять галочку, аккаунт переключится в фоне и применится после вашего ручного перезапуска (текущий чат не прервётся).',
    cancel: 'Отмена',
    confirmSwitch: 'Сменить аккаунт',
    switching: 'Переключение...',
    switchSuccessApplied: (email) => `Аккаунт переключён на ${email}. Перезапустите Antigravity для применения.`,
    switchSuccessStarted: (email) => `Аккаунт переключён на ${email}.`,
    refreshSuccess: (count) => `Обновлено аккаунтов: ${count}`,
    loading: 'Загрузка аккаунтов...',
    newAccountDetected: 'Обнаружен новый аккаунт!',
    loadErrorFallback: 'Не удалось загрузить список аккаунтов. Попробуйте обновить.',
    themeBtn: 'Тема и цвета',
    themeModalTitle: 'Тема и цвета',
    themeModalSub: 'По умолчанию мод подстраивается под текущую тему Antigravity и Pixel Ember. Можно выбрать пресет или свои цвета.',
    themePresetsLabel: 'Пресеты',
    themeCustomLabel: 'Настройка цветов',
    themeReset: 'Сбросить (Авто)',
    themeDone: 'Готово',
    presetAuto: 'Авто (Antigravity)',
    presetNeutral: 'Нейтральный',
    presetLight: 'Светлый',
    presetEmber: 'Янтарь (Ember)',
    presetOcean: 'Океан',
    presetEmerald: 'Изумруд',
    presetAmethyst: 'Аметист',
    colorAccent: 'Акцент',
    colorBgPage: 'Фон страницы',
    colorBgSurface: 'Фон карточек',
    colorTextMain: 'Текст',
    colorBorder: 'Рамки',
    oauthSettingsBtn: 'Настройка Google OAuth',
    oauthStatusConfigured: 'Настроено',
    oauthStatusNotConfigured: 'Не настроено',
    oauthSourceStore: 'Локальное зашифрованное хранилище',
    oauthSourceAppData: 'Файл в AppData',
    oauthSourceEnv: 'Переменные окружения',
    oauthModalTitle: 'Настройка Google OAuth',
    oauthModalSub: 'Укажите Client ID и Client Secret один раз — они шифруются (AES-256-GCM) и хранятся строго локально на этом устройстве.',
    oauthPromptAddAccount: 'Чтобы подключить новый Google-аккаунт через OAuth, один раз укажите OAuth Client ID и Client Secret.',
    oauthPromptRefreshToken: 'Срок действия токена истёк. Чтобы автоматически обновить его через refresh_token, один раз укажите OAuth Client ID и Client Secret.',
    oauthHintText: 'Можно также положить JSON в AppData (Antigravity Creative/accounts-oauth.json) или задать переменные окружения AG_CREATIVE_OAUTH_CLIENT_ID и AG_CREATIVE_OAUTH_CLIENT_SECRET.',
    importCurrent: 'Импортировать текущий',
    importingCurrent: 'Импорт...',
    importCurrentSuccess: (email) => `Текущий аккаунт ${email} импортирован.`,
    oauthClientIdLabel: 'OAuth Client ID',
    oauthClientIdPlaceholder: 'ID клиента Google OAuth (Desktop app)',
    oauthClientSecretLabel: 'OAuth Client Secret',
    oauthClientSecretPlaceholder: 'Введите Client Secret',
    oauthClientSecretKeepPlaceholder: '•••••••••••• (оставьте пустым, чтобы сохранить текущий)',
    oauthStatusLabel: 'Статус',
    oauthSavedIdLabel: 'Текущий Client ID',
    oauthSavedSecretLabel: 'Client Secret',
    oauthSave: 'Сохранить',
    oauthSaveAndContinue: 'Сохранить и продолжить',
    oauthSaving: 'Сохранение...',
    oauthClear: 'Сбросить',
    oauthClearing: 'Сброс...',
    oauthSavedToast: 'OAuth-ключи сохранены в локальное зашифрованное хранилище.',
    oauthClearedToast: 'Локальные OAuth-ключи удалены.',
    oauthValidationClientId: 'Укажите корректный OAuth Client ID (без пробелов).',
    oauthValidationClientSecret: 'Укажите корректный OAuth Client Secret (без пробелов).',
    oauthSaveError: 'Не удалось сохранить учётные данные OAuth.',
    switchError: 'Не удалось переключить аккаунт.',
    deleteError: 'Не удалось удалить аккаунт.',
    units: { days: 'д', hours: 'ч', minutes: 'м' },
  },
  en: {
    title: 'Accounts',
    online: 'Autonomous mode (live)',
    offline: 'Local cache',
    launch: 'Add Account',
    launching: 'Launching...',
    refreshAll: 'Refresh all',
    refreshing: 'Refreshing...',
    addAccount: 'Add Account (OAuth)',
    searchPlaceholder: 'Search by email, name, plan...',
    sortCurrent: 'Current first',
    sortGemini5h: 'Gemini 5h ↓',
    sortGeminiW: 'Gemini Weekly ↓',
    sortClaudeW: 'Claude Weekly ↓',
    sortEmail: 'Email A–Z',
    offlineBanner: 'Showing cached quota snapshots from local storage.',
    oauthBanner: 'Google OAuth sign-in is open in your browser. Complete sign-in — your new account will appear automatically.',
    checkNow: 'Check now',
    dismiss: 'Dismiss',
    current: 'Current',
    activeAccount: 'Active account',
    switchAccount: 'Switch account',
    updated: 'Updated',
    fiveHour: '5h',
    weekly: 'Weekly',
    resetDone: 'Reset ready',
    regionRestricted: 'Region / access restricted',
    staleQuota: 'Quota may be stale',
    modelsTitle: 'Per-model quotas',
    showModels: 'Model breakdown',
    refreshOne: 'Refresh account quota',
    deleteAccount: 'Delete account',
    deleteModalTitle: 'Delete account?',
    deleteModalSub: 'The saved OAuth session and local cache for this account will be removed from this device.',
    confirmDelete: 'Delete',
    deleting: 'Deleting...',
    deleteSuccess: (email) => `Deleted account ${email}.`,
    emptyTitle: 'No saved accounts',
    emptyDesc: 'Click "Add Account (OAuth)" to connect a Google account via OAuth.',
    noMatches: 'No accounts match your search',
    copiedEmail: 'Email copied',
    modalTitle: 'Switch Antigravity Account',
    modalSub: 'The autonomous module will apply the saved OAuth session for this account to Antigravity.',
    modalRestartLabel: 'Restart Antigravity automatically',
    modalRestartHint: 'Leave unchecked to apply credentials without interrupting your current chat; restart Antigravity manually when ready.',
    cancel: 'Cancel',
    confirmSwitch: 'Switch account',
    switching: 'Switching...',
    switchSuccessApplied: (email) => `Switched to ${email}. Restart Antigravity to apply.`,
    switchSuccessStarted: (email) => `Switched to ${email}.`,
    refreshSuccess: (count) => `Refreshed ${count} account(s)`,
    loading: 'Loading accounts...',
    newAccountDetected: 'New account detected!',
    loadErrorFallback: 'Failed to load saved accounts. Please try refreshing.',
    themeBtn: 'Theme & Colors',
    themeModalTitle: 'Theme & Colors',
    themeModalSub: 'By default, this mod adapts live to your active Antigravity theme. Pick a preset or customize colors below.',
    themePresetsLabel: 'Presets',
    themeCustomLabel: 'Custom colors',
    themeReset: 'Reset (Auto)',
    themeDone: 'Done',
    presetAuto: 'Auto (Antigravity)',
    presetNeutral: 'Neutral Dark',
    presetLight: 'Light',
    presetEmber: 'Ember',
    presetOcean: 'Ocean',
    presetEmerald: 'Emerald',
    presetAmethyst: 'Amethyst',
    colorAccent: 'Accent',
    colorBgPage: 'Page background',
    colorBgSurface: 'Card surface',
    colorTextMain: 'Text',
    colorBorder: 'Borders',
    oauthSettingsBtn: 'Google OAuth Settings',
    oauthStatusConfigured: 'Configured',
    oauthStatusNotConfigured: 'Not configured',
    oauthSourceStore: 'Local encrypted storage',
    oauthSourceAppData: 'AppData file',
    oauthSourceEnv: 'Environment variables',
    oauthModalTitle: 'Google OAuth Setup',
    oauthModalSub: 'Enter Client ID and Client Secret once — they are encrypted (AES-256-GCM) and kept strictly local on this device.',
    oauthPromptAddAccount: 'To connect a Google account via OAuth, enter your OAuth Client ID and Client Secret once.',
    oauthPromptRefreshToken: 'The access token has expired. To renew it via refresh_token, enter your OAuth Client ID and Client Secret once.',
    oauthHintText: 'You can also place a JSON file in AppData (Antigravity Creative/accounts-oauth.json) or set AG_CREATIVE_OAUTH_CLIENT_ID and AG_CREATIVE_OAUTH_CLIENT_SECRET.',
    importCurrent: 'Import current session',
    importingCurrent: 'Importing...',
    importCurrentSuccess: (email) => `Imported active account ${email}.`,
    oauthClientIdLabel: 'OAuth Client ID',
    oauthClientIdPlaceholder: 'Google OAuth Client ID (Desktop app)',
    oauthClientSecretLabel: 'OAuth Client Secret',
    oauthClientSecretPlaceholder: 'Enter Client Secret',
    oauthClientSecretKeepPlaceholder: '•••••••••••• (leave empty to keep current)',
    oauthStatusLabel: 'Status',
    oauthSavedIdLabel: 'Current Client ID',
    oauthSavedSecretLabel: 'Client Secret',
    oauthSave: 'Save',
    oauthSaveAndContinue: 'Save & Continue',
    oauthSaving: 'Saving...',
    oauthClear: 'Reset',
    oauthClearing: 'Resetting...',
    oauthSavedToast: 'OAuth credentials saved to local encrypted storage.',
    oauthClearedToast: 'Local OAuth credentials removed.',
    oauthValidationClientId: 'Enter a valid OAuth Client ID (no spaces).',
    oauthValidationClientSecret: 'Enter a valid OAuth Client Secret (no spaces).',
    oauthSaveError: 'Failed to save OAuth credentials.',
    switchError: 'Failed to switch account.',
    deleteError: 'Failed to delete account.',
    units: { days: 'd', hours: 'h', minutes: 'm' },
  },
};

const SIDEBAR_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/>' +
  '<circle cx="9" cy="7" r="4"/>' +
  '<path d="M22 21v-2a4 4 0 0 0-3-3.87"/>' +
  '<path d="M16 3.13a4 4 0 0 1 0 7.75"/>' +
  '</svg>';

const ICONS = {
  users:
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>' +
    '<path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
  refresh:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>' +
    '<path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>',
  plus:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M12 5v14"/><path d="M5 12h14"/></svg>',
  play:
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
    '<polygon points="6 3 20 12 6 21 6 3"/></svg>',
  check:
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
    '<polyline points="20 6 9 17 4 12"/></svg>',
  info:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
  clock:
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
  search:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
  warn:
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>' +
    '<path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
  trash:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/>' +
    '<path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>' +
    '<line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>',
  palette:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/>' +
    '<circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/>' +
    '<path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>',
  rocket:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/>' +
    '<path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>' +
    '<path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/>' +
    '<path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/></svg>',
  gemini:
    '<svg width="24" height="24" viewBox="0 0 24 24" fill="none">' +
    '<rect width="24" height="24" rx="6" fill="rgba(148,163,184,0.12)"/>' +
    '<path d="M12 3.5c.6 4.7 3.8 7.9 8.5 8.5-4.7.6-7.9 3.8-8.5 8.5-.6-4.7-3.8-7.9-8.5-8.5 4.7-.6 7.9-3.8 8.5-8.5Z" fill="url(#ag-cr-acc-gGrad)"/>' +
    '<defs><linearGradient id="ag-cr-acc-gGrad" x1="4" y1="4" x2="20" y2="20" gradientUnits="userSpaceOnUse">' +
    '<stop stop-color="#4285f4"/><stop offset="0.52" stop-color="#8b5cf6"/><stop offset="1" stop-color="#ec4899"/>' +
    '</linearGradient></defs></svg>',
  claude:
    '<svg width="24" height="24" viewBox="0 0 24 24" fill="none">' +
    '<rect width="24" height="24" rx="6" fill="rgba(217,119,87,0.16)"/>' +
    '<g stroke="#d97757" stroke-width="1.9" stroke-linecap="round">' +
    '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>' +
    '<line x1="7.1" y1="7.1" x2="16.9" y2="16.9"/><line x1="16.9" y1="7.1" x2="7.1" y2="16.9"/>' +
    '</g><circle cx="12" cy="12" r="2.2" fill="#e89578"/></svg>',
};

const THEME_PRESETS = {
  auto: null,
  neutral: { bgPage: '#111214', bgSurface: '#181a1f', textMain: '#eceef2', accent: '#3b82f6', border: '#2e333d' },
  light: { bgPage: '#f6f7f9', bgSurface: '#ffffff', textMain: '#111827', accent: '#2563eb', border: '#d1d5db' },
  ember: { bgPage: '#120e0b', bgSurface: '#1a1410', textMain: '#f5efe8', accent: '#fa8616', border: '#3a2a1e' },
  ocean: { bgPage: '#0b111b', bgSurface: '#111a28', textMain: '#e8f1fb', accent: '#0ea5e9', border: '#22334c' },
  emerald: { bgPage: '#0b1411', bgSurface: '#111f1a', textMain: '#e8f5ef', accent: '#10b981', border: '#1f3a30' },
  amethyst: { bgPage: '#120e1a', bgSurface: '#1b1526', textMain: '#f1ecfa', accent: '#a855f7', border: '#342848' },
};

const CUSTOM_CSS_PROPERTIES = [
  '--bg-page',
  '--bg-surface',
  '--bg-surface-hover',
  '--bg-elevated',
  '--text-main',
  '--text-muted',
  '--text-subtle',
  '--border-subtle',
  '--border-strong',
  '--accent',
  '--track-bg',
];

// Все стили строго изолированы внутри Shadow DOM, поэтому не конфликтуют с другими модами
const SHADOW_CSS = `
/* ── Хост и наследование живых токенов темы Antigravity ── */
:host {
  display: block;
  width: 100%;
  height: 100%;
  position: relative;
  --bg-page: var(--background, #16120e);
  --bg-surface: var(--card, #201a15);
  --bg-surface-hover: var(--secondary, #2b231d);
  --bg-elevated: var(--sidebar, #241e19);
  --text-main: var(--foreground, #fff2e5);
  --text-muted: var(--muted-foreground, #a38f7d);
  --text-subtle: var(--placeholder, var(--muted-foreground, #857260));
  --border-subtle: var(--border, rgba(148, 163, 184, 0.16));
  --border-strong: var(--card-border, var(--border, rgba(148, 163, 184, 0.28)));
  --accent: var(--primary, #fa8616);
  --accent-soft: color-mix(in srgb, var(--accent) 14%, transparent);
  --accent-soft-hover: color-mix(in srgb, var(--accent) 24%, transparent);
  --accent-border: color-mix(in srgb, var(--accent) 58%, transparent);
  --accent-border-soft: color-mix(in srgb, var(--accent) 34%, transparent);
  --accent-glow: color-mix(in srgb, var(--accent) 32%, transparent);
  --ok: #22c55e;
  --ok-soft: rgba(34, 197, 94, 0.15);
  --ok-text: #4ade80;
  --warn: #f59e0b;
  --warn-soft: rgba(245, 158, 11, 0.14);
  --warn-text: #fbbf24;
  --danger: #ef4444;
  --danger-soft: rgba(239, 68, 68, 0.15);
  --danger-text: #f87171;
  --track-bg: color-mix(in srgb, var(--text-main) 12%, transparent);
  --radius-sm: 8px;
  --radius-md: 12px;
  --radius-lg: 16px;
  --font-family: inherit;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

:host([data-theme="light"]) {
  color-scheme: light;
  --ok-text: #15803d;
  --warn-text: #b45309;
  --danger-text: #b91c1c;
  --track-bg: rgba(17, 24, 39, 0.1);
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

/* ── Скролл и основной контейнер страницы ── */
.page-scroll {
  width: 100%;
  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  background: var(--bg-page);
  color: var(--text-main);
  font-family: var(--font-family);
  font-size: 14px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--text-subtle) 45%, transparent) transparent;
}

.page-scroll::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.page-scroll::-webkit-scrollbar-track {
  background: transparent;
}

.page-scroll::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--text-subtle) 45%, transparent);
  border-radius: 999px;
}

.page-scroll::-webkit-scrollbar-thumb:hover {
  background: var(--accent-border);
}

.app-shell {
  max-width: 1240px;
  margin: 0 auto;
  padding: 22px 26px 36px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

@media (max-width: 640px) {
  .app-shell {
    padding: 14px 14px 24px;
  }
}

/* ── Верхняя панель и кнопки ── */
.topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.title-group {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.title-icon {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: var(--accent-soft);
  border: 1px solid var(--accent-border-soft);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--accent);
  flex-shrink: 0;
}

.title-text h1 {
  margin: 0;
  font-size: 19px;
  font-weight: 650;
  letter-spacing: -0.015em;
  display: flex;
  align-items: center;
  gap: 8px;
}

.count-pill {
  font-size: 12px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  color: var(--text-muted);
}

.actions-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  color: var(--text-main);
  font-family: inherit;
  font-size: 13px;
  font-weight: 550;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease, transform 0.1s ease, opacity 0.14s ease;
  white-space: nowrap;
}

.btn:hover:not(:disabled) {
  background: var(--bg-surface-hover);
  border-color: var(--border-strong);
}

.btn:active:not(:disabled) {
  transform: translateY(1px);
}

.btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.btn-primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #ffffff;
}

.btn-primary:hover:not(:disabled) {
  filter: brightness(1.1);
}

.btn-soft {
  background: var(--accent-soft);
  border-color: var(--accent-border-soft);
  color: var(--accent);
}

.btn-soft:hover:not(:disabled) {
  background: var(--accent-soft-hover);
  border-color: var(--accent-border);
}

.btn-icon {
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  color: var(--text-muted);
}

.btn-icon:hover:not(:disabled) {
  color: var(--text-main);
  border-color: var(--border-strong);
  background: var(--bg-surface-hover);
}

.btn-icon.active {
  color: var(--accent);
  border-color: var(--accent-border);
  background: var(--accent-soft);
}

.btn-icon-danger:hover:not(:disabled) {
  color: var(--danger-text);
  border-color: rgba(239, 68, 68, 0.45);
  background: var(--danger-soft);
}

.btn-danger {
  background: var(--danger);
  border-color: var(--danger);
  color: #ffffff;
}

.btn-danger:hover:not(:disabled) {
  filter: brightness(1.08);
}

.btn-lang {
  padding: 6px 9px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
}

/* ── Поиск, сортировка и баннеры ── */
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.search-wrap {
  position: relative;
  flex: 1 1 220px;
  min-width: 180px;
}

.search-wrap svg {
  position: absolute;
  left: 10px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--text-subtle);
  pointer-events: none;
}

.search-input,
.sort-select {
  height: 34px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  color: var(--text-main);
  font-family: inherit;
  font-size: 13px;
  outline: none;
  transition: border-color 0.14s ease;
}

.search-input {
  width: 100%;
  padding: 0 12px 0 32px;
}

.sort-select {
  padding: 0 28px 0 10px;
  cursor: pointer;
}

.search-input:focus,
.sort-select:focus {
  border-color: var(--accent-border);
}

.banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 14px;
  border-radius: var(--radius-md);
  border: 1px solid rgba(245, 158, 11, 0.32);
  background: var(--warn-soft);
  color: var(--text-main);
  font-size: 13px;
}

.banner.info {
  border-color: var(--accent-border-soft);
  background: var(--accent-soft);
}

.banner.error {
  border-color: rgba(239, 68, 68, 0.35);
  background: var(--danger-soft);
}

.banner-text {
  display: flex;
  align-items: center;
  gap: 9px;
  flex: 1 1 260px;
}

.banner-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* ── Сетка карточек аккаунтов и блоки квот ── */
.cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 16px;
  align-items: start;
}

@media (max-width: 440px) {
  .cards-grid {
    grid-template-columns: 1fr;
  }
}

.account-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  transition: border-color 0.16s ease, box-shadow 0.16s ease;
  position: relative;
}

.account-card:hover {
  border-color: var(--border-strong);
}

.account-card.is-current {
  border-color: var(--accent-border);
  box-shadow: 0 0 0 1px var(--accent-border-soft), 0 8px 24px -12px var(--accent-glow);
}

.card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.identity {
  min-width: 0;
  flex: 1;
}

.email-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.email-btn {
  background: none;
  border: none;
  padding: 0;
  margin: 0;
  color: var(--text-main);
  font-family: inherit;
  font-size: 15px;
  font-weight: 650;
  letter-spacing: -0.01em;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
}

.email-btn:hover {
  color: var(--accent);
}

.account-name {
  font-size: 12px;
  color: var(--text-subtle);
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.badges {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.badge {
  font-size: 11px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 999px;
  letter-spacing: 0.02em;
  line-height: 1.2;
}

.badge-current {
  background: var(--ok-soft);
  color: var(--ok-text);
  border: 1px solid rgba(34, 197, 94, 0.35);
}

.badge-pro {
  background: var(--accent);
  color: #ffffff;
}

.badge-ultra {
  background: linear-gradient(135deg, var(--accent), color-mix(in srgb, var(--accent) 68%, #ffffff));
  color: #ffffff;
}

.badge-team {
  background: var(--accent-soft);
  color: var(--accent);
  border: 1px solid var(--accent-border-soft);
}

.badge-free {
  background: var(--bg-elevated);
  color: var(--text-muted);
  border: 1px solid var(--border-subtle);
}

.card-meta-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--text-subtle);
  margin-top: -6px;
}

.meta-time {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.tags-list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.tag-pill {
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  color: var(--text-muted);
}

.quota-rows {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.provider-row {
  display: grid;
  grid-template-columns: 72px 1fr 1fr;
  gap: 12px;
  align-items: center;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--text-main) 3.5%, transparent);
  border: 1px solid var(--border-subtle);
}

.provider-brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  text-align: center;
}

.provider-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-main);
}

.quota-bucket {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.bucket-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
}

.bucket-label {
  font-size: 12px;
  color: var(--text-muted);
}

.bucket-pct {
  font-size: 14px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.pct-high {
  color: var(--ok-text);
}

.pct-mid {
  color: var(--warn-text);
}

.pct-low {
  color: var(--danger-text);
}

.pct-none {
  color: var(--text-subtle);
}

.bar-track {
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: var(--track-bg);
  overflow: hidden;
}

.bar-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.35s ease;
}

.bar-fill.high {
  background: linear-gradient(90deg, #16a34a, #22c55e);
}

.bar-fill.mid {
  background: linear-gradient(90deg, #d97706, #f59e0b);
}

.bar-fill.low {
  background: linear-gradient(90deg, #dc2626, #ef4444);
}

.bucket-reset {
  font-size: 11px;
  color: var(--text-subtle);
  font-variant-numeric: tabular-nums;
  min-height: 15px;
}

.bucket-reset.expired {
  color: var(--ok-text);
}

.chips-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.warn-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 550;
  padding: 4px 9px;
  border-radius: 999px;
  background: var(--warn-soft);
  border: 1px solid rgba(245, 158, 11, 0.32);
  color: var(--warn-text);
}

.credit-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 550;
  padding: 4px 9px;
  border-radius: 999px;
  background: var(--accent-soft);
  border: 1px solid var(--accent-border-soft);
  color: var(--text-main);
}

.models-panel {
  border-top: 1px solid var(--border-subtle);
  padding-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.models-title {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  margin-bottom: 2px;
}

.model-item {
  display: grid;
  grid-template-columns: 1fr 66px 40px;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.model-label {
  color: var(--text-main);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.model-pct {
  text-align: right;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 2px;
}

.footer-left {
  display: flex;
  align-items: center;
  gap: 6px;
}

.switch-btn {
  padding: 7px 12px;
  font-size: 12.5px;
}

.active-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 11px;
  border-radius: var(--radius-sm);
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ok-text);
  background: var(--ok-soft);
  border: 1px solid rgba(34, 197, 94, 0.28);
}

/* ── Пустое состояние и футер ── */
.empty-state {
  background: var(--bg-surface);
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-lg);
  padding: 40px 20px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.empty-state h3 {
  margin: 0;
  font-size: 16px;
}

.empty-state p {
  margin: 0;
  max-width: 440px;
  color: var(--text-muted);
  font-size: 13px;
}

/* ── Модальные окна и палитра темы ── */
.modal-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.62);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  z-index: 100;
}

.modal-card {
  width: 100%;
  max-width: 440px;
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-lg);
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
}

.modal-card h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
}

.modal-sub {
  margin: 0;
  color: var(--text-muted);
  font-size: 13px;
}

.modal-target {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.modal-target strong {
  font-size: 14px;
}

.modal-target span {
  font-size: 12px;
  color: var(--text-muted);
}

.checkbox-row {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  cursor: pointer;
  font-size: 13px;
  color: var(--text-main);
}

.checkbox-row input {
  margin-top: 2px;
  width: 15px;
  height: 15px;
  accent-color: var(--accent);
}

.checkbox-hint {
  display: block;
  font-size: 12px;
  color: var(--text-subtle);
  margin-top: 2px;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
}

.modal-actions-split {
  justify-content: space-between;
  align-items: center;
}

.theme-modal-card {
  max-width: 500px;
}

.theme-section-label {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-subtle);
  margin-top: 2px;
}

.preset-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(138px, 1fr));
  gap: 8px;
}

.preset-chip {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-elevated);
  color: var(--text-main);
  font-size: 12.5px;
  font-weight: 550;
  font-family: inherit;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.14s ease, background 0.14s ease, box-shadow 0.14s ease;
}

.preset-chip:hover {
  border-color: var(--border-strong);
  background: var(--bg-surface-hover);
}

.preset-chip.active {
  border-color: var(--accent-border);
  background: var(--accent-soft);
  box-shadow: 0 0 0 1px var(--accent-border-soft);
}

.preset-swatches {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
}

.preset-dot {
  width: 12px;
  height: 12px;
  border-radius: 999px;
  border: 1px solid rgba(128, 128, 128, 0.35);
}

.preset-dot + .preset-dot {
  margin-left: -4px;
}

.color-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

@media (max-width: 480px) {
  .color-grid {
    grid-template-columns: 1fr;
  }
}

.color-field {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-elevated);
  font-size: 12.5px;
  color: var(--text-main);
}

.color-input-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.color-hex {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-muted);
  text-transform: uppercase;
}

.color-picker {
  width: 26px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--border-strong);
  border-radius: 5px;
  background: transparent;
  cursor: pointer;
}

.color-picker::-webkit-color-swatch-wrapper {
  padding: 1px;
}

.color-picker::-webkit-color-swatch {
  border: none;
  border-radius: 3px;
}

/* ── Модалка настройки Google OAuth ── */
.oauth-modal-card {
  max-width: 490px;
}

.oauth-status-box {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12.5px;
}

.oauth-status-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.oauth-status-label {
  color: var(--text-muted);
}

.oauth-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
}

.oauth-status-pill.is-ok {
  background: var(--green-soft);
  color: var(--green);
  border: 1px solid rgba(34, 197, 94, 0.35);
}

.oauth-status-pill.is-warn {
  background: rgba(245, 158, 11, 0.14);
  color: var(--amber);
  border: 1px solid rgba(245, 158, 11, 0.35);
}

.oauth-status-mono {
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--text-main);
}

.oauth-notice {
  padding: 9px 11px;
  border-radius: var(--radius-sm);
  background: var(--accent-soft);
  border: 1px solid var(--accent-border-soft);
  color: var(--text-main);
  font-size: 12.5px;
  line-height: 1.45;
}

.oauth-form-error {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--red-soft);
  border: 1px solid rgba(239, 68, 68, 0.35);
  color: var(--text-main);
  font-size: 12px;
}

.oauth-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.oauth-field-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-main);
}

.oauth-text-input {
  width: 100%;
  padding: 8px 11px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong);
  background: var(--bg-elevated);
  color: var(--text-main);
  font-family: var(--font-mono);
  font-size: 12px;
  outline: none;
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}

.oauth-text-input:focus {
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.oauth-hint {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--text-subtle);
}

.oauth-actions-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.empty-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 10px;
}

/* ── Уведомление (тост) и анимация вращения ── */
.toast {
  position: absolute;
  right: 18px;
  bottom: 18px;
  max-width: 360px;
  padding: 10px 14px;
  border-radius: var(--radius-md);
  background: var(--bg-elevated);
  border: 1px solid var(--border-strong);
  color: var(--text-main);
  font-size: 13px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
  z-index: 120;
  display: flex;
  align-items: center;
  gap: 8px;
}

.toast.ok {
  border-color: rgba(34, 197, 94, 0.45);
}

.toast.err {
  border-color: rgba(239, 68, 68, 0.45);
}

.inline-icon {
  display: inline-flex;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.spin {
  animation: spin 0.9s linear infinite;
}
`;

// ============================================================================
// 2. Состояние модуля и ссылки на активную страницу
// ============================================================================

const escapeHtml = ctx.dom.escapeHtml;
const initialSettings = ctx.settings.all();

/**
 * Приводит режим языка настройки к одному из допустимых значений (`auto`, `ru`, `en`).
 */
function normalizeLangMode(rawLang) {
  if (rawLang === 'ru' || rawLang === 'en' || rawLang === 'auto') {
    return rawLang;
  }
  return 'auto';
}

/**
 * Считывает текущий язык интерфейса Antigravity через единый SDK ядра `ctx.i18n`.
 */
function readHostLocale() {
  const detectedLocale = ctx.i18n?.getLocale?.() || ctx.state?.getLocale?.();
  return detectedLocale === 'en' ? 'en' : 'ru';
}

// Состояние сохраняется между закрытием и повторным открытием вкладки Accounts
const uiState = {
  langMode: normalizeLangMode(initialSettings.lang),
  hostLocale: readHostLocale(),
  customSidebarLabel: typeof initialSettings.sidebarLabel === 'string' ? initialSettings.sidebarLabel.trim() : '',
  isLoading: true,
  dashboard: null,
  searchQuery: '',
  sortBy: initialSettings.defaultSort || 'current',
  expandedModels: new Set(),
  isAutoRefreshEnabled: initialSettings.autoRefresh !== false,
  autoRefreshSeconds: Math.max(
    MIN_AUTO_REFRESH_SECONDS,
    Number(initialSettings.autoRefreshSeconds ?? DEFAULT_AUTO_REFRESH_SECONDS)
  ),
  isRefreshingAll: false,
  isSilentRefreshInFlight: false,
  isLaunchingOAuth: false,
  isImportingCurrent: false,
  refreshingAccountIds: new Set(),
  isSwitchingAccount: false,
  switchingAccountId: null,
  isDeletingAccount: false,
  isOAuthWatchActive: false,
  oauthBaselineCount: 0,
  oauthWatchTimer: null,
  switchModalAccount: null,
  deleteModalAccount: null,
  isThemeModalOpen: false,
  isOAuthModalOpen: false,
  oauthModalReason: 'settings',
  oauthPendingAction: null,
  oauthConfig: null,
  oauthDraftClientId: '',
  oauthDraftClientSecret: '',
  oauthModalError: null,
  isSavingOAuthConfig: false,
  isClearingOAuthConfig: false,
  themePreset: initialSettings.themePreset || 'auto',
  themeCustom: { ...THEME_PRESETS.neutral },
  shouldAutoRestartOnSwitch: Boolean(initialSettings.restartAfterSwitch),
  isModalRestartChecked: true,
  errorBanner: null,
  toast: null,
  toastTimer: null,
  lastAutoRefreshAtMs: 0,
};

let activeShadowRoot = null;
let activeHostElement = null;
let activeRootElement = null;
let activeTickTimer = null;
let activeAutoRefreshTimer = null;
let backgroundReduxUnsubscribe = null;
let backgroundReduxStore = null;
let backgroundReduxDebounceTimer = null;
let backgroundReduxAttachTimer = null;
let lastReduxQuotaSignature = '';
let lastSyncedReduxSignature = '';

// ============================================================================
// 3. Чистые вспомогательные функции (форматирование, цвета, сортировка, парсинг)
// ============================================================================

/**
 * Возвращает эффективный язык интерфейса (`ru` или `en`) с учётом режима `auto`.
 */
function getActiveLocale() {
  if (uiState.langMode === 'ru' || uiState.langMode === 'en') {
    return uiState.langMode;
  }
  return uiState.hostLocale === 'en' ? 'en' : 'ru';
}

/**
 * Вычисляет подпись кнопки в сайдбаре: пользовательское название сохраняется,
 * а пустое значение или стандартные `Accounts` / `Аккаунты` переводятся под активный язык.
 */
function resolveSidebarLabel(rawCustomLabel, activeLocale) {
  const trimmed = String(rawCustomLabel || '').trim();
  if (!trimmed || trimmed === DEFAULT_SIDEBAR_LABELS.en || trimmed === DEFAULT_SIDEBAR_LABELS.ru) {
    return DEFAULT_SIDEBAR_LABELS[activeLocale === 'en' ? 'en' : 'ru'];
  }
  return trimmed;
}

/**
 * Возвращает словарь строк для текущего активного языка интерфейса.
 */
function getDictionary() {
  return I18N[getActiveLocale()] || I18N.ru;
}

/**
 * Определяет, является ли HEX-цвет светлым (для выбора светлой/тёмной цветовой схемы).
 */
function isLightHexColor(hexColor) {
  const match = /^#([0-9a-f]{6})$/i.exec(String(hexColor || '').trim());
  if (!match) {
    return false;
  }

  const numericColor = parseInt(match[1], 16);
  const red = (numericColor >> 16) & 255;
  const green = (numericColor >> 8) & 255;
  const blue = numericColor & 255;
  const luminance = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;
  return luminance > LIGHT_LUMINANCE_THRESHOLD;
}

/**
 * Определяет цветовой уровень квоты (`high`, `mid`, `low`, `none`) по оставшемуся проценту.
 */
function getQuotaLevel(percentage) {
  if (percentage === null || percentage === undefined || Number.isNaN(percentage)) {
    return 'none';
  }
  if (percentage >= QUOTA_HIGH_THRESHOLD_PCT) {
    return 'high';
  }
  if (percentage >= QUOTA_MID_THRESHOLD_PCT) {
    return 'mid';
  }
  return 'low';
}

/**
 * Форматирует обратный отсчёт до сброса квоты в компактный вид (`2д 4ч 10м`, `3ч 20м`, `5м`).
 */
function formatCountdown(resetAtMs, nowMs) {
  if (!resetAtMs) {
    return '';
  }

  const dictionary = getDictionary();
  const diffSeconds = Math.floor((resetAtMs - nowMs) / 1_000);
  if (diffSeconds <= 0) {
    return dictionary.resetDone;
  }

  const days = Math.floor(diffSeconds / SECONDS_PER_DAY);
  const hours = Math.floor((diffSeconds % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
  const minutes = Math.floor((diffSeconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  const units = dictionary.units;

  if (days > 0) {
    return `${days}${units.days} ${hours}${units.hours} ${minutes}${units.minutes}`;
  }
  if (hours > 0) {
    return `${hours}${units.hours} ${minutes}${units.minutes}`;
  }
  return `${Math.max(1, minutes)}${units.minutes}`;
}

/**
 * Форматирует время последнего обновления аккаунта; при интервале автообновления < 60 сек
 * дополнительно отображает секунды.
 */
function formatDateTime(timestampMs) {
  if (!timestampMs) {
    return '—';
  }

  try {
    const locale = getActiveLocale() === 'ru' ? 'ru-RU' : 'en-US';
    const shouldShowSeconds = Boolean(uiState.isAutoRefreshEnabled && uiState.autoRefreshSeconds < 60);
    return new Intl.DateTimeFormat(locale, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      ...(shouldShowSeconds ? { second: '2-digit' } : {}),
    }).format(new Date(timestampMs));
  } catch {
    // На старых или нестандартных локалях откатываемся к встроенному формату браузера
    return new Date(timestampMs).toLocaleString();
  }
}

/**
 * Возвращает CSS-класс бейджа тарифа (`ULTRA`, `PRO`, `TEAM`, `FREE`).
 */
function getPlanBadgeClass(planName) {
  const upperPlan = String(planName || '').toUpperCase();
  if (upperPlan === 'ULTRA') return 'badge-ultra';
  if (upperPlan === 'PRO') return 'badge-pro';
  if (upperPlan === 'TEAM' || upperPlan === 'ENTERPRISE') return 'badge-team';
  return 'badge-free';
}

/**
 * Возвращает активную палитру цветов для ручных пресетов и пикеров темы.
 */
function getActiveCustomColors() {
  const presetColors = THEME_PRESETS[uiState.themePreset];
  if (uiState.themePreset !== 'auto' && uiState.themePreset !== 'custom' && presetColors) {
    return { ...presetColors };
  }
  return { ...THEME_PRESETS.neutral, ...uiState.themeCustom };
}

/**
 * Фильтрует список аккаунтов по поисковой строке и сортирует согласно выбранному критерию.
 */
function getFilteredSortedAccounts() {
  const allAccounts = Array.isArray(uiState.dashboard?.accounts) ? [...uiState.dashboard.accounts] : [];
  const query = uiState.searchQuery.trim().toLowerCase();

  const filteredAccounts = query
    ? allAccounts.filter((account) => {
        const searchableText = `${account.email} ${account.name || ''} ${account.plan || ''} ${(account.tags || []).join(' ')}`;
        return searchableText.toLowerCase().includes(query);
      })
    : allAccounts;

  const getWindowPercentage = (windowData) => {
    if (windowData && typeof windowData.percentage === 'number') {
      return windowData.percentage;
    }
    return -1;
  };

  filteredAccounts.sort((firstAccount, secondAccount) => {
    if (uiState.sortBy === 'gemini5h') {
      return getWindowPercentage(secondAccount.windows?.gemini?.fiveHour) - getWindowPercentage(firstAccount.windows?.gemini?.fiveHour);
    }
    if (uiState.sortBy === 'geminiW') {
      return getWindowPercentage(secondAccount.windows?.gemini?.weekly) - getWindowPercentage(firstAccount.windows?.gemini?.weekly);
    }
    if (uiState.sortBy === 'claudeW') {
      return getWindowPercentage(secondAccount.windows?.claude?.weekly) - getWindowPercentage(firstAccount.windows?.claude?.weekly);
    }
    if (uiState.sortBy === 'email') {
      return firstAccount.email.localeCompare(secondAccount.email);
    }
    if (firstAccount.isCurrent !== secondAccount.isCurrent) {
      return firstAccount.isCurrent ? -1 : 1;
    }
    return 0;
  });

  return filteredAccounts;
}

/**
 * Проверяет, не взаимодействует ли пользователь сейчас с модалкой или полем поиска,
 * чтобы фоновые обновления не сбрасывали ввод и фокус.
 */
function isUserInteractingWithOverlayOrSearch() {
  if (
    uiState.switchModalAccount ||
    uiState.deleteModalAccount ||
    uiState.isThemeModalOpen ||
    uiState.isOAuthModalOpen
  ) {
    return true;
  }
  return activeShadowRoot?.activeElement?.id === 'accounts-search';
}

/**
 * Преобразует различные форматы timestamp из Redux (`BigInt`, protobuf `{ seconds }`, ISO, число) в epoch ms.
 */
function parseReduxTimestampMs(rawValue) {
  if (rawValue === null || rawValue === undefined) {
    return null;
  }

  if (typeof rawValue === 'bigint') {
    const numeric = Number(rawValue);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      return null;
    }
    return numeric < EPOCH_SECONDS_THRESHOLD ? Math.round(numeric * 1_000) : Math.round(numeric);
  }

  if (typeof rawValue === 'number') {
    if (!Number.isFinite(rawValue) || rawValue <= 0) {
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
      return parseReduxTimestampMs(Number(trimmed));
    }
    const parsedMs = Date.parse(trimmed);
    return Number.isFinite(parsedMs) && parsedMs > 0 ? parsedMs : null;
  }

  if (typeof rawValue === 'object' && rawValue.seconds !== null && rawValue.seconds !== undefined) {
    const seconds = Number(rawValue.seconds);
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1_000) : null;
  }

  return null;
}

/**
 * Извлекает оставшийся процент (0–100) из бакета Redux `modelQuotaApi`,
 * поддерживая protobuf `oneof` (`remaining.case`) и плоские числовые поля.
 */
function readReduxBucketPercentage(bucket) {
  if (!bucket || typeof bucket !== 'object') {
    return null;
  }

  const clampPct = (rawPct) => Math.max(0, Math.min(100, Math.round(rawPct)));
  const parseNumeric = (rawValue) => {
    if (typeof rawValue === 'number') {
      return rawValue;
    }
    if (typeof rawValue === 'string') {
      const normalized = rawValue.trim().replace(',', '.').replace(/%$/, '');
      if (normalized) {
        return Number(normalized);
      }
    }
    return Number.NaN;
  };

  if (bucket.remaining && typeof bucket.remaining === 'object') {
    const remainingCase = String(bucket.remaining.case || '');
    const rawRemainingValue = bucket.remaining.value;
    const isExplicitPercent = typeof rawRemainingValue === 'string' && rawRemainingValue.includes('%');
    const remainingValue = parseNumeric(rawRemainingValue);
    if (Number.isFinite(remainingValue)) {
      if (isExplicitPercent || /percent|pct/i.test(remainingCase)) return clampPct(remainingValue);
      if (/fraction/i.test(remainingCase)) return clampPct(remainingValue * 100);
      if (remainingValue >= 0 && remainingValue <= 1) return clampPct(remainingValue * 100);
      if (remainingValue > 1 && remainingValue <= 100) return clampPct(remainingValue);
    }
  }

  const remainingFraction = parseNumeric(bucket.remainingFraction);
  if (Number.isFinite(remainingFraction)) {
    return clampPct(remainingFraction * 100);
  }
  const remainingPercentage = parseNumeric(bucket.remainingPercentage);
  if (Number.isFinite(remainingPercentage)) {
    return clampPct(remainingPercentage);
  }
  const remainingPct = parseNumeric(bucket.remainingPct);
  if (Number.isFinite(remainingPct)) {
    return clampPct(remainingPct);
  }
  const usedFraction = parseNumeric(bucket.usedFraction);
  if (Number.isFinite(usedFraction)) {
    return clampPct((1 - usedFraction) * 100);
  }

  return null;
}

// ============================================================================
// 4. Взаимодействие с Antigravity: тема, Redux modelQuotaApi, RPC и таймеры
// ============================================================================

/**
 * Применяет выбранную тему к хосту Shadow DOM: в режиме `auto` сбрасывает инлайновые
 * переопределения, чтобы переменные наследовались напрямую от Antigravity / Pixel Ember.
 */
function applyThemePreferences() {
  if (!activeHostElement) {
    return;
  }

  if (uiState.themePreset === 'auto') {
    for (const cssProperty of CUSTOM_CSS_PROPERTIES) {
      activeHostElement.style.removeProperty(cssProperty);
    }
    activeHostElement.setAttribute('data-theme', ctx.state.getColorScheme());
    return;
  }

  const palette = getActiveCustomColors();
  const isLightTheme = isLightHexColor(palette.bgPage);
  const mixTarget = isLightTheme ? '#000000' : '#ffffff';

  activeHostElement.setAttribute('data-theme', isLightTheme ? 'light' : 'dark');
  activeHostElement.style.setProperty('--bg-page', palette.bgPage);
  activeHostElement.style.setProperty('--bg-surface', palette.bgSurface);
  activeHostElement.style.setProperty('--bg-surface-hover', `color-mix(in srgb, ${palette.bgSurface} 88%, ${mixTarget})`);
  activeHostElement.style.setProperty('--bg-elevated', `color-mix(in srgb, ${palette.bgSurface} 92%, ${mixTarget})`);
  activeHostElement.style.setProperty('--text-main', palette.textMain);
  activeHostElement.style.setProperty('--text-muted', `color-mix(in srgb, ${palette.textMain} 66%, transparent)`);
  activeHostElement.style.setProperty('--text-subtle', `color-mix(in srgb, ${palette.textMain} 46%, transparent)`);
  activeHostElement.style.setProperty('--border-subtle', `color-mix(in srgb, ${palette.border} 65%, transparent)`);
  activeHostElement.style.setProperty('--border-strong', palette.border);
  activeHostElement.style.setProperty('--accent', palette.accent);
  activeHostElement.style.setProperty('--track-bg', `color-mix(in srgb, ${palette.textMain} 14%, transparent)`);
}

/**
 * Показывает временное уведомление (тост) в правом нижнем углу вкладки.
 */
function showToast(message, kind = 'ok') {
  uiState.toast = { message, kind };
  if (uiState.toastTimer) {
    clearTimeout(uiState.toastTimer);
  }
  uiState.toastTimer = setTimeout(() => {
    uiState.toast = null;
    renderDashboard();
  }, TOAST_DURATION_MS);
  renderDashboard();
}

/**
 * Останавливает фоновый опрос после запуска OAuth.
 */
function stopOAuthWatch() {
  uiState.isOAuthWatchActive = false;
  if (uiState.oauthWatchTimer) {
    clearInterval(uiState.oauthWatchTimer);
    uiState.oauthWatchTimer = null;
  }
}

/**
 * Останавливает периодический таймер тихого автообновления квот.
 */
function stopAutoRefreshTimer() {
  if (activeAutoRefreshTimer) {
    clearInterval(activeAutoRefreshTimer);
    activeAutoRefreshTimer = null;
  }
}

/**
 * Запускает или перезапускает таймер автообновления квот согласно текущей настройке интервала.
 */
function syncAutoRefreshTimer() {
  stopAutoRefreshTimer();
  if (!activeRootElement || !uiState.isAutoRefreshEnabled) {
    return;
  }

  const intervalSeconds = Math.max(MIN_AUTO_REFRESH_SECONDS, Number(uiState.autoRefreshSeconds || DEFAULT_AUTO_REFRESH_SECONDS));
  activeAutoRefreshTimer = setInterval(() => {
    if (document.hidden || !activeRootElement) {
      return;
    }
    maybeAutoRefreshQuotas();
  }, intervalSeconds * 1_000);
}

/**
 * Сохраняет настройки темы и языка в файл через RPC (best-effort).
 */
async function persistUiPreferences() {
  try {
    await ctx.rpc.call('savePreferences', {
      preset: uiState.themePreset,
      lang: uiState.langMode,
      custom: { ...uiState.themeCustom },
    });
  } catch {
    // Потеря некритичной записи настроек UI не должна показывать ошибку пользователю
  }
}

/**
 * Разлепляет стыки латиницы, кириллицы, цифр и camelCase перед сопоставлением текстовых меток.
 */
function normalizeDescriptorForMatching(rawText) {
  return String(rawText || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([а-яё])([А-ЯЁ])/g, '$1 $2')
    .replace(/([A-Za-z])([А-Яа-яЁё])/g, '$1 $2')
    .replace(/([А-Яа-яЁё])([A-Za-z])/g, '$1 $2')
    .replace(/([A-Za-zА-Яа-яЁё])(\d)/g, '$1 $2')
    .replace(/(\d)([A-Za-zА-Яа-яЁё])/g, '$1 $2')
    .replace(/[_:/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Определяет семейство группы Redux (`gemini` или `claude`) по её названию.
 */
function resolveReduxGroupFamily(groupName) {
  if (/gemini/i.test(groupName) && !/argon/i.test(groupName)) {
    return 'gemini';
  }
  if (/claude|gpt|openai|anthropic|3p/i.test(groupName)) {
    return 'claude';
  }
  return null;
}

/**
 * Классифицирует бакет Redux в слот `fiveHour` или `weekly` по EN/RU-описанию или времени до сброса.
 */
function resolveReduxBucketSlot(bucket, resetAtMs, nowMs) {
  const rawDescriptor = [
    bucket.window,
    bucket.refreshWindowLabel,
    bucket.bucketId,
    bucket.id,
    bucket.displayName,
    bucket.name,
  ]
    .filter(Boolean)
    .join(' ');
  const descriptor = normalizeDescriptorForMatching(rawDescriptor);

  if (REDUX_FIVE_HOUR_SLOT_PATTERN.test(descriptor)) {
    return 'fiveHour';
  }
  if (REDUX_WEEKLY_SLOT_PATTERN.test(descriptor)) {
    return 'weekly';
  }
  if (resetAtMs && resetAtMs > nowMs) {
    const remainingMs = resetAtMs - nowMs;
    if (remainingMs <= FIVE_HOUR_CLASSIFICATION_LIMIT_MS) {
      return 'fiveHour';
    }
    if (remainingMs >= WEEKLY_CLASSIFICATION_MIN_MS) {
      return 'weekly';
    }
  }
  return '';
}

/**
 * Формирует детерминированную сигнатуру снимка квот для дедупликации перерисовок и RPC-синхронизации.
 */
function buildQuotaSignature(email, windows) {
  return [
    email,
    windows.gemini.fiveHour?.percentage ?? '-',
    windows.gemini.fiveHour?.resetAtMs ?? '-',
    windows.gemini.weekly?.percentage ?? '-',
    windows.gemini.weekly?.resetAtMs ?? '-',
    windows.claude.fiveHour?.percentage ?? '-',
    windows.claude.fiveHour?.resetAtMs ?? '-',
    windows.claude.weekly?.percentage ?? '-',
    windows.claude.weekly?.resetAtMs ?? '-',
  ].join('|');
}

/**
 * Читает резервный непросроченный снимок из localStorage Quota Dock для того же email,
 * если RTK Query `modelQuotaApi` в Redux ещё не успел гидратироваться после старта окна.
 */
function readQuotaDockCachedSnapshot(activeEmail, nowMs) {
  if (!activeEmail || typeof localStorage === 'undefined') {
    return null;
  }

  try {
    const rawJson = localStorage.getItem(QUOTA_DOCK_SNAPSHOT_KEY);
    if (!rawJson) {
      return null;
    }
    const parsed = JSON.parse(rawJson);
    if (!parsed || String(parsed.accountKey || '').trim().toLowerCase() !== activeEmail) {
      return null;
    }
    if (!parsed.savedAt || nowMs - parsed.savedAt > QUOTA_DOCK_SNAPSHOT_MAX_AGE_MS) {
      return null;
    }
    if (!Array.isArray(parsed.groups) || parsed.groups.length === 0) {
      return null;
    }

    const observedAtMs = Number(parsed.updatedAt || parsed.savedAt || nowMs);
    const windows = {
      gemini: { fiveHour: null, weekly: null },
      claude: { fiveHour: null, weekly: null },
    };
    let hasAnyBucket = false;

    const toCachedWindow = (rawBucket) => {
      if (!rawBucket || typeof rawBucket.remainingPct !== 'number' || !Number.isFinite(rawBucket.remainingPct)) {
        return null;
      }
      const resetAtMs = rawBucket.resetSeconds > 0 ? Math.round(rawBucket.resetSeconds * 1_000) : null;
      if (resetAtMs && resetAtMs <= nowMs) {
        return null;
      }
      return {
        percentage: Math.max(0, Math.min(100, Math.round(rawBucket.remainingPct))),
        resetAtMs,
        observedAtMs,
        source: 'redux',
        expired: false,
      };
    };

    for (const group of parsed.groups) {
      const family = resolveReduxGroupFamily(String(group?.groupName || ''));
      if (!family) {
        continue;
      }
      const fiveHourWindow = toCachedWindow(group.b5h);
      const weeklyWindow = toCachedWindow(group.bWeek);
      if (fiveHourWindow) {
        windows[family].fiveHour = fiveHourWindow;
        hasAnyBucket = true;
      }
      if (weeklyWindow) {
        windows[family].weekly = weeklyWindow;
        hasAnyBucket = true;
      }
    }

    if (!hasAnyBucket) {
      return null;
    }

    return {
      email: activeEmail,
      windows,
      observedAtMs,
      signature: buildQuotaSignature(activeEmail, windows),
      isFromLocalCache: true,
    };
  } catch {
    // Повреждённый или недоступный localStorage безопасно игнорируем
    return null;
  }
}

/**
 * Извлекает самый свежий снимок 5ч/7д квот активного аккаунта из RTK Query кэша
 * Antigravity (`reduxState.modelQuotaApi.queries`) с резервным чтением кэша Quota Dock.
 */
function readLiveReduxAccountQuota() {
  try {
    const reduxState = ctx.state.getReduxState();
    if (!reduxState) {
      return null;
    }

    const userStatus = reduxState.userStatus?.userStatus || reduxState.userStatus || null;
    const activeEmail = String(
      userStatus?.email || userStatus?.userEmail || userStatus?.accountEmail || ''
    ).trim().toLowerCase();
    const nowMs = Date.now();

    const quotaQueries = reduxState.modelQuotaApi?.queries;
    let latestGroups = null;
    let latestFulfilledMs = -1;
    if (quotaQueries && typeof quotaQueries === 'object') {
      for (const [queryKey, queryEntry] of Object.entries(quotaQueries)) {
        if (!queryEntry || typeof queryEntry !== 'object') {
          continue;
        }
        const isQuotaEndpoint = queryEntry.endpointName
          ? queryEntry.endpointName === 'getModelQuota'
          : queryKey === 'all' || queryKey.startsWith('getModelQuota(');
        if (!isQuotaEndpoint || queryEntry.status === 'rejected' || queryEntry.status === 'uninitialized') {
          continue;
        }
        const candidateGroups = queryEntry.data?.response?.groups || queryEntry.data?.groups;
        if (!Array.isArray(candidateGroups) || candidateGroups.length === 0) {
          continue;
        }
        const fulfilledMs = Number(queryEntry.fulfilledTimeStamp || 0);
        if (fulfilledMs > latestFulfilledMs) {
          latestGroups = candidateGroups;
          latestFulfilledMs = fulfilledMs;
        }
      }
    }

    if (!latestGroups) {
      return readQuotaDockCachedSnapshot(activeEmail, nowMs);
    }

    const observedAtMs = latestFulfilledMs > 0 ? latestFulfilledMs : nowMs;
    const windows = {
      gemini: { fiveHour: null, weekly: null },
      claude: { fiveHour: null, weekly: null },
    };
    let hasAnyBucket = false;

    for (const group of latestGroups) {
      const family = resolveReduxGroupFamily(String(group?.displayName || group?.name || ''));
      if (!family) {
        continue;
      }
      const rawBuckets = Array.isArray(group.buckets) ? group.buckets : [];
      for (const bucket of rawBuckets) {
        if (!bucket || bucket.disabled) {
          continue;
        }
        const percentage = readReduxBucketPercentage(bucket);
        if (percentage === null) {
          continue;
        }
        const rawResetTime = bucket.resetTime !== undefined ? bucket.resetTime : bucket.resetSeconds;
        const resetAtMs = parseReduxTimestampMs(rawResetTime);
        const slot = resolveReduxBucketSlot(bucket, resetAtMs, nowMs);
        if (!slot) {
          continue;
        }
        windows[family][slot] = {
          percentage,
          resetAtMs: resetAtMs || null,
          observedAtMs,
          source: 'redux',
          expired: Boolean(resetAtMs && resetAtMs <= nowMs),
        };
        hasAnyBucket = true;
      }
    }

    if (!hasAnyBucket) {
      return readQuotaDockCachedSnapshot(activeEmail, nowMs);
    }

    return {
      email: activeEmail,
      windows,
      observedAtMs,
      signature: buildQuotaSignature(activeEmail, windows),
      isFromLocalCache: false,
    };
  } catch {
    // Структура Redux Antigravity может временно отсутствовать при переходе между экранами
    return null;
  }
}

/**
 * Отправляет актуальные 5ч/7д квоты активного аккаунта из Redux на диск через `syncCurrentQuota`.
 */
function persistLiveReduxQuota(liveQuota, fallbackEmail = '') {
  const targetEmail = String(liveQuota?.email || fallbackEmail || '').trim().toLowerCase();
  if (!liveQuota || !targetEmail || liveQuota.isFromLocalCache) {
    return;
  }

  const syncKey = `${targetEmail}|${liveQuota.signature}`;
  if (syncKey === lastSyncedReduxSignature) {
    return;
  }
  lastSyncedReduxSignature = syncKey;

  void ctx.rpc
    .call('syncCurrentQuota', {
      email: targetEmail,
      windows: liveQuota.windows,
      observedAtMs: liveQuota.observedAtMs,
    })
    .catch(() => {
      // При ошибке сбрасываем маркер, чтобы следующая попытка синхронизации повторила сохранение
      if (lastSyncedReduxSignature === syncKey) {
        lastSyncedReduxSignature = '';
      }
    });
}

/**
 * Решает, должен ли живой бакет из Redux `modelQuotaApi` заменить текущее окно карточки.
 * Сравнивает актуальность `observedAtMs`, чтобы свежие данные из Redux после сообщения в чате
 * и свежий ответ `retrieveUserQuotaSummary` (`api-summary`) после ручного «Обновить» не перетирали друг друга.
 */
function shouldOverlayReduxBucket(family, slot, currentWindow, liveWindow, liveQuota) {
  if (!liveWindow || liveWindow.expired) {
    return false;
  }
  if (!currentWindow || currentWindow.inferred) {
    return true;
  }

  const isAuthoritativeCurrent = currentWindow.source === 'redux' || currentWindow.source === 'api-summary';
  if (liveQuota.isFromLocalCache) {
    return family === 'gemini' && slot === 'weekly' && !isAuthoritativeCurrent;
  }

  if (family === 'gemini' && slot === 'weekly' && !isAuthoritativeCurrent) {
    return true;
  }

  if (!currentWindow.observedAtMs || !liveQuota.observedAtMs) {
    return true;
  }

  return liveQuota.observedAtMs >= currentWindow.observedAtMs - REDUX_FRESHNESS_TOLERANCE_MS;
}

/**
 * Накладывает свежие квоты активного аккаунта из Redux поверх данных бэкенда
 * и при изменении отправляет их в `syncCurrentQuota` для сохранения на диск.
 */
function applyLiveReduxOverlay({ shouldPersist = false } = {}) {
  const dashboard = uiState.dashboard;
  if (!dashboard || !Array.isArray(dashboard.accounts) || dashboard.accounts.length === 0) {
    return false;
  }

  const liveQuota = readLiveReduxAccountQuota();
  if (!liveQuota) {
    return false;
  }

  const matchedAccount =
    (liveQuota.email && dashboard.accounts.find((account) => String(account.email || '').trim().toLowerCase() === liveQuota.email)) ||
    dashboard.accounts.find((account) => account.isCurrent) ||
    null;

  if (!matchedAccount) {
    return false;
  }

  if (!matchedAccount.windows) {
    matchedAccount.windows = {
      gemini: { fiveHour: null, weekly: null },
      claude: { fiveHour: null, weekly: null },
    };
  }

  let hasChanged = false;
  for (const family of ['gemini', 'claude']) {
    if (!matchedAccount.windows[family]) {
      matchedAccount.windows[family] = { fiveHour: null, weekly: null };
    }
    for (const slot of ['fiveHour', 'weekly']) {
      const liveWindow = liveQuota.windows[family][slot];
      const currentWindow = matchedAccount.windows[family][slot];
      if (!shouldOverlayReduxBucket(family, slot, currentWindow, liveWindow, liveQuota)) {
        continue;
      }

      const isDifferent =
        !currentWindow ||
        currentWindow.inferred ||
        currentWindow.percentage !== liveWindow.percentage ||
        currentWindow.resetAtMs !== liveWindow.resetAtMs ||
        currentWindow.source !== liveWindow.source;
      if (isDifferent) {
        matchedAccount.windows[family][slot] = { ...liveWindow };
        hasChanged = true;
      }
    }
  }

  if (liveQuota.observedAtMs && (!matchedAccount.updatedAtMs || liveQuota.observedAtMs > matchedAccount.updatedAtMs)) {
    matchedAccount.updatedAtMs = liveQuota.observedAtMs;
  }

  lastReduxQuotaSignature = liveQuota.signature;
  if (shouldPersist) {
    persistLiveReduxQuota(liveQuota, matchedAccount.email);
  }

  return hasChanged;
}

/**
 * Принимает новый снимок дашборда из ответа RPC, накладывает Redux-квоты и перерисовывает UI.
 */
function ingestDashboard(payload) {
  if (!payload || typeof payload !== 'object') {
    return false;
  }

  let nextDashboard = null;
  if (payload.state && Array.isArray(payload.state.accounts)) {
    nextDashboard = payload.state;
  } else if (Array.isArray(payload.accounts)) {
    nextDashboard = payload;
  }
  if (!nextDashboard) {
    return false;
  }

  const savedCustomColors = nextDashboard.uiPreferences?.custom;
  if (savedCustomColors && Object.keys(savedCustomColors).length > 0 && uiState.themePreset === 'custom') {
    uiState.themeCustom = { ...THEME_PRESETS.neutral, ...savedCustomColors };
  }

  uiState.dashboard = nextDashboard;
  if (nextDashboard.oauthConfig && typeof nextDashboard.oauthConfig === 'object') {
    uiState.oauthConfig = nextDashboard.oauthConfig;
  }
  uiState.isLoading = false;
  applyLiveReduxOverlay({ shouldPersist: true });

  if (uiState.isOAuthWatchActive && nextDashboard.totalAccounts > uiState.oauthBaselineCount) {
    stopOAuthWatch();
    showToast(getDictionary().newAccountDetected, 'ok');
  }

  renderDashboard();
  return true;
}

/**
 * Запускает тихое обновление квот всех аккаунтов, если данные устарели по заданному интервалу.
 */
function maybeAutoRefreshQuotas(forceRefresh = false) {
  const dashboard = uiState.dashboard;
  if (!dashboard || !Array.isArray(dashboard.accounts) || dashboard.accounts.length === 0) {
    return;
  }
  if (
    uiState.isRefreshingAll ||
    uiState.isSilentRefreshInFlight ||
    uiState.isSwitchingAccount ||
    uiState.isDeletingAccount
  ) {
    return;
  }
  if (!forceRefresh && !uiState.isAutoRefreshEnabled) {
    return;
  }
  if (!forceRefresh && isUserInteractingWithOverlayOrSearch()) {
    return;
  }

  const intervalSeconds = Math.max(MIN_AUTO_REFRESH_SECONDS, Number(uiState.autoRefreshSeconds || DEFAULT_AUTO_REFRESH_SECONDS));
  const staleThresholdMs = intervalSeconds * 1_000;
  const nowMs = Date.now();
  const minGapMs = Math.max(MIN_AUTO_REFRESH_GAP_MS, staleThresholdMs - STALE_GRACE_MS);

  if (!forceRefresh && nowMs - uiState.lastAutoRefreshAtMs < minGapMs) {
    return;
  }

  const hasStaleAccount = dashboard.accounts.some(
    (account) => !account.updatedAtMs || nowMs - account.updatedAtMs >= staleThresholdMs - STALE_GRACE_MS
  );
  if (!hasStaleAccount && !forceRefresh) {
    return;
  }

  uiState.lastAutoRefreshAtMs = nowMs;
  void handleRefreshQuota('all', { isSilent: true });
}

/**
 * Загружает состояние дашборда с Node-бэкенда с одной короткой повторной попыткой.
 */
async function reloadDashboard({ allowRetry = true } = {}) {
  try {
    const response = await ctx.rpc.call('getDashboard', { platform: 'antigravity' });
    const isIngested = ingestDashboard(response);
    if (isIngested) {
      maybeAutoRefreshQuotas();
      return;
    }

    if (allowRetry) {
      setTimeout(() => void reloadDashboard({ allowRetry: false }), RELOAD_RETRY_EMPTY_DELAY_MS);
      return;
    }

    uiState.isLoading = false;
    uiState.errorBanner = getDictionary().loadErrorFallback;
    renderDashboard();
  } catch (error) {
    if (allowRetry) {
      setTimeout(() => void reloadDashboard({ allowRetry: false }), RELOAD_RETRY_ERROR_DELAY_MS);
      return;
    }

    uiState.isLoading = false;
    uiState.errorBanner = error?.message || String(error);
    renderDashboard();
  }
}

/**
 * Открывает диалог одноразовой настройки/редактирования OAuth Client ID и Client Secret.
 * Никогда не предзаполняет поле `clientSecret` в DOM — секрет хранится строго в Node-бэкенде.
 */
function openOAuthModal({ reason = 'settings', pendingAction = null } = {}) {
  uiState.isOAuthModalOpen = true;
  uiState.oauthModalReason = reason;
  uiState.oauthPendingAction = pendingAction;
  uiState.oauthModalError = null;
  uiState.oauthDraftClientId = uiState.oauthConfig?.clientId || '';
  uiState.oauthDraftClientSecret = '';
  renderDashboard();

  void ctx.rpc
    .call('getOAuthConfig', {})
    .then((response) => {
      if (!response?.oauthConfig) {
        return;
      }
      uiState.oauthConfig = response.oauthConfig;
      if (!uiState.oauthDraftClientId && response.oauthConfig.clientId) {
        uiState.oauthDraftClientId = response.oauthConfig.clientId;
      }
      const focusedId = activeShadowRoot?.activeElement?.id;
      const isTypingInOAuthForm = focusedId === 'oauth-client-id' || focusedId === 'oauth-client-secret';
      if (uiState.isOAuthModalOpen && !isTypingInOAuthForm) {
        renderDashboard();
      }
    })
    .catch(() => {
      // Если опрос статуса не удался, оставляем кэшированный статус из последнего getDashboard
    });
}

/**
 * Закрывает диалог настройки OAuth и очищает черновики ввода из памяти.
 */
function closeOAuthModal() {
  uiState.isOAuthModalOpen = false;
  uiState.oauthModalReason = 'settings';
  uiState.oauthPendingAction = null;
  uiState.oauthModalError = null;
  uiState.oauthDraftClientId = '';
  uiState.oauthDraftClientSecret = '';
  renderDashboard();
}

/**
 * Сохраняет введённые OAuth Client ID и Client Secret в зашифрованное локальное хранилище
 * и при наличии отложенного действия (вход / обновление / переключение) сразу продолжает его.
 */
async function handleSaveOAuthConfig() {
  if (uiState.isSavingOAuthConfig || uiState.isClearingOAuthConfig) {
    return;
  }

  const dictionary = getDictionary();
  const cleanClientId = String(uiState.oauthDraftClientId || '').trim();
  const cleanClientSecret = String(uiState.oauthDraftClientSecret || '').trim();
  const canKeepExistingSecret = Boolean(uiState.oauthConfig?.hasLocalStore && uiState.oauthConfig?.hasSecret);

  if (!cleanClientId || /\s/.test(cleanClientId)) {
    uiState.oauthModalError = dictionary.oauthValidationClientId;
    renderDashboard();
    return;
  }
  if ((!cleanClientSecret && !canKeepExistingSecret) || (cleanClientSecret && /\s/.test(cleanClientSecret))) {
    uiState.oauthModalError = dictionary.oauthValidationClientSecret;
    renderDashboard();
    return;
  }

  uiState.isSavingOAuthConfig = true;
  uiState.oauthModalError = null;
  renderDashboard();

  try {
    const response = await ctx.rpc.call('saveOAuthConfig', {
      clientId: cleanClientId,
      clientSecret: cleanClientSecret,
    });
    if (response?.oauthConfig) {
      uiState.oauthConfig = response.oauthConfig;
    }

    if (!response?.ok) {
      uiState.oauthModalError = response?.error || dictionary.oauthSaveError;
      return;
    }

    const pendingAction = uiState.oauthPendingAction;
    uiState.isOAuthModalOpen = false;
    uiState.oauthModalReason = 'settings';
    uiState.oauthPendingAction = null;
    uiState.oauthModalError = null;
    uiState.oauthDraftClientId = '';
    uiState.oauthDraftClientSecret = '';
    uiState.errorBanner = null;
    showToast(dictionary.oauthSavedToast, 'ok');
    renderDashboard();

    if (pendingAction?.type === 'add-oauth') {
      void handleAddOAuth();
    } else if (pendingAction?.type === 'refresh') {
      void handleRefreshQuota(pendingAction.accountId, { isSilent: false });
    } else if (pendingAction?.type === 'switch' && pendingAction.account) {
      void performAccountSwitch(pendingAction.account, pendingAction.shouldRestart);
    }
  } catch (error) {
    uiState.oauthModalError = error?.message || String(error);
  } finally {
    uiState.isSavingOAuthConfig = false;
    renderDashboard();
  }
}

/**
 * Удаляет локально сохранённые OAuth Client ID и Client Secret.
 */
async function handleClearOAuthConfig() {
  if (uiState.isClearingOAuthConfig || uiState.isSavingOAuthConfig) {
    return;
  }

  uiState.isClearingOAuthConfig = true;
  uiState.oauthModalError = null;
  renderDashboard();

  try {
    const response = await ctx.rpc.call('clearOAuthConfig', {});
    if (response?.oauthConfig) {
      uiState.oauthConfig = response.oauthConfig;
    }
    if (response?.ok) {
      uiState.oauthDraftClientId = '';
      uiState.oauthDraftClientSecret = '';
      showToast(getDictionary().oauthClearedToast, 'ok');
    } else if (response?.error) {
      uiState.oauthModalError = response.error;
    }
  } catch (error) {
    uiState.oauthModalError = error?.message || String(error);
  } finally {
    uiState.isClearingOAuthConfig = false;
    renderDashboard();
  }
}

/**
 * Импортирует текущую активную сессию Antigravity из системного хранилища ОС.
 */
async function handleImportCurrentAccount() {
  if (uiState.isImportingCurrent) {
    return;
  }

  uiState.isImportingCurrent = true;
  uiState.errorBanner = null;
  renderDashboard();

  try {
    const response = await ctx.rpc.call('importCurrentAccount', {});
    if (response?.state) {
      ingestDashboard(response.state);
    }

    if (response?.ok) {
      showToast(getDictionary().importCurrentSuccess(response.email || ''), 'ok');
    } else if (response?.error) {
      uiState.errorBanner = response.error;
    }
  } catch (error) {
    uiState.errorBanner = error?.message || String(error);
  } finally {
    uiState.isImportingCurrent = false;
    renderDashboard();
  }
}

/**
 * Запускает Google OAuth и начинает фоновый опрос бэкенда до появления нового аккаунта.
 * Если локальные OAuth-ключи ещё не заданы, открывает одноразовый диалог настройки.
 */
async function handleAddOAuth() {
  if (uiState.oauthConfig && !uiState.oauthConfig.configured) {
    openOAuthModal({ reason: 'add-account', pendingAction: { type: 'add-oauth' } });
    return;
  }

  uiState.isLaunchingOAuth = true;
  uiState.errorBanner = null;
  uiState.oauthBaselineCount = uiState.dashboard?.totalAccounts ?? 0;
  renderDashboard();

  try {
    const response = await ctx.rpc.call('startOAuth', { lang: getActiveLocale() });
    if (response?.state) {
      ingestDashboard(response.state);
    }

    if (!response?.ok && response?.errorCode === OAUTH_NOT_CONFIGURED_CODE) {
      openOAuthModal({ reason: 'add-account', pendingAction: { type: 'add-oauth' } });
    } else if (!response?.ok && response?.error) {
      uiState.errorBanner = response.error;
    } else {
      startOAuthCompletionWatch();
    }
  } catch (error) {
    uiState.errorBanner = error?.message || String(error);
  } finally {
    uiState.isLaunchingOAuth = false;
    renderDashboard();
  }
}

/**
 * Опрашивает дашборд каждые 4 секунды (до 2 минут), пока пользователь проходит OAuth в браузере.
 */
function startOAuthCompletionWatch() {
  uiState.isOAuthWatchActive = true;
  if (uiState.oauthWatchTimer) {
    clearInterval(uiState.oauthWatchTimer);
  }

  let pollTicks = 0;
  uiState.oauthWatchTimer = setInterval(() => {
    pollTicks += 1;
    if (pollTicks > OAUTH_MAX_POLL_TICKS || !uiState.isOAuthWatchActive) {
      stopOAuthWatch();
      renderDashboard();
      return;
    }
    void reloadDashboard({ allowRetry: false });
  }, OAUTH_POLL_INTERVAL_MS);
}

/**
 * Обновляет квоты одного аккаунта или всех сразу через `refreshQuota`.
 * В тихом режиме (`isSilent: true`) не блокирует кнопку «Обновить все» и не показывает тост.
 */
async function handleRefreshQuota(accountId, { isSilent = false } = {}) {
  const isRefreshAll = !accountId || accountId === 'all';

  if (isSilent && isRefreshAll) {
    if (uiState.isSilentRefreshInFlight || uiState.isRefreshingAll) {
      return;
    }
    uiState.isSilentRefreshInFlight = true;
  } else if (isRefreshAll) {
    uiState.isRefreshingAll = true;
    uiState.errorBanner = null;
    renderDashboard();
  } else {
    uiState.refreshingAccountIds.add(accountId);
    if (!isSilent) {
      uiState.errorBanner = null;
    }
    renderDashboard();
  }

  try {
    const response = await ctx.rpc.call(
      'refreshQuota',
      { accountId: isRefreshAll ? 'all' : accountId },
      { timeoutMs: RPC_REFRESH_TIMEOUT_MS }
    );
    if (response?.state) {
      ingestDashboard(response.state);
    }
    if (response?.ok) {
      uiState.lastAutoRefreshAtMs = Date.now();
      if (!isSilent) {
        const refreshedCount = response.refreshedIds?.length ?? 1;
        showToast(getDictionary().refreshSuccess(refreshedCount), 'ok');
      }
    } else if (response?.errorCode === OAUTH_NOT_CONFIGURED_CODE && !isSilent) {
      openOAuthModal({
        reason: 'refresh-token',
        pendingAction: { type: 'refresh', accountId: isRefreshAll ? 'all' : accountId },
      });
    } else if (response?.error && !isSilent) {
      uiState.errorBanner = response.error;
    }
  } catch (error) {
    if (!isSilent) {
      uiState.errorBanner = error?.message || String(error);
    }
  } finally {
    if (isSilent && isRefreshAll) {
      uiState.isSilentRefreshInFlight = false;
    } else if (isRefreshAll) {
      uiState.isRefreshingAll = false;
      renderDashboard();
    } else {
      uiState.refreshingAccountIds.delete(accountId);
      renderDashboard();
    }
  }
}

/**
 * Выполняет переключение активного аккаунта через RPC (с перезапуском или в фоне).
 */
async function performAccountSwitch(targetAccount, shouldRestartAfterSwitch) {
  if (!targetAccount || uiState.isSwitchingAccount) {
    return;
  }

  uiState.isSwitchingAccount = true;
  uiState.switchingAccountId = targetAccount.id;
  uiState.errorBanner = null;
  renderDashboard();

  try {
    const response = await ctx.rpc.call(
      'switchAccount',
      {
        accountId: targetAccount.id,
        launchAfterSwitch: Boolean(shouldRestartAfterSwitch),
      },
      { timeoutMs: RPC_SWITCH_TIMEOUT_MS }
    );
    if (response?.state) {
      ingestDashboard(response.state);
    }

    if (response?.ok) {
      uiState.switchModalAccount = null;
      const dictionary = getDictionary();
      const targetEmail = response.email || targetAccount.email;
      const toastText =
        response.effect === 'client_started'
          ? dictionary.switchSuccessStarted(targetEmail)
          : dictionary.switchSuccessApplied(targetEmail);
      showToast(toastText, 'ok');
    } else if (response?.errorCode === OAUTH_NOT_CONFIGURED_CODE) {
      uiState.switchModalAccount = null;
      openOAuthModal({
        reason: 'refresh-token',
        pendingAction: {
          type: 'switch',
          account: targetAccount,
          shouldRestart: Boolean(shouldRestartAfterSwitch),
        },
      });
    } else {
      uiState.errorBanner = response?.error || getDictionary().switchError;
      uiState.switchModalAccount = null;
    }
  } catch (error) {
    uiState.errorBanner = error?.message || String(error);
    uiState.switchModalAccount = null;
  } finally {
    uiState.isSwitchingAccount = false;
    uiState.switchingAccountId = null;
    renderDashboard();
  }
}

/**
 * Подтверждает переключение из модального окна с учётом состояния галочки перезапуска.
 */
async function handleConfirmSwitch() {
  const targetAccount = uiState.switchModalAccount;
  if (!targetAccount) {
    return;
  }
  await performAccountSwitch(targetAccount, uiState.isModalRestartChecked);
}

/**
 * Удаляет выбранный аккаунт из модального окна подтверждения.
 */
async function handleConfirmDelete() {
  const targetAccount = uiState.deleteModalAccount;
  if (!targetAccount || uiState.isDeletingAccount) {
    return;
  }

  uiState.isDeletingAccount = true;
  renderDashboard();

  try {
    const response = await ctx.rpc.call('deleteAccount', { accountId: targetAccount.id });
    if (response?.state) {
      ingestDashboard(response.state);
    }

    if (response?.ok) {
      uiState.deleteModalAccount = null;
      showToast(getDictionary().deleteSuccess(response.email || targetAccount.email), 'ok');
    } else {
      uiState.errorBanner = response?.error || getDictionary().deleteError;
      uiState.deleteModalAccount = null;
    }
  } catch (error) {
    uiState.errorBanner = error?.message || String(error);
    uiState.deleteModalAccount = null;
  } finally {
    uiState.isDeletingAccount = false;
    renderDashboard();
  }
}

// ============================================================================
// 5. Рендер UI-компонентов дашборда (Shadow DOM)
// ============================================================================

/**
 * Рендерит один блок квоты (5h или Неделя) с прогресс-баром и таймером сброса.
 */
function renderQuotaBucket(label, windowData, nowMs) {
  const percentage = windowData ? windowData.percentage : null;
  const level = getQuotaLevel(percentage);
  const percentageText = percentage === null ? '—' : `${percentage}%`;
  const barWidthPct = percentage === null ? 0 : Math.max(0, Math.min(100, percentage));
  const resetText = windowData ? formatCountdown(windowData.resetAtMs, nowMs) : '';
  const isExpired = Boolean(windowData && windowData.resetAtMs && windowData.resetAtMs <= nowMs);

  return `
    <div class="quota-bucket">
      <div class="bucket-top">
        <span class="bucket-label">${escapeHtml(label)}</span>
        <span class="bucket-pct pct-${level}">${escapeHtml(percentageText)}</span>
      </div>
      <div class="bar-track"><div class="bar-fill ${level}" style="width:${barWidthPct}%"></div></div>
      <div class="bucket-reset ${isExpired ? 'expired' : ''}">${escapeHtml(resetText || '\u00A0')}</div>
    </div>
  `;
}

/**
 * Рендерит раскрываемый список квот по отдельным моделям внутри карточки аккаунта.
 */
function renderAccountModelsPanel(account, dictionary) {
  const isExpanded = uiState.expandedModels.has(account.id);
  if (!isExpanded || !Array.isArray(account.models) || account.models.length === 0) {
    return '';
  }

  const rowsHtml = account.models
    .map((modelItem) => {
      const level = getQuotaLevel(modelItem.percentage);
      return `
        <div class="model-item">
          <span class="model-label" title="${escapeHtml(modelItem.id)}">${escapeHtml(modelItem.label)}</span>
          <div class="bar-track"><div class="bar-fill ${level}" style="width:${modelItem.percentage}%"></div></div>
          <span class="model-pct pct-${level}">${modelItem.percentage}%</span>
        </div>
      `;
    })
    .join('');

  return `
    <div class="models-panel">
      <div class="models-title">${escapeHtml(dictionary.modelsTitle)} (${account.models.length})</div>
      ${rowsHtml}
    </div>
  `;
}

/**
 * Рендерит бейджи предупреждений (ограничение региона, устаревшие данные) и AI-кредитов.
 */
function renderAccountChipsRow(account, dictionary) {
  const chips = [];
  if (account.forbidden) {
    chips.push(`<span class="warn-chip">${ICONS.warn}<span>${escapeHtml(dictionary.regionRestricted)}</span></span>`);
  }
  if (account.summaryStale) {
    chips.push(`<span class="warn-chip">${ICONS.clock}<span>${escapeHtml(dictionary.staleQuota)}</span></span>`);
  }
  if (Array.isArray(account.credits)) {
    for (const creditItem of account.credits) {
      if (creditItem && creditItem.amount) {
        chips.push(`<span class="credit-chip">${escapeHtml(creditItem.type)}: ${escapeHtml(creditItem.amount)}</span>`);
      }
    }
  }

  if (chips.length === 0) {
    return '';
  }
  return `<div class="chips-row">${chips.join('')}</div>`;
}

/**
 * Рендерит кнопку переключения или статусную плашку активного аккаунта в подвале карточки.
 */
function renderAccountSwitchControl(account, dictionary) {
  if (account.isCurrent) {
    return `<span class="active-pill-btn">${ICONS.check}<span>${escapeHtml(dictionary.activeAccount)}</span></span>`;
  }

  const isSwitchingThis = uiState.isSwitchingAccount && uiState.switchingAccountId === account.id;
  const buttonContent = isSwitchingThis
    ? `<span class="spin inline-icon">${ICONS.refresh}</span><span>${escapeHtml(dictionary.switching)}</span>`
    : `${ICONS.play}<span>${escapeHtml(dictionary.switchAccount)}</span>`;

  return `
    <button
      class="btn btn-soft switch-btn"
      data-action="open-switch"
      data-id="${escapeHtml(account.id)}"
      ${uiState.isSwitchingAccount ? 'disabled' : ''}
    >${buttonContent}</button>
  `;
}

/**
 * Рендерит полную карточку одного аккаунта.
 */
function renderAccountCard(account, nowMs) {
  const dictionary = getDictionary();
  const isRefreshingOne = uiState.refreshingAccountIds.has(account.id);
  const isModelsOpen = uiState.expandedModels.has(account.id);
  const planChipHtml = account.plan
    ? `<span class="badge ${getPlanBadgeClass(account.plan)}">${escapeHtml(account.plan)}</span>`
    : '';
  const currentChipHtml = account.isCurrent
    ? `<span class="badge badge-current">${escapeHtml(dictionary.current)}</span>`
    : '';
  const tagsHtml =
    Array.isArray(account.tags) && account.tags.length > 0
      ? `<div class="tags-list">${account.tags.map((tag) => `<span class="tag-pill">${escapeHtml(tag)}</span>`).join('')}</div>`
      : '';
  const hasModels = Boolean(account.models && account.models.length > 0);
  const isRefreshDisabled = isRefreshingOne || uiState.isRefreshingAll;
  const isDeleteDisabled = uiState.isDeletingAccount || uiState.isSwitchingAccount;

  return `
    <article class="account-card ${account.isCurrent ? 'is-current' : ''}">
      <div class="card-head">
        <div class="identity">
          <div class="email-row">
            <button
              class="email-btn"
              data-action="copy-email"
              data-email="${escapeHtml(account.email)}"
              title="${escapeHtml(account.email)}"
            >${escapeHtml(account.email)}</button>
          </div>
          ${account.name ? `<div class="account-name">${escapeHtml(account.name)}</div>` : ''}
        </div>
        <div class="badges">${currentChipHtml}${planChipHtml}</div>
      </div>
      <div class="card-meta-row">
        <span class="meta-time">${ICONS.clock}<span>${escapeHtml(dictionary.updated)}: ${escapeHtml(formatDateTime(account.updatedAtMs))}</span></span>
        ${tagsHtml}
      </div>
      <div class="quota-rows">
        <div class="provider-row">
          <div class="provider-brand">${ICONS.gemini}<span class="provider-name">Gemini</span></div>
          ${renderQuotaBucket(dictionary.fiveHour, account.windows?.gemini?.fiveHour, nowMs)}
          ${renderQuotaBucket(dictionary.weekly, account.windows?.gemini?.weekly, nowMs)}
        </div>
        <div class="provider-row">
          <div class="provider-brand">${ICONS.claude}<span class="provider-name">Claude</span></div>
          ${renderQuotaBucket(dictionary.fiveHour, account.windows?.claude?.fiveHour, nowMs)}
          ${renderQuotaBucket(dictionary.weekly, account.windows?.claude?.weekly, nowMs)}
        </div>
      </div>
      ${renderAccountChipsRow(account, dictionary)}
      ${renderAccountModelsPanel(account, dictionary)}
      <div class="card-footer">
        <div class="footer-left">
          <button
            class="btn btn-icon ${isModelsOpen ? 'active' : ''}"
            data-action="toggle-models"
            data-id="${escapeHtml(account.id)}"
            title="${escapeHtml(dictionary.showModels)}"
            ${hasModels ? '' : 'disabled'}
          >${ICONS.info}</button>
          <button
            class="btn btn-icon"
            data-action="refresh-one"
            data-id="${escapeHtml(account.id)}"
            title="${escapeHtml(dictionary.refreshOne)}"
            ${isRefreshDisabled ? 'disabled' : ''}
          ><span class="inline-icon ${isRefreshingOne ? 'spin' : ''}">${ICONS.refresh}</span></button>
          <button
            class="btn btn-icon btn-icon-danger"
            data-action="open-delete"
            data-id="${escapeHtml(account.id)}"
            title="${escapeHtml(dictionary.deleteAccount)}"
            ${isDeleteDisabled ? 'disabled' : ''}
          >${ICONS.trash}</button>
        </div>
        ${renderAccountSwitchControl(account, dictionary)}
      </div>
    </article>
  `;
}

/**
 * Рендерит модальное окно подтверждения переключения аккаунта.
 */
function renderSwitchModal() {
  const account = uiState.switchModalAccount;
  if (!account) {
    return '';
  }

  const dictionary = getDictionary();
  const geminiFiveHourPct = account.windows?.gemini?.fiveHour?.percentage ?? '—';
  const geminiWeeklyPct = account.windows?.gemini?.weekly?.percentage ?? '—';
  const claudeFiveHourPct = account.windows?.claude?.fiveHour?.percentage ?? '—';
  const claudeWeeklyPct = account.windows?.claude?.weekly?.percentage ?? '—';
  const confirmLabel = uiState.isSwitchingAccount ? dictionary.switching : dictionary.confirmSwitch;

  return `
    <div class="modal-backdrop" data-action="close-modal-backdrop">
      <div class="modal-card" role="dialog" aria-modal="true">
        <h3>${escapeHtml(dictionary.modalTitle)}</h3>
        <p class="modal-sub">${escapeHtml(dictionary.modalSub)}</p>
        <div class="modal-target">
          <strong>${escapeHtml(account.email)}</strong>
          <span>Gemini: ${escapeHtml(dictionary.fiveHour)} ${geminiFiveHourPct}% · ${escapeHtml(dictionary.weekly)} ${geminiWeeklyPct}% &nbsp;|&nbsp; Claude: ${escapeHtml(dictionary.fiveHour)} ${claudeFiveHourPct}% · ${escapeHtml(dictionary.weekly)} ${claudeWeeklyPct}%</span>
        </div>
        <label class="checkbox-row">
          <input type="checkbox" id="switch-restart-checkbox" ${uiState.isModalRestartChecked ? 'checked' : ''} />
          <span><strong>${escapeHtml(dictionary.modalRestartLabel)}</strong><span class="checkbox-hint">${escapeHtml(dictionary.modalRestartHint)}</span></span>
        </label>
        <div class="modal-actions">
          <button class="btn" data-action="close-modal" ${uiState.isSwitchingAccount ? 'disabled' : ''}>${escapeHtml(dictionary.cancel)}</button>
          <button class="btn btn-primary" data-action="confirm-switch" ${uiState.isSwitchingAccount ? 'disabled' : ''}>${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    </div>
  `;
}

/**
 * Рендерит модальное окно подтверждения удаления аккаунта.
 */
function renderDeleteModal() {
  const account = uiState.deleteModalAccount;
  if (!account) {
    return '';
  }

  const dictionary = getDictionary();
  const deleteLabel = uiState.isDeletingAccount ? dictionary.deleting : dictionary.confirmDelete;

  return `
    <div class="modal-backdrop" data-action="close-delete-backdrop">
      <div class="modal-card" role="dialog" aria-modal="true">
        <h3>${escapeHtml(dictionary.deleteModalTitle)}</h3>
        <p class="modal-sub">${escapeHtml(dictionary.deleteModalSub)}</p>
        <div class="modal-target">
          <strong>${escapeHtml(account.email)}</strong>
          ${account.name ? `<span>${escapeHtml(account.name)}</span>` : ''}
        </div>
        <div class="modal-actions">
          <button class="btn" data-action="close-delete-modal" ${uiState.isDeletingAccount ? 'disabled' : ''}>${escapeHtml(dictionary.cancel)}</button>
          <button class="btn btn-danger" data-action="confirm-delete" ${uiState.isDeletingAccount ? 'disabled' : ''}>${escapeHtml(deleteLabel)}</button>
        </div>
      </div>
    </div>
  `;
}

/**
 * Рендерит модальное окно выбора пресета темы и ручной настройки палитры цветов.
 */
function renderThemeModal() {
  if (!uiState.isThemeModalOpen) {
    return '';
  }

  const dictionary = getDictionary();
  const activeColors = getActiveCustomColors();
  const presetItems = [
    { id: 'auto', label: dictionary.presetAuto, dots: ['#241e19', '#f6f7f9', '#fa8616'] },
    { id: 'ember', label: dictionary.presetEmber, dots: ['#120e0b', '#1a1410', '#fa8616'] },
    { id: 'neutral', label: dictionary.presetNeutral, dots: ['#111214', '#181a1f', '#3b82f6'] },
    { id: 'light', label: dictionary.presetLight, dots: ['#f6f7f9', '#ffffff', '#2563eb'] },
    { id: 'ocean', label: dictionary.presetOcean, dots: ['#0b111b', '#111a28', '#0ea5e9'] },
    { id: 'emerald', label: dictionary.presetEmerald, dots: ['#0b1411', '#111f1a', '#10b981'] },
    { id: 'amethyst', label: dictionary.presetAmethyst, dots: ['#120e1a', '#1b1526', '#a855f7'] },
  ];
  const colorFields = [
    { key: 'accent', label: dictionary.colorAccent },
    { key: 'bgPage', label: dictionary.colorBgPage },
    { key: 'bgSurface', label: dictionary.colorBgSurface },
    { key: 'textMain', label: dictionary.colorTextMain },
    { key: 'border', label: dictionary.colorBorder },
  ];

  const presetsHtml = presetItems
    .map((preset) => {
      const dotsHtml = preset.dots
        .map((dotColor) => `<span class="preset-dot" style="background:${dotColor}"></span>`)
        .join('');
      const activeClass = uiState.themePreset === preset.id ? 'active' : '';
      return `
        <button class="preset-chip ${activeClass}" data-action="select-preset" data-preset="${preset.id}">
          <span class="preset-swatches">${dotsHtml}</span>
          <span>${escapeHtml(preset.label)}</span>
        </button>
      `;
    })
    .join('');

  const colorFieldsHtml = colorFields
    .map((field) => {
      const hexValue = activeColors[field.key];
      return `
        <label class="color-field">
          <span>${escapeHtml(field.label)}</span>
          <span class="color-input-wrap">
            <span class="color-hex" data-color-hex="${field.key}">${escapeHtml(hexValue)}</span>
            <input class="color-picker" type="color" data-color-key="${field.key}" value="${escapeHtml(hexValue)}" />
          </span>
        </label>
      `;
    })
    .join('');

  return `
    <div class="modal-backdrop" data-action="close-theme-backdrop">
      <div class="modal-card theme-modal-card" role="dialog" aria-modal="true">
        <h3>${escapeHtml(dictionary.themeModalTitle)}</h3>
        <p class="modal-sub">${escapeHtml(dictionary.themeModalSub)}</p>
        <div class="theme-section-label">${escapeHtml(dictionary.themePresetsLabel)}</div>
        <div class="preset-grid">${presetsHtml}</div>
        <div class="theme-section-label">${escapeHtml(dictionary.themeCustomLabel)}</div>
        <div class="color-grid">${colorFieldsHtml}</div>
        <div class="modal-actions modal-actions-split">
          <button class="btn" data-action="reset-theme">${escapeHtml(dictionary.themeReset)}</button>
          <button class="btn btn-primary" data-action="close-theme-modal">${escapeHtml(dictionary.themeDone)}</button>
        </div>
      </div>
    </div>
  `;
}

/**
 * Рендерит модальное окно одноразовой настройки, просмотра статуса и сброса OAuth-кредов.
 * Поле `clientSecret` всегда использует `type="password"` и никогда не содержит реальный секрет в DOM.
 */
function renderOAuthModal() {
  if (!uiState.isOAuthModalOpen) {
    return '';
  }

  const dictionary = getDictionary();
  const config = uiState.oauthConfig || {
    configured: false,
    source: 'none',
    hasLocalStore: false,
    hasEnvFallback: false,
    clientIdMasked: '',
    hasSecret: false,
    secretMasked: '',
  };

  const isBusy = uiState.isSavingOAuthConfig || uiState.isClearingOAuthConfig;
  const statusClass = config.configured ? 'is-ok' : 'is-warn';
  let statusText = dictionary.oauthStatusNotConfigured;
  if (config.configured) {
    let sourceLabel = dictionary.oauthSourceStore;
    if (config.source === 'env') {
      sourceLabel = dictionary.oauthSourceEnv;
    } else if (config.source === 'appdata') {
      sourceLabel = dictionary.oauthSourceAppData;
    }
    statusText = `${dictionary.oauthStatusConfigured} (${sourceLabel})`;
  }

  let promptNoticeHtml = '';
  if (uiState.oauthModalReason === 'add-account') {
    promptNoticeHtml = `<div class="oauth-notice">${escapeHtml(dictionary.oauthPromptAddAccount)}</div>`;
  } else if (uiState.oauthModalReason === 'refresh-token') {
    promptNoticeHtml = `<div class="oauth-notice">${escapeHtml(dictionary.oauthPromptRefreshToken)}</div>`;
  }

  const errorHtml = uiState.oauthModalError
    ? `<div class="oauth-form-error">${escapeHtml(uiState.oauthModalError)}</div>`
    : '';

  const secretPlaceholder =
    config.hasLocalStore && config.hasSecret
      ? dictionary.oauthClientSecretKeepPlaceholder
      : dictionary.oauthClientSecretPlaceholder;

  let saveLabel = dictionary.oauthSave;
  if (uiState.isSavingOAuthConfig) {
    saveLabel = dictionary.oauthSaving;
  } else if (uiState.oauthPendingAction) {
    saveLabel = dictionary.oauthSaveAndContinue;
  }
  const clearLabel = uiState.isClearingOAuthConfig ? dictionary.oauthClearing : dictionary.oauthClear;

  return `
    <div class="modal-backdrop" data-action="close-oauth-backdrop">
      <div class="modal-card oauth-modal-card" role="dialog" aria-modal="true">
        <h3>${escapeHtml(dictionary.oauthModalTitle)}</h3>
        <p class="modal-sub">${escapeHtml(dictionary.oauthModalSub)}</p>
        ${promptNoticeHtml}
        <div class="oauth-status-box">
          <div class="oauth-status-row">
            <span class="oauth-status-label">${escapeHtml(dictionary.oauthStatusLabel)}</span>
            <span class="oauth-status-pill ${statusClass}">${escapeHtml(statusText)}</span>
          </div>
          ${
            config.clientIdMasked
              ? `<div class="oauth-status-row">
                   <span class="oauth-status-label">${escapeHtml(dictionary.oauthSavedIdLabel)}</span>
                   <span class="oauth-status-mono">${escapeHtml(config.clientIdMasked)}</span>
                 </div>`
              : ''
          }
          ${
            config.hasSecret
              ? `<div class="oauth-status-row">
                   <span class="oauth-status-label">${escapeHtml(dictionary.oauthSavedSecretLabel)}</span>
                   <span class="oauth-status-mono">${escapeHtml(config.secretMasked || '••••••••••••')}</span>
                 </div>`
              : ''
          }
        </div>
        ${errorHtml}
        <label class="oauth-field">
          <span class="oauth-field-label">${escapeHtml(dictionary.oauthClientIdLabel)}</span>
          <input
            id="oauth-client-id"
            class="oauth-text-input"
            type="text"
            autocomplete="off"
            spellcheck="false"
            placeholder="${escapeHtml(dictionary.oauthClientIdPlaceholder)}"
            value="${escapeHtml(uiState.oauthDraftClientId)}"
            ${isBusy ? 'disabled' : ''}
          />
        </label>
        <label class="oauth-field">
          <span class="oauth-field-label">${escapeHtml(dictionary.oauthClientSecretLabel)}</span>
          <input
            id="oauth-client-secret"
            class="oauth-text-input"
            type="password"
            autocomplete="new-password"
            spellcheck="false"
            placeholder="${escapeHtml(secretPlaceholder)}"
            ${isBusy ? 'disabled' : ''}
          />
        </label>
        <p class="oauth-hint">${escapeHtml(dictionary.oauthHintText)}</p>
        <div class="modal-actions modal-actions-split">
          <div>
            ${
              config.hasLocalStore
                ? `<button class="btn btn-danger" data-action="clear-oauth-config" ${isBusy ? 'disabled' : ''}>${escapeHtml(clearLabel)}</button>`
                : ''
            }
          </div>
          <div class="oauth-actions-right">
            <button class="btn" data-action="close-oauth-modal" ${isBusy ? 'disabled' : ''}>${escapeHtml(dictionary.cancel)}</button>
            <button class="btn btn-primary" data-action="save-oauth-config" ${isBusy ? 'disabled' : ''}>${escapeHtml(saveLabel)}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

/**
 * Рендерит верхнюю шапку страницы с заголовком, счётчиком и основными кнопками действий.
 */
function renderTopBar(dictionary, totalAccounts) {
  const refreshLabel = uiState.isRefreshingAll ? dictionary.refreshing : dictionary.refreshAll;
  const langToggleLabel = getActiveLocale() === 'ru' ? 'EN' : 'RU';

  return `
    <header class="topbar">
      <div class="title-group">
        <div class="title-icon">${ICONS.users}</div>
        <div class="title-text">
          <h1>${escapeHtml(dictionary.title)} <span class="count-pill">${totalAccounts}</span></h1>
        </div>
      </div>
      <div class="actions-bar">
        <button class="btn" data-action="refresh-all" ${uiState.isRefreshingAll ? 'disabled' : ''}>
          <span class="inline-icon ${uiState.isRefreshingAll ? 'spin' : ''}">${ICONS.refresh}</span>
          <span>${escapeHtml(refreshLabel)}</span>
        </button>
        <button class="btn btn-primary" data-action="add-oauth" ${uiState.isLaunchingOAuth ? 'disabled' : ''}>
          ${ICONS.plus}<span>${escapeHtml(dictionary.addAccount)}</span>
        </button>
        <button class="btn btn-icon ${uiState.isThemeModalOpen ? 'active' : ''}" data-action="open-theme" title="${escapeHtml(dictionary.themeBtn)}">
          ${ICONS.palette}
        </button>
        <button class="btn btn-lang" data-action="toggle-lang">${langToggleLabel}</button>
      </div>
    </header>
  `;
}

/**
 * Рендерит информационные баннеры (ошибки RPC, ожидание OAuth или автономный кэш).
 */
function renderBanners(dictionary, dashboard, isConnected) {
  const banners = [];

  if (uiState.errorBanner) {
    banners.push(`
      <div class="banner error">
        <div class="banner-text">${ICONS.warn}<span>${escapeHtml(uiState.errorBanner)}</span></div>
        <div class="banner-actions">
          <button class="btn" data-action="dismiss-error">${escapeHtml(dictionary.dismiss)}</button>
        </div>
      </div>
    `);
  }

  if (uiState.isOAuthWatchActive) {
    banners.push(`
      <div class="banner info">
        <div class="banner-text">${ICONS.plus}<span>${escapeHtml(dictionary.oauthBanner)}</span></div>
        <div class="banner-actions">
          <button class="btn" data-action="reload-dashboard">${escapeHtml(dictionary.checkNow)}</button>
          <button class="btn" data-action="stop-oauth-watch">${escapeHtml(dictionary.dismiss)}</button>
        </div>
      </div>
    `);
  } else if (dashboard && !isConnected) {
    const launchLabel = uiState.isLaunchingOAuth ? dictionary.launching : dictionary.launch;
    banners.push(`
      <div class="banner">
        <div class="banner-text">${ICONS.warn}<span>${escapeHtml(dictionary.offlineBanner)}</span></div>
        <div class="banner-actions">
          <button class="btn btn-primary" data-action="add-oauth" ${uiState.isLaunchingOAuth ? 'disabled' : ''}>
            ${ICONS.rocket}<span>${escapeHtml(launchLabel)}</span>
          </button>
        </div>
      </div>
    `);
  }

  return banners.join('');
}

/**
 * Рендерит панель поиска и выпадающий список сортировки.
 */
function renderToolbar(dictionary, totalAccounts) {
  if (totalAccounts <= 0) {
    return '';
  }

  return `
    <div class="toolbar">
      <div class="search-wrap">
        ${ICONS.search}
        <input
          id="accounts-search"
          class="search-input"
          type="search"
          placeholder="${escapeHtml(dictionary.searchPlaceholder)}"
          value="${escapeHtml(uiState.searchQuery)}"
        />
      </div>
      <select id="accounts-sort" class="sort-select">
        <option value="current" ${uiState.sortBy === 'current' ? 'selected' : ''}>${escapeHtml(dictionary.sortCurrent)}</option>
        <option value="gemini5h" ${uiState.sortBy === 'gemini5h' ? 'selected' : ''}>${escapeHtml(dictionary.sortGemini5h)}</option>
        <option value="geminiW" ${uiState.sortBy === 'geminiW' ? 'selected' : ''}>${escapeHtml(dictionary.sortGeminiW)}</option>
        <option value="claudeW" ${uiState.sortBy === 'claudeW' ? 'selected' : ''}>${escapeHtml(dictionary.sortClaudeW)}</option>
        <option value="email" ${uiState.sortBy === 'email' ? 'selected' : ''}>${escapeHtml(dictionary.sortEmail)}</option>
      </select>
    </div>
  `;
}

/**
 * Рендерит основное тело страницы: загрузку, пустое состояние или сетку карточек.
 */
function renderDashboardBody(dictionary, dashboard, totalAccounts, visibleAccounts, nowMs) {
  if (uiState.isLoading && !dashboard) {
    return `
      <div class="empty-state">
        <span class="spin inline-icon" style="color:var(--accent)">${ICONS.refresh}</span>
        <p>${escapeHtml(dictionary.loading)}</p>
      </div>
    `;
  }

  if (totalAccounts === 0) {
    const importLabel = uiState.isImportingCurrent ? dictionary.importingCurrent : dictionary.importCurrent;
    return `
      <div class="empty-state">
        <h3>${escapeHtml(dictionary.emptyTitle)}</h3>
        <p>${escapeHtml(dictionary.emptyDesc)}</p>
        <div class="empty-actions">
          <button class="btn btn-primary" data-action="add-oauth" ${uiState.isLaunchingOAuth ? 'disabled' : ''}>
            ${ICONS.plus}<span>${escapeHtml(dictionary.addAccount)}</span>
          </button>
          <button class="btn" data-action="import-current" ${uiState.isImportingCurrent ? 'disabled' : ''}>
            ${ICONS.refresh}<span>${escapeHtml(importLabel)}</span>
          </button>
        </div>
      </div>
    `;
  }

  if (visibleAccounts.length === 0) {
    return `<div class="empty-state"><p>${escapeHtml(dictionary.noMatches)}</p></div>`;
  }

  const cardsHtml = visibleAccounts.map((account) => renderAccountCard(account, nowMs)).join('');
  return `<section class="cards-grid">${cardsHtml}</section>`;
}

/**
 * Привязывает слушатели `input` / `change` к полям, пересозданным после `innerHTML`.
 */
function bindDynamicInputHandlers() {
  if (!activeShadowRoot || !activeRootElement) {
    return;
  }

  const searchInput = activeShadowRoot.getElementById('accounts-search');
  if (searchInput) {
    searchInput.addEventListener('input', (event) => {
      uiState.searchQuery = event.target.value;
      const cursorPosition = event.target.selectionStart;
      renderDashboard();

      // Восстанавливаем фокус и позицию курсора после перерисовки DOM
      const nextSearchInput = activeShadowRoot?.getElementById('accounts-search');
      if (nextSearchInput) {
        nextSearchInput.focus();
        try {
          nextSearchInput.setSelectionRange(cursorPosition, cursorPosition);
        } catch {
          // Для некоторых типов полей выделение курсора может быть недоступно
        }
      }
    });
  }

  const sortSelect = activeShadowRoot.getElementById('accounts-sort');
  if (sortSelect) {
    sortSelect.addEventListener('change', (event) => {
      uiState.sortBy = event.target.value;
      renderDashboard();
    });
  }

  const restartCheckbox = activeShadowRoot.getElementById('switch-restart-checkbox');
  if (restartCheckbox) {
    restartCheckbox.addEventListener('change', (event) => {
      uiState.isModalRestartChecked = Boolean(event.target.checked);
    });
  }

  const oauthClientIdInput = activeShadowRoot.getElementById('oauth-client-id');
  if (oauthClientIdInput) {
    oauthClientIdInput.addEventListener('input', (event) => {
      uiState.oauthDraftClientId = event.target.value;
    });
  }

  const oauthClientSecretInput = activeShadowRoot.getElementById('oauth-client-secret');
  if (oauthClientSecretInput) {
    // Задаём текущее значение черновика только через DOM-свойство, чтобы оно не попадало в HTML-атрибуты
    if (uiState.oauthDraftClientSecret) {
      oauthClientSecretInput.value = uiState.oauthDraftClientSecret;
    }
    oauthClientSecretInput.addEventListener('input', (event) => {
      uiState.oauthDraftClientSecret = event.target.value;
    });
    oauthClientSecretInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void handleSaveOAuthConfig();
      }
    });
  }

  activeRootElement.querySelectorAll('input[data-color-key]').forEach((colorPicker) => {
    colorPicker.addEventListener('input', (event) => {
      const colorKey = event.target.getAttribute('data-color-key');
      const colorValue = event.target.value;
      if (!colorKey || !colorValue) {
        return;
      }

      if (uiState.themePreset !== 'custom') {
        uiState.themeCustom = getActiveCustomColors();
        uiState.themePreset = 'custom';
        activeRootElement.querySelectorAll('.preset-chip.active').forEach((chip) => {
          chip.classList.remove('active');
        });
      }

      uiState.themeCustom[colorKey] = colorValue;
      const hexLabel = activeRootElement.querySelector(`[data-color-hex="${colorKey}"]`);
      if (hexLabel) {
        hexLabel.textContent = colorValue;
      }
      applyThemePreferences();
    });

    colorPicker.addEventListener('change', () => {
      void persistUiPreferences();
    });
  });
}

/**
 * Перерисовывает весь дашборд Accounts внутри Shadow DOM.
 */
function renderDashboard() {
  if (!activeRootElement || !activeShadowRoot) {
    return;
  }

  const dictionary = getDictionary();
  const nowMs = Date.now();
  const dashboard = uiState.dashboard;
  const isConnected = Boolean(dashboard?.connected ?? true);
  const totalAccounts = dashboard?.totalAccounts ?? 0;
  const visibleAccounts = getFilteredSortedAccounts();

  const toastHtml = uiState.toast
    ? `<div class="toast ${uiState.toast.kind}">${escapeHtml(uiState.toast.message)}</div>`
    : '';

  activeRootElement.innerHTML = `
    <div class="page-scroll">
      <div class="app-shell">
        ${renderTopBar(dictionary, totalAccounts)}
        ${renderBanners(dictionary, dashboard, isConnected)}
        ${renderToolbar(dictionary, totalAccounts)}
        ${renderDashboardBody(dictionary, dashboard, totalAccounts, visibleAccounts, nowMs)}
      </div>
    </div>
    ${renderSwitchModal()}
    ${renderDeleteModal()}
    ${renderThemeModal()}
    ${renderOAuthModal()}
    ${toastHtml}
  `;

  bindDynamicInputHandlers();
}

// ============================================================================
// 6. Обработчики пользовательских действий и жизненный цикл мода
// ============================================================================

/**
 * Обрабатывает клики по кнопкам темы и переключения языка.
 */
function handleThemeAndLanguageAction(action, targetElement, event) {
  if (action === 'toggle-lang') {
    const nextLang = getActiveLocale() === 'ru' ? 'en' : 'ru';
    uiState.langMode = nextLang;
    pageHandle.update?.({ label: resolveSidebarLabel(uiState.customSidebarLabel, getActiveLocale()) });
    renderDashboard();
    void ctx.settings.set('lang', uiState.langMode).catch(() => {
      // Настройка языка сохранится локально в ui-preferences.json даже при ошибке хоста
    });
    void persistUiPreferences();
    return true;
  }

  if (action === 'open-theme') {
    uiState.isThemeModalOpen = true;
    renderDashboard();
    return true;
  }

  if (action === 'close-theme-modal' || (action === 'close-theme-backdrop' && event.target === targetElement)) {
    uiState.isThemeModalOpen = false;
    renderDashboard();
    void persistUiPreferences();
    return true;
  }

  if (action === 'select-preset') {
    const presetName = targetElement.getAttribute('data-preset');
    if (presetName && (presetName === 'auto' || THEME_PRESETS[presetName])) {
      uiState.themePreset = presetName;
      if (THEME_PRESETS[presetName]) {
        uiState.themeCustom = { ...THEME_PRESETS[presetName] };
      }
      applyThemePreferences();
      renderDashboard();
      void ctx.settings.set('themePreset', presetName).catch(() => {
        // Ошибку записи в общие настройки игнорируем — локальный файл преференсов обновится отдельно
      });
      void persistUiPreferences();
    }
    return true;
  }

  if (action === 'reset-theme') {
    uiState.themePreset = 'auto';
    uiState.themeCustom = { ...THEME_PRESETS.neutral };
    applyThemePreferences();
    renderDashboard();
    void ctx.settings.set('themePreset', 'auto').catch(() => {
      // Ошибку записи в общие настройки игнорируем — локальный файл преференсов обновится отдельно
    });
    void persistUiPreferences();
    return true;
  }

  return false;
}

/**
 * Обрабатывает клики по модальным окнам переключения и удаления аккаунта.
 */
function handleAccountModalAction(action, accountId, targetElement, event) {
  if (action === 'open-switch' && accountId) {
    const account = uiState.dashboard?.accounts?.find((item) => item.id === accountId) || null;
    if (!account) {
      return true;
    }
    if (uiState.shouldAutoRestartOnSwitch) {
      void performAccountSwitch(account, true);
    } else {
      uiState.switchModalAccount = account;
      renderDashboard();
    }
    return true;
  }

  if (action === 'close-modal' || (action === 'close-modal-backdrop' && event.target === targetElement && !uiState.isSwitchingAccount)) {
    uiState.switchModalAccount = null;
    renderDashboard();
    return true;
  }

  if (action === 'confirm-switch') {
    void handleConfirmSwitch();
    return true;
  }

  if (action === 'open-delete' && accountId) {
    const account = uiState.dashboard?.accounts?.find((item) => item.id === accountId) || null;
    if (account) {
      uiState.deleteModalAccount = account;
      renderDashboard();
    }
    return true;
  }

  if (action === 'close-delete-modal' || (action === 'close-delete-backdrop' && event.target === targetElement && !uiState.isDeletingAccount)) {
    uiState.deleteModalAccount = null;
    renderDashboard();
    return true;
  }

  if (action === 'confirm-delete') {
    void handleConfirmDelete();
    return true;
  }

  if (action === 'open-oauth-settings') {
    openOAuthModal({ reason: 'settings', pendingAction: null });
    return true;
  }

  const isOAuthBusy = uiState.isSavingOAuthConfig || uiState.isClearingOAuthConfig;
  if (
    action === 'close-oauth-modal' ||
    (action === 'close-oauth-backdrop' && event.target === targetElement && !isOAuthBusy)
  ) {
    closeOAuthModal();
    return true;
  }

  if (action === 'save-oauth-config') {
    void handleSaveOAuthConfig();
    return true;
  }

  if (action === 'clear-oauth-config') {
    void handleClearOAuthConfig();
    return true;
  }

  return false;
}

/**
 * Единый делегированный обработчик кликов по `[data-action]` внутри Shadow DOM.
 */
function handleActionClick(event) {
  const targetElement = event.target?.closest?.('[data-action]');
  if (!targetElement) {
    return;
  }

  const action = targetElement.getAttribute('data-action');
  const accountId = targetElement.getAttribute('data-id');

  if (handleThemeAndLanguageAction(action, targetElement, event)) {
    return;
  }
  if (handleAccountModalAction(action, accountId, targetElement, event)) {
    return;
  }

  if (action === 'add-oauth') {
    void handleAddOAuth();
  } else if (action === 'import-current') {
    void handleImportCurrentAccount();
  } else if (action === 'refresh-all') {
    void handleRefreshQuota('all');
  } else if (action === 'refresh-one' && accountId) {
    void handleRefreshQuota(accountId);
  } else if (action === 'reload-dashboard') {
    void reloadDashboard({ allowRetry: false });
  } else if (action === 'stop-oauth-watch') {
    stopOAuthWatch();
    renderDashboard();
  } else if (action === 'dismiss-error') {
    uiState.errorBanner = null;
    renderDashboard();
  } else if (action === 'toggle-models' && accountId) {
    if (uiState.expandedModels.has(accountId)) {
      uiState.expandedModels.delete(accountId);
    } else {
      uiState.expandedModels.add(accountId);
    }
    renderDashboard();
  } else if (action === 'copy-email') {
    const email = targetElement.getAttribute('data-email');
    if (email && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(email).then(
        () => showToast(getDictionary().copiedEmail, 'ok'),
        () => {
          // Если буфер обмена заблокирован политикой окна, молча пропускаем уведомление
        }
      );
    }
  }
}

/**
 * Останавливает все таймеры страницы при закрытии вкладки Accounts.
 */
function cleanupPageTimersAndSubscriptions() {
  stopOAuthWatch();
  stopAutoRefreshTimer();

  if (activeTickTimer) {
    clearInterval(activeTickTimer);
    activeTickTimer = null;
  }

  if (uiState.toastTimer) {
    clearTimeout(uiState.toastTimer);
    uiState.toastTimer = null;
  }
}

/**
 * Останавливает фоновую подписку на Redux при выгрузке или hot-reload мода.
 */
function cleanupBackgroundReduxSync() {
  if (backgroundReduxDebounceTimer) {
    clearTimeout(backgroundReduxDebounceTimer);
    backgroundReduxDebounceTimer = null;
  }
  if (backgroundReduxAttachTimer) {
    clearInterval(backgroundReduxAttachTimer);
    backgroundReduxAttachTimer = null;
  }
  if (backgroundReduxUnsubscribe) {
    try {
      backgroundReduxUnsubscribe();
    } catch {
      // Игнорируем ошибку отписки при уже пересозданном Redux-сторе
    }
    backgroundReduxUnsubscribe = null;
  }
  backgroundReduxStore = null;
}

/**
 * Обрабатывает обновление квот из Redux: сохраняет реальные 5ч/7д значения на диск даже
 * когда вкладка Accounts закрыта, а если открыта — сразу обновляет карточки.
 */
function handleReduxQuotaChange() {
  if (document.hidden) {
    return;
  }

  const liveQuota = readLiveReduxAccountQuota();
  if (!liveQuota || liveQuota.signature === lastReduxQuotaSignature) {
    return;
  }

  if (activeRootElement && uiState.dashboard) {
    const hasChanged = applyLiveReduxOverlay({ shouldPersist: true });
    if (hasChanged && !isUserInteractingWithOverlayOrSearch()) {
      renderDashboard();
    }
    return;
  }

  lastReduxQuotaSignature = liveQuota.signature;
  persistLiveReduxQuota(liveQuota);
}

/**
 * Подключает фонового слушателя к Redux-стору Antigravity (работает постоянно,
 * пока активен мод, чтобы реальные недельные квоты активного аккаунта сохранялись
 * на диск даже во время обычного общения в чате).
 */
function ensureBackgroundReduxSubscription() {
  try {
    const reduxStore = ctx.state.findReduxStore?.();
    if (typeof reduxStore?.subscribe !== 'function') {
      return false;
    }

    if (backgroundReduxStore === reduxStore && backgroundReduxUnsubscribe) {
      return true;
    }

    if (backgroundReduxUnsubscribe) {
      try {
        backgroundReduxUnsubscribe();
      } catch {
        // Старый Redux-стор мог быть уже размонтирован
      }
      backgroundReduxUnsubscribe = null;
    }

    backgroundReduxStore = reduxStore;
    backgroundReduxUnsubscribe = reduxStore.subscribe(() => {
      if (backgroundReduxDebounceTimer) {
        return;
      }
      backgroundReduxDebounceTimer = setTimeout(() => {
        backgroundReduxDebounceTimer = null;
        handleReduxQuotaChange();
      }, REDUX_SYNC_DEBOUNCE_MS);
    });

    // Сразу захватываем уже загруженный снимок квот при старте мода
    handleReduxQuotaChange();
    return true;
  } catch {
    // Если Redux-стор ещё не смонтирован, повторим подключение чуть позже
    return false;
  }
}

const initialSidebarLabel = resolveSidebarLabel(uiState.customSidebarLabel, getActiveLocale());

if (!ensureBackgroundReduxSubscription()) {
  backgroundReduxAttachTimer = setInterval(() => {
    if (ensureBackgroundReduxSubscription() && backgroundReduxAttachTimer) {
      clearInterval(backgroundReduxAttachTimer);
      backgroundReduxAttachTimer = null;
    }
  }, REDUX_ATTACH_RETRY_MS);
}

const pageHandle = ctx.slots.registerSidebarPage({
  id: 'accounts',
  label: initialSidebarLabel,
  iconSvg: SIDEBAR_ICON_SVG,
  order: SIDEBAR_PAGE_ORDER,
  render(hostElement) {
    const shadowRoot = hostElement.attachShadow({ mode: 'open' });
    const styleElement = document.createElement('style');
    styleElement.textContent = SHADOW_CSS;

    const appRootElement = document.createElement('div');
    appRootElement.style.width = '100%';
    appRootElement.style.height = '100%';
    appRootElement.style.position = 'relative';
    shadowRoot.append(styleElement, appRootElement);

    activeShadowRoot = shadowRoot;
    activeHostElement = hostElement;
    activeRootElement = appRootElement;

    appRootElement.addEventListener('click', handleActionClick);
    applyThemePreferences();
    renderDashboard();
    void reloadDashboard();
    syncAutoRefreshTimer();
    ensureBackgroundReduxSubscription();

    activeTickTimer = setInterval(() => {
      if (document.hidden || !uiState.dashboard || isUserInteractingWithOverlayOrSearch()) {
        return;
      }
      applyLiveReduxOverlay({ shouldPersist: true });
      renderDashboard();
    }, COUNTDOWN_TICK_INTERVAL_MS);

    return () => {
      cleanupPageTimersAndSubscriptions();
      appRootElement.removeEventListener('click', handleActionClick);
      activeShadowRoot = null;
      activeHostElement = null;
      activeRootElement = null;
    };
  },
});

ctx.i18n?.onChange?.((nextLocale) => {
  uiState.hostLocale = nextLocale === 'en' ? 'en' : 'ru';
  pageHandle.update?.({ label: resolveSidebarLabel(uiState.customSidebarLabel, getActiveLocale()) });
  renderDashboard();
});

ctx.settings.onChange((nextSettings) => {
  uiState.langMode = normalizeLangMode(nextSettings.lang);
  if (typeof nextSettings.sidebarLabel === 'string') {
    uiState.customSidebarLabel = nextSettings.sidebarLabel.trim();
  }
  pageHandle.update?.({ label: resolveSidebarLabel(uiState.customSidebarLabel, getActiveLocale()) });

  if (nextSettings.defaultSort) {
    uiState.sortBy = nextSettings.defaultSort;
  }

  uiState.isAutoRefreshEnabled = nextSettings.autoRefresh !== false;
  uiState.autoRefreshSeconds = Math.max(
    MIN_AUTO_REFRESH_SECONDS,
    Number(nextSettings.autoRefreshSeconds ?? DEFAULT_AUTO_REFRESH_SECONDS)
  );
  uiState.shouldAutoRestartOnSwitch = Boolean(nextSettings.restartAfterSwitch);

  if (nextSettings.themePreset && (nextSettings.themePreset === 'auto' || THEME_PRESETS[nextSettings.themePreset])) {
    uiState.themePreset = nextSettings.themePreset;
    if (THEME_PRESETS[nextSettings.themePreset]) {
      uiState.themeCustom = { ...THEME_PRESETS[nextSettings.themePreset] };
    }
  }

  syncAutoRefreshTimer();
  applyThemePreferences();
  renderDashboard();
});

ctx.settings.onAction('refreshNow', () => {
  void handleRefreshQuota('all', { isSilent: !pageHandle.isOpen?.() });
});

ctx.settings.onAction('configureOAuth', () => {
  openOAuthModal({ reason: 'settings', pendingAction: null });
  if (!pageHandle.isOpen?.()) {
    pageHandle.open?.();
  }
});

ctx.onDispose(() => {
  cleanupPageTimersAndSubscriptions();
  cleanupBackgroundReduxSync();
});

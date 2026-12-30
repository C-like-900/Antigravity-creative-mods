/**
 * Antigravity Creative Mod (tokens) — Интерфейс дашборда расхода токенов.
 *
 * Регистрирует пункт «Tokens» в левом сайдбаре через ctx.slots.registerSidebarPage и рендерит
 * аналитику в изолированном Shadow DOM (0 MCP-инструментов, 0 токенов контекста):
 * - 3 вкладки: «Обзор», «Модели и проекты», «История»;
 * - интеграция с модом Accounts через ctx.mods (выбор аккаунта в шапке, drill-down и история диалогов);
 * - интеграция с Pixel Ember через ctx.mods для огненной палитры тепловой карты;
 * - SVG-графики (Линия / Столбцы) с мгновенным hover-тултипом и кликом для drill-down;
 * - 4-уровневая тепловая карта активности (дни / недели / месяцы / годы) и экспорт в Markdown.
 *
 * Важно: файл выполняется ядром как единый скрипт через new Function('ctx', 'Creative', code),
 * поэтому здесь нет import/export, а все стили изолированы внутри Shadow DOM.
 */

// ============================================================================
// 1. Константы, словари локализации, иконки и стили Shadow DOM
// ============================================================================

const SIDEBAR_PAGE_ID = 'tokens';
const SIDEBAR_PAGE_ORDER = 20;
const DEFAULT_SIDEBAR_LABELS = {
  ru: 'Токены',
  en: 'Tokens',
};

const ACCOUNTS_MOD_ID = 'accounts';
const PIXEL_EMBER_MOD_ID = 'pixel-ember';

const RPC_ANALYTICS_TIMEOUT_MS = 30000;
const PREFERENCES_SAVE_DEBOUNCE_MS = 180;
const TOAST_VISIBLE_DURATION_MS = 2400;
const REDUX_ATTACH_RETRY_DELAY_MS = 3000;

const FILTER_ALL = 'all';
const NO_WORKSPACE_ID = '__none__';
const UNKNOWN_MODEL_ID = 'unknown';

const ONE_BILLION = 1_000_000_000;
const ONE_MILLION = 1_000_000;
const ONE_THOUSAND = 1_000;

// Размеры и отступы основного SVG-графика (в единицах viewBox).
const MAIN_CHART_WIDTH_PX = 920;
const MAIN_CHART_HEIGHT_PX = 250;
const MAIN_CHART_PAD_LEFT_PX = 50;
const MAIN_CHART_PAD_RIGHT_PX = 14;
const MAIN_CHART_PAD_TOP_PX = 14;
const MAIN_CHART_PAD_BOTTOM_PX = 28;
const MAIN_CHART_HEADROOM_FACTOR = 1.12;
const MAIN_CHART_MAX_X_LABELS = 8;
const MAIN_CHART_DOTS_THRESHOLD = 45;
const MAIN_CHART_GRID_FRACTIONS = [0, 0.25, 0.5, 0.75, 1];

// Размеры мини-графика активности по часам суток (00–23).
const HOURLY_CHART_WIDTH_PX = 520;
const HOURLY_CHART_HEIGHT_PX = 130;
const HOURLY_CHART_PAD_X_PX = 8;
const HOURLY_CHART_PAD_TOP_PX = 10;
const HOURLY_CHART_PAD_BOTTOM_PX = 22;
const HOURS_PER_DAY = 24;

// Параметры позиционирования плавающего тултипа и лимиты отображения списков.
const TOOLTIP_EDGE_PADDING_PX = 12;
const TOOLTIP_OFFSET_X_PX = 14;
const TOOLTIP_OFFSET_Y_PX = 12;
const TOOLTIP_FALLBACK_WIDTH_PX = 200;
const TOOLTIP_FALLBACK_HEIGHT_PX = 110;

const DETAIL_MAX_MODELS = 5;
const DETAIL_MAX_CONVERSATIONS = 6;
const BREAKDOWN_MAX_ROWS = 12;
const MARKDOWN_EXPORT_MAX_ROWS = 40;
const EMBER_HOT_GLOW_THRESHOLD = 0.85;

const VALID_HEATMAP_UNITS = ['day', 'week', 'month', 'year'];

const SHORT_MONTHS_LOWER = {
  ru: ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
};

const SHORT_MONTHS_TITLE = {
  ru: ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
};

const I18N = {
  ru: {
    title: 'Токены',
    navOverview: 'Обзор',
    navBreakdown: 'Модели и проекты',
    navHistory: 'История',
    refresh: 'Обновить',
    themeBtn: 'Тема',
    langTitleAuto: (code) => `Язык: Авто (${code})`,
    langTitleManual: (code) => `Язык: ${code}`,
    subagentTitle: 'Сабагент',
    copyReport: 'Копировать',
    copiedReport: 'Отчёт скопирован',
    gHour: 'Час',
    gDay: 'День',
    gWeek: 'Неделя',
    gMonth: 'Месяц',
    r24h: '24ч',
    r7d: '7д',
    r30d: '30д',
    r90d: '90д',
    rAll: 'Всё',
    chartLine: 'Линия',
    chartBar: 'Столбцы',
    withCache: 'С кэшем',
    freshOnly: 'Без кэша',
    allModels: 'Все модели',
    allWorkspaces: 'Все проекты',
    outsideProject: 'Вне проекта',
    allAccounts: 'Все аккаунты',
    accountsTitle: 'Аккаунты',
    resetFilters: 'Сбросить',
    kpiToday: 'Сегодня',
    kpiPeriod: 'За период',
    kpiAvg: 'В среднем / день',
    kpiCache: 'Кэш',
    reqs: (count) => `${count} запр.`,
    chats: (count) => `${count} чат.`,
    activeDays: (count) => `${count} акт. дн.`,
    vsYesterday: (deltaPct) => `${deltaPct >= 0 ? '+' : ''}${deltaPct}%`,
    peak: 'Пик',
    total: 'Всего',
    fresh: 'Свежие',
    input: 'Input',
    cache: 'Cache',
    output: 'Output',
    heatmapTitle: 'Активность',
    hmDays: 'Дни',
    hmWeeks: 'Недели',
    hmMonths: 'Месяцы',
    hmYears: 'Годы',
    clickForDetails: 'Клик — чаты и модели',
    detailModels: 'Модели',
    detailChats: 'Диалоги',
    detailAccounts: 'Аккаунты',
    close: 'Закрыть',
    hourlyTitle: 'По часам суток (00–23)',
    peakAt: (hourNumber) => `Пик в ${String(hourNumber).padStart(2, '0')}:00`,
    modelsTitle: 'Модели',
    workspacesTitle: 'Проекты',
    clickFilter: 'клик — фильтр',
    tabPeriods: 'По периодам',
    tabChats: 'Диалоги',
    searchChats: 'Поиск диалогов...',
    colPeriod: 'Период',
    colReqs: 'Запросы',
    colChats: 'Чаты',
    colChat: 'Диалог',
    colProject: 'Проект',
    colModel: 'Модель',
    colAccount: 'Аккаунт',
    colDate: 'Дата',
    untitled: 'Без названия',
    unknownModel: 'Не указана',
    noData: 'Нет данных за выбранный период',
    loading: 'Загрузка статистики...',
    themeModalTitle: 'Тема и цвета',
    themeModalSub:
      'По умолчанию мод подстраивается под активную тему Antigravity и Pixel Ember. Можно выбрать пресет или настроить цвета.',
    presetAuto: 'Авто (Antigravity)',
    presetEmber: 'Pixel Ember',
    presetNeutral: 'Нейтральный',
    presetLight: 'Светлый',
    presetOcean: 'Океан',
    presetEmerald: 'Изумруд',
    presetAmethyst: 'Аметист',
    customColors: 'Свои цвета',
    colorAccent: 'Акцент',
    colorBgPage: 'Фон',
    colorBgSurface: 'Карточки',
    colorTextMain: 'Текст',
    colorBorder: 'Рамки',
    themeReset: 'Сбросить (Авто)',
    themeDone: 'Готово',
  },
  en: {
    title: 'Tokens',
    navOverview: 'Overview',
    navBreakdown: 'Models & Projects',
    navHistory: 'History',
    refresh: 'Refresh',
    themeBtn: 'Theme',
    langTitleAuto: (code) => `Language: Auto (${code})`,
    langTitleManual: (code) => `Language: ${code}`,
    subagentTitle: 'Subagent',
    copyReport: 'Copy',
    copiedReport: 'Report copied',
    gHour: 'Hour',
    gDay: 'Day',
    gWeek: 'Week',
    gMonth: 'Month',
    r24h: '24h',
    r7d: '7d',
    r30d: '30d',
    r90d: '90d',
    rAll: 'All',
    chartLine: 'Line',
    chartBar: 'Bars',
    withCache: 'With cache',
    freshOnly: 'Fresh only',
    allModels: 'All models',
    allWorkspaces: 'All projects',
    outsideProject: 'Outside project',
    allAccounts: 'All accounts',
    accountsTitle: 'Accounts',
    resetFilters: 'Reset',
    kpiToday: 'Today',
    kpiPeriod: 'Period total',
    kpiAvg: 'Daily average',
    kpiCache: 'Cache hit',
    reqs: (count) => `${count} reqs`,
    chats: (count) => `${count} chats`,
    activeDays: (count) => `${count} active d`,
    vsYesterday: (deltaPct) => `${deltaPct >= 0 ? '+' : ''}${deltaPct}%`,
    peak: 'Peak',
    total: 'Total',
    fresh: 'Fresh',
    input: 'Input',
    cache: 'Cache',
    output: 'Output',
    heatmapTitle: 'Activity',
    hmDays: 'Days',
    hmWeeks: 'Weeks',
    hmMonths: 'Months',
    hmYears: 'Years',
    clickForDetails: 'Click for chats & models',
    detailModels: 'Models',
    detailChats: 'Conversations',
    detailAccounts: 'Accounts',
    close: 'Close',
    hourlyTitle: 'By hour of day (00–23)',
    peakAt: (hourNumber) => `Peak at ${String(hourNumber).padStart(2, '0')}:00`,
    modelsTitle: 'Models',
    workspacesTitle: 'Projects',
    clickFilter: 'click to filter',
    tabPeriods: 'By period',
    tabChats: 'Conversations',
    searchChats: 'Search conversations...',
    colPeriod: 'Period',
    colReqs: 'Requests',
    colChats: 'Chats',
    colChat: 'Conversation',
    colProject: 'Project',
    colModel: 'Model',
    colAccount: 'Account',
    colDate: 'Date',
    untitled: 'Untitled',
    unknownModel: 'Unrecorded',
    noData: 'No data for the selected range',
    loading: 'Loading token stats...',
    themeModalTitle: 'Theme & Colors',
    themeModalSub:
      'Adapts live to your Antigravity & Pixel Ember theme by default. Pick a preset or customize colors.',
    presetAuto: 'Auto (Antigravity)',
    presetEmber: 'Pixel Ember',
    presetNeutral: 'Neutral',
    presetLight: 'Light',
    presetOcean: 'Ocean',
    presetEmerald: 'Emerald',
    presetAmethyst: 'Amethyst',
    customColors: 'Custom colors',
    colorAccent: 'Accent',
    colorBgPage: 'Background',
    colorBgSurface: 'Cards',
    colorTextMain: 'Text',
    colorBorder: 'Borders',
    themeReset: 'Reset (Auto)',
    themeDone: 'Done',
  },
};

const SIDEBAR_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M3.5 19.5h17"/>' +
  '<path d="M5.5 15.5 9.5 11l4 2.5 5-7"/>' +
  '<circle cx="5.5" cy="15.5" r="1.4" fill="currentColor" stroke="none"/>' +
  '<circle cx="9.5" cy="11" r="1.4" fill="currentColor" stroke="none"/>' +
  '<circle cx="13.5" cy="13.5" r="1.4" fill="currentColor" stroke="none"/>' +
  '<circle cx="18.5" cy="6.5" r="1.4" fill="currentColor" stroke="none"/>' +
  '</svg>';

const REFRESH_ICON_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M21 12a9 9 0 1 1-2.64-6.36"/>' +
  '<polyline points="21 3 21 9 15 9"/>' +
  '</svg>';

const PALETTE_ICON_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
  '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/>' +
  '<circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/>' +
  '<circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/>' +
  '<circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/>' +
  '<path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>' +
  '</svg>';

const THEME_PRESETS = {
  ember: {
    scheme: 'dark',
    bgPage: '#16120e',
    bgSurface: '#1e1813',
    textMain: '#fff2e5',
    accent: '#fa8616',
    border: '#4a3220',
    seriesOutput: '#f9cc22',
    seriesCache: '#d95b3c',
  },
  neutral: {
    scheme: 'dark',
    bgPage: '#111214',
    bgSurface: '#181a1f',
    textMain: '#eceef2',
    accent: '#3b82f6',
    border: '#2e333d',
    seriesOutput: '#22c55e',
    seriesCache: '#8b5cf6',
  },
  light: {
    scheme: 'light',
    bgPage: '#f6f7f9',
    bgSurface: '#ffffff',
    textMain: '#111827',
    accent: '#ea580c',
    border: '#d1d5db',
    seriesOutput: '#ca8a04',
    seriesCache: '#dc2626',
  },
  ocean: {
    scheme: 'dark',
    bgPage: '#0b111b',
    bgSurface: '#111a28',
    textMain: '#e8f1fb',
    accent: '#0ea5e9',
    border: '#22334c',
    seriesOutput: '#34d399',
    seriesCache: '#818cf8',
  },
  emerald: {
    scheme: 'dark',
    bgPage: '#0b1411',
    bgSurface: '#111f1a',
    textMain: '#e8f5ef',
    accent: '#10b981',
    border: '#1f3a30',
    seriesOutput: '#facc15',
    seriesCache: '#38bdf8',
  },
  amethyst: {
    scheme: 'dark',
    bgPage: '#120e1a',
    bgSurface: '#1b1526',
    textMain: '#f1ecfa',
    accent: '#a855f7',
    border: '#342848',
    seriesOutput: '#f59e0b',
    seriesCache: '#ec4899',
  },
};

// Опорные точки градиента огненной тепловой карты (Pixel Ember): от тёмного угля до яркого жёлтого.
const EMBER_HEAT_STOPS = [
  { position: 0.0, rgb: [28, 13, 10] },
  { position: 0.2, rgb: [102, 18, 9] },
  { position: 0.45, rgb: [202, 36, 10] },
  { position: 0.74, rgb: [250, 134, 22] },
  { position: 1.0, rgb: [249, 204, 34] },
];

const EMBER_HEAT_CSS_VARS = {
  '--heat-empty': '#130f0c',
  '--heat-1': '#5a1208',
  '--heat-2': '#b8220a',
  '--heat-3': '#ef440c',
  '--heat-4': '#fa8616',
  '--heat-5': '#f9cc22',
};

const CUSTOM_CSS_VAR_NAMES = [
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
  '--series-output',
  '--series-cache',
  '--heat-empty',
  '--heat-1',
  '--heat-2',
  '--heat-3',
  '--heat-4',
  '--heat-5',
];

const SHADOW_CSS = `
/* ── Базовые переменные и тема ───────────────────────────────────────────── */
:host {
  display: block;
  width: 100%;
  height: 100%;
  position: relative;
  color-scheme: dark;
  --bg-page: var(--background, #16120e);
  --bg-surface: var(--card, #201a15);
  --bg-surface-hover: var(--secondary, #2b231d);
  --bg-elevated: var(--sidebar, #241e19);
  --text-main: var(--foreground, #fff2e5);
  --text-muted: var(--muted-foreground, #bfa994);
  --text-subtle: var(--placeholder, var(--muted-foreground, #84715f));
  --border-subtle: var(--border, rgba(250, 134, 22, 0.16));
  --border-strong: var(--card-border, var(--border, rgba(250, 134, 22, 0.34)));
  --accent: var(--primary, #fa8616);
  --accent-soft: color-mix(in srgb, var(--accent) 14%, transparent);
  --accent-soft-hover: color-mix(in srgb, var(--accent) 22%, transparent);
  --accent-border: color-mix(in srgb, var(--accent) 52%, transparent);
  --accent-border-soft: color-mix(in srgb, var(--accent) 28%, transparent);
  --series-input: var(--accent);
  --series-output: var(--warning, #f9cc22);
  --series-cache: var(--code-foreground, #d95b3c);
  --heat-empty: color-mix(in srgb, var(--text-main) 5%, var(--bg-page));
  --heat-1: color-mix(in srgb, var(--accent) 26%, var(--heat-empty));
  --heat-2: color-mix(in srgb, var(--accent) 46%, var(--heat-empty));
  --heat-3: color-mix(in srgb, var(--accent) 66%, var(--heat-empty));
  --heat-4: color-mix(in srgb, var(--accent) 84%, var(--heat-empty));
  --heat-5: var(--accent);
  --ok: #84cc16;
  --ok-text: var(--success, #a9dc52);
  --track-bg: color-mix(in srgb, var(--text-main) 9%, transparent);
  --radius-sm: 8px;
  --radius-md: 12px;
  --radius-lg: 14px;
  --font-family: inherit;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

:host([data-theme="light"]) {
  color-scheme: light;
  --series-output: #ca8a04;
  --series-cache: #dc2626;
  --ok-text: #15803d;
  --track-bg: rgba(17, 24, 39, 0.08);
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

/* ── Контейнер страницы и полоса прокрутки ───────────────────────────────── */
.page-scroll {
  width: 100%;
  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  background: var(--bg-page);
  color: var(--text-main);
  font-family: var(--font-family);
  font-size: 13.5px;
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
  max-width: 1080px;
  margin: 0 auto;
  padding: 20px 24px 36px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

@media (max-width: 680px) {
  .app-shell {
    padding: 12px 14px 24px;
  }
}

.num {
  font-variant-numeric: tabular-nums;
}

/* ── Верхняя панель и навигация ──────────────────────────────────────────── */
.topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 9px;
}

.brand-icon {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: var(--accent-soft);
  border: 1px solid var(--accent-border-soft);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--accent);
}

.brand h1 {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
  letter-spacing: -0.015em;
}

.nav-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 10px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
}

.nav-tab {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 550;
  padding: 5px 13px;
  border-radius: 7px;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}

.nav-tab:hover:not(.active) {
  color: var(--text-main);
}

.nav-tab.active {
  background: var(--accent-soft);
  color: var(--accent);
}

.header-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

/* ── Кнопки и базовые элементы управления ────────────────────────────────── */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.btn:hover:not(:disabled) {
  background: var(--bg-surface-hover);
  border-color: var(--border-strong);
  color: var(--text-main);
}

.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-icon {
  width: 30px;
  padding: 0;
}

.btn-primary {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--primary-foreground, #16120e);
  font-weight: 650;
}

.btn-primary:hover:not(:disabled) {
  filter: brightness(1.08);
  background: var(--accent);
  color: var(--primary-foreground, #16120e);
}

.btn-accent {
  background: var(--accent-soft);
  border-color: var(--accent-border-soft);
  color: var(--accent);
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* ── Выпадающий список выбора аккаунта в шапке и бейджи в drill-down ─────── */
.account-dropdown {
  position: relative;
  display: inline-flex;
}

.account-trigger {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  max-width: 248px;
  padding: 0 9px 0 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  color: var(--text-main);
  font-family: inherit;
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.account-trigger:hover {
  background: var(--bg-surface-hover);
  border-color: var(--border-strong);
}

.account-trigger.filtered {
  border-color: var(--accent-border);
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-surface));
  color: var(--accent);
}

.account-trigger-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-trigger-val {
  color: var(--text-muted);
  font-weight: 600;
  flex-shrink: 0;
}

.account-trigger.filtered .account-trigger-val {
  color: var(--accent);
}

.account-chevron {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  color: var(--text-subtle);
  transition: transform 0.14s ease;
}

.account-dropdown.open .account-chevron {
  transform: rotate(180deg);
}

.account-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 160;
  min-width: 272px;
  max-width: 340px;
  padding: 5px;
  border-radius: 10px;
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  box-shadow: 0 16px 38px rgba(0, 0, 0, 0.52);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.account-menu-sep {
  height: 1px;
  background: var(--border-subtle);
  margin: 3px 4px;
}

.account-option {
  appearance: none;
  width: 100%;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-main);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  padding: 7px 9px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  cursor: pointer;
  transition: background 0.1s ease, border-color 0.1s ease;
}

.account-option:hover {
  background: var(--bg-surface-hover);
}

.account-option.active {
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-surface));
  border-color: var(--accent-border-soft);
}

.account-option-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.account-option-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 1px;
}

.account-option-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 550;
  color: var(--text-main);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-option.active .account-option-title {
  color: var(--accent);
}

.account-option-sub {
  font-size: 10.5px;
  color: var(--text-subtle);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-option-plan {
  font-size: 9.5px;
  font-weight: 650;
  padding: 1px 4.5px;
  border-radius: 4px;
  background: var(--accent-soft);
  color: var(--accent);
  flex-shrink: 0;
}

.account-option-val {
  font-weight: 650;
  font-size: 12px;
  color: var(--text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}

.account-option.active .account-option-val {
  color: var(--accent);
}

.detail-accounts-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.detail-account-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border-radius: 7px;
  background: var(--bg-page);
  border: 1px solid var(--border-subtle);
  font-size: 11.5px;
  color: var(--text-muted);
}

.detail-account-pill strong {
  color: var(--text-main);
}

/* ── Карточки KPI (сводка вверху обзора) ─────────────────────────────────── */
.summary-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 720px) {
  .summary-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.stat-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  padding: 13px 15px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.stat-label {
  font-size: 11.5px;
  color: var(--text-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.stat-delta {
  font-size: 11px;
  font-weight: 600;
  color: var(--accent);
}

.stat-delta.down {
  color: var(--ok-text);
}

.stat-value {
  font-size: 23px;
  font-weight: 700;
  letter-spacing: -0.025em;
  line-height: 1.15;
  color: var(--text-main);
}

.stat-sub {
  font-size: 11.5px;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ── Панели, сегмент-контролы и селекты фильтров ─────────────────────────── */
.panel {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.panel-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.panel-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-main);
}

.panel-sub {
  font-size: 12px;
  color: var(--text-subtle);
}

.toolbar-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.seg {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 8px;
  background: var(--bg-page);
  border: 1px solid var(--border-subtle);
  gap: 1px;
}

.seg-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  font-weight: 550;
  padding: 4px 9px;
  border-radius: 6px;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, color 0.12s ease;
}

.seg-btn:hover:not(.active) {
  color: var(--text-main);
}

.seg-btn.active {
  background: var(--accent-soft);
  color: var(--accent);
}

.select-pill,
.text-input {
  appearance: none;
  height: 28px;
  background: var(--bg-page);
  color: var(--text-muted);
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  padding: 0 10px;
  font-family: inherit;
  font-size: 12px;
  outline: none;
  transition: border-color 0.12s ease, color 0.12s ease;
}

.select-pill {
  padding-right: 24px;
  cursor: pointer;
  max-width: 175px;
  background-image:
    linear-gradient(45deg, transparent 50%, var(--text-subtle) 50%),
    linear-gradient(135deg, var(--text-subtle) 50%, transparent 50%);
  background-position:
    calc(100% - 12px) 50%,
    calc(100% - 7px) 50%;
  background-size:
    4.5px 4.5px,
    4.5px 4.5px;
  background-repeat: no-repeat;
}

.select-pill.filtered {
  border-color: var(--accent-border);
  color: var(--accent);
  background-color: color-mix(in srgb, var(--accent) 14%, var(--bg-surface));
}

.select-pill option {
  background-color: var(--bg-surface);
  color: var(--text-main);
}

.select-pill:focus,
.text-input:focus {
  border-color: var(--accent-border);
  color: var(--text-main);
}

/* ── Основной SVG-график и плавающий тултип ──────────────────────────────── */
.chart-wrap {
  position: relative;
  width: 100%;
  user-select: none;
}

.chart-svg {
  display: block;
  width: 100%;
  height: 250px;
  overflow: visible;
  cursor: crosshair;
}

.chart-grid-line {
  stroke: var(--border-subtle);
  stroke-width: 1;
  stroke-dasharray: 2 4;
}

.chart-axis-text {
  fill: var(--text-subtle);
  font-size: 11px;
  font-family: var(--font-mono);
}

.chart-hover-line {
  stroke: var(--accent-border);
  stroke-width: 1;
  stroke-dasharray: 3 3;
  pointer-events: none;
}

.chart-dot {
  pointer-events: none;
  transition: r 0.08s ease;
}

.float-tip {
  position: absolute;
  z-index: 200;
  pointer-events: none;
  min-width: 186px;
  padding: 9px 11px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--bg-page) 96%, var(--bg-surface));
  border: 1px solid var(--accent-border);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.5);
  color: var(--text-main);
  font-size: 12px;
  opacity: 0;
  transform: translateY(2px);
  transition: opacity 0.08s ease, transform 0.08s ease;
}

.float-tip.shown {
  opacity: 1;
  transform: translateY(0);
}

.ft-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 5px;
}

.ft-date {
  font-weight: 650;
  color: var(--text-main);
}

.ft-total {
  font-weight: 700;
  font-size: 13px;
  color: var(--accent);
}

.ft-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 1.5px 0;
  color: var(--text-muted);
  font-size: 11.5px;
}

.ft-row strong {
  color: var(--text-main);
  font-weight: 600;
}

.ft-dot {
  width: 7px;
  height: 7px;
  border-radius: 2px;
  display: inline-block;
  margin-right: 6px;
}

.ft-sep {
  height: 1px;
  background: var(--border-subtle);
  margin: 5px 0;
}

.ft-note {
  margin-top: 4px;
  font-size: 10.5px;
  color: var(--text-subtle);
}

/* ── Многоуровневая тепловая карта активности ────────────────────────────── */
.heatmap-grid {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  width: 100%;
}

.heatmap-grid.hm-day {
  grid-template-rows: repeat(7, 1fr);
  gap: 3px;
}

.heatmap-grid.hm-week {
  grid-template-rows: repeat(5, 1fr);
  gap: 4px;
}

.heatmap-grid.hm-month {
  grid-template-rows: repeat(3, 1fr);
  gap: 6px;
}

.heatmap-grid.hm-year {
  grid-template-rows: 1fr;
  gap: 10px;
}

.hm-cell {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 1;
  background: var(--heat-empty);
  box-shadow: inset 0 0 0 1px rgba(255, 242, 229, 0.045);
  cursor: pointer;
  user-select: none;
  transition: transform 0.09s ease, box-shadow 0.09s ease;
}

.hm-day .hm-cell {
  border-radius: 3px;
}

.hm-week .hm-cell {
  border-radius: 5px;
}

.hm-month .hm-cell {
  border-radius: 8px;
}

.hm-year .hm-cell {
  border-radius: 12px;
}

.hm-cell.hot-glow {
  box-shadow: 0 0 9px rgba(249, 204, 34, 0.36);
}

.hm-cell:hover {
  transform: scale(1.12);
  box-shadow: 0 0 0 1.5px var(--text-main);
  z-index: 2;
}

.hm-day .hm-cell:hover {
  transform: scale(1.24);
}

.hm-year .hm-cell:hover {
  transform: scale(1.06);
}

.hm-cell.selected {
  box-shadow: 0 0 0 2px var(--series-output);
}

.hm-cell[data-level="1"] {
  background: var(--heat-1);
}

.hm-cell[data-level="2"] {
  background: var(--heat-2);
}

.hm-cell[data-level="3"] {
  background: var(--heat-3);
}

.hm-cell[data-level="4"] {
  background: var(--heat-4);
}

.hm-cell[data-level="5"] {
  background: var(--heat-5);
}

/* ── Панель детализации выбранного бакета (drill-down) ───────────────────── */
.detail-panel {
  border-color: var(--accent-border-soft);
}

.detail-head-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.detail-cols {
  display: grid;
  grid-template-columns: 1fr 1.25fr;
  gap: 14px;
}

@media (max-width: 760px) {
  .detail-cols {
    grid-template-columns: 1fr;
  }
}

.detail-box {
  background: var(--bg-page);
  border: 1px solid var(--border-subtle);
  border-radius: 9px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.detail-box h4 {
  margin: 0 0 2px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-subtle);
}

.detail-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
}

.detail-item-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-muted);
}

/* ── Вкладка «Модели и проекты» и карточки разбивки ──────────────────────── */
.two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

@media (max-width: 820px) {
  .two-col {
    grid-template-columns: 1fr;
  }
}

.bk-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.bk-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: var(--bg-page);
  cursor: pointer;
  transition: border-color 0.12s ease, background 0.12s ease;
}

.bk-row:hover {
  border-color: var(--border-strong);
  background: var(--bg-surface-hover);
}

.bk-row.active {
  border-color: var(--accent-border);
  background: var(--accent-soft);
}

.bk-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
}

.bk-name {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-weight: 550;
}

.bk-name-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bk-dot {
  width: 8px;
  height: 8px;
  border-radius: 3px;
  flex-shrink: 0;
}

.bk-track {
  height: 5px;
  border-radius: 999px;
  background: var(--track-bg);
  overflow: hidden;
}

.bk-fill {
  height: 100%;
  border-radius: 999px;
}

.bk-meta {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: var(--text-subtle);
}

.hourly-svg {
  display: block;
  width: 100%;
  height: 130px;
  cursor: crosshair;
}

/* ── Таблицы истории и пустые состояния ──────────────────────────────────── */
.table-wrap {
  overflow-x: auto;
  border: 1px solid var(--border-subtle);
  border-radius: 9px;
  background: var(--bg-page);
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}

.data-table th {
  text-align: left;
  padding: 9px 11px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-subtle);
  border-bottom: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  white-space: nowrap;
}

.data-table th.num,
.data-table td.num {
  text-align: right;
}

.data-table td {
  padding: 8px 11px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-subtle) 55%, transparent);
  color: var(--text-main);
}

.data-table tbody tr:last-child td {
  border-bottom: none;
}

.data-table tbody tr.clickable {
  cursor: pointer;
}

.data-table tbody tr.clickable:hover {
  background: var(--bg-surface-hover);
}

.conv-title {
  max-width: 340px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sub-badge {
  display: inline-block;
  font-size: 10px;
  padding: 0 4px;
  border-radius: 4px;
  margin-right: 5px;
  background: var(--accent-soft);
  color: var(--accent);
}

.empty-state {
  padding: 28px 16px;
  text-align: center;
  color: var(--text-subtle);
  font-size: 13px;
}

/* ── Модальное окно темы и уведомления (toast) ───────────────────────────── */
.modal-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.58);
  backdrop-filter: blur(4px);
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.modal-card {
  width: 100%;
  max-width: 420px;
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-lg);
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  box-shadow: 0 22px 54px rgba(0, 0, 0, 0.5);
}

.modal-card h3 {
  margin: 0 0 4px;
  font-size: 15px;
  font-weight: 650;
}

.modal-card p {
  margin: 0;
  font-size: 12px;
  color: var(--text-muted);
}

.modal-section-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
}

.preset-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

.preset-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-page);
  color: var(--text-main);
  font-family: inherit;
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
}

.preset-btn.active {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.preset-swatch {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.22);
  flex-shrink: 0;
}

.color-rows {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 12px;
}

.color-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--text-muted);
}

.color-row input[type="color"] {
  width: 28px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--border-strong);
  border-radius: 5px;
  background: transparent;
  cursor: pointer;
}

.modal-actions {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}

.toast {
  position: absolute;
  bottom: 18px;
  right: 18px;
  z-index: 220;
  padding: 8px 13px;
  border-radius: 8px;
  background: var(--bg-elevated);
  border: 1px solid var(--accent-border);
  color: var(--text-main);
  font-size: 12px;
  font-weight: 550;
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.45);
}
`;

// ============================================================================
// 2. Состояние модуля и ссылки на элементы Shadow DOM
// ============================================================================

const escapeHtml = ctx.dom.escapeHtml;
const initialSettings = ctx.settings.all();

/**
 * Нормализует сохранённую настройку языка ('auto' | 'ru' | 'en').
 */
function normalizeLangPreference(rawLang) {
  if (rawLang === 'ru' || rawLang === 'en') {
    return rawLang;
  }
  return 'auto';
}

// Единое состояние дашборда (фильтры, активная вкладка, интеграции и последний снимок аналитики).
const uiState = {
  analyticsData: null,
  isLoading: true,
  isRefreshing: false,
  activePage: 'overview',
  historyTab: 'periods',
  langPreference: normalizeLangPreference(initialSettings.lang),
  customSidebarLabel: String(initialSettings.sidebarLabel || '').trim(),
  themePreset: initialSettings.themePreset || 'auto',
  customColors: { ...THEME_PRESETS.ember },
  range: initialSettings.defaultRange || '30d',
  groupBy: initialSettings.defaultGroupBy || 'day',
  heatmapUnit: initialSettings.heatmapUnit || 'day',
  chartType: initialSettings.chartType || 'line',
  shouldIncludeCache: initialSettings.includeCache !== false,
  isSplitByAccountEnabled: initialSettings.splitByAccount !== false,
  isAccountsModActive: Boolean(ctx.mods?.isActive?.(ACCOUNTS_MOD_ID)),
  modelFilter: FILTER_ALL,
  workspaceFilter: FILTER_ALL,
  accountFilter: FILTER_ALL,
  selectedBucketKey: null,
  selectedBucketUnit: null,
  chatSearchQuery: '',
  isAccountMenuOpen: false,
  isThemeModalOpen: false,
  toastMessage: null,
};

// DOM-ссылки на смонтированный Shadow DOM (обнуляются при закрытии страницы).
let activeShadow = null;
let activeHostElement = null;
let activeRootElement = null;
let floatTooltipElement = null;
let toastElement = null;

// Служебные таймеры, счётчик запросов RPC и состояние отслеживания Redux-email.
let toastHideTimer = null;
let savePreferencesTimer = null;
let latestFetchSequence = 0;
let lastSyncedReduxEmail = '';
let activeOutsideMenuCleanup = null;

// ============================================================================
// 3. Чистые вспомогательные функции (форматирование, математика, HTML-шаблоны)
// ============================================================================

/**
 * Читает активную локаль интерфейса Antigravity через единый SDK ядра (`ctx.i18n`).
 */
function getHostLocale() {
  try {
    const coreLocale = ctx.i18n?.getLocale?.() || ctx.state?.getLocale?.();
    if (coreLocale === 'ru' || coreLocale === 'en') {
      return coreLocale;
    }
  } catch {
    // Если ядро ещё не готово, опираемся на локаль окружения ниже.
  }
  const browserLang = String(typeof navigator !== 'undefined' ? navigator.language || '' : '').toLowerCase();
  return browserLang.startsWith('ru') ? 'ru' : 'en';
}

/**
 * Возвращает эффективный язык интерфейса дашборда ('ru' | 'en') с учётом режима 'auto'.
 */
function resolveActiveLocale() {
  if (uiState.langPreference === 'ru' || uiState.langPreference === 'en') {
    return uiState.langPreference;
  }
  return getHostLocale();
}

/**
 * Вычисляет подпись пункта в левом сайдбаре: сохраняет пользовательский текст,
 * а при пустой настройке подбирает «Токены» / «Tokens» по активному языку.
 */
function resolveSidebarLabel() {
  if (uiState.customSidebarLabel) {
    return uiState.customSidebarLabel;
  }
  const activeLocale = resolveActiveLocale();
  return DEFAULT_SIDEBAR_LABELS[activeLocale] || DEFAULT_SIDEBAR_LABELS.en;
}

/**
 * Возвращает словарь строк для текущего активного языка интерфейса.
 */
function getDictionary() {
  const activeLocale = resolveActiveLocale();
  return I18N[activeLocale] || I18N.en;
}

/**
 * Компактно форматирует число токенов с суффиксами K / M / B.
 */
function formatCompactNumber(rawValue) {
  const numericValue = Number(rawValue || 0);
  if (numericValue >= ONE_BILLION) {
    return `${(numericValue / ONE_BILLION).toFixed(2)}B`;
  }
  if (numericValue >= ONE_MILLION) {
    return `${(numericValue / ONE_MILLION).toFixed(2)}M`;
  }
  if (numericValue >= ONE_THOUSAND) {
    return `${(numericValue / ONE_THOUSAND).toFixed(1)}K`;
  }
  return String(Math.round(numericValue));
}

/**
 * Форматирует целое число с разделителями разрядов в соответствии с выбранным языком.
 */
function formatExactNumber(rawValue) {
  const locale = resolveActiveLocale() === 'ru' ? 'ru-RU' : 'en-US';
  return Math.round(Number(rawValue || 0)).toLocaleString(locale);
}

/**
 * Форматирует ключ дня 'YYYY-MM-DD' в читаемую дату ('24 дек 2026' или 'Dec 24, 2026').
 */
function formatDateLabel(dateKey) {
  if (!dateKey || dateKey.length < 10) {
    return dateKey || '';
  }
  const activeLocale = resolveActiveLocale();
  const [yearText, monthText, dayText] = dateKey.split('-');
  const monthNames = SHORT_MONTHS_LOWER[activeLocale] || SHORT_MONTHS_LOWER.en;
  const monthIndex = Math.max(0, Math.min(11, Number(monthText) - 1));
  const dayNumber = Number(dayText);

  if (activeLocale === 'ru') {
    return `${dayNumber} ${monthNames[monthIndex]} ${yearText}`;
  }
  return `${monthNames[monthIndex]} ${dayNumber}, ${yearText}`;
}

/**
 * Форматирует короткую подпись бакета для тултипа и таблицы периодов.
 */
function formatBucketShortLabel(bucketItem, groupBy) {
  const bucketKey = bucketItem.key || bucketItem.date || '';

  if (groupBy === 'hour') {
    const [datePart = '', timePart = ''] = bucketKey.split(' ');
    const shortDate = datePart.slice(5).replace('-', '.');
    return `${shortDate} ${timePart}`;
  }

  if (groupBy === 'month') {
    const activeLocale = resolveActiveLocale();
    const [yearText, monthText] = bucketKey.split('-');
    const monthNames = SHORT_MONTHS_TITLE[activeLocale] || SHORT_MONTHS_TITLE.en;
    const monthIndex = Math.max(0, Math.min(11, Number(monthText) - 1));
    return `${monthNames[monthIndex]} ${yearText}`;
  }

  if (groupBy === 'week') {
    const startLabel = bucketKey.slice(5).replace('-', '.');
    const endLabel = bucketItem.endDate ? bucketItem.endDate.slice(5).replace('-', '.') : '';
    return endLabel ? `${startLabel}–${endLabel}` : startLabel;
  }

  return formatDateLabel(bucketKey);
}

/**
 * Форматирует компактную подпись на оси X основного графика.
 */
function formatBucketAxisLabel(bucketItem, groupBy) {
  const bucketKey = bucketItem.key || bucketItem.date || '';

  if (groupBy === 'hour') {
    const [datePart = '', timePart = ''] = bucketKey.split(' ');
    if (timePart === '00:00') {
      return datePart.slice(5).replace('-', '.');
    }
    return timePart;
  }

  if (groupBy === 'month') {
    return formatBucketShortLabel(bucketItem, 'month');
  }

  if (groupBy === 'week') {
    return bucketKey.slice(5).replace('-', '.');
  }

  const [, monthText, dayText] = bucketKey.split('-');
  return monthText && dayText ? `${dayText}.${monthText}` : bucketKey;
}

/**
 * Возвращает заголовок тултипа для ячейки тепловой карты с учётом её масштаба.
 */
function formatHeatmapCellTitle(cellItem, heatmapUnit) {
  const cellKey = cellItem.key || cellItem.date;
  if (heatmapUnit === 'week') {
    return `${formatDateLabel(cellKey)} — ${formatDateLabel(cellItem.endDate || cellKey)}`;
  }
  if (heatmapUnit === 'month') {
    return formatBucketShortLabel({ key: cellKey }, 'month');
  }
  if (heatmapUnit === 'year') {
    return cellKey;
  }
  return formatDateLabel(cellKey);
}

/**
 * Возвращает короткую подпись аккаунта для списка и таблицы (имя или часть email до '@').
 */
function formatAccountShortLabel(accountItem) {
  if (!accountItem) {
    return '—';
  }
  if (accountItem.name) {
    return accountItem.name;
  }
  const emailText = String(accountItem.email || accountItem.id || '');
  const atIndex = emailText.indexOf('@');
  if (atIndex > 0) {
    return emailText.slice(0, atIndex);
  }
  return emailText || '—';
}

/**
 * Возвращает активную метрику расхода токенов: общую сумму с кэшем или только свежие токены.
 */
function getActiveMetricValue(metricsObject) {
  if (!metricsObject) {
    return 0;
  }
  return uiState.shouldIncludeCache
    ? Number(metricsObject.total || 0)
    : Number(metricsObject.uncached || 0);
}

/**
 * Плавно интерполирует цвет ячейки по огненной шкале Pixel Ember для интенсивности [0..1].
 */
function interpolateEmberFireColor(intensityValue) {
  if (intensityValue <= 0) {
    return '';
  }

  const clamped = Math.max(0, Math.min(1, intensityValue));
  for (let i = 0; i < EMBER_HEAT_STOPS.length - 1; i += 1) {
    const startStop = EMBER_HEAT_STOPS[i];
    const endStop = EMBER_HEAT_STOPS[i + 1];
    if (clamped <= endStop.position) {
      const span = Math.max(0.0001, endStop.position - startStop.position);
      const factor = (clamped - startStop.position) / span;
      const red = Math.round(startStop.rgb[0] + (endStop.rgb[0] - startStop.rgb[0]) * factor);
      const green = Math.round(startStop.rgb[1] + (endStop.rgb[1] - startStop.rgb[1]) * factor);
      const blue = Math.round(startStop.rgb[2] + (endStop.rgb[2] - startStop.rgb[2]) * factor);
      return `rgb(${red}, ${green}, ${blue})`;
    }
  }

  return 'rgb(249, 204, 34)';
}

/**
 * Вычисляет геометрию основного SVG-графика (общая логика для рендера и hover-интерактивности).
 */
function computeMainChartMetrics(series) {
  const plotWidth = MAIN_CHART_WIDTH_PX - MAIN_CHART_PAD_LEFT_PX - MAIN_CHART_PAD_RIGHT_PX;
  const plotHeight = MAIN_CHART_HEIGHT_PX - MAIN_CHART_PAD_TOP_PX - MAIN_CHART_PAD_BOTTOM_PX;
  const metricValues = series.map((point) => getActiveMetricValue(point));
  const rawMaxValue = Math.max(0, ...metricValues);
  const maxYValue = rawMaxValue > 0 ? rawMaxValue * MAIN_CHART_HEADROOM_FACTOR : 100;
  const pointCount = series.length;

  const getPointX = (pointIndex) => {
    if (uiState.chartType === 'bar') {
      return MAIN_CHART_PAD_LEFT_PX + ((pointIndex + 0.5) / pointCount) * plotWidth;
    }
    if (pointCount === 1) {
      return MAIN_CHART_PAD_LEFT_PX + plotWidth / 2;
    }
    return MAIN_CHART_PAD_LEFT_PX + (pointIndex / (pointCount - 1)) * plotWidth;
  };

  const getPointY = (metricVal) =>
    MAIN_CHART_PAD_TOP_PX + plotHeight * (1 - Math.max(0, metricVal) / maxYValue);

  return {
    plotWidth,
    plotHeight,
    rawMaxValue,
    maxYValue,
    pointCount,
    getPointX,
    getPointY,
  };
}

/**
 * Формирует HTML-разметку плавающего тултипа с разбивкой Input / Cache / Output и числом запросов.
 */
function buildTokenTooltipHtml(titleText, metricsItem, shouldShowClickHint = true) {
  const dictionary = getDictionary();
  const mainMetric = getActiveMetricValue(metricsItem);
  const totalInputAndCache = metricsItem.input + metricsItem.cache;
  const cacheSharePct =
    totalInputAndCache > 0
      ? Math.round((metricsItem.cache / totalInputAndCache) * 1000) / 10
      : 0;
  const clickNoteHtml =
    shouldShowClickHint && metricsItem.requests > 0
      ? `<div class="ft-note">${escapeHtml(dictionary.clickForDetails)}</div>`
      : '';

  return `
    <div class="ft-head">
      <span class="ft-date">${escapeHtml(titleText)}</span>
      <span class="ft-total num">${escapeHtml(formatCompactNumber(mainMetric))}</span>
    </div>
    <div class="ft-row">
      <span><span class="ft-dot" style="background:var(--series-input)"></span>${escapeHtml(dictionary.input)}</span>
      <strong class="num">${escapeHtml(formatCompactNumber(metricsItem.input))}</strong>
    </div>
    <div class="ft-row">
      <span><span class="ft-dot" style="background:var(--series-cache)"></span>${escapeHtml(dictionary.cache)} (${cacheSharePct}%)</span>
      <strong class="num">${escapeHtml(formatCompactNumber(metricsItem.cache))}</strong>
    </div>
    <div class="ft-row">
      <span><span class="ft-dot" style="background:var(--series-output)"></span>${escapeHtml(dictionary.output)}</span>
      <strong class="num">${escapeHtml(formatCompactNumber(metricsItem.output))}</strong>
    </div>
    <div class="ft-sep"></div>
    <div class="ft-row">
      <span>${escapeHtml(dictionary.total)}</span>
      <strong class="num">${escapeHtml(formatExactNumber(metricsItem.total))}</strong>
    </div>
    <div class="ft-row">
      <span>${escapeHtml(dictionary.colReqs)}</span>
      <strong class="num">${escapeHtml(formatExactNumber(metricsItem.requests))}</strong>
    </div>
    ${clickNoteHtml}
  `;
}

/**
 * Собирает Markdown-таблицу по периодам (и при активной интеграции — разбивку по аккаунтам).
 */
function buildMarkdownReportText(analyticsData) {
  const dictionary = getDictionary();
  const periodRows = (analyticsData.periodTable || []).slice(0, MARKDOWN_EXPORT_MAX_ROWS);
  const headerLine = `| ${dictionary.colPeriod} | ${dictionary.colReqs} | Input | Cache | Output | ${dictionary.total} |`;
  const dividerLine = '|---|---:|---:|---:|---:|---:|';
  const bodyLines = periodRows
    .map(
      (row) =>
        `| ${row.key} | ${row.requests} | ${formatCompactNumber(row.input)} | ${formatCompactNumber(row.cache)} | ${formatCompactNumber(row.output)} | ${formatCompactNumber(row.total)} |`,
    )
    .join('\n');

  const accountSuffix = uiState.accountFilter !== FILTER_ALL ? `, ${uiState.accountFilter}` : '';

  let report = `# Antigravity Token Usage (${uiState.range}, ${uiState.groupBy}${accountSuffix})\n\n${headerLine}\n${dividerLine}\n${bodyLines}\n`;

  const accountRows = analyticsData.byAccount || [];
  if (
    analyticsData.accountsIntegration?.enabled &&
    uiState.accountFilter === FILTER_ALL &&
    accountRows.length > 0
  ) {
    const accountHeaderLine = `| ${dictionary.colAccount} | ${dictionary.colReqs} | Input | Cache | Output | ${dictionary.total} |`;
    const accountBodyLines = accountRows
      .map((accountItem) => {
        const nameText = accountItem.email || accountItem.id;
        return `| ${nameText} | ${accountItem.requests} | ${formatCompactNumber(accountItem.input)} | ${formatCompactNumber(accountItem.cache)} | ${formatCompactNumber(accountItem.output)} | ${formatCompactNumber(accountItem.total)} |`;
      })
      .join('\n');
    report += `\n## ${dictionary.accountsTitle}\n\n${accountHeaderLine}\n${dividerLine}\n${accountBodyLines}\n`;
  }

  return report;
}

// ============================================================================
// 4. Взаимодействие с Antigravity (Redux, темы, тултип, toast, RPC-бэкенд)
// ============================================================================

/**
 * Считывает email активного пользователя из живого Redux-состояния Antigravity.
 * Используется при интеграции с модом Accounts для точной фиксации активного профиля окна.
 */
function readLiveActiveAccountEmail() {
  try {
    const reduxState = ctx.state.getReduxState?.();
    if (!reduxState) {
      return '';
    }
    const userStatus = reduxState.userStatus?.userStatus || reduxState.userStatus || null;
    const rawEmail = userStatus?.email || userStatus?.userEmail || userStatus?.accountEmail || '';
    return String(rawEmail).trim().toLowerCase();
  } catch {
    // Redux-стор может быть ещё не смонтирован при раннем запуске — бэкенд возьмёт email из Accounts.
    return '';
  }
}

/**
 * Отправляет текущий email из Redux в бэкенд tokens, только если он изменился.
 */
function syncLiveAccountEmailIfChanged() {
  if (!uiState.isAccountsModActive) {
    return;
  }
  const liveEmail = readLiveActiveAccountEmail();
  if (!liveEmail || liveEmail === lastSyncedReduxEmail) {
    return;
  }
  lastSyncedReduxEmail = liveEmail;
  void ctx.rpc
    .call('syncActiveAccount', { email: liveEmail })
    .then(() => {
      if (pageHandle.isOpen?.()) {
        void fetchAnalytics();
      }
    })
    .catch(() => {
      // Фоновая фиксация email повторится при следующем запросе аналитики.
    });
}

/**
 * Определяет, нужно ли раскрашивать тепловую карту в фирменный огненный градиент Pixel Ember.
 * В режиме 'auto' проверяет активность мода pixel-ember через ctx.mods.isActive и оранжевый --primary.
 */
function isUsingEmberHeatRamp() {
  if (uiState.themePreset === 'ember') {
    return true;
  }

  const isPixelEmberActive =
    typeof ctx.mods?.isActive === 'function'
      ? ctx.mods.isActive(PIXEL_EMBER_MOD_ID)
      : document.documentElement.getAttribute('data-ag-cr-mod-pixel-ember') === '1';

  if (uiState.themePreset !== 'auto' || !isPixelEmberActive) {
    return false;
  }

  try {
    const primaryColor = getComputedStyle(document.documentElement)
      .getPropertyValue('--primary')
      .trim()
      .toLowerCase();
    return !primaryColor || primaryColor === '#fa8616' || primaryColor.includes('250, 134');
  } catch {
    // При недоступности computedStyle безопасно используем стандартную палитру темы.
    return false;
  }
}

/**
 * Применяет выбранную тему (Авто, встроенный пресет или свои цвета) к :host Shadow DOM.
 */
function applyActiveTheme() {
  if (!activeHostElement) {
    return;
  }

  for (const variableName of CUSTOM_CSS_VAR_NAMES) {
    activeHostElement.style.removeProperty(variableName);
  }

  if (uiState.themePreset === 'auto') {
    activeHostElement.setAttribute('data-theme', ctx.state.getColorScheme());
    if (isUsingEmberHeatRamp()) {
      for (const [varName, varValue] of Object.entries(EMBER_HEAT_CSS_VARS)) {
        activeHostElement.style.setProperty(varName, varValue);
      }
    }
    return;
  }

  const palette =
    uiState.themePreset === 'custom'
      ? { ...THEME_PRESETS.ember, ...uiState.customColors }
      : THEME_PRESETS[uiState.themePreset] || THEME_PRESETS.ember;

  activeHostElement.setAttribute('data-theme', palette.scheme === 'light' ? 'light' : 'dark');
  activeHostElement.style.setProperty('--bg-page', palette.bgPage);
  activeHostElement.style.setProperty('--bg-surface', palette.bgSurface);
  activeHostElement.style.setProperty(
    '--bg-surface-hover',
    `color-mix(in srgb, ${palette.textMain} 6%, ${palette.bgSurface})`,
  );
  activeHostElement.style.setProperty(
    '--bg-elevated',
    `color-mix(in srgb, ${palette.textMain} 10%, ${palette.bgSurface})`,
  );
  activeHostElement.style.setProperty('--text-main', palette.textMain);
  activeHostElement.style.setProperty(
    '--text-muted',
    `color-mix(in srgb, ${palette.textMain} 68%, ${palette.bgPage})`,
  );
  activeHostElement.style.setProperty(
    '--text-subtle',
    `color-mix(in srgb, ${palette.textMain} 46%, ${palette.bgPage})`,
  );
  activeHostElement.style.setProperty(
    '--border-subtle',
    `color-mix(in srgb, ${palette.border} 52%, transparent)`,
  );
  activeHostElement.style.setProperty('--border-strong', palette.border);
  activeHostElement.style.setProperty('--accent', palette.accent);

  if (palette.seriesOutput) {
    activeHostElement.style.setProperty('--series-output', palette.seriesOutput);
  }
  if (palette.seriesCache) {
    activeHostElement.style.setProperty('--series-cache', palette.seriesCache);
  }

  if (uiState.themePreset === 'ember') {
    for (const [varName, varValue] of Object.entries(EMBER_HEAT_CSS_VARS)) {
      activeHostElement.style.setProperty(varName, varValue);
    }
    return;
  }

  const emptyColor = `color-mix(in srgb, ${palette.textMain} 7%, ${palette.bgSurface})`;
  activeHostElement.style.setProperty('--heat-empty', emptyColor);
  activeHostElement.style.setProperty('--heat-1', `color-mix(in srgb, ${palette.accent} 26%, ${emptyColor})`);
  activeHostElement.style.setProperty('--heat-2', `color-mix(in srgb, ${palette.accent} 46%, ${emptyColor})`);
  activeHostElement.style.setProperty('--heat-3', `color-mix(in srgb, ${palette.accent} 66%, ${emptyColor})`);
  activeHostElement.style.setProperty('--heat-4', `color-mix(in srgb, ${palette.accent} 84%, ${emptyColor})`);
  activeHostElement.style.setProperty('--heat-5', palette.accent);
}

/**
 * Показывает плавающий тултип и позиционирует его строго внутри границ activeHostElement.
 */
function showFloatTooltip(contentHtml, clientX, clientY) {
  if (!floatTooltipElement || !activeHostElement) {
    return;
  }

  floatTooltipElement.innerHTML = contentHtml;
  floatTooltipElement.classList.add('shown');

  const hostRect = activeHostElement.getBoundingClientRect();
  const tooltipWidth = floatTooltipElement.offsetWidth || TOOLTIP_FALLBACK_WIDTH_PX;
  const tooltipHeight = floatTooltipElement.offsetHeight || TOOLTIP_FALLBACK_HEIGHT_PX;

  let x = clientX - hostRect.left + TOOLTIP_OFFSET_X_PX;
  let y = clientY - hostRect.top - tooltipHeight - TOOLTIP_OFFSET_Y_PX;

  if (x + tooltipWidth > hostRect.width - TOOLTIP_EDGE_PADDING_PX) {
    x = clientX - hostRect.left - tooltipWidth - TOOLTIP_OFFSET_X_PX;
  }
  if (x < TOOLTIP_EDGE_PADDING_PX) {
    x = TOOLTIP_EDGE_PADDING_PX;
  }
  if (y < TOOLTIP_EDGE_PADDING_PX) {
    y = clientY - hostRect.top + 16;
  }
  if (y + tooltipHeight > hostRect.height - TOOLTIP_EDGE_PADDING_PX) {
    y = hostRect.height - tooltipHeight - TOOLTIP_EDGE_PADDING_PX;
  }

  floatTooltipElement.style.left = `${Math.round(x)}px`;
  floatTooltipElement.style.top = `${Math.round(y)}px`;
}

/**
 * Скрывает плавающий тултип.
 */
function hideFloatTooltip() {
  if (floatTooltipElement) {
    floatTooltipElement.classList.remove('shown');
  }
}

/**
 * Обновляет DOM-элемент toast-уведомления без перерендера всего дашборда.
 */
function updateToastElement() {
  if (!toastElement) {
    return;
  }
  if (!uiState.toastMessage) {
    toastElement.style.display = 'none';
    toastElement.textContent = '';
    return;
  }
  toastElement.textContent = uiState.toastMessage;
  toastElement.style.display = 'block';
}

/**
 * Показывает короткое всплывающее уведомление в правом нижнем углу страницы.
 */
function showToastMessage(messageText) {
  uiState.toastMessage = messageText;
  if (toastHideTimer) {
    clearTimeout(toastHideTimer);
  }
  toastHideTimer = setTimeout(() => {
    uiState.toastMessage = null;
    updateToastElement();
  }, TOAST_VISIBLE_DURATION_MS);
  updateToastElement();
}

/**
 * Отложенно (с debounce 180 мс) сохраняет изменения настроек UI через Node RPC,
 * чтобы перетаскивание ползунка цвета не спамило записью на диск.
 */
function scheduleSavePreferences(patch) {
  if (savePreferencesTimer) {
    clearTimeout(savePreferencesTimer);
  }
  savePreferencesTimer = setTimeout(async () => {
    try {
      await ctx.rpc.call('savePreferences', patch);
    } catch {
      // Ошибка фонового сохранения предпочтений не должна мешать работе дашборда.
    }
  }, PREFERENCES_SAVE_DEBOUNCE_MS);
}

/**
 * Синхронизирует одиночную настройку в Creative Settings, тихо игнорируя отказ хоста.
 */
function persistCreativeSetting(settingKey, settingValue) {
  void ctx.settings.set(settingKey, settingValue).catch(() => {
    // Хост может быть временно отключён — локальное состояние интерфейса всё равно применено.
  });
}

/**
 * Запрашивает свежую аналитику токенов у Node-бэкенда и перерисовывает дашборд.
 * Использует монотонный счётчик latestFetchSequence, чтобы отбрасывать устаревшие ответы.
 */
async function fetchAnalytics({ shouldForceRescan = false } = {}) {
  const requestSequence = ++latestFetchSequence;
  uiState.isRefreshing = true;
  renderDashboard();

  try {
    const utcOffsetMinutes = -new Date().getTimezoneOffset();
    const activeAccountEmail = uiState.isAccountsModActive ? readLiveActiveAccountEmail() : '';
    if (activeAccountEmail) {
      lastSyncedReduxEmail = activeAccountEmail;
    }

    const analyticsPayload = await ctx.rpc.call(
      'getAnalytics',
      {
        range: uiState.range,
        groupBy: uiState.groupBy,
        model: uiState.modelFilter,
        workspace: uiState.workspaceFilter,
        account: uiState.accountFilter,
        activeAccountEmail,
        selectedBucket: uiState.selectedBucketKey,
        selectedUnit: uiState.selectedBucketUnit || uiState.groupBy,
        utcOffsetMinutes,
        forceRescan: shouldForceRescan,
      },
      { timeoutMs: RPC_ANALYTICS_TIMEOUT_MS },
    );

    if (requestSequence !== latestFetchSequence) {
      return;
    }

    if (analyticsPayload && typeof analyticsPayload === 'object') {
      uiState.analyticsData = analyticsPayload;
      uiState.isLoading = false;
      uiState.isRefreshing = false;

      if (analyticsPayload.range) {
        uiState.range = analyticsPayload.range;
      }
      if (analyticsPayload.groupBy) {
        uiState.groupBy = analyticsPayload.groupBy;
      }
      if (analyticsPayload.filters) {
        uiState.modelFilter = analyticsPayload.filters.model || FILTER_ALL;
        uiState.workspaceFilter = analyticsPayload.filters.workspace || FILTER_ALL;
        uiState.accountFilter = analyticsPayload.filters.account || FILTER_ALL;
      }
      if (analyticsPayload.preferences?.custom && uiState.themePreset === 'custom') {
        uiState.customColors = { ...THEME_PRESETS.ember, ...analyticsPayload.preferences.custom };
        applyActiveTheme();
      }

      renderDashboard();
      return;
    }

    uiState.isRefreshing = false;
    uiState.isLoading = false;
    renderDashboard();
  } catch (error) {
    if (requestSequence !== latestFetchSequence) {
      return;
    }
    uiState.isRefreshing = false;
    uiState.isLoading = false;
    showToastMessage(String(error?.message || error));
    renderDashboard();
  }
}

// ============================================================================
// 5. Рендер SVG-графиков, блоков интеграции с Accounts и страниц интерфейса
// ============================================================================

/**
 * Генерирует SVG-столбцы (стекированные по Output / Input / Cache) для основного графика.
 */
function buildBarSeriesSvg(series, metrics) {
  const slotWidth = metrics.plotWidth / metrics.pointCount;
  const barWidth = Math.max(3, Math.min(34, slotWidth * 0.68));
  let svgMarkup = '';

  for (let i = 0; i < metrics.pointCount; i += 1) {
    const point = series[i];
    const centerX = metrics.getPointX(i);
    const barLeftX = centerX - barWidth / 2;
    const isSelected = uiState.selectedBucketKey === point.key;

    const segments = [
      { value: point.output, color: 'var(--series-output)' },
      { value: point.input, color: 'var(--series-input)' },
    ];
    if (uiState.shouldIncludeCache) {
      segments.push({ value: point.cache, color: 'var(--series-cache)' });
    }

    let currentBottomY = MAIN_CHART_PAD_TOP_PX + metrics.plotHeight;
    for (const segment of segments) {
      if (segment.value <= 0) {
        continue;
      }
      const rawHeight = Math.max(1.5, (segment.value / metrics.maxYValue) * metrics.plotHeight);
      const segmentTopY = Math.max(MAIN_CHART_PAD_TOP_PX, currentBottomY - rawHeight);
      const segmentHeight = Math.max(0.5, currentBottomY - segmentTopY);
      const opacity = isSelected ? '1' : '0.88';

      svgMarkup += `<rect x="${barLeftX.toFixed(1)}" y="${segmentTopY.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${segmentHeight.toFixed(1)}" rx="1.5" fill="${segment.color}" opacity="${opacity}" />`;
      currentBottomY = segmentTopY;
    }

    if (isSelected) {
      svgMarkup += `<rect x="${(barLeftX - 2).toFixed(1)}" y="${MAIN_CHART_PAD_TOP_PX}" width="${(barWidth + 4).toFixed(1)}" height="${metrics.plotHeight}" rx="3" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="1" pointer-events="none" />`;
    }
  }

  return svgMarkup;
}

/**
 * Возвращает радиус и цвет точки на линейном графике в зависимости от выделения и активности.
 */
function resolveLineDotStyle(point, isSelected, shouldShowDots) {
  let radius = 0;
  if (isSelected) {
    radius = 5.2;
  } else if (shouldShowDots) {
    radius = point.requests > 0 ? 3.2 : 1.8;
  }

  let fillColor = 'var(--bg-surface)';
  if (isSelected) {
    fillColor = 'var(--series-output)';
  } else if (point.requests > 0) {
    fillColor = 'var(--accent)';
  }

  return { radius, fillColor };
}

/**
 * Генерирует SVG-линию с градиентной заливкой под кривой и точками данных.
 */
function buildLineSeriesSvg(series, metrics) {
  const coordinates = series.map((point, pointIndex) => ({
    x: metrics.getPointX(pointIndex),
    y: metrics.getPointY(getActiveMetricValue(point)),
  }));

  let svgMarkup = '';
  if (coordinates.length >= 2) {
    const baselineY = (MAIN_CHART_PAD_TOP_PX + metrics.plotHeight).toFixed(1);
    const polylinePairs = coordinates.map((coord) => `${coord.x.toFixed(1)},${coord.y.toFixed(1)}`);
    const areaPath = `M ${coordinates[0].x.toFixed(1)},${baselineY} L ${polylinePairs.join(' L ')} L ${coordinates[coordinates.length - 1].x.toFixed(1)},${baselineY} Z`;

    svgMarkup +=
      '<defs>' +
      '<linearGradient id="ag-cr-tok-areaGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="var(--accent)" stop-opacity="0.26" />' +
      '<stop offset="100%" stop-color="var(--accent)" stop-opacity="0.0" />' +
      '</linearGradient>' +
      '</defs>';
    svgMarkup += `<path d="${areaPath}" fill="url(#ag-cr-tok-areaGrad)" />`;
    svgMarkup += `<polyline fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" points="${polylinePairs.join(' ')}" />`;
  }

  const shouldShowDots = metrics.pointCount <= MAIN_CHART_DOTS_THRESHOLD;
  for (let i = 0; i < metrics.pointCount; i += 1) {
    const point = series[i];
    const coord = coordinates[i];
    const isSelected = uiState.selectedBucketKey === point.key;
    const dotStyle = resolveLineDotStyle(point, isSelected, shouldShowDots);

    svgMarkup += `<circle class="chart-dot" data-dot="${i}" cx="${coord.x.toFixed(1)}" cy="${coord.y.toFixed(1)}" r="${dotStyle.radius}" fill="${dotStyle.fillColor}" stroke="var(--bg-page)" stroke-width="1.5" />`;
  }

  return svgMarkup;
}

/**
 * Рендерит основной SVG-график расхода токенов с сеткой, осями и направляющей hover.
 */
function renderMainChartHtml(series, groupBy) {
  const dictionary = getDictionary();
  if (!series || series.length === 0) {
    return `<div class="empty-state">${escapeHtml(dictionary.noData)}</div>`;
  }

  const metrics = computeMainChartMetrics(series);

  let gridSvg = '';
  for (const fraction of MAIN_CHART_GRID_FRACTIONS) {
    const y = MAIN_CHART_PAD_TOP_PX + metrics.plotHeight * (1 - fraction);
    const axisLabel = metrics.rawMaxValue > 0 ? formatCompactNumber(metrics.maxYValue * fraction) : '0';
    gridSvg += `<line class="chart-grid-line" x1="${MAIN_CHART_PAD_LEFT_PX}" y1="${y.toFixed(1)}" x2="${MAIN_CHART_WIDTH_PX - MAIN_CHART_PAD_RIGHT_PX}" y2="${y.toFixed(1)}" />`;
    gridSvg += `<text class="chart-axis-text" x="${MAIN_CHART_PAD_LEFT_PX - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${escapeHtml(axisLabel)}</text>`;
  }

  const maxLabelCount = Math.min(metrics.pointCount, MAIN_CHART_MAX_X_LABELS);
  const labelIndices = new Set();
  if (metrics.pointCount <= maxLabelCount) {
    for (let i = 0; i < metrics.pointCount; i += 1) {
      labelIndices.add(i);
    }
  } else {
    for (let stepIndex = 0; stepIndex < maxLabelCount; stepIndex += 1) {
      labelIndices.add(Math.round((stepIndex * (metrics.pointCount - 1)) / (maxLabelCount - 1)));
    }
  }

  let axisXSvg = '';
  for (const pointIndex of labelIndices) {
    const labelX = metrics.getPointX(pointIndex).toFixed(1);
    const labelText = formatBucketAxisLabel(series[pointIndex], groupBy);
    axisXSvg += `<text class="chart-axis-text" x="${labelX}" y="${MAIN_CHART_HEIGHT_PX - 7}" text-anchor="middle">${escapeHtml(labelText)}</text>`;
  }

  const dataSvg =
    uiState.chartType === 'bar'
      ? buildBarSeriesSvg(series, metrics)
      : buildLineSeriesSvg(series, metrics);

  const hoverBottomY = MAIN_CHART_PAD_TOP_PX + metrics.plotHeight;

  return `
    <div class="chart-wrap">
      <svg class="chart-svg" id="main-chart-svg" viewBox="0 0 ${MAIN_CHART_WIDTH_PX} ${MAIN_CHART_HEIGHT_PX}" preserveAspectRatio="none">
        ${gridSvg}
        ${axisXSvg}
        ${dataSvg}
        <line id="chart-hover-line" class="chart-hover-line" x1="0" y1="${MAIN_CHART_PAD_TOP_PX}" x2="0" y2="${hoverBottomY}" style="display:none" />
        <circle id="chart-hover-dot" cx="0" cy="0" r="5" fill="var(--series-output)" stroke="var(--bg-page)" stroke-width="2" style="display:none;pointer-events:none" />
      </svg>
    </div>
  `;
}

/**
 * Рендерит гистограмму распределения расхода по 24 часам суток (00–23).
 */
function renderHourlyChartSvg(hourlyPattern, peakHour = null) {
  const plotWidth = HOURLY_CHART_WIDTH_PX - HOURLY_CHART_PAD_X_PX * 2;
  const plotHeight = HOURLY_CHART_HEIGHT_PX - HOURLY_CHART_PAD_TOP_PX - HOURLY_CHART_PAD_BOTTOM_PX;
  const hourlyValues = hourlyPattern.map((hourBucket) => getActiveMetricValue(hourBucket));
  const maxHourlyValue = Math.max(1, ...hourlyValues);
  const slotWidth = plotWidth / HOURS_PER_DAY;
  const barWidth = Math.max(5, slotWidth * 0.66);

  let barsSvg = '';
  let labelsSvg = '';

  for (let hourIndex = 0; hourIndex < HOURS_PER_DAY; hourIndex += 1) {
    const value = hourlyValues[hourIndex];
    const barHeight = value > 0 ? Math.max(3, (value / maxHourlyValue) * plotHeight) : 1.5;
    const x = HOURLY_CHART_PAD_X_PX + hourIndex * slotWidth + (slotWidth - barWidth) / 2;
    const y = HOURLY_CHART_PAD_TOP_PX + plotHeight - barHeight;
    const isPeakHour = peakHour !== null && hourIndex === peakHour && value > 0;

    let fillColor = 'var(--accent)';
    if (value === 0) {
      fillColor = 'var(--track-bg)';
    } else if (isPeakHour) {
      fillColor = 'var(--series-output)';
    }

    const opacity = value === 0 ? 0.5 : 0.9;
    barsSvg += `<rect data-hr-idx="${hourIndex}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" rx="2" fill="${fillColor}" opacity="${opacity}" />`;

    if (hourIndex % 3 === 0 || hourIndex === HOURS_PER_DAY - 1) {
      const labelX = (x + barWidth / 2).toFixed(1);
      const hourLabel = String(hourIndex).padStart(2, '0');
      labelsSvg += `<text class="chart-axis-text" x="${labelX}" y="${HOURLY_CHART_HEIGHT_PX - 5}" text-anchor="middle">${hourLabel}</text>`;
    }
  }

  return `<svg class="hourly-svg" id="hourly-svg" viewBox="0 0 ${HOURLY_CHART_WIDTH_PX} ${HOURLY_CHART_HEIGHT_PX}">${barsSvg}${labelsSvg}</svg>`;
}

/**
 * Рендерит кастомный стилизованный выпадающий список выбора аккаунта в шапке страницы
 * (вместо нативного <select>, чтобы список на Windows всегда соответствовал теме без белого фона).
 */
function renderAccountSelectHtml(analyticsData) {
  if (!analyticsData?.accountsIntegration?.enabled) {
    return '';
  }

  const accountsList = analyticsData.byAccount || [];
  if (accountsList.length === 0) {
    return '';
  }

  const dictionary = getDictionary();
  const combinedTotal = formatCompactNumber(getActiveMetricValue(analyticsData.allAccountsTotals));
  const isFiltered = uiState.accountFilter !== FILTER_ALL;
  const selectedAccount = isFiltered
    ? accountsList.find((item) => item.id === uiState.accountFilter) || null
    : null;

  const triggerLabel = selectedAccount
    ? formatAccountShortLabel(selectedAccount)
    : dictionary.allAccounts;
  const triggerValue = selectedAccount
    ? formatCompactNumber(getActiveMetricValue(selectedAccount))
    : combinedTotal;
  const triggerTitle = selectedAccount?.email || dictionary.allAccounts;

  let menuHtml = '';
  if (uiState.isAccountMenuOpen) {
    const accountOptionsHtml = accountsList
      .map((accountItem) => {
        const isSelected = uiState.accountFilter === accountItem.id;
        const primaryLabel = formatAccountShortLabel(accountItem);
        const totalText = formatCompactNumber(getActiveMetricValue(accountItem));
        const planBadgeHtml = accountItem.plan
          ? `<span class="account-option-plan">${escapeHtml(accountItem.plan)}</span>`
          : '';
        const subEmailHtml =
          accountItem.name && accountItem.email
            ? `<span class="account-option-sub">${escapeHtml(accountItem.email)}</span>`
            : '';

        return `
          <button
            type="button"
            class="account-option ${isSelected ? 'active' : ''}"
            data-select-account="${escapeHtml(accountItem.id)}"
            role="option"
            aria-selected="${isSelected ? 'true' : 'false'}"
          >
            <span class="account-option-main">
              <span class="account-option-text">
                <span class="account-option-title">
                  <span>${escapeHtml(primaryLabel)}</span>
                  ${planBadgeHtml}
                </span>
                ${subEmailHtml}
              </span>
            </span>
            <span class="account-option-val num">${escapeHtml(totalText)}</span>
          </button>
        `;
      })
      .join('');

    menuHtml = `
      <div class="account-menu" id="account-dropdown-menu" role="listbox">
        <button
          type="button"
          class="account-option ${!isFiltered ? 'active' : ''}"
          data-select-account="${FILTER_ALL}"
          role="option"
          aria-selected="${!isFiltered ? 'true' : 'false'}"
        >
          <span class="account-option-main">
            <span class="account-option-title">${escapeHtml(dictionary.allAccounts)}</span>
          </span>
          <span class="account-option-val num">${escapeHtml(combinedTotal)}</span>
        </button>
        <div class="account-menu-sep"></div>
        ${accountOptionsHtml}
      </div>
    `;
  }

  return `
    <div class="account-dropdown ${uiState.isAccountMenuOpen ? 'open' : ''}" id="account-dropdown">
      <button
        type="button"
        class="account-trigger ${isFiltered ? 'filtered' : ''}"
        id="btn-account-dropdown"
        title="${escapeHtml(triggerTitle)}"
        aria-haspopup="listbox"
        aria-expanded="${uiState.isAccountMenuOpen ? 'true' : 'false'}"
      >
        <span class="account-trigger-label">${escapeHtml(triggerLabel)}</span>
        <span class="account-trigger-val num">${escapeHtml(triggerValue)}</span>
        <svg class="account-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 6l4 4 4-4"/>
        </svg>
      </button>
      ${menuHtml}
    </div>
  `;
}

/**
 * Рендерит верхнюю полосу из 4 KPI-карточек (Сегодня, За период, В среднем / день, Кэш).
 */
function renderSummaryStripHtml(kpis) {
  const dictionary = getDictionary();
  const { today, yesterday, period } = kpis;

  const todayMetric = getActiveMetricValue(today);
  const yesterdayMetric = getActiveMetricValue(yesterday);
  const periodMetric = getActiveMetricValue(period);
  const averageMetric = uiState.shouldIncludeCache
    ? period.avgPerActiveDay
    : period.avgUncachedPerActiveDay;

  let deltaBadgeHtml = '';
  if (yesterdayMetric > 0 && todayMetric > 0) {
    const deltaPct = Math.round(((todayMetric - yesterdayMetric) / yesterdayMetric) * 100);
    const directionClass = deltaPct < 0 ? 'down' : '';
    deltaBadgeHtml = `<span class="stat-delta ${directionClass}">${escapeHtml(dictionary.vsYesterday(deltaPct))}</span>`;
  }

  const peakDaySummary = period.peakDay
    ? `${escapeHtml(dictionary.peak)}: ${escapeHtml(formatCompactNumber(getActiveMetricValue(period.peakDay)))} (${escapeHtml(period.peakDay.date.slice(5))})`
    : '—';

  const streakBadgeText = period.streakDays > 0 ? `🔥 ${period.streakDays}` : '';

  return `
    <section class="summary-strip">
      <div class="stat-card">
        <div class="stat-label">
          <span>${escapeHtml(dictionary.kpiToday)}</span>
          ${deltaBadgeHtml}
        </div>
        <div class="stat-value num">${escapeHtml(formatCompactNumber(todayMetric))}</div>
        <div class="stat-sub num">${escapeHtml(dictionary.reqs(today.requests))}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">
          <span>${escapeHtml(dictionary.kpiPeriod)}</span>
          <span class="num">${escapeHtml(dictionary.activeDays(period.activeDays))}</span>
        </div>
        <div class="stat-value num">${escapeHtml(formatCompactNumber(periodMetric))}</div>
        <div class="stat-sub num">In ${escapeHtml(formatCompactNumber(period.input))} · Out ${escapeHtml(formatCompactNumber(period.output))}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">
          <span>${escapeHtml(dictionary.kpiAvg)}</span>
        </div>
        <div class="stat-value num">${escapeHtml(formatCompactNumber(averageMetric))}</div>
        <div class="stat-sub num">${peakDaySummary}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">
          <span>${escapeHtml(dictionary.kpiCache)}</span>
          <span class="num">${streakBadgeText}</span>
        </div>
        <div class="stat-value num">${period.cacheHitRate}%</div>
        <div class="stat-sub num">${escapeHtml(formatCompactNumber(period.cache))} · ${escapeHtml(dictionary.chats(period.conversations))}</div>
      </div>
    </section>
  `;
}

/**
 * Рендерит панель управления графиком (шаг, диапазон, тип графика, кэш и фильтры).
 */
function renderChartToolbarHtml(availableFilters) {
  const dictionary = getDictionary();
  const availableModels = availableFilters?.models || [];
  const availableWorkspaces = availableFilters?.workspaces || [];
  const hasActiveFilter =
    uiState.modelFilter !== FILTER_ALL ||
    uiState.workspaceFilter !== FILTER_ALL ||
    uiState.accountFilter !== FILTER_ALL;

  const groupButtons = [
    ['hour', dictionary.gHour],
    ['day', dictionary.gDay],
    ['week', dictionary.gWeek],
    ['month', dictionary.gMonth],
  ]
    .map(
      ([groupKey, labelText]) =>
        `<button class="seg-btn ${uiState.groupBy === groupKey ? 'active' : ''}" data-group="${groupKey}">${escapeHtml(labelText)}</button>`,
    )
    .join('');

  const rangeButtons = [
    ['24h', dictionary.r24h],
    ['7d', dictionary.r7d],
    ['30d', dictionary.r30d],
    ['90d', dictionary.r90d],
    ['all', dictionary.rAll],
  ]
    .map(
      ([rangeKey, labelText]) =>
        `<button class="seg-btn ${uiState.range === rangeKey ? 'active' : ''}" data-range="${rangeKey}">${escapeHtml(labelText)}</button>`,
    )
    .join('');

  const modelOptionsHtml = availableModels
    .map((modelItem) => {
      const displayLabel =
        modelItem.id === UNKNOWN_MODEL_ID ? dictionary.unknownModel : modelItem.label;
      const selectedAttr = uiState.modelFilter === modelItem.id ? 'selected' : '';
      return `<option value="${escapeHtml(modelItem.id)}" ${selectedAttr}>${escapeHtml(displayLabel)}</option>`;
    })
    .join('');

  const workspaceOptionsHtml = availableWorkspaces
    .map((workspaceId) => {
      const displayLabel =
        workspaceId === NO_WORKSPACE_ID ? dictionary.outsideProject : workspaceId;
      const selectedAttr = uiState.workspaceFilter === workspaceId ? 'selected' : '';
      return `<option value="${escapeHtml(workspaceId)}" ${selectedAttr}>${escapeHtml(displayLabel)}</option>`;
    })
    .join('');

  const resetButtonHtml = hasActiveFilter
    ? `<button class="btn btn-accent" id="btn-reset-filters" title="${escapeHtml(dictionary.resetFilters)}">✕</button>`
    : '';

  return `
    <div class="panel-head">
      <div class="toolbar-row">
        <div class="seg">${groupButtons}</div>
        <div class="seg">${rangeButtons}</div>
        <div class="seg">
          <button class="seg-btn ${uiState.chartType === 'line' ? 'active' : ''}" data-chart-type="line">${escapeHtml(dictionary.chartLine)}</button>
          <button class="seg-btn ${uiState.chartType === 'bar' ? 'active' : ''}" data-chart-type="bar">${escapeHtml(dictionary.chartBar)}</button>
        </div>
        <div class="seg">
          <button class="seg-btn ${uiState.shouldIncludeCache ? 'active' : ''}" data-cache="1">${escapeHtml(dictionary.withCache)}</button>
          <button class="seg-btn ${!uiState.shouldIncludeCache ? 'active' : ''}" data-cache="0">${escapeHtml(dictionary.freshOnly)}</button>
        </div>
      </div>
      <div class="toolbar-row">
        <select class="select-pill ${uiState.modelFilter !== FILTER_ALL ? 'filtered' : ''}" id="select-model">
          <option value="all">${escapeHtml(dictionary.allModels)}</option>
          ${modelOptionsHtml}
        </select>
        <select class="select-pill ${uiState.workspaceFilter !== FILTER_ALL ? 'filtered' : ''}" id="select-ws">
          <option value="all">${escapeHtml(dictionary.allWorkspaces)}</option>
          ${workspaceOptionsHtml}
        </select>
        ${resetButtonHtml}
      </div>
    </div>
  `;
}

/**
 * Рендерит раскрывающуюся панель drill-down по выбранному дню/часу/неделе/месяцу/году.
 */
function renderBucketDetailPanelHtml(bucketDetail, isAccountsEnabled) {
  if (!bucketDetail) {
    return '';
  }

  const dictionary = getDictionary();
  const topModels = (bucketDetail.models || []).slice(0, DETAIL_MAX_MODELS);
  const topConversations = (bucketDetail.conversations || []).slice(0, DETAIL_MAX_CONVERSATIONS);
  const detailAccounts = isAccountsEnabled ? bucketDetail.accounts || [] : [];

  const modelsHtml = topModels.length
    ? topModels
        .map((modelItem) => {
          const displayLabel =
            modelItem.id === UNKNOWN_MODEL_ID ? dictionary.unknownModel : modelItem.label;
          return `
            <div class="detail-item">
              <span class="detail-item-name">
                <span class="ft-dot" style="background:${escapeHtml(modelItem.color)}"></span>
                ${escapeHtml(displayLabel)}
              </span>
              <strong class="num">${escapeHtml(formatCompactNumber(getActiveMetricValue(modelItem)))}</strong>
            </div>
          `;
        })
        .join('')
    : `<div class="panel-sub">${escapeHtml(dictionary.noData)}</div>`;

  const conversationsHtml = topConversations.length
    ? topConversations
        .map((conversation) => {
          const subBadgeHtml = conversation.isSubagent
            ? `<span class="sub-badge" title="${escapeHtml(dictionary.subagentTitle)}">sub</span>`
            : '';
          const fallbackTitle = `${dictionary.untitled} (${conversation.id.slice(0, 8)})`;
          const displayTitle = conversation.title || fallbackTitle;
          return `
            <div class="detail-item">
              <span class="detail-item-name">${subBadgeHtml}${escapeHtml(displayTitle)}</span>
              <strong class="num">${escapeHtml(formatCompactNumber(getActiveMetricValue(conversation)))}</strong>
            </div>
          `;
        })
        .join('')
    : `<div class="panel-sub">${escapeHtml(dictionary.noData)}</div>`;

  const accountsStripHtml = detailAccounts.length
    ? `
      <div class="detail-accounts-strip">
        ${detailAccounts
          .map((accountItem) => {
            const label = formatAccountShortLabel(accountItem);
            return `
              <span class="detail-account-pill num">
                <span>${escapeHtml(label)}</span>
                <strong>${escapeHtml(formatCompactNumber(getActiveMetricValue(accountItem)))}</strong>
              </span>
            `;
          })
          .join('')}
      </div>
    `
    : '';

  return `
    <section class="panel detail-panel">
      <div class="panel-head">
        <div class="detail-head-meta">
          <h3 class="panel-title">${escapeHtml(bucketDetail.key)}</h3>
          <span class="panel-sub num">
            ${escapeHtml(formatCompactNumber(getActiveMetricValue(bucketDetail)))}
            · In ${escapeHtml(formatCompactNumber(bucketDetail.input))}
            · Cache ${escapeHtml(formatCompactNumber(bucketDetail.cache))}
            · Out ${escapeHtml(formatCompactNumber(bucketDetail.output))}
            · ${escapeHtml(dictionary.reqs(bucketDetail.requests))}
          </span>
        </div>
        <button class="btn" id="btn-close-detail">${escapeHtml(dictionary.close)} ✕</button>
      </div>
      ${accountsStripHtml}
      <div class="detail-cols">
        <div class="detail-box">
          <h4>${escapeHtml(dictionary.detailModels)}</h4>
          ${modelsHtml}
        </div>
        <div class="detail-box">
          <h4>${escapeHtml(dictionary.detailChats)}</h4>
          ${conversationsHtml}
        </div>
      </div>
    </section>
  `;
}

/**
 * Рендерит панель многоуровневой тепловой карты активности (дни / недели / месяцы / годы).
 */
function renderHeatmapPanelHtml(analyticsData) {
  const dictionary = getDictionary();
  const shouldUseEmberRamp = isUsingEmberHeatRamp();
  const activeUnit = uiState.heatmapUnit || 'day';
  const cells = (analyticsData.heatmaps && analyticsData.heatmaps[activeUnit]) || analyticsData.heatmap || [];
  const activeSelectedUnit = uiState.selectedBucketUnit || uiState.groupBy;

  const cellsHtml = cells
    .map((cell, cellIndex) => {
      const level = uiState.shouldIncludeCache ? cell.levelTotal : cell.levelUncached;
      const intensity = uiState.shouldIncludeCache
        ? Number(cell.intensityTotal || 0)
        : Number(cell.intensityUncached || 0);
      const cellKey = cell.key || cell.date;
      const isSelected = uiState.selectedBucketKey === cellKey && activeSelectedUnit === activeUnit;
      const inlineBgStyle =
        shouldUseEmberRamp && intensity > 0
          ? `style="background:${interpolateEmberFireColor(intensity)}"`
          : '';
      const hotGlowClass =
        shouldUseEmberRamp && intensity >= EMBER_HOT_GLOW_THRESHOLD ? 'hot-glow' : '';
      const selectedClass = isSelected ? 'selected' : '';

      return `<div class="hm-cell ${hotGlowClass} ${selectedClass}" data-level="${level}" data-hm-idx="${cellIndex}" ${inlineBgStyle}></div>`;
    })
    .join('');

  const unitButtonsHtml = [
    ['day', dictionary.hmDays],
    ['week', dictionary.hmWeeks],
    ['month', dictionary.hmMonths],
    ['year', dictionary.hmYears],
  ]
    .map(
      ([unitKey, labelText]) =>
        `<button class="seg-btn ${activeUnit === unitKey ? 'active' : ''}" data-hm-unit="${unitKey}">${escapeHtml(labelText)}</button>`,
    )
    .join('');

  return `
    <section class="panel">
      <div class="panel-head">
        <div class="toolbar-row">
          <h3 class="panel-title">${escapeHtml(dictionary.heatmapTitle)}</h3>
          <div class="seg">${unitButtonsHtml}</div>
        </div>
      </div>
      <div class="heatmap-grid hm-${activeUnit}" id="heatmap-grid">${cellsHtml}</div>
    </section>
  `;
}

/**
 * Рендерит главную вкладку «Обзор» (KPI, график, опциональный drill-down и тепловая карта).
 */
function renderOverviewPage(analyticsData) {
  const isAccountsEnabled = Boolean(analyticsData.accountsIntegration?.enabled);

  return `
    ${renderSummaryStripHtml(analyticsData.kpis)}
    <section class="panel">
      ${renderChartToolbarHtml(analyticsData.availableFilters)}
      ${renderMainChartHtml(analyticsData.chartSeries, analyticsData.groupBy)}
    </section>
    ${renderBucketDetailPanelHtml(analyticsData.bucketDetail, isAccountsEnabled)}
    ${renderHeatmapPanelHtml(analyticsData)}
  `;
}

/**
 * Рендерит список строк с прогресс-барами для разреза по моделям или по проектам.
 */
function renderBreakdownRowsHtml(items, options) {
  const dictionary = getDictionary();
  const sortedItems = [...(items || [])].sort(
    (firstItem, secondItem) => getActiveMetricValue(secondItem) - getActiveMetricValue(firstItem),
  );

  if (sortedItems.length === 0) {
    return `<div class="empty-state">${escapeHtml(dictionary.noData)}</div>`;
  }

  const maxMetric = Math.max(1, ...sortedItems.map((item) => getActiveMetricValue(item)));

  return sortedItems
    .slice(0, BREAKDOWN_MAX_ROWS)
    .map((item) => {
      const metricVal = getActiveMetricValue(item);
      const sharePct = uiState.shouldIncludeCache ? item.share : item.shareUncached;
      const barWidthPct = Math.max(2, (metricVal / maxMetric) * 100);
      const isSelected = options.activeFilterValue === item.id;
      const displayName = options.formatName(item);
      const barColor = options.getColor(item);
      const rightMetaText = options.formatRightMeta(item);

      return `
        <div class="bk-row ${isSelected ? 'active' : ''}" ${options.dataAttr}="${escapeHtml(item.id)}">
          <div class="bk-top">
            <span class="bk-name">
              <span class="bk-dot" style="background:${escapeHtml(barColor)}"></span>
              <span class="bk-name-text">${escapeHtml(displayName)}</span>
            </span>
            <span class="num">
              <strong>${escapeHtml(formatCompactNumber(metricVal))}</strong>
              <span class="panel-sub">${sharePct}%</span>
            </span>
          </div>
          <div class="bk-track">
            <div class="bk-fill" style="width:${barWidthPct.toFixed(1)}%;background:${escapeHtml(barColor)}"></div>
          </div>
          <div class="bk-meta num">
            <span>In ${escapeHtml(formatCompactNumber(item.input))} · Cache ${escapeHtml(formatCompactNumber(item.cache))} · Out ${escapeHtml(formatCompactNumber(item.output))}</span>
            <span>${escapeHtml(rightMetaText)}</span>
          </div>
        </div>
      `;
    })
    .join('');
}

/**
 * Рендерит вкладку «Модели и проекты» с почасовой активностью внизу.
 */
function renderBreakdownPage(analyticsData) {
  const dictionary = getDictionary();

  const modelsListHtml = renderBreakdownRowsHtml(analyticsData.byModel, {
    activeFilterValue: uiState.modelFilter,
    dataAttr: 'data-filter-model',
    formatName: (modelItem) =>
      modelItem.id === UNKNOWN_MODEL_ID ? dictionary.unknownModel : modelItem.label,
    getColor: (modelItem) => modelItem.color,
    formatRightMeta: (modelItem) => dictionary.reqs(modelItem.requests),
  });

  const workspacesListHtml = renderBreakdownRowsHtml(analyticsData.byWorkspace, {
    activeFilterValue: uiState.workspaceFilter,
    dataAttr: 'data-filter-ws',
    formatName: (workspaceItem) =>
      workspaceItem.id === NO_WORKSPACE_ID ? dictionary.outsideProject : workspaceItem.name,
    getColor: () => 'var(--accent)',
    formatRightMeta: (workspaceItem) => dictionary.chats(workspaceItem.conversations),
  });

  const peakHour = analyticsData.kpis.period.peakHour;
  const peakHourHtml =
    peakHour !== null
      ? `<span class="panel-sub num">${escapeHtml(dictionary.peakAt(peakHour))}</span>`
      : '';

  return `
    <section class="two-col">
      <div class="panel">
        <div class="panel-head">
          <h3 class="panel-title">${escapeHtml(dictionary.modelsTitle)}</h3>
          <span class="panel-sub">${escapeHtml(dictionary.clickFilter)}</span>
        </div>
        <div class="bk-list">${modelsListHtml}</div>
      </div>
      <div class="panel">
        <div class="panel-head">
          <h3 class="panel-title">${escapeHtml(dictionary.workspacesTitle)}</h3>
          <span class="panel-sub">${escapeHtml(dictionary.clickFilter)}</span>
        </div>
        <div class="bk-list">${workspacesListHtml}</div>
      </div>
    </section>
    <section class="panel">
      <div class="panel-head">
        <h3 class="panel-title">${escapeHtml(dictionary.hourlyTitle)}</h3>
        ${peakHourHtml}
      </div>
      ${renderHourlyChartSvg(analyticsData.hourlyPattern, peakHour)}
    </section>
  `;
}

/**
 * Рендерит таблицу истории «По периодам» (клик по строке открывает drill-down на вкладке «Обзор»).
 */
function renderPeriodHistoryTableHtml(analyticsData) {
  const dictionary = getDictionary();
  const rows = analyticsData.periodTable || [];
  if (rows.length === 0) {
    return `<div class="empty-state">${escapeHtml(dictionary.noData)}</div>`;
  }

  const metricColumnLabel = uiState.shouldIncludeCache ? dictionary.total : dictionary.fresh;
  const bodyRowsHtml = rows
    .map(
      (row) => `
        <tr class="clickable" data-bucket-row="${escapeHtml(row.key)}">
          <td class="num"><strong>${escapeHtml(formatBucketShortLabel(row, analyticsData.groupBy))}</strong></td>
          <td class="num">${escapeHtml(formatExactNumber(row.requests))}</td>
          <td class="num">${escapeHtml(formatExactNumber(row.conversations))}</td>
          <td class="num">${escapeHtml(formatCompactNumber(row.input))}</td>
          <td class="num">${escapeHtml(formatCompactNumber(row.cache))}</td>
          <td class="num">${escapeHtml(formatCompactNumber(row.output))}</td>
          <td class="num"><strong>${escapeHtml(formatCompactNumber(getActiveMetricValue(row)))}</strong></td>
        </tr>
      `,
    )
    .join('');

  return `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>${escapeHtml(dictionary.colPeriod)}</th>
            <th class="num">${escapeHtml(dictionary.colReqs)}</th>
            <th class="num">${escapeHtml(dictionary.colChats)}</th>
            <th class="num">Input</th>
            <th class="num">Cache</th>
            <th class="num">Output</th>
            <th class="num">${escapeHtml(metricColumnLabel)}</th>
          </tr>
        </thead>
        <tbody>${bodyRowsHtml}</tbody>
      </table>
    </div>
  `;
}

/**
 * Рендерит таблицу истории «Диалоги» с живой фильтрацией по названию, проекту, модели и аккаунту.
 */
function renderConversationHistoryTableHtml(analyticsData) {
  const dictionary = getDictionary();
  const isAccountsEnabled = Boolean(analyticsData.accountsIntegration?.enabled);
  const normalizedQuery = uiState.chatSearchQuery.trim().toLowerCase();

  const matchingConversations = [...(analyticsData.topConversations || [])]
    .filter((conversation) => {
      if (!normalizedQuery) {
        return true;
      }
      const matchesTitle = (conversation.title || '').toLowerCase().includes(normalizedQuery);
      const matchesWorkspace = (conversation.workspace || '').toLowerCase().includes(normalizedQuery);
      const matchesModel = (conversation.mainModelLabel || '').toLowerCase().includes(normalizedQuery);
      const matchesAccount =
        (conversation.mainAccountEmail || '').toLowerCase().includes(normalizedQuery) ||
        (conversation.mainAccountName || '').toLowerCase().includes(normalizedQuery);
      return matchesTitle || matchesWorkspace || matchesModel || matchesAccount;
    })
    .sort(
      (firstConversation, secondConversation) =>
        getActiveMetricValue(secondConversation) - getActiveMetricValue(firstConversation),
    );

  if (matchingConversations.length === 0) {
    return `<div class="empty-state">${escapeHtml(dictionary.noData)}</div>`;
  }

  const metricColumnLabel = uiState.shouldIncludeCache ? dictionary.total : dictionary.fresh;
  const accountHeaderHtml = isAccountsEnabled ? `<th>${escapeHtml(dictionary.colAccount)}</th>` : '';

  const bodyRowsHtml = matchingConversations
    .map((conversation) => {
      const subBadgeHtml = conversation.isSubagent
        ? `<span class="sub-badge" title="${escapeHtml(dictionary.subagentTitle)}">sub</span>`
        : '';
      const displayTitle =
        conversation.title || `${dictionary.untitled} (${conversation.id.slice(0, 8)})`;
      const displayWorkspace = conversation.workspace || dictionary.outsideProject;
      const displayModel =
        conversation.mainModelId === UNKNOWN_MODEL_ID
          ? dictionary.unknownModel
          : conversation.mainModelLabel;

      let accountCellHtml = '';
      if (isAccountsEnabled) {
        if (conversation.mainAccountId) {
          const accountLabel = formatAccountShortLabel({
            id: conversation.mainAccountId,
            email: conversation.mainAccountEmail,
            name: conversation.mainAccountName,
          });
          const cellTitle = conversation.mainAccountEmail || accountLabel;
          accountCellHtml = `<td title="${escapeHtml(cellTitle)}">${escapeHtml(accountLabel)}</td>`;
        } else {
          accountCellHtml = '<td>—</td>';
        }
      }

      return `
        <tr>
          <td class="conv-title">${subBadgeHtml}${escapeHtml(displayTitle)}</td>
          <td>${escapeHtml(displayWorkspace)}</td>
          <td>
            <span class="ft-dot" style="background:${escapeHtml(conversation.mainModelColor)}"></span>
            ${escapeHtml(displayModel)}
          </td>
          ${accountCellHtml}
          <td class="num">${escapeHtml(conversation.lastDate)}</td>
          <td class="num">${escapeHtml(formatExactNumber(conversation.requests))}</td>
          <td class="num"><strong>${escapeHtml(formatCompactNumber(getActiveMetricValue(conversation)))}</strong></td>
        </tr>
      `;
    })
    .join('');

  return `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>${escapeHtml(dictionary.colChat)}</th>
            <th>${escapeHtml(dictionary.colProject)}</th>
            <th>${escapeHtml(dictionary.colModel)}</th>
            ${accountHeaderHtml}
            <th class="num">${escapeHtml(dictionary.colDate)}</th>
            <th class="num">${escapeHtml(dictionary.colReqs)}</th>
            <th class="num">${escapeHtml(metricColumnLabel)}</th>
          </tr>
        </thead>
        <tbody>${bodyRowsHtml}</tbody>
      </table>
    </div>
  `;
}

/**
 * Рендерит вкладку «История» (переключатель По периодам / Диалоги, поиск и копирование отчёта).
 */
function renderHistoryPage(analyticsData) {
  const dictionary = getDictionary();
  const isPeriodsTab = uiState.historyTab === 'periods';
  const tableHtml = isPeriodsTab
    ? renderPeriodHistoryTableHtml(analyticsData)
    : renderConversationHistoryTableHtml(analyticsData);

  const searchInputHtml = !isPeriodsTab
    ? `<input class="text-input" id="chat-search-input" type="search" placeholder="${escapeHtml(dictionary.searchChats)}" value="${escapeHtml(uiState.chatSearchQuery)}" style="min-width:200px" />`
    : '';

  return `
    <section class="panel">
      <div class="panel-head">
        <div class="seg">
          <button class="seg-btn ${isPeriodsTab ? 'active' : ''}" data-htab="periods">${escapeHtml(dictionary.tabPeriods)}</button>
          <button class="seg-btn ${!isPeriodsTab ? 'active' : ''}" data-htab="chats">${escapeHtml(dictionary.tabChats)}</button>
        </div>
        <div class="toolbar-row">
          ${searchInputHtml}
          <button class="btn" id="btn-copy-report">${escapeHtml(dictionary.copyReport)}</button>
        </div>
      </div>
      ${tableHtml}
    </section>
  `;
}

/**
 * Рендерит модальное окно выбора пресета темы и ручной настройки цветов.
 */
function renderThemeModalHtml() {
  if (!uiState.isThemeModalOpen) {
    return '';
  }

  const dictionary = getDictionary();
  const presetItems = [
    { id: 'auto', label: dictionary.presetAuto, swatch: 'linear-gradient(135deg,#241e19 50%,#fa8616 50%)' },
    { id: 'ember', label: dictionary.presetEmber, swatch: '#fa8616' },
    { id: 'neutral', label: dictionary.presetNeutral, swatch: '#3b82f6' },
    { id: 'light', label: dictionary.presetLight, swatch: '#ea580c' },
    { id: 'ocean', label: dictionary.presetOcean, swatch: '#0ea5e9' },
    { id: 'emerald', label: dictionary.presetEmerald, swatch: '#10b981' },
    { id: 'amethyst', label: dictionary.presetAmethyst, swatch: '#a855f7' },
  ];

  const currentPalette =
    uiState.themePreset === 'custom'
      ? { ...THEME_PRESETS.ember, ...uiState.customColors }
      : THEME_PRESETS[uiState.themePreset] || THEME_PRESETS.ember;

  const presetButtonsHtml = presetItems
    .map(
      (preset) => `
        <button class="preset-btn ${uiState.themePreset === preset.id ? 'active' : ''}" data-preset="${preset.id}">
          <span class="preset-swatch" style="background:${preset.swatch}"></span>
          <span>${escapeHtml(preset.label)}</span>
        </button>
      `,
    )
    .join('');

  return `
    <div class="modal-backdrop" id="theme-modal-backdrop">
      <div class="modal-card">
        <div>
          <h3>${escapeHtml(dictionary.themeModalTitle)}</h3>
          <p>${escapeHtml(dictionary.themeModalSub)}</p>
        </div>
        <div class="preset-grid">${presetButtonsHtml}</div>
        <div class="modal-section-title">${escapeHtml(dictionary.customColors)}</div>
        <div class="color-rows">
          <label class="color-row">
            <span>${escapeHtml(dictionary.colorAccent)}</span>
            <input type="color" data-color-key="accent" value="${escapeHtml(currentPalette.accent)}" />
          </label>
          <label class="color-row">
            <span>${escapeHtml(dictionary.colorBgPage)}</span>
            <input type="color" data-color-key="bgPage" value="${escapeHtml(currentPalette.bgPage)}" />
          </label>
          <label class="color-row">
            <span>${escapeHtml(dictionary.colorBgSurface)}</span>
            <input type="color" data-color-key="bgSurface" value="${escapeHtml(currentPalette.bgSurface)}" />
          </label>
          <label class="color-row">
            <span>${escapeHtml(dictionary.colorTextMain)}</span>
            <input type="color" data-color-key="textMain" value="${escapeHtml(currentPalette.textMain)}" />
          </label>
          <label class="color-row">
            <span>${escapeHtml(dictionary.colorBorder)}</span>
            <input type="color" data-color-key="border" value="${escapeHtml(currentPalette.border)}" />
          </label>
        </div>
        <div class="modal-actions">
          <button class="btn" id="btn-theme-reset">${escapeHtml(dictionary.themeReset)}</button>
          <button class="btn btn-primary" id="btn-theme-done">${escapeHtml(dictionary.themeDone)}</button>
        </div>
      </div>
    </div>
  `;
}

/**
 * Перерисовывает содержимое дашборда внутри Shadow DOM и заново навешивает обработчики.
 */
function renderDashboard() {
  hideFloatTooltip();
  if (!activeRootElement || !activeShadow) {
    return;
  }

  const dictionary = getDictionary();
  const analyticsData = uiState.analyticsData;

  if (uiState.isLoading && !analyticsData) {
    activeRootElement.innerHTML = `
      <div class="page-scroll">
        <div class="app-shell">
          <div class="panel">
            <div class="empty-state">${escapeHtml(dictionary.loading)}</div>
          </div>
        </div>
      </div>
    `;
    return;
  }

  let activePageHtml = '';
  if (analyticsData) {
    if (uiState.activePage === 'overview') {
      activePageHtml = renderOverviewPage(analyticsData);
    } else if (uiState.activePage === 'breakdown') {
      activePageHtml = renderBreakdownPage(analyticsData);
    } else {
      activePageHtml = renderHistoryPage(analyticsData);
    }
  }

  const activeLocale = resolveActiveLocale();
  const langBadgeText = activeLocale === 'ru' ? 'RU' : 'EN';
  const langBtnTitle =
    uiState.langPreference === 'auto'
      ? dictionary.langTitleAuto(langBadgeText)
      : dictionary.langTitleManual(langBadgeText);

  const brandIconMarkup = SIDEBAR_ICON_SVG.replace('<svg ', '<svg width="16" height="16" ');
  const refreshIconMarkup = uiState.isRefreshing
    ? REFRESH_ICON_SVG.replace('<svg ', '<svg class="spin" ')
    : REFRESH_ICON_SVG;

  activeRootElement.innerHTML = `
    <div class="page-scroll">
      <div class="app-shell">
        <header class="topbar">
          <div class="brand">
            <div class="brand-icon">${brandIconMarkup}</div>
            <h1>${escapeHtml(dictionary.title)}</h1>
          </div>
          <nav class="nav-tabs">
            <button class="nav-tab ${uiState.activePage === 'overview' ? 'active' : ''}" data-page="overview">${escapeHtml(dictionary.navOverview)}</button>
            <button class="nav-tab ${uiState.activePage === 'breakdown' ? 'active' : ''}" data-page="breakdown">${escapeHtml(dictionary.navBreakdown)}</button>
            <button class="nav-tab ${uiState.activePage === 'history' ? 'active' : ''}" data-page="history">${escapeHtml(dictionary.navHistory)}</button>
          </nav>
          <div class="header-actions">
            ${renderAccountSelectHtml(analyticsData)}
            <button class="btn btn-icon" id="btn-refresh" title="${escapeHtml(dictionary.refresh)}" ${uiState.isRefreshing ? 'disabled' : ''}>
              ${refreshIconMarkup}
            </button>
            <button class="btn" id="btn-lang" title="${escapeHtml(langBtnTitle)}">${langBadgeText}</button>
            <button class="btn btn-icon" id="btn-theme" title="${escapeHtml(dictionary.themeBtn)}">
              ${PALETTE_ICON_SVG}
            </button>
          </div>
        </header>
        ${activePageHtml}
      </div>
    </div>
    ${renderThemeModalHtml()}
  `;

  bindAllEvents();
  updateToastElement();
}

// ============================================================================
// 6. Обработчики событий и интерактивность графиков
// ============================================================================

/**
 * Находит элемент внутри активного Shadow DOM по идентификатору.
 */
function getShadowElementById(elementId) {
  return activeShadow ? activeShadow.getElementById(elementId) : null;
}

/**
 * Снимает временные глобальные слушатели закрытия выпадающего меню аккаунтов.
 */
function detachAccountMenuOutsideListeners() {
  if (typeof activeOutsideMenuCleanup === 'function') {
    activeOutsideMenuCleanup();
    activeOutsideMenuCleanup = null;
  }
}

/**
 * Привязывает обработчики верхней панели (вкладки, выбор аккаунта, обновление, язык, модалка темы).
 */
function bindTopbarEvents() {
  detachAccountMenuOutsideListeners();

  activeRootElement.querySelectorAll('[data-page]').forEach((tabButton) => {
    tabButton.addEventListener('click', () => {
      uiState.isAccountMenuOpen = false;
      uiState.activePage = tabButton.getAttribute('data-page');
      renderDashboard();
    });
  });

  const dropdownElement = getShadowElementById('account-dropdown');
  getShadowElementById('btn-account-dropdown')?.addEventListener('click', (clickEvent) => {
    clickEvent.stopPropagation();
    uiState.isAccountMenuOpen = !uiState.isAccountMenuOpen;
    renderDashboard();
  });

  if (uiState.isAccountMenuOpen && dropdownElement) {
    dropdownElement.querySelectorAll('[data-select-account]').forEach((optionButton) => {
      optionButton.addEventListener('click', () => {
        const nextAccountFilter = optionButton.getAttribute('data-select-account') || FILTER_ALL;
        uiState.isAccountMenuOpen = false;
        if (nextAccountFilter === uiState.accountFilter) {
          renderDashboard();
          return;
        }
        uiState.accountFilter = nextAccountFilter;
        uiState.selectedBucketKey = null;
        void fetchAnalytics();
      });
    });

    // Закрываем выпадающее меню по клику вне его границ (с поддержкой Shadow DOM через composedPath) или по Escape.
    const handleOutsidePointerDown = (pointerEvent) => {
      const eventPath = typeof pointerEvent.composedPath === 'function' ? pointerEvent.composedPath() : [];
      if (eventPath.includes(dropdownElement)) {
        return;
      }
      uiState.isAccountMenuOpen = false;
      renderDashboard();
    };
    const handleKeyDown = (keyEvent) => {
      if (keyEvent.key === 'Escape') {
        uiState.isAccountMenuOpen = false;
        renderDashboard();
      }
    };

    document.addEventListener('pointerdown', handleOutsidePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    activeOutsideMenuCleanup = () => {
      document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }

  getShadowElementById('btn-refresh')?.addEventListener('click', () => {
    uiState.isAccountMenuOpen = false;
    void fetchAnalytics({ shouldForceRescan: true });
  });

  getShadowElementById('btn-lang')?.addEventListener('click', () => {
    uiState.isAccountMenuOpen = false;
    const nextLang = resolveActiveLocale() === 'ru' ? 'en' : 'ru';
    uiState.langPreference = nextLang;
    persistCreativeSetting('lang', nextLang);
    scheduleSavePreferences({ lang: nextLang });
    pageHandle.update?.({ label: resolveSidebarLabel() });
    renderDashboard();
  });

  getShadowElementById('btn-theme')?.addEventListener('click', () => {
    uiState.isAccountMenuOpen = false;
    uiState.isThemeModalOpen = true;
    renderDashboard();
  });
}

/**
 * Привязывает кнопки управления графиком, фильтрами моделей/проектов, drill-down и тепловой картой.
 */
function bindOverviewControlEvents() {
  activeRootElement.querySelectorAll('[data-group]').forEach((groupButton) => {
    groupButton.addEventListener('click', () => {
      const nextGroupBy = groupButton.getAttribute('data-group');
      if (nextGroupBy === uiState.groupBy) {
        return;
      }

      uiState.groupBy = nextGroupBy;
      uiState.selectedBucketKey = null;

      // Автоматически подбираем адекватный диапазон, чтобы новый шаг не давал 1 точку или 1000 баров.
      if (nextGroupBy === 'hour' && (uiState.range === '30d' || uiState.range === '90d' || uiState.range === 'all')) {
        uiState.range = '24h';
      } else if (nextGroupBy === 'month' && (uiState.range === '24h' || uiState.range === '7d')) {
        uiState.range = 'all';
      } else if (nextGroupBy === 'week' && (uiState.range === '24h' || uiState.range === '7d')) {
        uiState.range = '90d';
      }

      scheduleSavePreferences({ groupBy: uiState.groupBy, range: uiState.range });
      void fetchAnalytics();
    });
  });

  activeRootElement.querySelectorAll('[data-range]').forEach((rangeButton) => {
    rangeButton.addEventListener('click', () => {
      const nextRange = rangeButton.getAttribute('data-range');
      if (nextRange === uiState.range) {
        return;
      }

      uiState.range = nextRange;
      uiState.selectedBucketKey = null;
      if (nextRange === '24h' && uiState.groupBy !== 'hour') {
        uiState.groupBy = 'hour';
      }

      scheduleSavePreferences({ range: uiState.range, groupBy: uiState.groupBy });
      void fetchAnalytics();
    });
  });

  activeRootElement.querySelectorAll('[data-chart-type]').forEach((typeButton) => {
    typeButton.addEventListener('click', () => {
      const nextChartType = typeButton.getAttribute('data-chart-type');
      if (nextChartType === uiState.chartType) {
        return;
      }
      uiState.chartType = nextChartType;
      persistCreativeSetting('chartType', nextChartType);
      scheduleSavePreferences({ chartType: nextChartType });
      renderDashboard();
    });
  });

  activeRootElement.querySelectorAll('[data-cache]').forEach((cacheButton) => {
    cacheButton.addEventListener('click', () => {
      const shouldInclude = cacheButton.getAttribute('data-cache') === '1';
      if (shouldInclude === uiState.shouldIncludeCache) {
        return;
      }
      uiState.shouldIncludeCache = shouldInclude;
      persistCreativeSetting('includeCache', shouldInclude);
      scheduleSavePreferences({ includeCache: shouldInclude });
      renderDashboard();
    });
  });

  getShadowElementById('select-model')?.addEventListener('change', (changeEvent) => {
    uiState.modelFilter = changeEvent.target.value || FILTER_ALL;
    uiState.selectedBucketKey = null;
    void fetchAnalytics();
  });

  getShadowElementById('select-ws')?.addEventListener('change', (changeEvent) => {
    uiState.workspaceFilter = changeEvent.target.value || FILTER_ALL;
    uiState.selectedBucketKey = null;
    void fetchAnalytics();
  });

  getShadowElementById('btn-reset-filters')?.addEventListener('click', () => {
    uiState.modelFilter = FILTER_ALL;
    uiState.workspaceFilter = FILTER_ALL;
    uiState.accountFilter = FILTER_ALL;
    uiState.selectedBucketKey = null;
    void fetchAnalytics();
  });

  getShadowElementById('btn-close-detail')?.addEventListener('click', () => {
    uiState.selectedBucketKey = null;
    uiState.selectedBucketUnit = null;
    void fetchAnalytics();
  });

  activeRootElement.querySelectorAll('[data-hm-unit]').forEach((unitButton) => {
    unitButton.addEventListener('click', () => {
      const nextUnit = unitButton.getAttribute('data-hm-unit');
      if (nextUnit === uiState.heatmapUnit) {
        return;
      }
      uiState.heatmapUnit = nextUnit;
      persistCreativeSetting('heatmapUnit', nextUnit);
      scheduleSavePreferences({ heatmapUnit: nextUnit });
      renderDashboard();
    });
  });
}

/**
 * Привязывает мгновенный hover-тултип, направляющую линию и клик drill-down на основном графике.
 */
function bindMainChartInteraction() {
  const chartSvg = getShadowElementById('main-chart-svg');
  const series = uiState.analyticsData?.chartSeries || [];
  if (!chartSvg || series.length === 0) {
    return;
  }

  const hoverLineElement = getShadowElementById('chart-hover-line');
  const hoverDotElement = getShadowElementById('chart-hover-dot');
  const metrics = computeMainChartMetrics(series);
  let lastHoveredIndex = -1;

  const hideHoverOverlay = () => {
    hideFloatTooltip();
    if (hoverLineElement) {
      hoverLineElement.style.display = 'none';
    }
    if (hoverDotElement) {
      hoverDotElement.style.display = 'none';
    }
    lastHoveredIndex = -1;
  };

  const resolveHoveredIndex = (pointerEvent) => {
    const svgRect = chartSvg.getBoundingClientRect();
    if (!svgRect.width) {
      return -1;
    }
    const svgX = ((pointerEvent.clientX - svgRect.left) / svgRect.width) * MAIN_CHART_WIDTH_PX;
    const relativeX = (svgX - MAIN_CHART_PAD_LEFT_PX) / metrics.plotWidth;
    if (relativeX < -0.04 || relativeX > 1.04) {
      return -1;
    }

    const clampedRatio = Math.max(0, Math.min(1, relativeX));
    if (uiState.chartType === 'bar') {
      return Math.min(metrics.pointCount - 1, Math.floor(clampedRatio * metrics.pointCount));
    }
    if (metrics.pointCount === 1) {
      return 0;
    }
    return Math.round(clampedRatio * (metrics.pointCount - 1));
  };

  chartSvg.addEventListener('pointermove', (pointerEvent) => {
    const pointIndex = resolveHoveredIndex(pointerEvent);
    if (pointIndex < 0 || !series[pointIndex]) {
      hideHoverOverlay();
      return;
    }

    lastHoveredIndex = pointIndex;
    const bucketItem = series[pointIndex];
    const x = metrics.getPointX(pointIndex);
    const y = metrics.getPointY(getActiveMetricValue(bucketItem));

    if (hoverLineElement) {
      hoverLineElement.setAttribute('x1', x.toFixed(1));
      hoverLineElement.setAttribute('x2', x.toFixed(1));
      hoverLineElement.style.display = 'block';
    }
    if (hoverDotElement && uiState.chartType === 'line') {
      hoverDotElement.setAttribute('cx', x.toFixed(1));
      hoverDotElement.setAttribute('cy', y.toFixed(1));
      hoverDotElement.style.display = 'block';
    }

    const titleText = formatBucketShortLabel(bucketItem, uiState.analyticsData.groupBy);
    showFloatTooltip(
      buildTokenTooltipHtml(titleText, bucketItem, true),
      pointerEvent.clientX,
      pointerEvent.clientY,
    );
  });

  chartSvg.addEventListener('pointerleave', hideHoverOverlay);

  chartSvg.addEventListener('click', (clickEvent) => {
    const pointIndex = lastHoveredIndex >= 0 ? lastHoveredIndex : resolveHoveredIndex(clickEvent);
    if (pointIndex < 0 || !series[pointIndex]) {
      return;
    }

    const bucketKey = series[pointIndex].key;
    const isSameBucket =
      uiState.selectedBucketKey === bucketKey && uiState.selectedBucketUnit === uiState.groupBy;
    uiState.selectedBucketKey = isSameBucket ? null : bucketKey;
    uiState.selectedBucketUnit = isSameBucket ? null : uiState.groupBy;
    void fetchAnalytics();
  });
}

/**
 * Привязывает hover-тултип и клик drill-down на сетке тепловой карты.
 */
function bindHeatmapInteraction() {
  const heatmapGrid = getShadowElementById('heatmap-grid');
  const activeUnit = uiState.heatmapUnit || 'day';
  const cells =
    (uiState.analyticsData?.heatmaps && uiState.analyticsData.heatmaps[activeUnit]) ||
    uiState.analyticsData?.heatmap ||
    [];

  if (!heatmapGrid || cells.length === 0) {
    return;
  }

  heatmapGrid.addEventListener('pointermove', (pointerEvent) => {
    const cellElement = pointerEvent.target?.closest?.('.hm-cell');
    if (!cellElement) {
      hideFloatTooltip();
      return;
    }
    const cellItem = cells[Number(cellElement.getAttribute('data-hm-idx'))];
    if (!cellItem) {
      return;
    }
    const titleText = formatHeatmapCellTitle(cellItem, activeUnit);
    showFloatTooltip(
      buildTokenTooltipHtml(titleText, cellItem, true),
      pointerEvent.clientX,
      pointerEvent.clientY,
    );
  });

  heatmapGrid.addEventListener('pointerleave', hideFloatTooltip);

  heatmapGrid.addEventListener('click', (clickEvent) => {
    const cellElement = clickEvent.target?.closest?.('.hm-cell');
    if (!cellElement) {
      return;
    }
    const cellItem = cells[Number(cellElement.getAttribute('data-hm-idx'))];
    if (!cellItem) {
      return;
    }

    const cellKey = cellItem.key || cellItem.date;
    const isSameCell =
      uiState.selectedBucketKey === cellKey && uiState.selectedBucketUnit === activeUnit;
    uiState.selectedBucketKey = isSameCell ? null : cellKey;
    uiState.selectedBucketUnit = isSameCell ? null : activeUnit;
    void fetchAnalytics();
  });
}

/**
 * Привязывает hover-тултип для гистограммы активности по часам суток (00–23).
 */
function bindHourlyChartInteraction() {
  const hourlySvg = getShadowElementById('hourly-svg');
  const hourlyPattern = uiState.analyticsData?.hourlyPattern || [];
  if (!hourlySvg || hourlyPattern.length !== HOURS_PER_DAY) {
    return;
  }

  hourlySvg.addEventListener('pointermove', (pointerEvent) => {
    const svgRect = hourlySvg.getBoundingClientRect();
    if (!svgRect.width) {
      return;
    }
    const rawHour = Math.floor(((pointerEvent.clientX - svgRect.left) / svgRect.width) * HOURS_PER_DAY);
    const hourIndex = Math.max(0, Math.min(HOURS_PER_DAY - 1, rawHour));
    const hourItem = hourlyPattern[hourIndex];
    if (!hourItem) {
      return;
    }
    const paddedHour = String(hourIndex).padStart(2, '0');
    const titleText = `${paddedHour}:00 – ${paddedHour}:59`;
    showFloatTooltip(
      buildTokenTooltipHtml(titleText, hourItem, false),
      pointerEvent.clientX,
      pointerEvent.clientY,
    );
  });

  hourlySvg.addEventListener('pointerleave', hideFloatTooltip);
}

/**
 * Привязывает клики по строкам моделей и проектов для мгновенной фильтрации дашборда.
 */
function bindBreakdownEvents() {
  activeRootElement.querySelectorAll('[data-filter-model]').forEach((rowElement) => {
    rowElement.addEventListener('click', () => {
      const modelId = rowElement.getAttribute('data-filter-model');
      uiState.modelFilter = uiState.modelFilter === modelId ? FILTER_ALL : modelId;
      uiState.selectedBucketKey = null;
      uiState.activePage = 'overview';
      void fetchAnalytics();
    });
  });

  activeRootElement.querySelectorAll('[data-filter-ws]').forEach((rowElement) => {
    rowElement.addEventListener('click', () => {
      const workspaceId = rowElement.getAttribute('data-filter-ws');
      uiState.workspaceFilter = uiState.workspaceFilter === workspaceId ? FILTER_ALL : workspaceId;
      uiState.selectedBucketKey = null;
      uiState.activePage = 'overview';
      void fetchAnalytics();
    });
  });
}

/**
 * Копирует Markdown-отчёт в буфер обмена (с запасным fallback через textarea для ограниченных контекстов).
 */
async function copyReportToClipboard(reportText) {
  const dictionary = getDictionary();
  try {
    await navigator.clipboard.writeText(reportText);
    showToastMessage(dictionary.copiedReport);
  } catch {
    // Fallback для сред, где navigator.clipboard недоступен без явного фокуса окна.
    const fallbackTextarea = document.createElement('textarea');
    fallbackTextarea.value = reportText;
    document.body.appendChild(fallbackTextarea);
    fallbackTextarea.select();
    document.execCommand('copy');
    fallbackTextarea.remove();
    showToastMessage(dictionary.copiedReport);
  }
}

/**
 * Привязывает события вкладки «История»: переключение подвкладок, drill-down, поиск и экспорт.
 */
function bindHistoryEvents() {
  activeRootElement.querySelectorAll('[data-htab]').forEach((tabButton) => {
    tabButton.addEventListener('click', () => {
      uiState.historyTab = tabButton.getAttribute('data-htab');
      renderDashboard();
    });
  });

  activeRootElement.querySelectorAll('[data-bucket-row]').forEach((tableRow) => {
    tableRow.addEventListener('click', () => {
      uiState.selectedBucketKey = tableRow.getAttribute('data-bucket-row');
      uiState.selectedBucketUnit = uiState.groupBy;
      uiState.activePage = 'overview';
      void fetchAnalytics();
    });
  });

  const searchInput = getShadowElementById('chat-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', (inputEvent) => {
      uiState.chatSearchQuery = inputEvent.target.value;
      const cursorPosition = inputEvent.target.selectionStart;
      renderDashboard();

      // Возвращаем фокус и позицию курсора после перерисовки таблицы диалогов.
      const rerenderedInput = getShadowElementById('chat-search-input');
      if (rerenderedInput) {
        rerenderedInput.focus();
        try {
          if (cursorPosition !== null) {
            rerenderedInput.setSelectionRange(cursorPosition, cursorPosition);
          }
        } catch {
          // Некоторые типы input не поддерживают setSelectionRange в отдельных версиях Chromium.
        }
      }
    });
  }

  getShadowElementById('btn-copy-report')?.addEventListener('click', async () => {
    if (!uiState.analyticsData) {
      return;
    }
    const reportText = buildMarkdownReportText(uiState.analyticsData);
    await copyReportToClipboard(reportText);
  });
}

/**
 * Привязывает обработчики модального окна выбора темы и пользовательских цветов.
 */
function bindThemeModalEvents() {
  const backdropElement = getShadowElementById('theme-modal-backdrop');
  if (!backdropElement) {
    return;
  }

  backdropElement.addEventListener('click', (clickEvent) => {
    if (clickEvent.target === backdropElement) {
      uiState.isThemeModalOpen = false;
      renderDashboard();
    }
  });

  backdropElement.querySelectorAll('[data-preset]').forEach((presetButton) => {
    presetButton.addEventListener('click', () => {
      uiState.themePreset = presetButton.getAttribute('data-preset');
      applyActiveTheme();
      persistCreativeSetting('themePreset', uiState.themePreset);
      scheduleSavePreferences({ preset: uiState.themePreset });
      renderDashboard();
    });
  });

  backdropElement.querySelectorAll('[data-color-key]').forEach((colorInput) => {
    colorInput.addEventListener('input', (inputEvent) => {
      const colorKey = colorInput.getAttribute('data-color-key');
      if (uiState.themePreset !== 'custom') {
        uiState.customColors = { ...(THEME_PRESETS[uiState.themePreset] || THEME_PRESETS.ember) };
        uiState.themePreset = 'custom';
      }
      uiState.customColors[colorKey] = inputEvent.target.value;
      applyActiveTheme();
      scheduleSavePreferences({ preset: 'custom', custom: uiState.customColors });
    });
  });

  getShadowElementById('btn-theme-reset')?.addEventListener('click', () => {
    uiState.themePreset = 'auto';
    applyActiveTheme();
    persistCreativeSetting('themePreset', 'auto');
    scheduleSavePreferences({ preset: 'auto' });
    renderDashboard();
  });

  getShadowElementById('btn-theme-done')?.addEventListener('click', () => {
    uiState.isThemeModalOpen = false;
    renderDashboard();
  });
}

/**
 * Привязывает все обработчики событий для текущего отрендеренного состояния Shadow DOM.
 */
function bindAllEvents() {
  if (!activeShadow || !activeRootElement) {
    return;
  }

  bindTopbarEvents();
  bindOverviewControlEvents();
  bindMainChartInteraction();
  bindHeatmapInteraction();
  bindHourlyChartInteraction();
  bindBreakdownEvents();
  bindHistoryEvents();
  bindThemeModalEvents();
}

// ============================================================================
// 7. Жизненный цикл мода и межмодовые подписки Antigravity Creative SDK
// ============================================================================

/**
 * Сбрасывает все активные таймеры UI (уведомление и отложенное сохранение настроек).
 */
function clearUiTimers() {
  detachAccountMenuOutsideListeners();
  if (toastHideTimer) {
    clearTimeout(toastHideTimer);
    toastHideTimer = null;
  }
  if (savePreferencesTimer) {
    clearTimeout(savePreferencesTimer);
    savePreferencesTimer = null;
  }
}

const pageHandle = ctx.slots.registerSidebarPage({
  id: SIDEBAR_PAGE_ID,
  label: resolveSidebarLabel(),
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

    const tooltipElement = document.createElement('div');
    tooltipElement.className = 'float-tip';

    const notificationElement = document.createElement('div');
    notificationElement.className = 'toast';
    notificationElement.style.display = 'none';

    shadowRoot.append(styleElement, appRootElement, tooltipElement, notificationElement);

    activeShadow = shadowRoot;
    activeHostElement = hostElement;
    activeRootElement = appRootElement;
    floatTooltipElement = tooltipElement;
    toastElement = notificationElement;

    applyActiveTheme();
    renderDashboard();
    void fetchAnalytics();

    return () => {
      hideFloatTooltip();
      clearUiTimers();
      uiState.isAccountMenuOpen = false;
      // Освобождаем кэшированный снимок аналитики, чтобы закрытая страница не держала память.
      uiState.analyticsData = null;
      activeShadow = null;
      activeHostElement = null;
      activeRootElement = null;
      floatTooltipElement = null;
      toastElement = null;
    };
  },
});

// Реактивная интеграция с модом Accounts: отслеживаем его включение/выключение и живой email из Redux.
if (typeof ctx.mods?.whenActive === 'function') {
  ctx.mods.whenActive(ACCOUNTS_MOD_ID, () => {
    uiState.isAccountsModActive = true;
    syncLiveAccountEmailIfChanged();

    let unsubscribeRedux = null;
    let reduxRetryTimer = null;

    const tryAttachReduxSubscription = () => {
      if (unsubscribeRedux) {
        return true;
      }
      try {
        const reduxStore = ctx.state.findReduxStore?.();
        if (typeof reduxStore?.subscribe === 'function') {
          unsubscribeRedux = reduxStore.subscribe(() => {
            syncLiveAccountEmailIfChanged();
          });
          syncLiveAccountEmailIfChanged();
          return true;
        }
      } catch {
        // Если Redux-стор недоступен, синхронизация продолжит работать через бэкенд Accounts.
      }
      return false;
    };

    if (!tryAttachReduxSubscription()) {
      // При холодном старте Electron Redux-стор может появиться через пару секунд после загрузки модов.
      reduxRetryTimer = setTimeout(() => {
        reduxRetryTimer = null;
        tryAttachReduxSubscription();
      }, REDUX_ATTACH_RETRY_DELAY_MS);
    }

    if (pageHandle.isOpen?.()) {
      void fetchAnalytics();
    }

    return () => {
      if (reduxRetryTimer) {
        clearTimeout(reduxRetryTimer);
        reduxRetryTimer = null;
      }
      if (typeof unsubscribeRedux === 'function') {
        try {
          unsubscribeRedux();
        } catch {
          // Безопасно игнорируем сбой отписки при перезагрузке окна.
        }
      }
      uiState.isAccountsModActive = false;
      uiState.isAccountMenuOpen = false;
      uiState.accountFilter = FILTER_ALL;
      lastSyncedReduxEmail = '';
      if (pageHandle.isOpen?.()) {
        void fetchAnalytics();
      }
    };
  });

  // Реактивная интеграция с Pixel Ember: мгновенно переключает огненную палитру тепловой карты.
  ctx.mods.whenActive(PIXEL_EMBER_MOD_ID, () => {
    applyActiveTheme();
    renderDashboard();
    return () => {
      applyActiveTheme();
      renderDashboard();
    };
  });
}

// Реактивная подписка на смену языка Antigravity без перезагрузки окна (автоочищается ядром).
if (typeof ctx.i18n?.onChange === 'function') {
  ctx.i18n.onChange(() => {
    pageHandle.update?.({ label: resolveSidebarLabel() });
    if (uiState.langPreference === 'auto') {
      renderDashboard();
    }
  });
}

ctx.settings.onChange((nextSettings) => {
  let shouldRefetch = false;

  if (nextSettings.lang === 'auto' || nextSettings.lang === 'ru' || nextSettings.lang === 'en') {
    uiState.langPreference = nextSettings.lang;
  }
  if (typeof nextSettings.sidebarLabel === 'string') {
    uiState.customSidebarLabel = nextSettings.sidebarLabel.trim();
  }
  pageHandle.update?.({ label: resolveSidebarLabel() });
  if (nextSettings.defaultRange && nextSettings.defaultRange !== uiState.range) {
    uiState.range = nextSettings.defaultRange;
    shouldRefetch = true;
  }
  if (nextSettings.defaultGroupBy && nextSettings.defaultGroupBy !== uiState.groupBy) {
    uiState.groupBy = nextSettings.defaultGroupBy;
    shouldRefetch = true;
  }
  if (nextSettings.chartType === 'line' || nextSettings.chartType === 'bar') {
    uiState.chartType = nextSettings.chartType;
  }
  if (typeof nextSettings.includeCache === 'boolean') {
    uiState.shouldIncludeCache = nextSettings.includeCache;
  }
  if (VALID_HEATMAP_UNITS.includes(nextSettings.heatmapUnit)) {
    uiState.heatmapUnit = nextSettings.heatmapUnit;
  }
  if (typeof nextSettings.splitByAccount === 'boolean' && nextSettings.splitByAccount !== uiState.isSplitByAccountEnabled) {
    uiState.isSplitByAccountEnabled = nextSettings.splitByAccount;
    if (!uiState.isSplitByAccountEnabled) {
      uiState.accountFilter = FILTER_ALL;
    }
    shouldRefetch = true;
  }
  if (
    nextSettings.themePreset &&
    (nextSettings.themePreset === 'auto' || THEME_PRESETS[nextSettings.themePreset])
  ) {
    uiState.themePreset = nextSettings.themePreset;
  }

  applyActiveTheme();
  if (shouldRefetch && pageHandle.isOpen?.()) {
    void fetchAnalytics();
  } else {
    renderDashboard();
  }
});

ctx.settings.onAction('rescanNow', () => {
  void fetchAnalytics({ shouldForceRescan: true });
});

ctx.onDispose(() => {
  clearUiTimers();
});

// ============================================================================
// Pixel Ember — Рендерер живой огненной темы для Antigravity Creative
//
// Управляет фоновой сценой пиксельного огня (чат + экран Home), эффектами
// активных/завершённых строк в левом сайдбаре, прямым переходом-волной между
// чатами и полировкой интерфейса (скругление листа, подложка Turn Rail).
// Вся тяжёлая отрисовка выполняется в Web Worker через OffscreenCanvas с
// автоматическим откатом на главный поток; файл исполняется ядром как единый
// скрипт через new Function('ctx', code) без импортов и сборки.
// ============================================================================

// ============================================================================
// 1. Константы и настройки по умолчанию
// ============================================================================

const DEFAULT_PIXEL_SIZE_PX = 12;
const DEFAULT_FPS_LIMIT = 24;
const MIN_FPS_LIMIT = 10;
const MAX_FPS_LIMIT = 360;
const UNFOCUSED_FPS_LIMIT = 9;
const UNFOCUSED_FRAME_INTERVAL_MS = 1000 / UNFOCUSED_FPS_LIMIT;
const UNFOCUSED_BLUR_DELAY_MS = 200;
const DEFAULT_BACKGROUND_MODE = 'eco';

const ROW_CELL_PX = 3;
const ROW_TOP_PAD_CELLS = 9;
const ROW_TOP_OFFSET_PX = ROW_TOP_PAD_CELLS * ROW_CELL_PX;
const ROW_LEFT_OFFSET_PX = 6;

const SYNC_INTERVAL_MS = 300;
const CHAT_SWITCH_GRACE_MS = 1800;
const WORKER_PROBE_TIMEOUT_MS = 350;
const CONTEXT_RECOVERY_TIMEOUT_MS = 650;
const SIDEBAR_SCROLL_GUARD_MS = 140;
const SIDEBAR_SCROLL_END_DELAY_MS = 150;
const OVERLAY_SCAN_INTERVAL_MS = 1200;
const TURN_RAIL_SYNC_INTERVAL_MS = 1200;
const ROW_FADEOUT_DURATION_MS = 1450;
const MODEL_CLICK_SYNC_DELAY_MS = 90;
const PENDING_LAUNCH_TTL_MS = 4000;
const ACTIVE_CHAT_FALLBACK_KEY = '__active_chat__';
const HOME_CONVERSATION_KEY = '__home__';

const VIEW_TRANSITION_WAIT_TIMEOUT_MS = 850;
const VIEW_TRANSITION_MIN_WAIT_MS = 32;
const VIEW_TRANSITION_FALLBACK_READY_MS = 210;
const VIEW_TRANSITION_TAB_FALLBACK_READY_MS = 260;
const VIEW_TRANSITION_POLL_INTERVAL_MS = 16;
const VIEW_TRANSITION_STABLE_FRAMES_REQUIRED = 2;

const SIDEBAR_SETTINGS_LABEL_RE = /^(?:settings|настройки|设置|設定)$/i;
const SIDEBAR_NEW_CONVO_LABEL_RE = /^(?:\+\s*)?(?:new conversation|новый разговор|новый диалог|новый чат|新对话|新しい会話)(?:\s*ctrl\+n)?$/i;
const SIDEBAR_AUTOMATIONS_LABEL_RE = /^(?:automations|автоматизации|自动化|自動化)$/i;
const SIDEBAR_PLUGINS_LABEL_RE = /^(?:plugins|плагины|插件|プラグイン)$/i;

const MAX_KNOWN_TIER_CACHE_SIZE = 240;
const MIN_STAGE_DIMENSION_PX = 120;
const MIN_ROW_WIDTH_PX = 40;
const MIN_ROW_HEIGHT_PX = 16;
const MIN_FRAME_ANIMATION_DT_MS = 4;
const MAX_ANIMATION_STEP_SECONDS = 0.12;
const MAX_RAW_FRAME_DELTA_MS = 120;

const MODEL_TIER_LOW = 0;
const MODEL_TIER_MEDIUM = 1;
const MODEL_TIER_HIGH = 2;
const MODEL_TIER_EXTRA_HIGH = 3;

const TURN_RAIL_CSS_VARS = [
  '--ag-cr-pe-rail-left',
  '--ag-cr-pe-rail-top',
  '--ag-cr-pe-rail-w',
  '--ag-cr-pe-rail-h',
  '--ag-cr-pe-rail-gap',
  '--ag-cr-pe-rail-pad',
  '--ag-cr-pe-dot-h',
];

// Заявляем права на глобальную тему и фоновую сцену для детектора конфликтов ядра
ctx.claim('theme:global');
ctx.claim('stage:background');

// ============================================================================
// 2. Состояние модуля
// ============================================================================

let settings = ctx.settings.all();
let isDisposed = false;
let pixelCellPx = Number(settings.pixelSize) || DEFAULT_PIXEL_SIZE_PX;
let frameIntervalMs = fpsToFrameIntervalMs(settings.fpsLimit);
let backgroundMode = normalizeBackgroundMode(settings.backgroundMode);
let isWindowFocused = typeof document.hasFocus === 'function' ? Boolean(document.hasFocus()) : true;
let windowBlurTimerId = 0;

// Состояние Web Worker и резервного локального цикла отрисовки
const workerRuntime = {
  worker: null,
  workerBlobUrl: '',
  status: 'idle',
  probeTimerId: 0,
  contextRecoveryTimerId: 0,
  isSurfaceHiddenForRecovery: false,
  localEngine: null,
  localRafId: 0,
  localLastTimestampMs: 0,
  localAccumulatedMs: 0,
  localStageAccumMs: 0,
  localRowsAccumMs: 0,
};

// Активный контейнер фоновой сцены и реестры строк сайдбара / Turn Rail
let stageMount = null;
const rowMounts = new Map();
const rowMountsById = new Map();
let nextRowMountId = 1;

const taggedSidebarRows = new Set();
const taggedTurnRails = new Set();
const seenRunningIds = new Set();
const recentlyDoneIds = new Set();
const knownTierByConversationId = new Map();
// Зафиксированная ступень модели на время текущего запуска чата, чтобы смена селектора
// для следующего сообщения не меняла огонь уже выполняющегося запроса
const runningTierByConversationId = new Map();
const seenIdleConversationIds = new Set();
const pendingLaunchByConversationId = new Map();

// Служебное состояние сайдбара, кэш модели и таймеры троттлинга
const sidebarRuntime = {
  fxLayerState: null,
  scrollGuardElement: null,
  sharedRowResizeObserver: null,
  lastScrollAtMs: 0,
  scrollEndSyncTimerId: 0,
  overlayRepositionRafId: 0,
};

const modelDetectState = {
  lastLabel: '',
  lastTier: MODEL_TIER_MEDIUM,
  clickSyncTimerId: 0,
};

const turnRailState = {
  lastSyncAtMs: 0,
  lastRootElement: null,
};

// Инжектированный CSS и состояние прямого View Transition между вкладками
const viewTransitionCssHandle = ctx.injectCss('', 'vt-bayer-mask');
const viewTransitionState = {
  sequenceId: 0,
  isActive: false,
  isWaitingForTarget: false,
  transition: null,
  stageRoot: null,
  targetElement: null,
  targetKind: 'chat',
  targetKey: '',
  targetPageId: '',
  targetTabId: '',
  targetRowElement: null,
  targetConversationId: '',
  clickTargetElement: null,
  sourceKind: 'chat',
  sourcePathname: '',
  sourceHadCustomPage: false,
  sourceSheetTextSig: '',
  keepStageVisibleDuringTransition: false,
  waitStartedAtMs: 0,
  stableFrameCount: 0,
  lastViewportHeightPx: -1,
  lastViewportChildCount: -1,
  waitTimerId: 0,
  cachedCellSizePx: 0,
  isCssInjected: false,
  specMeta: null,
  waveClipElement: null,
  waveCanvasElement: null,
  waveContext: null,
  waveImageData: null,
  waveBuf32: null,
  waveCols: 0,
  waveRows: 0,
  waveRafId: 0,
  waveStartedAtMs: 0,
  waveLastFrameAtMs: 0,
  waveOldMaskAnimation: null,
  waveTargetOffsetPxY: 0,
  waveTargetHeightPx: 0,
  sourceIsRunning: false,
  sourceModelTier: MODEL_TIER_MEDIUM,
  wavePaletteKey: 'idle',
};

// Флаг пропускает перехватчик клика, когда мы программно перенаправляем клик в Antigravity
let shouldBypassSwitchClick = false;

// ============================================================================
// 3. Автономный движок пиксельного огня (Web Worker / Node VM)
// ============================================================================

// Создаёт полностью автономный пиксельный движок огня, искр и тления строк сайдбара.
// Функция должна оставаться самодостаточной без ссылок на внешние переменные:
// её исходный код сериализуется в Web Worker Blob и отдельно проверяется в Node VM.
function createPixelEmberEngine() {
  // ── 3.1. Палитры, константы и таблицы шума ──────────────────────────────

  const CELL_DEFAULT_PX = 12;
  const MIN_PIXEL_SIZE_PX = 6;
  const MAX_PIXEL_SIZE_PX = 24;
  const ROW_CELL_PX = 3;
  const ROW_TOP_PAD_CELLS = 9;
  const MAX_STEP_DELTA_SECONDS = 0.12;

  // Фиксированный шаг клеточного автомата (16 Гц), отвязанный от FPS экрана:
  // на 60/120/144/240 Гц тепло линейно интерполируется между шагами без ускорения пламени.
  const ROW_FIRE_TICK_SECONDS = 1 / 16;

  function rgbaToAbgr(red, green, blue, alpha) {
    return (
      ((alpha & 255) << 24) |
      ((blue & 255) << 16) |
      ((green & 255) << 8) |
      (red & 255)
    ) >>> 0;
  }

  function parseHexRgb(hexColor) {
    const cleanHex = hexColor.replace('#', '');
    return [
      parseInt(cleanHex.slice(0, 2), 16),
      parseInt(cleanHex.slice(2, 4), 16),
      parseInt(cleanHex.slice(4, 6), 16),
    ];
  }

  function hexToAbgr(hexColor, alpha) {
    const rgb = parseHexRgb(hexColor);
    const resolvedAlpha = alpha === undefined ? 255 : alpha;
    return rgbaToAbgr(rgb[0], rgb[1], rgb[2], resolvedAlpha);
  }

  const EMBER_HEX_STOPS = [
    '#16120e', '#221310', '#36140d', '#5c160a',
    '#961d07', '#d62b03', '#f83601', '#f95408',
    '#fa8616', '#fb9a18', '#fbb41d', '#f9cc22',
  ];

  // Палитра перегрева Extra High: тёплое оранжевое ядро + бархатная розово-фиолетовая кромка
  const PURPLE_TINT_RGB = [
    '#16120e', '#1a1219', '#291330', '#48185e',
    '#722192', '#9a2cb5', '#b83db4', '#d054a4',
    '#e26f8a', '#ee8a68', '#f6a242', '#f9be28',
  ].map(parseHexRgb);

  // Остывание части искр Extra High: старт золотисто-оранжевый, затухание в фиолетовый
  const SPARK_PURPLE_RGB = [
    '#16120e', '#2d133a', '#4d1966', '#742198',
    '#9c2cba', '#be3cae', '#db467c', '#f05232',
    '#fa7c16', '#fb9a18', '#fbb41d', '#f9cc22',
  ].map(parseHexRgb);

  const EMBER_RGB = EMBER_HEX_STOPS.map(parseHexRgb);
  const rampU32 = new Uint32Array(
    EMBER_HEX_STOPS.map((hexColor) => hexToAbgr(hexColor, 255))
  );

  const ROW_FIRE_STOPS = [
    0, '#b81d00', '#e83200', '#ff5600',
    '#ff7c08', '#ffae18', '#ffe030', '#fff49a',
  ];
  const ROW_OVERHEAT_STOPS = [
    0, '#74246e', '#b2388e', '#df4668',
    '#d44a90', '#f05442', '#fa8616', '#f9cc22',
  ];
  const COAL_STOPS = [
    0,
    ['#38150e', 195],
    ['#5e180b', 232],
    ['#8f2209', 248],
    ['#c43b0b', 255],
    ['#ea6514', 255],
  ];

  const palette = {
    rampU32,
    backgroundU32: rampU32[0],
    rampMaxIndex: rampU32.length - 1,
    rowFireU32: new Uint32Array(
      ROW_FIRE_STOPS.map((stop) => (stop === 0 ? 0 : hexToAbgr(stop, 255)))
    ),
    rowOverheatU32: new Uint32Array(
      ROW_OVERHEAT_STOPS.map((stop) => (stop === 0 ? 0 : hexToAbgr(stop, 255)))
    ),
    coalU32: new Uint32Array(
      COAL_STOPS.map((stop) => (stop === 0 ? 0 : hexToAbgr(stop[0], stop[1])))
    ),
  };

  const SMOKE_PALETTE = new Uint32Array([
    0,
    rgbaToAbgr(98, 86, 78, 52),
    rgbaToAbgr(128, 112, 100, 96),
    rgbaToAbgr(156, 138, 124, 138),
  ]);

  const WAITING_PALETTE = new Uint32Array([
    0,
    hexToAbgr('#7a2408', 210),
    hexToAbgr('#c44a0c', 240),
    hexToAbgr('#fa8616', 255),
    hexToAbgr('#f9cc22', 255),
    hexToAbgr('#ffea68', 255),
  ]);

  const BAYER_MATRIX_4X4 = new Float32Array([
     0.5 / 16,  8.5 / 16,  2.5 / 16, 10.5 / 16,
    12.5 / 16,  4.5 / 16, 14.5 / 16,  6.5 / 16,
     3.5 / 16, 11.5 / 16,  1.5 / 16,  9.5 / 16,
    15.5 / 16,  7.5 / 16, 13.5 / 16,  5.5 / 16,
  ]);

  let cellSizePx = CELL_DEFAULT_PX;

  // Реактивные настройки пользователя, синхронизируемые из контроллера
  const enginePrefs = {
    pixelSize: CELL_DEFAULT_PX,
    chatFireEnabled: true,
    overheatEnabled: true,
  };

  // Переиспользуемый буфер результата критически затухающей пружины (0 аллокаций на кадр)
  const springOutput = new Float64Array(2);

  // Переиспользуемый контекст параметров кадра (устраняет аллокации в цикле 144+ Гц)
  const stageFrameContext = {
    visibleCols: 0,
    visibleRows: 0,
    deltaSeconds: 0,
    heatIntensity: 0,
    speedIntensity: 0,
    homeMix: 0,
    chatWingMix: 0,
    leftWingWidth: 0,
    rightWingWidth: 0,
    overheatPlasma: 0,
    draftHeatDelta: 0,
    scrollVelocityCells: 0,
    scrollPhase: 0,
    scrollCells: 0,
    wavePhase: 0,
    wavePhase2: 0,
    wavePhase3: 0,
    fireTime: 0,
    cellScale: 1,
  };

  // Предвычисленные таблицы быстрого 2D value-шума для языков пламени
  const NOISE_PERM = new Uint8Array(512);
  const NOISE_VALUES = new Float32Array(256);
  initNoiseTables();

  function initNoiseTables() {
    let seed = 0x6d2b79f5;
    for (let i = 0; i < 256; i += 1) {
      NOISE_PERM[i] = i;
      seed = (Math.imul(seed ^ (seed >>> 15), 1 | seed) + 0x9e3779b9) | 0;
      NOISE_VALUES[i] = ((seed ^ (seed >>> 14)) >>> 0) / 4294967296;
    }
    for (let i = 255; i > 0; i -= 1) {
      seed = (Math.imul(seed ^ (seed >>> 15), 1 | seed) + 0x9e3779b9) | 0;
      const swapIndex = (seed >>> 0) % (i + 1);
      const savedPerm = NOISE_PERM[i];
      NOISE_PERM[i] = NOISE_PERM[swapIndex];
      NOISE_PERM[swapIndex] = savedPerm;
    }
    for (let i = 0; i < 256; i += 1) {
      NOISE_PERM[i + 256] = NOISE_PERM[i];
    }
  }

  // ── 3.2. Математика, пружины, шум и преобразование тепла в цвет ─────────

  function lerp(startValue, endValue, factor) {
    return startValue + (endValue - startValue) * factor;
  }

  function clamp01(value) {
    if (value <= 0) return 0;
    if (value >= 1) return 1;
    return value;
  }

  function smootherstep(value) {
    const clamped = clamp01(value);
    return clamped * clamped * clamped * (clamped * (clamped * 6 - 15) + 10);
  }

  // Кусочно-линейная кривая усиления огня по уровню мощности модели (Low..Extra High)
  function evalTierCurve(tierValue, lowVal, mediumVal, highVal, extraHighVal) {
    if (tierValue <= 0) return lowVal;
    if (tierValue < 1) return lerp(lowVal, mediumVal, tierValue);
    if (tierValue < 2) return lerp(mediumVal, highVal, tierValue - 1);
    if (tierValue < 3) return lerp(highVal, extraHighVal, tierValue - 2);
    return extraHighVal;
  }

  // Аналитический шаг критически затухающей пружины: не зависит от частоты кадров
  function stepCriticalSpring(currentValue, velocity, targetValue, angularFreq, deltaSeconds) {
    if (!(deltaSeconds > 0)) {
      springOutput[0] = currentValue;
      springOutput[1] = velocity;
      return springOutput;
    }
    const displacement = currentValue - targetValue;
    const decayFactor = Math.exp(-angularFreq * deltaSeconds);
    const springSlope = velocity + angularFreq * displacement;
    springOutput[0] = targetValue + (displacement + springSlope * deltaSeconds) * decayFactor;
    springOutput[1] = (velocity - springSlope * angularFreq * deltaSeconds) * decayFactor;
    return springOutput;
  }

  // Быстрый периодический 2D-шум без Math.floor/хэшей для горячего цикла фонового огня
  function sampleFastNoise(coordX, coordY) {
    const shiftedX = coordX + 65536;
    const shiftedY = coordY + 65536;
    const intX = shiftedX | 0;
    const intY = shiftedY | 0;
    const fracX = shiftedX - intX;
    const fracY = shiftedY - intY;
    const smoothX = fracX * fracX * (3 - 2 * fracX);
    const smoothY = fracY * fracY * (3 - 2 * fracY);
    const wrappedX = intX & 255;
    const wrappedY = intY & 255;
    const perm0 = NOISE_PERM[wrappedX];
    const perm1 = NOISE_PERM[wrappedX + 1];
    const val00 = NOISE_VALUES[NOISE_PERM[perm0 + wrappedY]];
    const val10 = NOISE_VALUES[NOISE_PERM[perm1 + wrappedY]];
    const val01 = NOISE_VALUES[NOISE_PERM[perm0 + wrappedY + 1]];
    const val11 = NOISE_VALUES[NOISE_PERM[perm1 + wrappedY + 1]];
    const topBlend = val00 + (val10 - val00) * smoothX;
    const bottomBlend = val01 + (val11 - val01) * smoothX;
    return topBlend + (bottomBlend - topBlend) * smoothY;
  }

  function hashGrid2D(gridX, gridY) {
    let hash = (Math.imul(gridX, 374761393) + Math.imul(gridY, 668265263)) | 0;
    hash = Math.imul(hash ^ (hash >>> 13), 1274126177) | 0;
    return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
  }

  function sampleValueNoise(coordX, coordY) {
    const cellX = Math.floor(coordX);
    const cellY = Math.floor(coordY);
    const fracX = coordX - cellX;
    const fracY = coordY - cellY;
    const smoothX = fracX * fracX * (3 - 2 * fracX);
    const smoothY = fracY * fracY * (3 - 2 * fracY);
    const topLeft = hashGrid2D(cellX, cellY);
    const topRight = hashGrid2D(cellX + 1, cellY);
    const bottomLeft = hashGrid2D(cellX, cellY + 1);
    const bottomRight = hashGrid2D(cellX + 1, cellY + 1);
    const topBlend = topLeft + (topRight - topLeft) * smoothX;
    const bottomBlend = bottomLeft + (bottomRight - bottomLeft) * smoothX;
    return topBlend + (bottomBlend - topBlend) * smoothY;
  }

  function sampleFbmNoise(coordX, coordY) {
    const primaryOctave = sampleValueNoise(coordX, coordY) * 0.65;
    const detailOctave = sampleValueNoise(coordX * 2.13 + 17.3, coordY * 2.13 + 9.7) * 0.35;
    return primaryOctave + detailOctave;
  }

  // Быстрый детерминированный Xorshift32-генератор на строку сайдбара
  function nextRandomFloat(rowState) {
    let seed = rowState.rng | 0;
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    rowState.rng = seed || 0x9e3779b9;
    return (rowState.rng >>> 0) / 4294967296;
  }

  function heatToDitheredColor(heat, x, y) {
    const clampedHeat = clamp01(heat);
    const scaled = clampedHeat * palette.rampMaxIndex;
    const lowIndex = scaled | 0;
    const highIndex = lowIndex < palette.rampMaxIndex ? lowIndex + 1 : palette.rampMaxIndex;
    const ditherThreshold = BAYER_MATRIX_4X4[((y & 3) << 2) | (x & 3)];
    const chosenIndex = (scaled - lowIndex) > ditherThreshold ? highIndex : lowIndex;
    return palette.rampU32[chosenIndex];
  }

  // Смешивает классическое оранжевое пламя с компактной розово-фиолетовой кромкой перегрева Extra High
  function overheatHeatToColor(heat, x, y, normY, wingDepth, plasmaMix) {
    const clampedHeat = clamp01(heat);
    const scaled = clampedHeat * palette.rampMaxIndex;
    const lowIndex = scaled | 0;
    const highIndex = lowIndex < palette.rampMaxIndex ? lowIndex + 1 : palette.rampMaxIndex;
    const ditherThreshold = BAYER_MATRIX_4X4[((y & 3) << 2) | (x & 3)];
    const paletteIndex = (scaled - lowIndex) > ditherThreshold ? highIndex : lowIndex;
    if (paletteIndex === 0) return palette.backgroundU32;

    const coolBand = smootherstep((0.72 - clampedHeat) / 0.46);
    const outerReach = smootherstep((wingDepth - 0.27) / 0.46);
    const tailFade = 0.78 + smootherstep((clampedHeat - 0.08) / 0.22) * 0.22;
    const lowerRichness = 0.48 + smootherstep((normY - 0.14) / 0.78) * 0.48;
    const purpleWeight = clamp01(
      (coolBand * 0.54 + outerReach * 0.48) * lowerRichness * tailFade * 0.94
    ) * plasmaMix;

    const emberRgb = EMBER_RGB[paletteIndex];
    const purpleRgb = PURPLE_TINT_RGB[paletteIndex];
    return rgbaToAbgr(
      Math.round(emberRgb[0] + (purpleRgb[0] - emberRgb[0]) * purpleWeight),
      Math.round(emberRgb[1] + (purpleRgb[1] - emberRgb[1]) * purpleWeight),
      Math.round(emberRgb[2] + (purpleRgb[2] - emberRgb[2]) * purpleWeight),
      255
    );
  }

  function emberHeatToColor(heat, x, y, purpleCoolFactor) {
    if (heat <= 0.03) return 0;
    const clampedHeat = heat >= 1 ? 1 : heat;
    const ditherThreshold = BAYER_MATRIX_4X4[((y & 3) << 2) | (x & 3)];
    if (clampedHeat < 0.22 && clampedHeat / 0.22 < ditherThreshold * 0.65) {
      return 0;
    }
    const paletteIndex = Math.min(
      palette.rampMaxIndex,
      Math.round(clampedHeat * palette.rampMaxIndex)
    );
    if (paletteIndex === 0) return 0;
    if (!(purpleCoolFactor > 0.01)) return palette.rampU32[paletteIndex];

    const purpleWeight = purpleCoolFactor >= 1 ? 1 : purpleCoolFactor;
    const emberRgb = EMBER_RGB[paletteIndex];
    const sparkPurpleRgb = SPARK_PURPLE_RGB[paletteIndex];
    return rgbaToAbgr(
      Math.round(emberRgb[0] + (sparkPurpleRgb[0] - emberRgb[0]) * purpleWeight),
      Math.round(emberRgb[1] + (sparkPurpleRgb[1] - emberRgb[1]) * purpleWeight),
      Math.round(emberRgb[2] + (sparkPurpleRgb[2] - emberRgb[2]) * purpleWeight),
      255
    );
  }

  function rowHeatToFireColor(heatValue) {
    if (heatValue < 52) return 0;
    if (heatValue < 82) return palette.rowFireU32[1];
    if (heatValue < 114) return palette.rowFireU32[2];
    if (heatValue < 148) return palette.rowFireU32[3];
    if (heatValue < 184) return palette.rowFireU32[4];
    if (heatValue < 216) return palette.rowFireU32[5];
    if (heatValue < 244) return palette.rowFireU32[6];
    return palette.rowFireU32[7];
  }

  function rowHeatToOverheatTipColor(heatValue) {
    if (heatValue < 82) return palette.rowOverheatU32[1];
    if (heatValue < 114) return palette.rowOverheatU32[2];
    return palette.rowOverheatU32[3];
  }

  function pickSideCoalColorIndex(coalHeat) {
    if (coalHeat > 0.88) return 4;
    if (coalHeat > 0.68) return 3;
    if (coalHeat > 0.50) return 2;
    return 1;
  }

  function pickWaitingEdgeColorIndex(level, isHorizontal) {
    if (isHorizontal) {
      if (level > 0.78) return 5;
      if (level > 0.58) return 4;
      if (level > 0.36) return 3;
      return 2;
    }
    if (level > 0.74) return 4;
    if (level > 0.44) return 3;
    return 2;
  }

  function pickRunningSparkColor(lifeFraction, isHot, isPurpleFade) {
    if (isPurpleFade && lifeFraction >= 0.42) {
      if (lifeFraction < 0.64) return palette.rowOverheatU32[4];
      if (lifeFraction < 0.82) return palette.rowOverheatU32[2];
      return palette.rowOverheatU32[1];
    }
    if (lifeFraction < 0.20 && isHot) return palette.rowFireU32[6];
    if (lifeFraction < 0.42) return palette.rowFireU32[5];
    if (lifeFraction < 0.64) return palette.rowFireU32[4];
    if (lifeFraction < 0.82) return palette.rowFireU32[2];
    return palette.rowFireU32[1];
  }

  function pickBurnoutSparkColor(lifeFraction, isHot, isPurpleFade) {
    if (isPurpleFade && lifeFraction >= 0.42) {
      if (lifeFraction < 0.62) return palette.rowOverheatU32[4];
      if (lifeFraction < 0.82) return palette.rowOverheatU32[2];
      return palette.rowOverheatU32[1];
    }
    if (lifeFraction < 0.22 && isHot) return palette.rowFireU32[7];
    if (lifeFraction < 0.42 && isHot) return palette.rowFireU32[6];
    if (lifeFraction < 0.62) return palette.rowFireU32[4];
    if (lifeFraction < 0.82) return palette.rowFireU32[2];
    return palette.rowFireU32[1];
  }

  function pickFadeoutSparkColor(lifeFraction, isHot, isPurpleFade) {
    if (isPurpleFade && lifeFraction >= 0.40) {
      if (lifeFraction < 0.62) return palette.rowOverheatU32[4];
      if (lifeFraction < 0.82) return palette.rowOverheatU32[2];
      return palette.rowOverheatU32[1];
    }
    if (lifeFraction < 0.28 && isHot) return palette.rowFireU32[6];
    if (lifeFraction < 0.58) return palette.rowFireU32[4];
    return palette.rowFireU32[2];
  }

  // Профиль перегорания строки сайдбара в зависимости от ступени размышления (Low / Medium / High / Extra High)
  function resolveRowBurnoutProfile(burnTier) {
    if (!enginePrefs.overheatEnabled || typeof burnTier !== 'number' || burnTier < 0) {
      return { flareScale: 1.0, fuelScale: 1.0, sparkScale: 1.0, smokeScale: 1.0, isExtraHigh: false };
    }
    if (burnTier === 0) {
      return { flareScale: 0.42, fuelScale: 0.72, sparkScale: 0.35, smokeScale: 0.55, isExtraHigh: false };
    }
    if (burnTier === 1) {
      return { flareScale: 0.72, fuelScale: 0.88, sparkScale: 0.70, smokeScale: 0.80, isExtraHigh: false };
    }
    if (burnTier === 2) {
      return { flareScale: 1.0, fuelScale: 1.0, sparkScale: 1.0, smokeScale: 1.0, isExtraHigh: false };
    }
    return { flareScale: 1.15, fuelScale: 1.0, sparkScale: 1.25, smokeScale: 1.12, isExtraHigh: true };
  }

  // ── 3.3. Состояние сцены, геометрия крыльев и спавн частиц ──────────────

  let stageState = null;
  const rowsMap = new Map();

  // Вычисляет симметричную ширину левого и правого огненных крыльев; в узком сплите прячет пламя
  function computeStageWingLayout(stage, visibleCols) {
    const rawLeftWidth = stage.colLeftCell >= 0
      ? Math.min(visibleCols, stage.colLeftCell)
      : Math.floor(visibleCols * 0.25);
    const rawRightWidth = stage.colRightCell >= 0
      ? Math.max(0, visibleCols - stage.colRightCell)
      : Math.floor(visibleCols * 0.25);
    const symmetricWidth = Math.min(rawLeftWidth, rawRightWidth);
    const targetWingVisibility = symmetricWidth <= 2
      ? 0
      : smootherstep((symmetricWidth - 2.0) / 2.2);
    const safeGate = symmetricWidth <= 2 ? 0 : 1;
    return {
      leftWidth: symmetricWidth,
      rightWidth: symmetricWidth,
      targetWingVisibility,
      safeGate,
    };
  }

  // Мягкое затухание огня вокруг карточек Overview в правом крыле (5-ячеечный ореол)
  function computeOcclusionFade(stage, x, y) {
    if (stage.occlX0 < 0 || stage.occlX1 <= stage.occlX0 || stage.occlY1 <= stage.occlY0) {
      return 1;
    }
    let deltaX = 0;
    if (x < stage.occlX0) {
      deltaX = stage.occlX0 - x;
    } else if (x > stage.occlX1) {
      deltaX = x - stage.occlX1;
    }
    let deltaY = 0;
    if (y < stage.occlY0) {
      deltaY = stage.occlY0 - y;
    } else if (y > stage.occlY1) {
      deltaY = y - stage.occlY1;
    }
    if (deltaX === 0 && deltaY === 0) return 0;
    let distance = deltaY;
    if (deltaY === 0) {
      distance = deltaX;
    } else if (deltaX !== 0) {
      distance = Math.hypot(deltaX, deltaY);
    }
    return distance >= 5 ? 1 : smootherstep(distance / 5);
  }

  function isChatCellBlocked(stage, cellX, cellY, visibleCols, leftWingWidth, rightWingWidth) {
    if (
      stage.colLeftCell >= 0 &&
      stage.colRightCell >= 0 &&
      cellX >= stage.colLeftCell &&
      cellX <= stage.colRightCell
    ) {
      return true;
    }
    if (
      typeof leftWingWidth === 'number' &&
      typeof rightWingWidth === 'number' &&
      typeof visibleCols === 'number'
    ) {
      const distFromRight = visibleCols - 1 - cellX;
      if (cellX >= leftWingWidth && distFromRight >= rightWingWidth) {
        return true;
      }
    }
    if (
      stage.occlX0 >= 0 &&
      cellX >= stage.occlX0 &&
      cellX <= stage.occlX1 &&
      cellY >= stage.occlY0 &&
      cellY <= stage.occlY1
    ) {
      return true;
    }
    return false;
  }

  function chooseSparkSide(leftWingWidth, rightWingWidth, minWidth, fallbackIsLeft) {
    if (leftWingWidth < minWidth) return false;
    if (rightWingWidth < minWidth) return true;
    return fallbackIsLeft;
  }

  function spawnChatEmber(stage, initialAgeFraction) {
    if (stage.wingVis < 0.08) return;
    const visibleCols = Math.max(16, Math.floor(stage.widthPx / cellSizePx));
    const visibleRows = Math.max(12, Math.floor(stage.heightPx / cellSizePx));
    const layout = computeStageWingLayout(stage, visibleCols);
    if (layout.safeGate <= 0 || (layout.leftWidth < 3 && layout.rightWidth < 3)) return;

    const isLeftWing = chooseSparkSide(layout.leftWidth, layout.rightWidth, 3, Math.random() < 0.5);
    const directionX = isLeftWing ? 1 : -1;
    const wingWidth = isLeftWing ? layout.leftWidth : layout.rightWidth;
    const normY = 1.08 - Math.pow(Math.random(), 2.25) * 0.92;
    const startY = visibleRows * normY;

    const effectiveIntensity = stage.effIntensity != null ? stage.effIntensity : stage.intensity;
    const maxWingReach = Math.min(wingWidth - 0.55, lerp(14, 38, effectiveIntensity));
    if (maxWingReach < 1.2) return;

    // Распределяем конечную горизонтальную позицию искры по всей ширине крыла (от края экрана к чату)
    // с плавным уменьшением вероятности к краю экрана — чтобы искры летели вверх везде, а не в одной полосе.
    const targetWingFrac = 0.05 + (1 - Math.pow(Math.random(), 1.65)) * 0.93;
    const targetOffset = Math.max(0.5, targetWingFrac * maxWingReach);
    const bottomWallReach = lerp(0.18, 0.44, clamp01((normY - 0.30) / 0.70));
    const spawnSpan = Math.min(targetOffset, Math.max(1.0, wingWidth * bottomWallReach));
    const wallOffset = Math.min(targetOffset, 0.35 + Math.random() * spawnSpan);
    const startX = isLeftWing ? wallOffset : Math.max(0, visibleCols - 1 - wallOffset);
    if (!isLeftWing && computeOcclusionFade(stage, Math.round(startX), Math.round(startY)) < 0.35) {
      return;
    }

    const outwardDistance = Math.max(0, targetOffset - wallOffset);
    const depthScale = lerp(0.46, 1.14, clamp01(normY));
    const lifeSeconds = (
      lerp(2.0, 3.2, effectiveIntensity) +
      Math.random() * lerp(1.1, 1.6, effectiveIntensity)
    ) * depthScale;
    // Широкий разброс сопротивления воздуха даёт разные траектории: от почти вертикальных до длинных диагональных дуг
    const dragFactor = 0.70 + Math.random() * 2.85;
    const initialVelocityX = outwardDistance > 0.05
      ? (directionX * outwardDistance * dragFactor) / (1 - Math.exp(-dragFactor)) / lifeSeconds
      : 0;
    const targetVelocityY = -(
      lerp(6.0, 12.6, effectiveIntensity) +
      Math.random() * lerp(4.2, 6.8, effectiveIntensity)
    );
    const innerCoreBoost = targetWingFrac < 0.50 ? lerp(0.12, 0, targetWingFrac / 0.50) : 0;
    const shouldPurpleFade = (stage.ohPlasma || 0) > 0.25 && Math.random() < (0.38 * stage.ohPlasma);

    stage.chatEmbers.push({
      x: startX,
      y: startY,
      vx: initialVelocityX,
      vy: targetVelocityY * 0.22,
      vyTarget: targetVelocityY,
      dragK: dragFactor / lifeSeconds,
      age: (initialAgeFraction || 0) * lifeSeconds,
      life: lifeSeconds,
      peakHeat: clamp01(lerp(0.62, 0.90, effectiveIntensity) + Math.random() * 0.14 + innerCoreBoost),
      purpleFade: shouldPurpleFade,
      swayPhase: Math.random() * Math.PI * 2,
      swayAmp: 0.55 + Math.random() * 1.35,
      swayFreq: 2.8 + Math.random() * 2.4,
      prevX: Math.round(startX),
      prevY: Math.round(startY),
    });
  }

  function spawnPopSpark(stage) {
    if (stage.wingVis < 0.12) return;
    const visibleCols = Math.max(16, Math.floor(stage.widthPx / cellSizePx));
    const visibleRows = Math.max(12, Math.floor(stage.heightPx / cellSizePx));
    const layout = computeStageWingLayout(stage, visibleCols);
    if (layout.safeGate <= 0 || (layout.leftWidth < 5 && layout.rightWidth < 5)) return;

    stage.lastPopSide = -stage.lastPopSide;
    const isLeftWing = chooseSparkSide(layout.leftWidth, layout.rightWidth, 5, stage.lastPopSide > 0);
    const directionX = isLeftWing ? 1 : -1;
    const wingWidth = isLeftWing ? layout.leftWidth : layout.rightWidth;
    const wallOffset = Math.min(wingWidth * 0.35, 2 + Math.random() * 4);
    const startX = isLeftWing ? wallOffset : Math.max(0, visibleCols - 1 - wallOffset);
    const startY = visibleRows * (0.95 - Math.pow(Math.random(), 1.45) * 0.55);
    if (!isLeftWing && computeOcclusionFade(stage, Math.round(startX), Math.round(startY)) < 0.35) {
      return;
    }

    const effectiveIntensity = stage.effIntensity != null ? stage.effIntensity : stage.intensity;
    const lifeSeconds = lerp(1.25, 1.85, effectiveIntensity) + Math.random() * 0.70;
    const maxPopReach = Math.max(
      2.5,
      Math.min(wingWidth - wallOffset - 0.8, lerp(16, 36, effectiveIntensity))
    );
    // Разнообразный вылет выстреливающих искр по всей ширине крыла (убывает к краю экрана)
    const popReachFrac = 0.20 + (1 - Math.pow(Math.random(), 1.55)) * 0.80;
    const safeReach = maxPopReach * popReachFrac;
    const shouldPurpleFade = (stage.ohPlasma || 0) > 0.25 && Math.random() < (0.35 * stage.ohPlasma);

    stage.popSparks.push({
      x: startX,
      y: startY,
      vx: directionX * (safeReach / lifeSeconds) * 1.18,
      vy: -(lerp(18, 28, effectiveIntensity) + Math.random() * 12),
      gravity: lerp(28, 24, effectiveIntensity) + Math.random() * 10,
      age: 0,
      life: lifeSeconds,
      peakHeat: clamp01(lerp(0.88, 1.0, effectiveIntensity)),
      purpleFade: shouldPurpleFade,
      trail: [],
    });
  }

  function spawnFastDownSpark(stage) {
    if (stage.wingVis < 0.12) return;
    const visibleCols = Math.max(16, Math.floor(stage.widthPx / cellSizePx));
    const visibleRows = Math.max(12, Math.floor(stage.heightPx / cellSizePx));
    const layout = computeStageWingLayout(stage, visibleCols);
    if (layout.safeGate <= 0 || (layout.leftWidth < 5 && layout.rightWidth < 5)) return;

    stage.lastDownSide = -stage.lastDownSide;
    const isLeftWing = chooseSparkSide(layout.leftWidth, layout.rightWidth, 5, stage.lastDownSide > 0);
    const directionX = isLeftWing ? 1 : -1;
    const wingWidth = isLeftWing ? layout.leftWidth : layout.rightWidth;
    const effectiveIntensity = stage.effIntensity != null ? stage.effIntensity : stage.intensity;
    const overheatPlasma = stage.ohPlasma || 0;
    const isOverheated = overheatPlasma > 0.25;
    const wallOffset = isOverheated
      ? Math.min(wingWidth * 0.56, 3.6 + Math.random() * Math.max(4.0, wingWidth * 0.24))
      : Math.min(wingWidth * 0.35, 1.5 + Math.random() * 3.5);
    const startX = isLeftWing ? wallOffset : Math.max(0, visibleCols - 1 - wallOffset);
    const startY = visibleRows * (0.08 + Math.random() * 0.32);
    if (!isLeftWing && computeOcclusionFade(stage, Math.round(startX), Math.round(startY)) < 0.35) {
      return;
    }

    const lifeSeconds = (isOverheated ? 0.72 : 0.65) + Math.random() * 0.44;
    const safeReach = Math.max(
      2.5,
      Math.min(wingWidth - wallOffset - 0.8, lerp(11, 22, effectiveIntensity))
    );
    const shouldPurpleFade = isOverheated && Math.random() < (0.25 * overheatPlasma);

    stage.downSparks.push({
      x: startX,
      y: startY,
      vx: directionX * (safeReach / lifeSeconds) * (0.78 + Math.random() * 0.42),
      vy: (isOverheated ? 25 : 22) + Math.random() * 14,
      gravity: 34 + Math.random() * 16,
      age: 0,
      life: lifeSeconds,
      peakHeat: isOverheated ? 1.0 : clamp01(lerp(0.92, 1.0, effectiveIntensity)),
      purpleFade: shouldPurpleFade,
      trail: [],
    });
  }

  function spawnHomeFastDownSpark(stage) {
    const visibleCols = Math.max(16, Math.floor(stage.widthPx / cellSizePx));
    const visibleRows = Math.max(12, Math.floor(stage.heightPx / cellSizePx));
    stage.homeDownSparks.push({
      x: visibleCols * (0.08 + Math.random() * 0.84),
      y: visibleRows * (0.14 + Math.random() * 0.14),
      vx: (Math.random() - 0.5) * 14,
      vy: 24 + Math.random() * 14,
      gravity: 32 + Math.random() * 14,
      age: 0,
      life: 0.68 + Math.random() * 0.42,
      peakHeat: clamp01(0.94 + Math.random() * 0.06),
      trail: [],
    });
  }

  function spawnHomeSpark(stage, initialAgeFraction) {
    const visibleCols = Math.max(16, Math.floor(stage.widthPx / cellSizePx));
    const visibleRows = Math.max(12, Math.floor(stage.heightPx / cellSizePx));
    const lifeSeconds = 2.6 + Math.random() * 2.0;
    stage.homeEmbers.push({
      x: Math.random() * visibleCols,
      y: visibleRows * (0.28 + Math.random() * 0.16),
      vx: (Math.random() - 0.5) * 1.8,
      vy: 3.5 + Math.random() * 4.5,
      age: (initialAgeFraction || 0) * lifeSeconds,
      life: lifeSeconds,
      peakHeat: clamp01(0.72 + Math.random() * 0.22),
    });
  }

  // Проверяет, жив ли 2D-контекст (при потере GPU-поверхности в Chromium putImageData не должен вызываться)
  function isCanvasContextReady(canvasContext) {
    if (!canvasContext) return false;
    if (typeof canvasContext.isContextLost === 'function' && canvasContext.isContextLost()) {
      return false;
    }
    return true;
  }

  // Подписывается на contextlost / contextrestored у OffscreenCanvas или обычного HTMLCanvasElement
  function bindCanvasContextGuards(canvasElement, onLost, onRestored) {
    if (!canvasElement || typeof canvasElement.addEventListener !== 'function') {
      return null;
    }
    const handleLost = (lostEvent) => {
      if (lostEvent && typeof lostEvent.preventDefault === 'function') {
        lostEvent.preventDefault();
      }
      onLost();
    };
    const handleRestored = () => {
      onRestored();
    };
    canvasElement.addEventListener('contextlost', handleLost);
    canvasElement.addEventListener('contextrestored', handleRestored);
    return () => {
      canvasElement.removeEventListener('contextlost', handleLost);
      canvasElement.removeEventListener('contextrestored', handleRestored);
    };
  }

  function runCleanups(cleanups) {
    if (!Array.isArray(cleanups)) return;
    for (let i = 0; i < cleanups.length; i += 1) {
      const cleanup = cleanups[i];
      if (typeof cleanup === 'function') {
        try {
          cleanup();
        } catch {
          // Снятие обработчика с уже освобождённого OffscreenCanvas безопасно игнорируется
        }
      }
    }
    cleanups.length = 0;
  }

  function handleStageContextLost(stage) {
    if (!stage) return;
    stage.forceFullUpload = true;
    stage.forceLeftUpload = true;
    stage.forceRightUpload = true;
    if (stage.isContextLost) return;
    stage.isContextLost = true;
    if (typeof stage.onContextLost === 'function') {
      stage.onContextLost();
    }
  }

  function handleStageContextRestored(stage) {
    if (!stage) return;
    const isMainReady = isCanvasContextReady(stage.ctx);
    const isLeftReady = !stage.leftCtx || isCanvasContextReady(stage.leftCtx);
    const isRightReady = !stage.rightCtx || isCanvasContextReady(stage.rightCtx);
    if (!isMainReady || !isLeftReady || !isRightReady) return;

    stage.isContextLost = false;
    stage.forceFullUpload = true;
    stage.forceLeftUpload = true;
    stage.forceRightUpload = true;
    if (stage.visible) {
      renderStageFrame(stage, 0);
    }
    if (typeof stage.onContextRestored === 'function') {
      stage.onContextRestored();
    }
  }

  function commitRowCanvas(rowState) {
    if (!rowState || !rowState.imgData) return false;
    if (!isCanvasContextReady(rowState.ctx)) {
      if (!rowState.isContextLost) {
        rowState.isContextLost = true;
        if (typeof rowState.onContextLost === 'function') {
          rowState.onContextLost();
        }
      }
      return false;
    }
    rowState.ctx.putImageData(rowState.imgData, 0, 0);
    rowState.isContextLost = false;
    if (!rowState.hasCommittedFrame) {
      rowState.hasCommittedFrame = true;
      if (typeof rowState.onRowReady === 'function') {
        rowState.onRowReady(rowState.id);
      }
    }
    return true;
  }

  function allocStageBuffers(stage, widthPx, heightPx) {
    const safeWidth = Math.max(120, Math.round(widthPx || 120));
    const safeHeight = Math.max(120, Math.round(heightPx || 120));
    const cols = Math.max(16, Math.ceil(safeWidth / cellSizePx));
    const rows = Math.max(12, Math.ceil(safeHeight / cellSizePx));
    stage.widthPx = safeWidth;
    stage.heightPx = safeHeight;
    if (cols !== stage.cols || rows !== stage.rows || !stage.buf32) {
      stage.cols = cols;
      stage.rows = rows;
      stage.canvas.width = cols;
      stage.canvas.height = rows;
      if (stage.ctx) {
        stage.imgData = stage.ctx.createImageData(cols, rows);
        stage.buf32 = new Uint32Array(stage.imgData.data.buffer);
        stage.prevBuf32 = new Uint32Array(cols * rows);
        stage.bgHeat = new Float32Array(cols * rows);
      }
      stage.forceFullUpload = true;
      stage.wingRows = 0;
      stage.leftCols = 0;
      stage.rightStartCol = 0;
      stage.rightCols = 0;
      stage.forceLeftUpload = true;
      stage.forceRightUpload = true;
    }
  }

  // Перевыделяет узкие боковые холсты крыльев только при реальном изменении ширины крыльев или высоты сцены
  function ensureStageWingBuffers(stage, nextLeftCols, nextRightStartCol, nextRightCols) {
    const rows = stage.rows;
    if (stage.leftCtx && nextLeftCols > 0) {
      if (nextLeftCols !== stage.leftCols || rows !== stage.wingRows || !stage.leftBuf32) {
        stage.leftCanvas.width = nextLeftCols;
        stage.leftCanvas.height = rows;
        stage.leftImgData = stage.leftCtx.createImageData(nextLeftCols, rows);
        stage.leftBuf32 = new Uint32Array(stage.leftImgData.data.buffer);
        stage.forceLeftUpload = true;
      }
    }
    if (stage.rightCtx && nextRightCols > 0) {
      const rightResized = (
        nextRightCols !== stage.rightCols ||
        nextRightStartCol !== stage.rightStartCol ||
        rows !== stage.wingRows ||
        !stage.rightBuf32
      );
      if (rightResized) {
        stage.rightCanvas.width = nextRightCols;
        stage.rightCanvas.height = rows;
        stage.rightImgData = stage.rightCtx.createImageData(nextRightCols, rows);
        stage.rightBuf32 = new Uint32Array(stage.rightImgData.data.buffer);
        stage.forceRightUpload = true;
      }
    }
    stage.leftCols = nextLeftCols;
    stage.rightStartCol = nextRightStartCol;
    stage.rightCols = nextRightCols;
    stage.wingRows = rows;
  }

  // Очищает в буфере сцены только боковые полосы крыльев, не тратя CPU на пустой центр чата
  function clearStageWingColumns(stage, leftCols, rightStartCol) {
    const { cols, rows, buf32, bgHeat } = stage;
    const backgroundColor = palette.backgroundU32;
    for (let y = 0; y < rows; y += 1) {
      const rowOffset = y * cols;
      if (leftCols > 0) {
        buf32.fill(backgroundColor, rowOffset, rowOffset + leftCols);
        bgHeat.fill(0, rowOffset, rowOffset + leftCols);
      }
      if (rightStartCol < cols) {
        buf32.fill(backgroundColor, rowOffset + rightStartCol, rowOffset + cols);
        bgHeat.fill(0, rowOffset + rightStartCol, rowOffset + cols);
      }
    }
  }

  // Копирует полосу крыла и отправляет putImageData в GPU ТОЛЬКО если изменился хотя бы один пиксель
  // и контекст не потерян (возвращает false, если контекст потерян и требуется повторная загрузка).
  function commitWingSlice(stage, sourceBuf, fullCols, startCol, sliceCols, rows, targetBuf, targetCtx, targetImgData, forceUpload) {
    if (!isCanvasContextReady(targetCtx)) {
      handleStageContextLost(stage);
      return false;
    }
    let isDirty = forceUpload;
    for (let y = 0; y < rows; y += 1) {
      const srcOffset = y * fullCols + startCol;
      const dstOffset = y * sliceCols;
      for (let x = 0; x < sliceCols; x += 1) {
        const nextColor = sourceBuf[srcOffset + x];
        if (targetBuf[dstOffset + x] !== nextColor) {
          targetBuf[dstOffset + x] = nextColor;
          isDirty = true;
        }
      }
    }
    if (isDirty) {
      targetCtx.putImageData(targetImgData, 0, 0);
    }
    return true;
  }

  // Отправляет полный холст в GPU только если буфер реально изменился с прошлого кадра
  function commitFullStageCanvas(stage) {
    if (!isCanvasContextReady(stage.ctx)) {
      handleStageContextLost(stage);
      return false;
    }
    const currentBuf = stage.buf32;
    const previousBuf = stage.prevBuf32;
    const totalCells = currentBuf.length;
    let isDirty = stage.forceFullUpload;
    for (let i = 0; i < totalCells; i += 1) {
      const nextColor = currentBuf[i];
      if (previousBuf[i] !== nextColor) {
        previousBuf[i] = nextColor;
        isDirty = true;
      }
    }
    stage.forceFullUpload = false;
    if (isDirty) {
      stage.ctx.putImageData(stage.imgData, 0, 0);
    }
    return true;
  }

  // Уведомляет главный поток о смене режима поверхностей (узкие крылья / полный холст / скрыто) только при изменении
  function emitStageSurfaceLayout(stage, nextMode, leftCols, rightStartCol, rightCols) {
    const hasChanged = (
      stage.surfaceMode !== nextMode ||
      stage.reportedLeftCols !== leftCols ||
      stage.reportedRightStartCol !== rightStartCol ||
      stage.reportedRightCols !== rightCols ||
      stage.reportedRows !== stage.rows ||
      stage.reportedCellSizePx !== cellSizePx
    );
    if (!hasChanged) return;

    stage.surfaceMode = nextMode;
    stage.reportedLeftCols = leftCols;
    stage.reportedRightStartCol = rightStartCol;
    stage.reportedRightCols = rightCols;
    stage.reportedRows = stage.rows;
    stage.reportedCellSizePx = cellSizePx;

    if (typeof stage.onSurfaceChange === 'function') {
      stage.onSurfaceChange({
        mode: nextMode,
        leftCols,
        rightStartCol,
        rightCols,
        rows: stage.rows,
        cellSizePx,
      });
    }
  }

  // ── 3.4. Покадровый рендер фоновой сцены (пружины, крылья, Home, искры) ─

  // Обновляет пружины режима перегрева (включение, ступень модели и плазма XHigh)
  function advanceOverheatSprings(stage, rawDeltaSeconds) {
    const targetOverheatActive = enginePrefs.overheatEnabled ? 1.0 : 0.0;
    const targetOverheatTier = clamp01(stage.modelTier / 3) * 3;
    const isPlasmaActive = (
      enginePrefs.overheatEnabled &&
      stage.modelTier >= 3 &&
      stage.mode === 'chat' &&
      stage.intensityHeat > 0.25
    );
    const targetOverheatPlasma = isPlasmaActive
      ? smootherstep((stage.intensityHeat - 0.25) / 0.65)
      : 0.0;

    if (rawDeltaSeconds > 0 && !stage.reduced) {
      stepCriticalSpring(stage.ohActive, stage.ohActiveV, targetOverheatActive, 4.8, rawDeltaSeconds);
      stage.ohActive = clamp01(springOutput[0]);
      stage.ohActiveV = springOutput[1];

      stepCriticalSpring(stage.ohTier, stage.ohTierV, targetOverheatTier, 4.4, rawDeltaSeconds);
      stage.ohTier = Math.max(0, Math.min(3, springOutput[0]));
      stage.ohTierV = springOutput[1];

      stepCriticalSpring(stage.ohPlasma, stage.ohPlasmaV, targetOverheatPlasma, 3.8, rawDeltaSeconds);
      stage.ohPlasma = clamp01(springOutput[0]);
      stage.ohPlasmaV = springOutput[1];
      stage.ohInit = true;
      return;
    }

    if (!stage.ohInit || stage.reduced) {
      stage.ohActive = targetOverheatActive;
      stage.ohActiveV = 0;
      stage.ohTier = targetOverheatTier;
      stage.ohTierV = 0;
      stage.ohPlasma = targetOverheatPlasma;
      stage.ohPlasmaV = 0;
      stage.ohInit = true;
    }
  }

  // Обновляет все пружины интенсивности, перегрева, видимости крыльев и фазы волн
  function advanceStageSprings(stage, rawDeltaSeconds, visibleCols, visibleRows) {
    const deltaSeconds = stage.reduced ? 0 : rawDeltaSeconds;
    if (rawDeltaSeconds > 0) {
      const isHeating = stage.targetIntensity > stage.intensityHeat;
      stepCriticalSpring(
        stage.intensityHeat,
        stage.intensityHeatV,
        stage.targetIntensity,
        isHeating ? 2.65 : 1.95,
        rawDeltaSeconds
      );
      stage.intensityHeat = clamp01(springOutput[0]);
      stage.intensityHeatV = springOutput[1];

      stepCriticalSpring(
        stage.intensitySpeed,
        stage.intensitySpeedV,
        stage.targetIntensity,
        isHeating ? 3.20 : 1.50,
        rawDeltaSeconds
      );
      stage.intensitySpeed = clamp01(springOutput[0]);
      stage.intensitySpeedV = springOutput[1];
      stage.windTime += rawDeltaSeconds;
    }
    stage.intensity = stage.intensityHeat;

    const targetHomeMix = stage.mode === 'home' ? 1.0 : 0.0;
    if (rawDeltaSeconds > 0) {
      stepCriticalSpring(
        stage.homeMix,
        stage.homeMixV,
        targetHomeMix,
        stage.mode === 'chat' ? 8.5 : 7.0,
        rawDeltaSeconds
      );
      stage.homeMix = (stage.mode === 'chat' && springOutput[0] < 0.015)
        ? 0
        : clamp01(springOutput[0]);
      stage.homeMixV = stage.homeMix === 0 ? 0 : springOutput[1];
    }

    const wingLayout = computeStageWingLayout(stage, visibleCols);
    if (rawDeltaSeconds > 0) {
      stepCriticalSpring(
        stage.wingVis,
        stage.wingVisV,
        wingLayout.targetWingVisibility,
        7.5,
        rawDeltaSeconds
      );
      stage.wingVis = clamp01(springOutput[0]);
      stage.wingVisV = springOutput[1];
    } else if (!stage.wingVisInit) {
      stage.wingVis = wingLayout.targetWingVisibility;
      stage.wingVisV = 0;
      stage.wingVisInit = true;
    }

    advanceOverheatSprings(stage, rawDeltaSeconds);

    // В простое (intensity = 0) огонь всегда базовый; при генерации масштабируется по мощности модели
    const runScale = lerp(1.0, evalTierCurve(stage.ohTier, 0.25, 0.60, 1.00, 1.00), stage.ohActive);
    const heatIntensity = stage.intensityHeat * runScale;
    const speedIntensity = stage.intensitySpeed * runScale;
    stage.effIntensity = heatIntensity;

    const chatMix = enginePrefs.chatFireEnabled ? (1 - stage.homeMix) : 0;
    const draftNoise = sampleFbmNoise(stage.windTime * 0.42 + 4.3, 1.9);
    const draftSpeedScale = 0.90 + draftNoise * 0.22;
    const draftHeatDelta = (draftNoise - 0.5) * lerp(0.036, 0.044, heatIntensity);

    const prevScrollPos = stage.scrollPos;
    stage.scrollPos += (stage.scrollTarget - stage.scrollPos) * Math.min(1, rawDeltaSeconds * 8.5);
    const scrollVelocityCells = stage.scrollPos - prevScrollPos;

    const chatSpeed = lerp(1.05, 3.20, speedIntensity) * draftSpeedScale * lerp(1.0, 1.12, stage.ohPlasma);
    const homeSpeed = 1.45 * (0.94 + draftNoise * 0.12);
    const phaseStep = deltaSeconds * lerp(chatSpeed, homeSpeed, stage.homeMix);
    stage.phase += phaseStep;
    stage.phase2 += phaseStep * lerp(2.0, 1.54, speedIntensity * (1 - stage.homeMix));
    stage.phase3 += phaseStep * lerp(3.0, 2.21, speedIntensity * (1 - stage.homeMix));
    stage.fireTime += deltaSeconds * lerp(0.65, 2.35, speedIntensity) * draftSpeedScale * lerp(1.0, 1.12, stage.ohPlasma);

    stageFrameContext.visibleCols = visibleCols;
    stageFrameContext.visibleRows = visibleRows;
    stageFrameContext.deltaSeconds = deltaSeconds;
    stageFrameContext.heatIntensity = heatIntensity;
    stageFrameContext.speedIntensity = speedIntensity;
    stageFrameContext.homeMix = stage.homeMix;
    stageFrameContext.chatWingMix = chatMix * stage.wingVis * wingLayout.safeGate;
    stageFrameContext.leftWingWidth = wingLayout.leftWidth;
    stageFrameContext.rightWingWidth = wingLayout.rightWidth;
    stageFrameContext.overheatPlasma = stage.ohPlasma;
    stageFrameContext.draftHeatDelta = draftHeatDelta;
    stageFrameContext.scrollVelocityCells = scrollVelocityCells;
    stageFrameContext.scrollPhase = stage.scrollPos * 0.16;
    stageFrameContext.scrollCells = stage.scrollPos * 0.36;
    stageFrameContext.wavePhase = stage.phase;
    stageFrameContext.wavePhase2 = stage.phase2;
    stageFrameContext.wavePhase3 = stage.phase3;
    stageFrameContext.fireTime = stage.fireTime;
    stageFrameContext.cellScale = cellSizePx / CELL_DEFAULT_PX;
  }

  // Отрисовывает левое и правое огненные крылья по бокам колонки чата с учётом окклюзии и перегрева
  function renderChatSideFlames(stage, frame) {
    const {
      visibleCols,
      visibleRows,
      heatIntensity,
      chatWingMix,
      leftWingWidth,
      rightWingWidth,
      overheatPlasma,
      draftHeatDelta,
      scrollPhase,
      scrollCells,
      wavePhase,
      wavePhase2,
      wavePhase3,
      fireTime,
      cellScale,
    } = frame;

    if (chatWingMix <= 0.008 || (leftWingWidth < 3 && rightWingWidth < 3)) return;

    const { cols, buf32, bgHeat } = stage;
    const spanScale = lerp(0.76, 0.96, heatIntensity) + draftHeatDelta * 0.5;
    const maxEdgeHeat = clamp01(lerp(0.56, 0.88, heatIntensity) + draftHeatDelta);
    const waveAmp = lerp(0.06, 0.082, heatIntensity);
    const bottomWeight = lerp(0.52, 0.33, heatIntensity);
    const softAmp = lerp(0.02, 0.032, heatIntensity);
    const hasOcclusion = stage.occlX0 >= 0 && stage.occlX1 > stage.occlX0 && stage.occlY1 > stage.occlY0;
    const runFlickerAmp = heatIntensity * 0.26;

    const leftSpan = Math.max(1, leftWingWidth * spanScale);
    const rightSpan = Math.max(1, rightWingWidth * spanScale);
    const leftFadeBand = Math.min(3.5, Math.max(1.5, leftWingWidth * 0.42));
    const rightFadeBand = Math.min(3.5, Math.max(1.5, rightWingWidth * 0.42));
    const leftLimit = leftWingWidth >= 3 ? Math.min(visibleCols, Math.ceil(leftWingWidth)) : 0;
    const rightStart = rightWingWidth >= 3
      ? Math.min(visibleCols, Math.max(0, visibleCols - Math.ceil(rightWingWidth) + 1))
      : visibleCols;

    const noiseStepX = 0.14 * cellScale;
    const noiseStepY = 0.10 * cellScale;
    const fireDrift1 = fireTime * 1.35;
    const fireOut1 = fireTime * 0.16;
    const fireDrift2 = fireTime * 2.55;
    const fireOut2 = fireTime * 0.34;
    const useOverheatTint = overheatPlasma > 0.01;

    for (let y = 0; y < visibleRows; y += 1) {
      const normY = y / visibleRows;
      const scrolledNormY = normY + scrollPhase * 0.22;
      const verticalFalloff = (1 - normY) * bottomWeight;
      const rowOffset = y * cols;
      const noiseCoordY = (y + scrollCells) * noiseStepY;
      const noiseY1 = noiseCoordY * 0.78 + fireDrift1;
      const noiseY2 = noiseCoordY * 1.55 + fireDrift2;

      if (leftLimit > 0) {
        const leftBaseHeat = maxEdgeHeat - verticalFalloff +
          waveAmp * Math.sin(scrolledNormY * Math.PI * 3.5 + wavePhase) +
          waveAmp * 0.55 * Math.cos(scrolledNormY * Math.PI * 7.0 + wavePhase2) +
          softAmp * Math.sin(scrolledNormY * Math.PI * 10.0 + wavePhase3);

        for (let x = 0; x < leftLimit; x += 1) {
          const wingDepth = x / leftSpan;
          const columnFade = x >= leftWingWidth - leftFadeBand
            ? Math.max(0, (leftWingWidth - x) / leftFadeBand)
            : 1;
          let rawHeat = leftBaseHeat - wingDepth * 0.88;
          if (runFlickerAmp > 0.004 && rawHeat > -0.18) {
            const noiseCoordX = x * noiseStepX;
            const shear = noiseCoordX * 0.48;
            const noisePrimary = sampleFastNoise(noiseCoordX * 0.92 - fireOut1 + 11.3, noiseY1 + shear * 0.72);
            const noiseDetail = sampleFastNoise(noiseCoordX * 1.85 - fireOut2 + 47.9, noiseY2 + shear * 1.15);
            const flameLick = (noisePrimary * 0.62 + noiseDetail * 0.38 - 0.48) +
              ((1 - Math.abs(noiseDetail * 2 - 1)) - 0.5) * 0.22;
            rawHeat += flameLick * runFlickerAmp * (0.20 + wingDepth * 0.90);
          }
          const finalHeat = clamp01(rawHeat * columnFade) * chatWingMix;
          if (finalHeat > 0.01) {
            bgHeat[rowOffset + x] = finalHeat;
            buf32[rowOffset + x] = useOverheatTint
              ? overheatHeatToColor(finalHeat, x, y, normY, wingDepth, overheatPlasma)
              : heatToDitheredColor(finalHeat, x, y);
          }
        }
      }

      if (rightStart < visibleCols) {
        const rightBaseHeat = maxEdgeHeat - verticalFalloff +
          waveAmp * Math.sin(scrolledNormY * Math.PI * 3.5 + wavePhase + 2.1) +
          waveAmp * 0.55 * Math.cos(scrolledNormY * Math.PI * 7.0 + wavePhase2 - 2.1) +
          softAmp * Math.sin(scrolledNormY * Math.PI * 10.0 + wavePhase3 + 2.1);

        for (let x = rightStart; x < visibleCols; x += 1) {
          const distFromRight = visibleCols - 1 - x;
          const wingDepth = distFromRight / rightSpan;
          const columnFade = distFromRight >= rightWingWidth - rightFadeBand
            ? Math.max(0, (rightWingWidth - distFromRight) / rightFadeBand)
            : 1;
          const occlusionFade = hasOcclusion ? computeOcclusionFade(stage, x, y) : 1;
          if (occlusionFade <= 0.005) continue;

          let rawHeat = rightBaseHeat - wingDepth * 0.88;
          if (runFlickerAmp > 0.004 && rawHeat > -0.18) {
            const noiseCoordX = distFromRight * noiseStepX;
            const shear = noiseCoordX * 0.48;
            const noisePrimary = sampleFastNoise(noiseCoordX * 0.92 - fireOut1 + 113.7, noiseY1 + shear * 0.72);
            const noiseDetail = sampleFastNoise(noiseCoordX * 1.85 - fireOut2 + 167.3, noiseY2 + shear * 1.15);
            const flameLick = (noisePrimary * 0.62 + noiseDetail * 0.38 - 0.48) +
              ((1 - Math.abs(noiseDetail * 2 - 1)) - 0.5) * 0.22;
            rawHeat += flameLick * runFlickerAmp * (0.20 + wingDepth * 0.90);
          }
          const finalHeat = clamp01(rawHeat * columnFade) * chatWingMix * occlusionFade;
          if (finalHeat > 0.01) {
            if (finalHeat > bgHeat[rowOffset + x]) {
              bgHeat[rowOffset + x] = finalHeat;
            }
            buf32[rowOffset + x] = useOverheatTint
              ? overheatHeatToColor(bgHeat[rowOffset + x], x, y, normY, wingDepth, overheatPlasma)
              : heatToDitheredColor(bgHeat[rowOffset + x], x, y);
          }
        }
      }
    }
  }

  // Отрисовывает верхнюю огненную волну экрана Home с плавным арочным расхождением при переходе в чат
  function renderHomeFireWave(stage, frame) {
    const { visibleCols, visibleRows, homeMix, wavePhase } = frame;
    if (homeMix <= 0.01) return;

    const { cols, buf32, bgHeat } = stage;
    const fadeOutProgress = 1 - homeMix;
    const baseRetreat = fadeOutProgress * 1.12;
    const centerParting = fadeOutProgress * 0.48;
    const homeScale = smootherstep(homeMix / 0.30);

    for (let y = 0; y < visibleRows; y += 1) {
      const normY = y / visibleRows;
      const rowOffset = y * cols;
      const verticalTerm = 0.98 - normY * 1.38 - baseRetreat;
      if (verticalTerm < -0.18) break;

      for (let x = 0; x < visibleCols; x += 1) {
        const normX = x / visibleCols;
        const centerCos = Math.cos((normX - 0.5) * Math.PI);
        const wave1 = 0.058 * Math.sin(normX * Math.PI * 4 - wavePhase);
        const wave2 = 0.032 * Math.cos(normX * Math.PI * 8 + wavePhase * 2 + normY * 3.0);
        const wave3 = 0.020 * Math.sin((normX * 6 + normY * 4) * Math.PI - wavePhase);
        const archOffset = 0.042 * Math.cos((normX - 0.5) * Math.PI * 2);
        const homeHeat = clamp01(
          verticalTerm - centerCos * centerCos * centerParting - wave1 - wave2 - wave3 + archOffset
        ) * homeScale;
        if (homeHeat <= 0.01) continue;

        const combinedHeat = Math.min(1, bgHeat[rowOffset + x] + homeHeat);
        if (combinedHeat > 0.01) {
          bgHeat[rowOffset + x] = combinedHeat;
          buf32[rowOffset + x] = heatToDitheredColor(combinedHeat, x, y);
        }
      }
    }
  }

  // Обновляет восходящие угли в боковых крыльях чата
  function updateAndDrawChatEmbers(stage, frame) {
    const {
      visibleCols,
      visibleRows,
      deltaSeconds,
      heatIntensity,
      chatWingMix,
      leftWingWidth,
      rightWingWidth,
      overheatPlasma,
      scrollVelocityCells,
    } = frame;
    const { cols, buf32, bgHeat } = stage;

    if (deltaSeconds > 0) {
      const widthDensity = Math.min(1, Math.min(leftWingWidth, rightWingWidth) / 10);
      const spawnRate = lerp(5.0, 32.0, heatIntensity) * chatWingMix * Math.max(0.32, widthDensity);
      stage.chatSpawnAccum += deltaSeconds * spawnRate;
      while (stage.chatSpawnAccum >= 1) {
        stage.chatSpawnAccum -= 1;
        if (stage.chatEmbers.length < 185) {
          spawnChatEmber(stage, 0);
        }
      }
    }

    const midCol = visibleCols * 0.5;
    for (let emberIndex = stage.chatEmbers.length - 1; emberIndex >= 0; emberIndex -= 1) {
      const ember = stage.chatEmbers[emberIndex];
      ember.age += deltaSeconds;
      if (ember.age >= ember.life) {
        stage.chatEmbers.splice(emberIndex, 1);
        continue;
      }

      const lifeFraction = ember.age / ember.life;
      const oldCellX = Math.round(ember.x);
      const oldCellY = Math.round(ember.y);
      if (deltaSeconds > 0) {
        ember.vx *= Math.exp(-ember.dragK * deltaSeconds);
        ember.vy += (ember.vyTarget * (1 - 0.25 * lifeFraction * lifeFraction) - ember.vy) * Math.min(1, deltaSeconds * 3.8);
        const swayGain = lifeFraction > 0.18 ? clamp01((lifeFraction - 0.18) / 0.25) : 0;
        const swayVelocityX = swayGain > 0
          ? Math.sin(ember.age * ember.swayFreq + ember.swayPhase) * ember.swayAmp * swayGain
          : 0;
        ember.x += (ember.vx + swayVelocityX) * deltaSeconds;
        ember.y += ember.vy * deltaSeconds - scrollVelocityCells * 0.65;
      }

      const cellX = Math.round(ember.x);
      const cellY = Math.round(ember.y);
      if (cellX !== oldCellX || cellY !== oldCellY) {
        ember.prevX = oldCellX;
        ember.prevY = oldCellY;
      }

      const isOutOfBounds = cellX < 0 || cellX >= visibleCols || cellY < 0 || cellY >= visibleRows;
      if (isOutOfBounds || isChatCellBlocked(stage, cellX, cellY, visibleCols, leftWingWidth, rightWingWidth)) {
        continue;
      }

      const sideMix = cellX < midCol
        ? chatWingMix
        : chatWingMix * computeOcclusionFade(stage, cellX, cellY);
      if (sideMix <= 0.04) continue;

      const fadeInGain = lifeFraction < 0.08 ? lifeFraction / 0.08 : 1.0;
      const emberHeat = ember.peakHeat * fadeInGain * Math.pow(1 - lifeFraction, lerp(1.48, 1.24, heatIntensity)) * sideMix;
      const purpleCool = (ember.purpleFade && overheatPlasma > 0.05)
        ? smootherstep((lifeFraction - 0.22) / 0.44) * overheatPlasma
        : 0;

      if (heatIntensity > 0.25 && lifeFraction > 0.06 && lifeFraction < 0.52) {
        const prevCellX = ember.prevX;
        const prevCellY = ember.prevY;
        const isPrevInside = (
          prevCellX >= 0 &&
          prevCellX < visibleCols &&
          prevCellY >= 0 &&
          prevCellY < visibleRows &&
          (prevCellX !== cellX || prevCellY !== cellY)
        );
        if (isPrevInside && !isChatCellBlocked(stage, prevCellX, prevCellY, visibleCols, leftWingWidth, rightWingWidth)) {
          const tailHeat = emberHeat * 0.56 * Math.min(1, heatIntensity * 1.4);
          const prevBufferIndex = prevCellY * cols + prevCellX;
          if (tailHeat > bgHeat[prevBufferIndex] + 0.03) {
            const tailColor = emberHeatToColor(tailHeat, prevCellX, prevCellY, purpleCool);
            if (tailColor) buf32[prevBufferIndex] = tailColor;
          }
        }
      }

      const bufferIndex = cellY * cols + cellX;
      if (emberHeat > bgHeat[bufferIndex] + 0.025) {
        const headColor = emberHeatToColor(emberHeat, cellX, cellY, purpleCool);
        if (headColor) buf32[bufferIndex] = headColor;
      }
    }
  }

  // Обновляет баллистические выстреливающие искры вверх с коротким хвостом
  function updateAndDrawPopSparks(stage, frame) {
    const {
      visibleCols,
      visibleRows,
      deltaSeconds,
      heatIntensity,
      chatWingMix,
      leftWingWidth,
      rightWingWidth,
      overheatPlasma,
      scrollVelocityCells,
    } = frame;
    const { cols, buf32, bgHeat } = stage;

    if (deltaSeconds > 0) {
      stage.nextPopTimer -= deltaSeconds;
      if (stage.nextPopTimer <= 0) {
        spawnPopSpark(stage);
        stage.nextPopTimer = lerp(4.2, 1.35, heatIntensity) + Math.random() * lerp(3.4, 1.25, heatIntensity);
      }
    }

    const midCol = visibleCols * 0.5;
    for (let sparkIndex = stage.popSparks.length - 1; sparkIndex >= 0; sparkIndex -= 1) {
      const spark = stage.popSparks[sparkIndex];
      spark.age += deltaSeconds;
      if (spark.age >= spark.life) {
        stage.popSparks.splice(sparkIndex, 1);
        continue;
      }

      const lifeFraction = spark.age / spark.life;
      const prevCellX = Math.round(spark.x);
      const prevCellY = Math.round(spark.y);
      if (deltaSeconds > 0) {
        spark.vx *= Math.exp(-0.55 * deltaSeconds);
        spark.vy += spark.gravity * deltaSeconds;
        spark.x += spark.vx * deltaSeconds;
        spark.y += spark.vy * deltaSeconds - scrollVelocityCells * 0.55;
      }

      const cellX = Math.round(spark.x);
      const cellY = Math.round(spark.y);
      if (cellX !== prevCellX || cellY !== prevCellY) {
        spark.trail.unshift({ x: prevCellX, y: prevCellY });
        if (spark.trail.length > 2) spark.trail.pop();
      }

      const sideMix = cellX < midCol
        ? chatWingMix
        : chatWingMix * computeOcclusionFade(stage, cellX, cellY);
      if (sideMix <= 0.04) continue;

      const fadeInGain = lifeFraction < 0.08 ? lifeFraction / 0.08 : 1.0;
      const headHeat = spark.peakHeat * fadeInGain * Math.pow(1 - lifeFraction, 1.45) * sideMix;
      const purpleCool = (spark.purpleFade && overheatPlasma > 0.05)
        ? smootherstep((lifeFraction - 0.24) / 0.44) * overheatPlasma
        : 0;

      if (lifeFraction > 0.04 && lifeFraction < 0.65) {
        for (let trailIndex = 0; trailIndex < spark.trail.length; trailIndex += 1) {
          const trailPoint = spark.trail[trailIndex];
          const isTrailOut = (
            trailPoint.x < 0 ||
            trailPoint.x >= visibleCols ||
            trailPoint.y < 0 ||
            trailPoint.y >= visibleRows
          );
          if (isTrailOut || isChatCellBlocked(stage, trailPoint.x, trailPoint.y, visibleCols, leftWingWidth, rightWingWidth)) {
            continue;
          }
          const trailHeat = headHeat * (trailIndex === 0 ? 0.65 : 0.38);
          const trailBufferIndex = trailPoint.y * cols + trailPoint.x;
          if (trailHeat > bgHeat[trailBufferIndex] + 0.03) {
            const trailColor = emberHeatToColor(trailHeat, trailPoint.x, trailPoint.y, purpleCool);
            if (trailColor) buf32[trailBufferIndex] = trailColor;
          }
        }
      }

      const isHeadInside = cellX >= 0 && cellX < visibleCols && cellY >= 0 && cellY < visibleRows;
      if (isHeadInside && !isChatCellBlocked(stage, cellX, cellY, visibleCols, leftWingWidth, rightWingWidth)) {
        const headBufferIndex = cellY * cols + cellX;
        if (headHeat > bgHeat[headBufferIndex] + 0.02) {
          const headColor = emberHeatToColor(headHeat, cellX, cellY, purpleCool);
          if (headColor) buf32[headBufferIndex] = headColor;
        }
      }
    }
  }

  // Записывает пройденные ячейки в хвост быстрой искры (с промежуточной точкой при скачке >= 2 клеток)
  function pushFastSparkTrail(spark, prevCellX, prevCellY, nextCellX, nextCellY) {
    if (nextCellX === prevCellX && nextCellY === prevCellY) return;
    const stepDistance = Math.max(Math.abs(nextCellX - prevCellX), Math.abs(nextCellY - prevCellY));
    if (stepDistance >= 2) {
      spark.trail.unshift({ x: prevCellX, y: prevCellY });
      spark.trail.unshift({
        x: Math.round((prevCellX + nextCellX) * 0.5),
        y: Math.round((prevCellY + nextCellY) * 0.5),
      });
    } else {
      spark.trail.unshift({ x: prevCellX, y: prevCellY });
    }
    if (spark.trail.length > 3) {
      spark.trail.length = 3;
    }
  }

  function pickDownSparkTrailScale(trailIndex, isHome) {
    if (trailIndex === 0) return 0.72;
    if (trailIndex === 1) return isHome ? 0.45 : 0.46;
    return isHome ? 0.25 : 0.26;
  }

  // Обновляет быстрые искры, падающие вниз в боковых крыльях чата (учащаются в перегреве)
  function updateAndDrawDownSparks(stage, frame) {
    const {
      visibleCols,
      visibleRows,
      deltaSeconds,
      heatIntensity,
      chatWingMix,
      leftWingWidth,
      rightWingWidth,
      overheatPlasma,
      scrollVelocityCells,
    } = frame;
    const { cols, buf32, bgHeat } = stage;

    if (deltaSeconds > 0) {
      // Редкий интервал быстрых искр вниз в реальных секундах:
      // 11–19 с в простое, 6.5–12 с в обычной работе, 4.2–7.6 с в перегреве Extra High.
      // При входе в перегрев подрезаем только «долгий» таймер простоя (> 7.6 с), чтобы цикл не зацикливался.
      const maxOverheatWaitSeconds = 7.6;
      if (overheatPlasma > 0.35 && stage.nextDownTimer > maxOverheatWaitSeconds) {
        stage.nextDownTimer = 2.5 + Math.random() * 3.5;
      }
      stage.nextDownTimer -= deltaSeconds;
      if (stage.nextDownTimer <= 0) {
        spawnFastDownSpark(stage);
        const baseWaitSeconds = lerp(lerp(11.0, 6.5, heatIntensity), 4.2, overheatPlasma);
        const jitterWaitSeconds = lerp(lerp(8.0, 5.5, heatIntensity), 3.4, overheatPlasma);
        stage.nextDownTimer = baseWaitSeconds + Math.random() * jitterWaitSeconds;
      }
    }

    const midCol = visibleCols * 0.5;
    for (let sparkIndex = stage.downSparks.length - 1; sparkIndex >= 0; sparkIndex -= 1) {
      const spark = stage.downSparks[sparkIndex];
      spark.age += deltaSeconds;
      if (spark.age >= spark.life) {
        stage.downSparks.splice(sparkIndex, 1);
        continue;
      }

      const lifeFraction = spark.age / spark.life;
      const prevCellX = Math.round(spark.x);
      const prevCellY = Math.round(spark.y);
      if (deltaSeconds > 0) {
        spark.vx *= Math.exp(-0.95 * deltaSeconds);
        spark.vy += spark.gravity * deltaSeconds;
        spark.x += spark.vx * deltaSeconds;
        spark.y += spark.vy * deltaSeconds - scrollVelocityCells * 0.55;
      }

      const cellX = Math.round(spark.x);
      const cellY = Math.round(spark.y);
      pushFastSparkTrail(spark, prevCellX, prevCellY, cellX, cellY);

      const sideMix = cellX < midCol
        ? chatWingMix
        : chatWingMix * computeOcclusionFade(stage, cellX, cellY);
      if (sideMix <= 0.04) continue;

      const fadeInGain = lifeFraction < 0.06 ? lifeFraction / 0.06 : 1.0;
      const headHeat = spark.peakHeat * fadeInGain * Math.pow(1 - lifeFraction, 1.25) * sideMix;
      const purpleCool = (spark.purpleFade && overheatPlasma > 0.05)
        ? smootherstep((lifeFraction - 0.40) / 0.42) * overheatPlasma
        : 0;

      if (lifeFraction > 0.02 && lifeFraction < 0.85) {
        for (let trailIndex = 0; trailIndex < spark.trail.length; trailIndex += 1) {
          const trailPoint = spark.trail[trailIndex];
          const isTrailOut = (
            trailPoint.x < 0 ||
            trailPoint.x >= visibleCols ||
            trailPoint.y < 0 ||
            trailPoint.y >= visibleRows
          );
          if (isTrailOut || isChatCellBlocked(stage, trailPoint.x, trailPoint.y, visibleCols, leftWingWidth, rightWingWidth)) {
            continue;
          }
          const trailHeat = headHeat * pickDownSparkTrailScale(trailIndex, false);
          const trailBufferIndex = trailPoint.y * cols + trailPoint.x;
          if (trailHeat > bgHeat[trailBufferIndex] + 0.025) {
            const trailColor = emberHeatToColor(trailHeat, trailPoint.x, trailPoint.y, purpleCool);
            if (trailColor) buf32[trailBufferIndex] = trailColor;
          }
        }
      }

      const isHeadInside = cellX >= 0 && cellX < visibleCols && cellY >= 0 && cellY < visibleRows;
      if (isHeadInside && !isChatCellBlocked(stage, cellX, cellY, visibleCols, leftWingWidth, rightWingWidth)) {
        const headBufferIndex = cellY * cols + cellX;
        if (headHeat > bgHeat[headBufferIndex] + 0.02) {
          const headColor = emberHeatToColor(headHeat, cellX, cellY, purpleCool);
          if (headColor) buf32[headBufferIndex] = headColor;
        }
      }
    }
  }

  // Обновляет медленно падающие угли экрана Home
  function updateAndDrawHomeEmbers(stage, frame) {
    const { visibleCols, visibleRows, deltaSeconds, homeMix } = frame;
    const { cols, buf32, bgHeat } = stage;

    if (deltaSeconds > 0) {
      stage.homeSpawnAccum += deltaSeconds * 7.5 * homeMix;
      while (stage.homeSpawnAccum >= 1) {
        stage.homeSpawnAccum -= 1;
        if (stage.homeEmbers.length < 44) {
          spawnHomeSpark(stage, 0);
        }
      }
    }

    for (let emberIndex = stage.homeEmbers.length - 1; emberIndex >= 0; emberIndex -= 1) {
      const ember = stage.homeEmbers[emberIndex];
      ember.age += deltaSeconds;
      if (ember.age >= ember.life) {
        stage.homeEmbers.splice(emberIndex, 1);
        continue;
      }
      const lifeFraction = ember.age / ember.life;
      if (deltaSeconds > 0) {
        ember.vy *= Math.exp(-0.45 * deltaSeconds);
        ember.x += ember.vx * deltaSeconds;
        ember.y += ember.vy * deltaSeconds;
      }
      const cellX = ((Math.round(ember.x) % visibleCols) + visibleCols) % visibleCols;
      const cellY = Math.round(ember.y);
      if (cellY < 0 || cellY >= visibleRows) continue;

      const emberHeat = ember.peakHeat * Math.pow(1 - lifeFraction, 1.45) * homeMix;
      const bufferIndex = cellY * cols + cellX;
      if (emberHeat > bgHeat[bufferIndex] + 0.03) {
        const emberColor = emberHeatToColor(emberHeat, cellX, cellY, 0);
        if (emberColor) buf32[bufferIndex] = emberColor;
      }
    }
  }

  // Обновляет редкие быстрые искры со шлейфом, падающие с верхней волны Home
  function updateAndDrawHomeDownSparks(stage, frame) {
    const { visibleCols, visibleRows, deltaSeconds, homeMix } = frame;
    const { cols, buf32, bgHeat } = stage;

    if (deltaSeconds > 0) {
      stage.nextHomeDownTimer -= deltaSeconds;
      if (stage.nextHomeDownTimer <= 0) {
        spawnHomeFastDownSpark(stage);
        stage.nextHomeDownTimer = 10.0 + Math.random() * 9.0;
      }
    }

    for (let sparkIndex = stage.homeDownSparks.length - 1; sparkIndex >= 0; sparkIndex -= 1) {
      const spark = stage.homeDownSparks[sparkIndex];
      spark.age += deltaSeconds;
      if (spark.age >= spark.life) {
        stage.homeDownSparks.splice(sparkIndex, 1);
        continue;
      }
      const lifeFraction = spark.age / spark.life;
      const prevCellX = Math.round(spark.x);
      const prevCellY = Math.round(spark.y);
      if (deltaSeconds > 0) {
        spark.vx *= Math.exp(-0.75 * deltaSeconds);
        spark.vy += spark.gravity * deltaSeconds;
        spark.x += spark.vx * deltaSeconds;
        spark.y += spark.vy * deltaSeconds;
      }
      const cellX = Math.round(spark.x);
      const cellY = Math.round(spark.y);
      pushFastSparkTrail(spark, prevCellX, prevCellY, cellX, cellY);

      const headHeat = spark.peakHeat * Math.pow(1 - lifeFraction, 1.25) * homeMix;
      for (let trailIndex = 0; trailIndex < spark.trail.length; trailIndex += 1) {
        const trailPoint = spark.trail[trailIndex];
        if (trailPoint.x < 0 || trailPoint.x >= visibleCols || trailPoint.y < 0 || trailPoint.y >= visibleRows) {
          continue;
        }
        const trailHeat = headHeat * pickDownSparkTrailScale(trailIndex, true);
        const trailBufferIndex = trailPoint.y * cols + trailPoint.x;
        if (trailHeat > bgHeat[trailBufferIndex] + 0.025) {
          const trailColor = emberHeatToColor(trailHeat, trailPoint.x, trailPoint.y, 0);
          if (trailColor) buf32[trailBufferIndex] = trailColor;
        }
      }

      if (cellX >= 0 && cellX < visibleCols && cellY >= 0 && cellY < visibleRows) {
        const headBufferIndex = cellY * cols + cellX;
        if (headHeat > bgHeat[headBufferIndex] + 0.02) {
          const headColor = emberHeatToColor(headHeat, cellX, cellY, 0);
          if (headColor) buf32[headBufferIndex] = headColor;
        }
      }
    }
  }

  // Координирует частицы экрана Home и очищает их после перехода в чат
  function updateAndDrawHomeSparks(stage, frame) {
    if (frame.homeMix <= 0.05) {
      if (stage.homeEmbers.length > 0 || stage.homeDownSparks.length > 0) {
        stage.homeEmbers.length = 0;
        stage.homeDownSparks.length = 0;
        stage.homeSpawnAccum = 0;
      }
      return;
    }
    updateAndDrawHomeEmbers(stage, frame);
    updateAndDrawHomeDownSparks(stage, frame);
  }

  function clearChatParticles(stage) {
    if (stage.chatEmbers.length > 0 || stage.popSparks.length > 0 || stage.downSparks.length > 0) {
      stage.chatEmbers.length = 0;
      stage.popSparks.length = 0;
      stage.downSparks.length = 0;
      stage.chatSpawnAccum = 0;
    }
  }

  function renderStageFrame(stage, rawDeltaSeconds) {
    if (!stage || !stage.buf32 || !stage.ctx || !stage.visible) return;
    const visibleCols = Math.min(stage.cols, Math.max(16, Math.ceil(stage.widthPx / cellSizePx)));
    const visibleRows = Math.min(stage.rows, Math.max(12, Math.ceil(stage.heightPx / cellSizePx)));

    advanceStageSprings(stage, rawDeltaSeconds, visibleCols, visibleRows);

    const hasChatWings = (
      stageFrameContext.chatWingMix > 0.008 &&
      (stageFrameContext.leftWingWidth >= 3 || stageFrameContext.rightWingWidth >= 3)
    );
    const canUseSplitWings = Boolean(stage.leftCtx && stage.rightCtx && stage.homeMix <= 0.005);

    if (canUseSplitWings) {
      updateAndDrawHomeSparks(stage, stageFrameContext);
      if (!hasChatWings) {
        clearChatParticles(stage);
        emitStageSurfaceLayout(stage, 'none', 0, 0, 0);
        return;
      }

      const nextLeftCols = Math.min(visibleCols, Math.ceil(stageFrameContext.leftWingWidth));
      const nextRightStartCol = Math.max(nextLeftCols, visibleCols - Math.ceil(stageFrameContext.rightWingWidth));
      const nextRightCols = Math.max(0, stage.cols - nextRightStartCol);

      ensureStageWingBuffers(stage, nextLeftCols, nextRightStartCol, nextRightCols);
      clearStageWingColumns(stage, nextLeftCols, nextRightStartCol);
      renderChatSideFlames(stage, stageFrameContext);

      if (stageFrameContext.chatWingMix > 0.04) {
        updateAndDrawChatEmbers(stage, stageFrameContext);
        updateAndDrawPopSparks(stage, stageFrameContext);
        updateAndDrawDownSparks(stage, stageFrameContext);
      } else {
        clearChatParticles(stage);
      }

      const forceSurfaceSync = stage.surfaceMode !== 'wings';
      if (nextLeftCols > 0 && stage.leftBuf32) {
        const isLeftCommitted = commitWingSlice(
          stage,
          stage.buf32,
          stage.cols,
          0,
          nextLeftCols,
          stage.rows,
          stage.leftBuf32,
          stage.leftCtx,
          stage.leftImgData,
          stage.forceLeftUpload || forceSurfaceSync
        );
        if (isLeftCommitted) {
          stage.forceLeftUpload = false;
        }
      }
      if (nextRightCols > 0 && stage.rightBuf32) {
        const isRightCommitted = commitWingSlice(
          stage,
          stage.buf32,
          stage.cols,
          nextRightStartCol,
          nextRightCols,
          stage.rows,
          stage.rightBuf32,
          stage.rightCtx,
          stage.rightImgData,
          stage.forceRightUpload || forceSurfaceSync
        );
        if (isRightCommitted) {
          stage.forceRightUpload = false;
        }
      }
      emitStageSurfaceLayout(stage, 'wings', nextLeftCols, nextRightStartCol, nextRightCols);
      return;
    }

    stage.buf32.fill(palette.backgroundU32);
    stage.bgHeat.fill(0);

    renderChatSideFlames(stage, stageFrameContext);
    renderHomeFireWave(stage, stageFrameContext);

    if (hasChatWings && stageFrameContext.chatWingMix > 0.04) {
      updateAndDrawChatEmbers(stage, stageFrameContext);
      updateAndDrawPopSparks(stage, stageFrameContext);
      updateAndDrawDownSparks(stage, stageFrameContext);
    } else {
      clearChatParticles(stage);
    }

    updateAndDrawHomeSparks(stage, stageFrameContext);
    if (stage.surfaceMode !== 'full') {
      stage.forceFullUpload = true;
    }
    commitFullStageCanvas(stage);
    emitStageSurfaceLayout(stage, 'full', 0, 0, 0);
  }

  // ── 3.5. Клеточный огонь, угли и дымок строк левого сайдбара (3x3 px) ───

  function allocRowBuffers(rowState, widthPx, heightPx) {
    const safeWidth = Math.max(40, Math.round(widthPx || 180));
    const safeHeight = Math.max(16, Math.round(heightPx || 32));
    const cols = Math.max(18, Math.round(safeWidth / ROW_CELL_PX) + 4);
    const rows = Math.max(16, Math.round(safeHeight / ROW_CELL_PX) + ROW_TOP_PAD_CELLS + 1);
    if (cols === rowState.cols && rows === rowState.rows && rowState.buf32) {
      return false;
    }
    rowState.cols = cols;
    rowState.rows = rows;
    rowState.canvas.width = cols;
    rowState.canvas.height = rows;
    if (rowState.ctx) {
      rowState.imgData = rowState.ctx.createImageData(cols, rows);
      rowState.buf32 = new Uint32Array(rowState.imgData.data.buffer);
      rowState.heat = new Float32Array(cols * rows);
      rowState.prevHeat = new Float32Array(cols * rows);
      rowState.nextHeat = new Float32Array(cols * rows);
      rowState.fireAccum = 0;
      rowState.firePrimed = false;
    }
    return true;
  }

  function resetRowFireGrid(rowState) {
    if (rowState.heat) rowState.heat.fill(0);
    if (rowState.prevHeat) rowState.prevHeat.fill(0);
    rowState.fireAccum = 0;
    rowState.firePrimed = false;
  }

  function computeLocalFuelMask(level, order, isCooling) {
    if (level >= 0.999) return 1;
    if (level <= 0.001) return 0;
    if (isCooling) return clamp01((level - order * 0.48) / 0.52);
    return clamp01((level - order * 0.58) / 0.42);
  }

  // Поджигает верхнюю кромку карточки строки сайдбара
  function seedRowTopEdgeHeat(rowState, bounds, phaseTime, level, isCooling, flare) {
    const { cols, heat, nextHeat } = rowState;
    const { leftEdgeCol, rightEdgeCol, topEdgeRow, bottomEdgeRow, spanX } = bounds;
    const heatSurge = flare * 56;

    for (let x = leftEdgeCol; x <= rightEdgeCol; x += 1) {
      const edgeDist = Math.min(x - leftEdgeCol, rightEdgeCol - x) / Math.max(1, spanX * 0.5);
      const pocketOrder = isCooling
        ? (sampleValueNoise(x * 0.21 + rowState.seed + 19.7, 7.1) - 0.35) * 0.45
        : 0;
      const maskLevel = computeLocalFuelMask(level, clamp01(0.42 + edgeDist * 0.52 + pocketOrder), isCooling);
      const cellIndex = topEdgeRow * cols + x;

      if (maskLevel > 0.01) {
        const easedMask = smootherstep(maskLevel);
        const flameNoise = sampleFbmNoise(x * 0.21 + rowState.seed, phaseTime * 1.45);
        const pocketNoise = sampleValueNoise(x * 0.16 + rowState.seed + 51.3, phaseTime * 1.15);
        const burstRoll = nextRandomFloat(rowState);
        const cornerBoost = (x - leftEdgeCol < 3 || rightEdgeCol - x < 3) ? 20 : 0;
        const burstDelta = burstRoll > 0.78 ? 18 : -16 * burstRoll;
        const pocketBonus = pocketNoise > 0.66 ? 26 : 0;
        const targetHeat = Math.min(
          255,
          (132 + flameNoise * 88 + pocketBonus + burstDelta + cornerBoost + heatSurge) * easedMask
        );
        const decayedPrev = Math.max(0, heat[cellIndex] - (26 + nextRandomFloat(rowState) * 20));
        heat[cellIndex] = Math.max(decayedPrev, targetHeat);
        nextHeat[cellIndex] = heat[cellIndex];

        if (flare > 0.22 && topEdgeRow + 1 < bottomEdgeRow - 1) {
          const innerNoise = sampleFbmNoise(x * 0.27 + rowState.seed + 91.4, phaseTime * 2.3);
          if (innerNoise > 0.56 - flare * 0.20) {
            const innerIndex = (topEdgeRow + 1) * cols + x;
            const innerHeat = Math.min(238, (118 + innerNoise * 120) * flare * easedMask);
            nextHeat[innerIndex] = Math.max(nextHeat[innerIndex], innerHeat);
          }
        }
      } else {
        const cooledHeat = heat[cellIndex] - (30 + nextRandomFloat(rowState) * 22);
        heat[cellIndex] = cooledHeat > 0 ? cooledHeat : 0;
        nextHeat[cellIndex] = heat[cellIndex];
      }
    }
  }

  // Поджигает нижнюю кромку строки сайдбара и ближние языки пламени снизу/изнутри
  function seedRowBottomEdgeHeat(rowState, bounds, phaseTime, level, isCooling, flare) {
    const { cols, rows, heat, nextHeat } = rowState;
    const { leftEdgeCol, rightEdgeCol, topEdgeRow, bottomEdgeRow, spanX } = bounds;
    const heatSurge = flare * 56;

    for (let x = leftEdgeCol; x <= rightEdgeCol; x += 1) {
      const edgeDist = Math.min(x - leftEdgeCol, rightEdgeCol - x) / Math.max(1, spanX * 0.5);
      const seedJitter = (sampleValueNoise(x * 0.18 + rowState.seed, 3.3) - 0.35) * (isCooling ? 0.44 : 0.32);
      const maskLevel = computeLocalFuelMask(level, Math.max(0, edgeDist * 0.46 + seedJitter), isCooling);
      const cellIndex = bottomEdgeRow * cols + x;

      if (maskLevel <= 0.01) {
        const cooledHeat = heat[cellIndex] - (30 + nextRandomFloat(rowState) * 20);
        nextHeat[cellIndex] = cooledHeat > 0 ? cooledHeat : 0;
        continue;
      }

      const easedMask = smootherstep(maskLevel);
      const flameNoise = sampleFbmNoise(x * 0.20 + rowState.seed + 41.7, -phaseTime * 1.3);
      const hotSpot = sampleValueNoise(x * 0.17 + rowState.seed + 88.2, phaseTime * 1.1);
      const burstRoll = nextRandomFloat(rowState);
      const cornerBoost = (x - leftEdgeCol < 4 || rightEdgeCol - x < 4) ? 20 : 0;
      const hotSpotBonus = hotSpot > 0.62 ? 28 : 0;
      nextHeat[cellIndex] = Math.min(
        255,
        (148 + flameNoise * 78 + hotSpotBonus + cornerBoost - burstRoll * 20 + heatSurge) * easedMask
      );

      if (bottomEdgeRow + 1 < rows && easedMask > 0.25) {
        const underNoise = sampleFbmNoise(x * 0.28 + rowState.seed + 11.2, phaseTime * 1.65);
        if (underNoise > (0.42 - flare * 0.18) || (burstRoll > 0.76 && underNoise > 0.28)) {
          nextHeat[(bottomEdgeRow + 1) * cols + x] = Math.min(
            220,
            (68 + underNoise * 102 + burstRoll * 22 + flare * 48) * easedMask
          );
        }
      }

      const isNearCorner = x - leftEdgeCol < 5 || rightEdgeCol - x < 5;
      if (bottomEdgeRow - 1 > topEdgeRow + 2 && easedMask > 0.35 && (isNearCorner || flare > 0.2)) {
        const innerNoise = sampleFbmNoise(x * 0.26 + rowState.seed + 73.1, phaseTime * 1.95);
        const innerThreshold = flare > 0.2 ? 0.52 - flare * 0.18 : 0.42;
        if (innerNoise > innerThreshold) {
          const innerIndex = (bottomEdgeRow - 1) * cols + x;
          const innerHeat = Math.min(242, (108 + (innerNoise - 0.32) * 195 + flare * 38) * easedMask);
          nextHeat[innerIndex] = Math.max(nextHeat[innerIndex], innerHeat);
        }
      }
    }
  }

  // Поджигает левую и правую боковые кромки карточки строки сайдбара
  function seedRowSideEdgesHeat(rowState, bounds, phaseTime, level, isCooling, flare) {
    const { cols, heat, nextHeat } = rowState;
    const { leftEdgeCol, rightEdgeCol, topEdgeRow, bottomEdgeRow, spanY } = bounds;
    const heatSurge = flare * 56;

    for (let y = topEdgeRow; y <= bottomEdgeRow; y += 1) {
      const normY = (y - topEdgeRow) / spanY;
      const maskLevel = computeLocalFuelMask(level, 0.12 + (1 - normY) * 0.48, isCooling);
      const leftIndex = y * cols + leftEdgeCol;
      const rightIndex = y * cols + rightEdgeCol;

      if (maskLevel > 0.01) {
        const easedMask = smootherstep(maskLevel);
        const leftNoise = sampleFbmNoise(rowState.seed + 7.1, y * 0.34 + phaseTime * 1.9);
        const rightNoise = sampleFbmNoise(rowState.seed + 29.4, y * 0.34 + phaseTime * 1.9 + 5.3);
        const leftTarget = Math.min(255, (134 + normY * 58 + leftNoise * 64 - nextRandomFloat(rowState) * 20 + heatSurge) * easedMask);
        const rightTarget = Math.min(255, (134 + normY * 58 + rightNoise * 64 - nextRandomFloat(rowState) * 20 + heatSurge) * easedMask);

        heat[leftIndex] = Math.max(Math.max(0, heat[leftIndex] - 28), leftTarget);
        heat[rightIndex] = Math.max(Math.max(0, heat[rightIndex] - 28), rightTarget);
        nextHeat[leftIndex] = Math.max(nextHeat[leftIndex], heat[leftIndex]);
        nextHeat[rightIndex] = Math.max(nextHeat[rightIndex], heat[rightIndex]);

        if ((normY > 0.52 || flare > 0.25) && easedMask > 0.35) {
          const innerThreshold = 0.60 - flare * 0.20;
          if (leftNoise > innerThreshold && leftEdgeCol + 1 < rightEdgeCol - 1) {
            const leftInnerIdx = y * cols + (leftEdgeCol + 1);
            nextHeat[leftInnerIdx] = Math.max(nextHeat[leftInnerIdx], (126 + leftNoise * 92 + flare * 38) * easedMask);
          }
          if (rightNoise > innerThreshold && rightEdgeCol - 1 > leftEdgeCol + 1) {
            const rightInnerIdx = y * cols + (rightEdgeCol - 1);
            nextHeat[rightInnerIdx] = Math.max(nextHeat[rightInnerIdx], (126 + rightNoise * 92 + flare * 38) * easedMask);
          }
        }
      } else {
        heat[leftIndex] = Math.max(0, heat[leftIndex] - 32);
        heat[rightIndex] = Math.max(0, heat[rightIndex] - 32);
        nextHeat[leftIndex] = Math.max(nextHeat[leftIndex], heat[leftIndex]);
        nextHeat[rightIndex] = Math.max(nextHeat[rightIndex], heat[rightIndex]);
      }
    }
  }

  function pickUpwardFlameDecay(rowState, flareNoise, flare) {
    if (flareNoise > 0.55 - flare * 0.18) {
      return 22 + nextRandomFloat(rowState) * 32;
    }
    if (flareNoise > 0.43 - flare * 0.14) {
      return 42 + nextRandomFloat(rowState) * 44;
    }
    return 80 + nextRandomFloat(rowState) * 72;
  }

  // Поднимает языки пламени над верхней кромкой карточки
  function propagateRowUpwardFlames(rowState, bounds, phaseTime, extraDecay, decayScale, flare) {
    const { cols, heat, nextHeat } = rowState;
    const { topEdgeRow } = bounds;
    const flameTopRow = Math.max(0, topEdgeRow - (flare > 0.22 ? 5 : 4));

    for (let y = flameTopRow; y < topEdgeRow; y += 1) {
      for (let x = 1; x < cols - 1; x += 1) {
        const driftRoll = nextRandomFloat(rowState);
        let shiftX = 0;
        if (driftRoll < 0.28) shiftX = -1;
        else if (driftRoll > 0.72) shiftX = 1;

        const sourceX = Math.min(cols - 1, Math.max(0, x + shiftX));
        const heatBelow = heat[(y + 1) * cols + sourceX];
        if (heatBelow <= 34) continue;

        const flareNoise = sampleFbmNoise(x * 0.20 + rowState.seed + 3.1, phaseTime * 1.6 + y * 0.22);
        const decay = pickUpwardFlameDecay(rowState, flareNoise, flare);
        const topRowPenalty = y === flameTopRow ? Math.round(14 * (1 - flare * 0.6)) : 0;
        const nextCellHeat = heatBelow - decay * decayScale - extraDecay - topRowPenalty;
        if (nextCellHeat > 0) {
          const targetIdx = y * cols + x;
          nextHeat[targetIdx] = Math.max(nextHeat[targetIdx], nextCellHeat);
        }
      }
    }
  }

  // Выдувает короткие языки пламени наружу от левой и правой стенок карточки
  function propagateRowSideFlames(rowState, bounds, phaseTime, extraDecay, decayScale, flare) {
    const { cols, heat, nextHeat } = rowState;
    const { leftEdgeCol, rightEdgeCol, topEdgeRow, bottomEdgeRow } = bounds;
    const flankTopRow = Math.max(1, topEdgeRow - 3);
    const flareThreshold = 0.48 - flare * 0.18;

    for (let y = flankTopRow; y <= bottomEdgeRow; y += 1) {
      const sourceRow = Math.min(bottomEdgeRow, y + (nextRandomFloat(rowState) < 0.72 ? 1 : 0));

      const leftFlare = sampleFbmNoise(rowState.seed + 13.4, y * 0.38 + phaseTime * 2.1);
      const leftDecay = leftFlare > flareThreshold
        ? 28 + nextRandomFloat(rowState) * 36
        : 64 + nextRandomFloat(rowState) * 64;
      const leftNearHeat = heat[sourceRow * cols + leftEdgeCol] - (leftDecay * decayScale + extraDecay * 0.85);
      if (leftNearHeat > 0) {
        const leftNearIdx = y * cols + (leftEdgeCol - 1);
        nextHeat[leftNearIdx] = Math.max(nextHeat[leftNearIdx], leftNearHeat);
      }
      if (leftEdgeCol >= 2) {
        const leftFarHeat = heat[sourceRow * cols + (leftEdgeCol - 1)] - (36 + nextRandomFloat(rowState) * 70) * decayScale - extraDecay;
        if (leftFarHeat > 0) {
          const leftFarIdx = y * cols + (leftEdgeCol - 2);
          nextHeat[leftFarIdx] = Math.max(nextHeat[leftFarIdx], leftFarHeat);
        }
      }

      const rightFlare = sampleFbmNoise(rowState.seed + 61.9, y * 0.38 + phaseTime * 2.1 + 3.7);
      const rightDecay = rightFlare > flareThreshold
        ? 28 + nextRandomFloat(rowState) * 36
        : 64 + nextRandomFloat(rowState) * 64;
      const rightNearHeat = heat[sourceRow * cols + rightEdgeCol] - (rightDecay * decayScale + extraDecay * 0.85);
      if (rightNearHeat > 0) {
        const rightNearIdx = y * cols + (rightEdgeCol + 1);
        nextHeat[rightNearIdx] = Math.max(nextHeat[rightNearIdx], rightNearHeat);
      }
      if (rightEdgeCol + 2 < cols) {
        const rightFarHeat = heat[sourceRow * cols + (rightEdgeCol + 1)] - (36 + nextRandomFloat(rowState) * 70) * decayScale - extraDecay;
        if (rightFarHeat > 0) {
          const rightFarIdx = y * cols + (rightEdgeCol + 2);
          nextHeat[rightFarIdx] = Math.max(nextHeat[rightFarIdx], rightFarHeat);
        }
      }
    }
  }

  function stepCellularFirePass(rowState, stepDeltaSeconds, level, isCooling, flareBoost) {
    const flare = flareBoost || 0;
    const bounds = {
      leftEdgeCol: 2,
      rightEdgeCol: rowState.cols - 3,
      topEdgeRow: ROW_TOP_PAD_CELLS,
      bottomEdgeRow: rowState.rows - 2,
      spanX: Math.max(1, rowState.cols - 5),
      spanY: Math.max(1, rowState.rows - 2 - ROW_TOP_PAD_CELLS),
    };
    rowState.phase += stepDeltaSeconds * (lerp(2.2, 3.4, level) + flare * 2.1);
    const phaseTime = rowState.phase;
    rowState.nextHeat.fill(0);

    seedRowTopEdgeHeat(rowState, bounds, phaseTime, level, isCooling, flare);
    seedRowBottomEdgeHeat(rowState, bounds, phaseTime, level, isCooling, flare);
    seedRowSideEdgesHeat(rowState, bounds, phaseTime, level, isCooling, flare);

    const extraDecay = (1 - level) * (isCooling ? 26 : 34);
    const decayScale = 1 - flare * 0.50;
    propagateRowUpwardFlames(rowState, bounds, phaseTime, extraDecay, decayScale, flare);
    propagateRowSideFlames(rowState, bounds, phaseTime, extraDecay, decayScale, flare);

    rowState.heat.set(rowState.nextHeat);
  }

  // Продвигает клеточный автомат фиксированными тиками 16 Гц и возвращает долю интерполяции [0..1]
  function advanceRowFire(rowState, deltaSeconds, level, isCooling, flareBoost) {
    if (!rowState.heat || !rowState.prevHeat) return 1;
    if (!(deltaSeconds > 0)) {
      if (!rowState.firePrimed) {
        stepCellularFirePass(rowState, ROW_FIRE_TICK_SECONDS, level, isCooling, flareBoost);
        rowState.prevHeat.set(rowState.heat);
        rowState.firePrimed = true;
      }
      return 1;
    }
    if (!rowState.firePrimed) {
      stepCellularFirePass(rowState, ROW_FIRE_TICK_SECONDS, level, isCooling, flareBoost);
      rowState.prevHeat.set(rowState.heat);
      stepCellularFirePass(rowState, ROW_FIRE_TICK_SECONDS, level, isCooling, flareBoost);
      rowState.firePrimed = true;
      rowState.fireAccum = 0;
    }
    rowState.fireAccum += deltaSeconds;
    let executedSteps = 0;
    while (rowState.fireAccum >= ROW_FIRE_TICK_SECONDS && executedSteps < 2) {
      rowState.prevHeat.set(rowState.heat);
      stepCellularFirePass(rowState, ROW_FIRE_TICK_SECONDS, level, isCooling, flareBoost);
      rowState.fireAccum -= ROW_FIRE_TICK_SECONDS;
      executedSteps += 1;
    }
    if (rowState.fireAccum >= ROW_FIRE_TICK_SECONDS) {
      rowState.fireAccum = rowState.fireAccum % ROW_FIRE_TICK_SECONDS;
    }
    return clamp01(rowState.fireAccum / ROW_FIRE_TICK_SECONDS);
  }

  function renderRowHeat(rowState, interpolationAlpha, isExtraHighOverheat) {
    const { buf32, heat, prevHeat } = rowState;
    let clampedAlpha = interpolationAlpha;
    if (interpolationAlpha >= 0.999) clampedAlpha = 1;
    else if (interpolationAlpha <= 0.001) clampedAlpha = 0;

    const shouldInterpolate = clampedAlpha > 0 && clampedAlpha < 1 && Boolean(prevHeat);
    const sourceBuffer = clampedAlpha === 0 && prevHeat ? prevHeat : heat;

    for (let cellIndex = 0; cellIndex < heat.length; cellIndex += 1) {
      const heatValue = shouldInterpolate
        ? (prevHeat[cellIndex] + (heat[cellIndex] - prevHeat[cellIndex]) * clampedAlpha)
        : sourceBuffer[cellIndex];
      if (heatValue < 52) continue;

      if (isExtraHighOverheat && heatValue < 148) {
        buf32[cellIndex] = rowHeatToOverheatTipColor(heatValue);
        continue;
      }
      buf32[cellIndex] = rowHeatToFireColor(heatValue);
    }
  }

  // Рисует тлеющие угли по нижней и боковым кромкам завершённой строки
  function drawRowCoals(rowState, phaseTime, coalLevel) {
    if (coalLevel <= 0.04) return;
    const { cols, rows, buf32 } = rowState;
    const leftEdgeCol = 2;
    const rightEdgeCol = cols - 3;
    const topEdgeRow = ROW_TOP_PAD_CELLS;
    const bottomEdgeRow = rows - 2;
    const spanY = Math.max(1, bottomEdgeRow - topEdgeRow);

    for (let x = leftEdgeCol; x <= rightEdgeCol; x += 1) {
      const edgeFade = Math.min(1, Math.min(x - leftEdgeCol, rightEdgeCol - x) / 3);
      const glow = (
        sampleFbmNoise(x * 0.22 + rowState.seed, 1.7) * 0.50 +
        sampleValueNoise(x * 0.14 + rowState.seed + 5.3, phaseTime * 0.68) * 0.50
      ) * coalLevel;
      if (glow < 0.10) continue;

      const glint = sampleValueNoise(x * 0.34 + rowState.seed + 23.1, phaseTime * 1.05);
      let coalIndex = 1;
      if (glow > 0.72 && glint > 0.56) coalIndex = 5;
      else if (glow > 0.58) coalIndex = 4;
      else if (glow > 0.42) coalIndex = 3;
      else if (glow > 0.26 || (edgeFade < 0.5 && coalLevel > 0.5)) coalIndex = 2;

      buf32[bottomEdgeRow * cols + x] = palette.coalU32[coalIndex];
      if (coalIndex >= 4 && glint > 0.68 && bottomEdgeRow + 1 < rows) {
        buf32[(bottomEdgeRow + 1) * cols + x] = palette.coalU32[coalIndex === 5 ? 3 : 2];
      }
    }

    for (let y = topEdgeRow; y <= bottomEdgeRow; y += 1) {
      const normY = (y - topEdgeRow) / spanY;
      if (normY < 0.32) continue;
      const verticalBase = ((normY - 0.32) / 0.68) * 0.75;
      const leftHeat = (verticalBase + sampleValueNoise(rowState.seed + 11.1, y * 0.45 + phaseTime * 0.55) * 0.35) * coalLevel;
      const rightHeat = (verticalBase + sampleValueNoise(rowState.seed + 37.9, y * 0.45 + phaseTime * 0.55 + 2.3) * 0.35) * coalLevel;
      if (leftHeat > 0.34) {
        buf32[y * cols + leftEdgeCol] = palette.coalU32[pickSideCoalColorIndex(leftHeat)];
      }
      if (rightHeat > 0.34) {
        buf32[y * cols + rightEdgeCol] = palette.coalU32[pickSideCoalColorIndex(rightHeat)];
      }
    }
  }

  function updateAndDrawRowSmoke(rowState, stepDeltaSeconds, coalLevel, smokeBoost, shouldSuppressNewSmoke) {
    const { cols, buf32 } = rowState;
    const leftEdgeCol = 2;
    const rightEdgeCol = cols - 3;
    const topEdgeRow = ROW_TOP_PAD_CELLS;
    const spanX = Math.max(1, rightEdgeCol - leftEdgeCol);

    if (!shouldSuppressNewSmoke && stepDeltaSeconds > 0 && (coalLevel > 0.15 || smokeBoost > 0)) {
      const spawnRate = 3.8 * Math.max(coalLevel, smokeBoost) + smokeBoost * 4.5;
      const maxSmokeCount = smokeBoost > 0.4 ? 17 : 11;
      rowState.smokeAccum += stepDeltaSeconds * spawnRate;
      while (rowState.smokeAccum >= 1) {
        rowState.smokeAccum -= 1;
        if (rowState.smokes.length < maxSmokeCount) {
          rowState.smokes.push({
            x: leftEdgeCol + 2 + nextRandomFloat(rowState) * Math.max(1, spanX - 4),
            y: topEdgeRow - 0.5,
            vx: (nextRandomFloat(rowState) - 0.5) * 0.9,
            vy: -(1.9 + nextRandomFloat(rowState) * 1.4),
            age: 0,
            life: 1.5 + nextRandomFloat(rowState) * 1.4,
            sway: nextRandomFloat(rowState) * Math.PI * 2,
          });
        }
      }
    }

    for (let smokeIndex = rowState.smokes.length - 1; smokeIndex >= 0; smokeIndex -= 1) {
      const smoke = rowState.smokes[smokeIndex];
      smoke.age += stepDeltaSeconds;
      if (smoke.age >= smoke.life) {
        rowState.smokes.splice(smokeIndex, 1);
        continue;
      }
      const lifeFraction = smoke.age / smoke.life;
      smoke.x += (smoke.vx + Math.sin(smoke.age * 2.6 + smoke.sway) * 1.35) * stepDeltaSeconds;
      smoke.y += smoke.vy * (1 - 0.25 * lifeFraction) * stepDeltaSeconds;
      const cellX = Math.round(smoke.x);
      const cellY = Math.round(smoke.y);
      let smokeColor = SMOKE_PALETTE[1];
      if (lifeFraction < 0.30) smokeColor = SMOKE_PALETTE[3];
      else if (lifeFraction < 0.68) smokeColor = SMOKE_PALETTE[2];

      if (cellX >= 0 && cellX < cols && cellY >= 0 && cellY < topEdgeRow) {
        buf32[cellY * cols + cellX] = smokeColor;
      }
      if (lifeFraction > 0.25 && lifeFraction < 0.78 && cellX + 1 < cols && cellY >= 0 && cellY < topEdgeRow) {
        buf32[cellY * cols + cellX + 1] = SMOKE_PALETTE[1];
      }
    }
  }

  function updateAndDrawRowCoalSparks(rowState, stepDeltaSeconds, coalLevel, shouldSuppressNewSmoke) {
    const { cols, buf32 } = rowState;
    const leftEdgeCol = 2;
    const rightEdgeCol = cols - 3;
    const topEdgeRow = ROW_TOP_PAD_CELLS;
    const spanX = Math.max(1, rightEdgeCol - leftEdgeCol);

    const canSpawnCoalSpark = (
      !shouldSuppressNewSmoke &&
      stepDeltaSeconds > 0 &&
      coalLevel > 0.35 &&
      rowState.coalSparks.length < 3 &&
      nextRandomFloat(rowState) < stepDeltaSeconds * 1.2 * coalLevel
    );
    if (canSpawnCoalSpark) {
      rowState.coalSparks.push({
        x: leftEdgeCol + 2 + nextRandomFloat(rowState) * Math.max(1, spanX - 4),
        y: topEdgeRow - 0.5,
        vx: (nextRandomFloat(rowState) - 0.5) * 1.2,
        vy: -(2.0 + nextRandomFloat(rowState) * 1.6),
        age: 0,
        life: 0.75 + nextRandomFloat(rowState) * 0.6,
      });
    }

    for (let sparkIndex = rowState.coalSparks.length - 1; sparkIndex >= 0; sparkIndex -= 1) {
      const spark = rowState.coalSparks[sparkIndex];
      spark.age += stepDeltaSeconds;
      if (spark.age >= spark.life) {
        rowState.coalSparks.splice(sparkIndex, 1);
        continue;
      }
      spark.x += spark.vx * stepDeltaSeconds;
      spark.y += spark.vy * stepDeltaSeconds;
      const cellX = Math.round(spark.x);
      const cellY = Math.round(spark.y);
      if (cellX >= 0 && cellX < cols && cellY >= 0 && cellY < topEdgeRow) {
        const lifeFraction = spark.age / spark.life;
        let coalColorIndex = 3;
        if (lifeFraction < 0.36) coalColorIndex = 5;
        else if (lifeFraction < 0.70) coalColorIndex = 4;
        buf32[cellY * cols + cellX] = palette.coalU32[coalColorIndex];
      }
    }
  }

  // Координирует тлеющие угли, дымок и редкие искорки над завершённой строкой
  function drawSmolderingCoalsAndSmoke(rowState, stepDeltaSeconds, coalLevel, smokeBoost, shouldSuppressNewSmoke) {
    rowState.coalPhase += stepDeltaSeconds * 0.62;
    drawRowCoals(rowState, rowState.coalPhase, coalLevel);
    updateAndDrawRowSmoke(rowState, stepDeltaSeconds, coalLevel, smokeBoost, shouldSuppressNewSmoke);
    updateAndDrawRowCoalSparks(rowState, stepDeltaSeconds, coalLevel, shouldSuppressNewSmoke);
  }

  function spawnRowEdgeSpark(rowState, bounds, isBurnoutFlare, isExtraHighOverheat) {
    const { leftEdgeCol, rightEdgeCol, topEdgeRow, bottomEdgeRow } = bounds;
    const spanX = Math.max(1, rightEdgeCol - leftEdgeCol);
    const spanY = Math.max(1, bottomEdgeRow - topEdgeRow);
    const edgeRoll = nextRandomFloat(rowState);

    let startX = 0;
    let startY = 0;
    let velocityX = 0;
    let velocityY = 0;

    if (isBurnoutFlare) {
      if (edgeRoll < 0.82) {
        startX = leftEdgeCol + nextRandomFloat(rowState) * spanX;
        startY = topEdgeRow - 1.0 - nextRandomFloat(rowState) * 1.4;
        velocityX = (nextRandomFloat(rowState) - 0.5) * 6.4;
        velocityY = -(8.6 + nextRandomFloat(rowState) * 9.2);
      } else if (edgeRoll < 0.91) {
        startX = leftEdgeCol - 0.8;
        startY = topEdgeRow + nextRandomFloat(rowState) * spanY;
        velocityX = -(3.2 + nextRandomFloat(rowState) * 3.6);
        velocityY = -(5.8 + nextRandomFloat(rowState) * 6.5);
      } else {
        startX = rightEdgeCol + 0.8;
        startY = topEdgeRow + nextRandomFloat(rowState) * spanY;
        velocityX = 3.2 + nextRandomFloat(rowState) * 3.6;
        velocityY = -(5.8 + nextRandomFloat(rowState) * 6.5);
      }
      rowState.sparks.push({
        x: startX,
        y: startY,
        vx: velocityX,
        vy: velocityY,
        age: 0,
        life: 0.50 + nextRandomFloat(rowState) * 0.64,
        hot: nextRandomFloat(rowState) > 0.25,
        purpleFade: isExtraHighOverheat && nextRandomFloat(rowState) < 0.45,
      });
      return;
    }

    if (edgeRoll < 0.80) {
      startX = leftEdgeCol + nextRandomFloat(rowState) * spanX;
      startY = topEdgeRow - 1.2 - nextRandomFloat(rowState) * 1.4;
      velocityX = (nextRandomFloat(rowState) - 0.5) * 4.8;
      velocityY = -(7.2 + nextRandomFloat(rowState) * 8.4);
    } else if (edgeRoll < 0.90) {
      startX = leftEdgeCol - 0.8;
      startY = topEdgeRow + nextRandomFloat(rowState) * spanY;
      velocityX = -(2.4 + nextRandomFloat(rowState) * 3.0);
      velocityY = -(5.2 + nextRandomFloat(rowState) * 6.0);
    } else {
      startX = rightEdgeCol + 0.8;
      startY = topEdgeRow + nextRandomFloat(rowState) * spanY;
      velocityX = 2.4 + nextRandomFloat(rowState) * 3.0;
      velocityY = -(5.2 + nextRandomFloat(rowState) * 6.0);
    }
    rowState.sparks.push({
      x: startX,
      y: startY,
      vx: velocityX,
      vy: velocityY,
      age: 0,
      life: 0.52 + nextRandomFloat(rowState) * 0.68,
      hot: nextRandomFloat(rowState) > 0.50,
      purpleFade: isExtraHighOverheat && nextRandomFloat(rowState) < 0.35,
    });
  }

  function spawnBurnoutFlareSparks(rowState, stepDeltaSeconds, flareBoost, bounds, sparkScale, isExtraHighOverheat) {
    const rateScale = typeof sparkScale === 'number' ? sparkScale : 1.0;
    if (!(stepDeltaSeconds > 0 && flareBoost > 0.08 && rateScale > 0.05)) return;
    rowState.spawnAccum += stepDeltaSeconds * (105.0 * flareBoost * rateScale);
    while (rowState.spawnAccum >= 1) {
      rowState.spawnAccum -= 1;
      if (rowState.sparks.length < 48) {
        spawnRowEdgeSpark(rowState, bounds, true, Boolean(isExtraHighOverheat));
      }
    }
  }

  function updateAndDrawRowSparks(rowState, stepDeltaSeconds, bounds, mode) {
    const { cols, rows, buf32 } = rowState;
    const { leftEdgeCol, rightEdgeCol, topEdgeRow, bottomEdgeRow } = bounds;

    for (let sparkIndex = rowState.sparks.length - 1; sparkIndex >= 0; sparkIndex -= 1) {
      const spark = rowState.sparks[sparkIndex];
      spark.age += stepDeltaSeconds;
      if (spark.age >= spark.life) {
        rowState.sparks.splice(sparkIndex, 1);
        continue;
      }
      spark.x += spark.vx * stepDeltaSeconds;
      spark.y += spark.vy * stepDeltaSeconds;
      const cellX = Math.round(spark.x);
      const cellY = Math.round(spark.y);
      const isInsideCard = (
        cellX > leftEdgeCol &&
        cellX < rightEdgeCol &&
        cellY > topEdgeRow &&
        cellY < bottomEdgeRow
      );
      if (cellX < 0 || cellX >= cols || cellY < 0 || cellY >= rows || isInsideCard) {
        continue;
      }
      const lifeFraction = spark.age / spark.life;
      if (mode === 'running') {
        buf32[cellY * cols + cellX] = pickRunningSparkColor(lifeFraction, spark.hot, spark.purpleFade);
      } else if (mode === 'burnout') {
        buf32[cellY * cols + cellX] = pickBurnoutSparkColor(lifeFraction, spark.hot, spark.purpleFade);
      } else {
        buf32[cellY * cols + cellX] = pickFadeoutSparkColor(lifeFraction, spark.hot, spark.purpleFade);
      }
    }
  }

  function stepRowRunning(rowState, stepDeltaSeconds) {
    const bounds = {
      leftEdgeCol: 2,
      rightEdgeCol: rowState.cols - 3,
      topEdgeRow: ROW_TOP_PAD_CELLS,
      bottomEdgeRow: rowState.rows - 2,
    };
    if (stepDeltaSeconds > 0) {
      stepCriticalSpring(rowState.ignite, rowState.igniteV || 0, 1.0, 3.6, stepDeltaSeconds);
      rowState.ignite = clamp01(springOutput[0]);
      rowState.igniteV = springOutput[1];
    }

    const igniteLevel = rowState.ignite;
    const hasOverheatTier = (
      enginePrefs.overheatEnabled &&
      typeof rowState.overheatTier === 'number' &&
      rowState.overheatTier >= 0
    );
    const rowTier = hasOverheatTier ? rowState.overheatTier : -1;
    const isExtraHighOverheat = rowTier >= 3;

    let rowLevel = igniteLevel;
    let sparkScale = 1.0;
    if (rowTier === 0) {
      rowLevel = igniteLevel * 0.68;
      sparkScale = 0.45;
    } else if (rowTier === 1) {
      rowLevel = igniteLevel * 0.86;
      sparkScale = 0.75;
    }

    const fireAlpha = advanceRowFire(rowState, stepDeltaSeconds, rowLevel, false, 0);
    rowState.buf32.fill(0);

    if (rowState.coalFade > 0.005 || rowState.smokes.length > 0 || rowState.coalSparks.length > 0) {
      if (stepDeltaSeconds > 0 && rowState.coalFade > 0) {
        rowState.coalFade = Math.max(0, rowState.coalFade - stepDeltaSeconds * 1.05);
      }
      drawSmolderingCoalsAndSmoke(rowState, stepDeltaSeconds, smootherstep(rowState.coalFade), 0, true);
    }

    renderRowHeat(rowState, fireAlpha, isExtraHighOverheat);

    if (stepDeltaSeconds > 0 && igniteLevel > 0.38) {
      rowState.spawnAccum += stepDeltaSeconds * 44.0 * ((igniteLevel - 0.38) / 0.62) * sparkScale;
      while (rowState.spawnAccum >= 1) {
        rowState.spawnAccum -= 1;
        if (rowState.sparks.length < 38) {
          spawnRowEdgeSpark(rowState, bounds, false, isExtraHighOverheat);
        }
      }
    }

    updateAndDrawRowSparks(rowState, stepDeltaSeconds, bounds, 'running');
    commitRowCanvas(rowState);
  }

  function stepRowDone(rowState, stepDeltaSeconds) {
    const bounds = {
      leftEdgeCol: 2,
      rightEdgeCol: rowState.cols - 3,
      topEdgeRow: ROW_TOP_PAD_CELLS,
      bottomEdgeRow: rowState.rows - 2,
    };
    rowState.buf32.fill(0);

    if (rowState.burnout > 0.001) {
      if (stepDeltaSeconds > 0) {
        rowState.burnout = Math.max(0, rowState.burnout - stepDeltaSeconds * 0.50);
      }
      const burnProfile = resolveRowBurnoutProfile(rowState.burnTier);
      const progress = 1 - rowState.burnout;
      const flareAmplitude = (typeof rowState.burnFlareAmp === 'number' ? rowState.burnFlareAmp : 1.0) * burnProfile.flareScale;
      const flareBoost = progress < 0.38 ? Math.sin((progress / 0.38) * Math.PI) * flareAmplitude : 0;
      const rawFuelLevel = progress < 0.28 ? 1.0 : smootherstep(1 - clamp01((progress - 0.28) / 0.58));
      const fuelLevel = rawFuelLevel * burnProfile.fuelScale;
      const fireAlpha = advanceRowFire(rowState, stepDeltaSeconds, fuelLevel, progress >= 0.28, flareBoost);

      spawnBurnoutFlareSparks(rowState, stepDeltaSeconds, flareBoost, bounds, burnProfile.sparkScale, burnProfile.isExtraHigh);

      const coalEmergence = smootherstep(clamp01((progress - 0.50) / 0.46));
      const smokeSurge = progress > 0.30
        ? Math.sin(clamp01((progress - 0.30) / 0.68) * Math.PI) * (1.15 * flareAmplitude + 0.35 * burnProfile.smokeScale)
        : 0;
      drawSmolderingCoalsAndSmoke(rowState, stepDeltaSeconds, coalEmergence, smokeSurge, false);
      renderRowHeat(rowState, fireAlpha, burnProfile.isExtraHigh);
      updateAndDrawRowSparks(rowState, stepDeltaSeconds, bounds, 'burnout');
      rowState.coalFade = coalEmergence;
    } else {
      if (rowState.firePrimed) {
        resetRowFireGrid(rowState);
      }
      if (stepDeltaSeconds > 0 && rowState.coalFade < 1) {
        rowState.coalFade = Math.min(1, rowState.coalFade + stepDeltaSeconds * 1.6);
      }
      drawSmolderingCoalsAndSmoke(rowState, stepDeltaSeconds, smootherstep(rowState.coalFade), 0, false);
    }

    commitRowCanvas(rowState);
  }

  function stepRowFadeout(rowState, stepDeltaSeconds) {
    const bounds = {
      leftEdgeCol: 2,
      rightEdgeCol: rowState.cols - 3,
      topEdgeRow: ROW_TOP_PAD_CELLS,
      bottomEdgeRow: rowState.rows - 2,
    };
    rowState.buf32.fill(0);

    if (rowState.burnout > 0.001) {
      if (stepDeltaSeconds > 0) {
        rowState.burnout = Math.max(0, rowState.burnout - stepDeltaSeconds * 0.78);
      }
      const burnProfile = resolveRowBurnoutProfile(rowState.burnTier);
      const progress = 1 - rowState.burnout;
      const flareAmplitude = (typeof rowState.burnFlareAmp === 'number' ? rowState.burnFlareAmp : 0.85) * burnProfile.flareScale;
      const flareBoost = progress < 0.30 ? Math.sin((progress / 0.30) * Math.PI) * flareAmplitude * 0.85 : 0;
      const rawFuelLevel = progress < 0.22 ? 1.0 : smootherstep(1 - clamp01((progress - 0.22) / 0.68));
      const fuelLevel = rawFuelLevel * burnProfile.fuelScale;
      const fireAlpha = advanceRowFire(rowState, stepDeltaSeconds, fuelLevel, progress >= 0.22, flareBoost);

      spawnBurnoutFlareSparks(rowState, stepDeltaSeconds, flareBoost * 0.85, bounds, burnProfile.sparkScale, burnProfile.isExtraHigh);

      const smokeSurge = progress > 0.26
        ? Math.sin(clamp01((progress - 0.26) / 0.70) * Math.PI) * 0.95 * burnProfile.smokeScale
        : 0;
      drawSmolderingCoalsAndSmoke(rowState, stepDeltaSeconds, 0, smokeSurge, false);
      renderRowHeat(rowState, fireAlpha, burnProfile.isExtraHigh);
      updateAndDrawRowSparks(rowState, stepDeltaSeconds, bounds, 'fadeout');
    } else {
      if (rowState.firePrimed) {
        resetRowFireGrid(rowState);
      }
      if (stepDeltaSeconds > 0 && rowState.coalFade > 0) {
        rowState.coalFade = Math.max(0, rowState.coalFade - stepDeltaSeconds * 1.65);
      }
      drawSmolderingCoalsAndSmoke(rowState, stepDeltaSeconds, smootherstep(rowState.coalFade), 0, true);
    }

    commitRowCanvas(rowState);
  }

  function stepRowWaiting(rowState, stepDeltaSeconds) {
    const { cols, rows, buf32 } = rowState;
    const leftEdgeCol = 2;
    const rightEdgeCol = cols - 3;
    const topEdgeRow = ROW_TOP_PAD_CELLS;
    const bottomEdgeRow = rows - 2;
    const spanX = Math.max(1, rightEdgeCol - leftEdgeCol);

    rowState.phase += stepDeltaSeconds * 2.2;
    const phaseTime = rowState.phase;
    const pulse = 0.5 + 0.5 * Math.sin(phaseTime);
    buf32.fill(0);

    for (let x = leftEdgeCol; x <= rightEdgeCol; x += 1) {
      const shimmer = sampleFbmNoise(x * 0.22 + rowState.seed, phaseTime * 0.85);
      const level = pulse * 0.50 + shimmer * 0.50;
      const colorIndex = pickWaitingEdgeColorIndex(level, true);
      buf32[topEdgeRow * cols + x] = WAITING_PALETTE[colorIndex];
      buf32[bottomEdgeRow * cols + x] = WAITING_PALETTE[colorIndex];
      if (shimmer > 0.68 && pulse > 0.45 && topEdgeRow - 1 >= 0) {
        buf32[(topEdgeRow - 1) * cols + x] = WAITING_PALETTE[pulse > 0.75 ? 4 : 3];
      }
    }

    for (let y = topEdgeRow + 1; y < bottomEdgeRow; y += 1) {
      const level = pulse * 0.55 + sampleFbmNoise(rowState.seed + 19.3, y * 0.45 + phaseTime * 0.9) * 0.45;
      const colorIndex = pickWaitingEdgeColorIndex(level, false);
      buf32[y * cols + leftEdgeCol] = WAITING_PALETTE[colorIndex];
      buf32[y * cols + rightEdgeCol] = WAITING_PALETTE[colorIndex];
    }

    if (stepDeltaSeconds > 0) {
      rowState.spawnAccum += stepDeltaSeconds * 3.0;
      while (rowState.spawnAccum >= 1) {
        rowState.spawnAccum -= 1;
        if (rowState.sparks.length < 4) {
          rowState.sparks.push({
            x: leftEdgeCol + 1 + nextRandomFloat(rowState) * Math.max(1, spanX - 2),
            y: topEdgeRow - 0.5,
            vx: (nextRandomFloat(rowState) - 0.5) * 1.4,
            vy: -(2.8 + nextRandomFloat(rowState) * 2.2),
            age: 0,
            life: 0.45 + nextRandomFloat(rowState) * 0.35,
          });
        }
      }
    }

    for (let sparkIndex = rowState.sparks.length - 1; sparkIndex >= 0; sparkIndex -= 1) {
      const spark = rowState.sparks[sparkIndex];
      spark.age += stepDeltaSeconds;
      if (spark.age >= spark.life) {
        rowState.sparks.splice(sparkIndex, 1);
        continue;
      }
      spark.x += spark.vx * stepDeltaSeconds;
      spark.y += spark.vy * stepDeltaSeconds;
      const cellX = Math.round(spark.x);
      const cellY = Math.round(spark.y);
      if (cellX >= 0 && cellX < cols && cellY >= 0 && cellY < topEdgeRow) {
        const lifeFraction = spark.age / spark.life;
        let colorIndex = 3;
        if (lifeFraction < 0.4) colorIndex = 5;
        else if (lifeFraction < 0.75) colorIndex = 4;
        buf32[cellY * cols + cellX] = WAITING_PALETTE[colorIndex];
      }
    }

    commitRowCanvas(rowState);
  }

  function stepRow(rowState, deltaSeconds, isReducedMotion) {
    if (!rowState || !rowState.buf32 || !rowState.ctx) return;
    if (isReducedMotion) {
      if (!rowState.renderedStatic) {
        rowState.renderedStatic = true;
        if (rowState.kind === 'running') {
          rowState.ignite = 1;
          stepRowRunning(rowState, 0);
        } else if (rowState.kind === 'waiting') {
          stepRowWaiting(rowState, 0);
        } else if (rowState.kind === 'fadeout') {
          rowState.buf32.fill(0);
          commitRowCanvas(rowState);
        } else {
          rowState.burnout = 0;
          rowState.coalFade = 1;
          stepRowDone(rowState, 0);
        }
      }
      return;
    }

    rowState.renderedStatic = false;
    const clampedDelta = Math.min(MAX_STEP_DELTA_SECONDS, Math.max(0, deltaSeconds));
    if (rowState.kind === 'running') {
      stepRowRunning(rowState, clampedDelta);
    } else if (rowState.kind === 'waiting') {
      stepRowWaiting(rowState, clampedDelta);
    } else if (rowState.kind === 'fadeout') {
      stepRowFadeout(rowState, clampedDelta);
    } else {
      stepRowDone(rowState, clampedDelta);
    }
  }

  function applyRowKindTransition(rowState, prevKind, nextKind) {
    rowState.kind = nextKind;
    rowState.renderedStatic = false;

    if (nextKind === 'running') {
      if (prevKind === 'done') {
        rowState.ignite = Math.max(0.02, rowState.burnout);
        rowState.coalFade = Math.max(0.15, rowState.coalFade);
      } else if (prevKind === 'fadeout') {
        rowState.ignite = Math.max(0.02, rowState.burnout);
      } else {
        rowState.ignite = 0.02;
        rowState.coalFade = 0;
        rowState.coalSparks = [];
        rowState.smokes = [];
      }
      rowState.igniteV = 0;
      rowState.burnout = 0;
      stepRowRunning(rowState, ROW_FIRE_TICK_SECONDS);
      return;
    }

    if (nextKind === 'done') {
      if (prevKind === 'running') {
        rowState.burnFlareAmp = clamp01(rowState.ignite);
        rowState.burnTier = enginePrefs.overheatEnabled ? rowState.overheatTier : -1;
        rowState.burnout = 1.0;
        stepRowDone(rowState, ROW_FIRE_TICK_SECONDS);
        return;
      }
      rowState.burnout = 0;
      rowState.burnFlareAmp = 0;
      rowState.burnTier = -1;
      rowState.coalFade = 0.04;
      rowState.sparks = [];
      rowState.coalSparks = [];
      rowState.smokes = [];
      resetRowFireGrid(rowState);
      stepRowDone(rowState, ROW_FIRE_TICK_SECONDS);
      return;
    }

    if (nextKind === 'fadeout') {
      if (prevKind === 'running') {
        rowState.burnFlareAmp = clamp01(rowState.ignite);
        rowState.burnTier = enginePrefs.overheatEnabled ? rowState.overheatTier : -1;
        rowState.burnout = 1.0;
        stepRowFadeout(rowState, ROW_FIRE_TICK_SECONDS);
        return;
      }
      if (prevKind === 'done') {
        rowState.burnout = 0;
        rowState.coalFade = Math.max(0.15, rowState.coalFade);
        stepRowFadeout(rowState, ROW_FIRE_TICK_SECONDS);
        return;
      }
      rowState.burnout = 0;
      rowState.coalFade = 0;
      if (rowState.buf32 && rowState.ctx) {
        rowState.buf32.fill(0);
        commitRowCanvas(rowState);
      }
      return;
    }

    rowState.burnout = 0;
    rowState.sparks = [];
    rowState.smokes = [];
    resetRowFireGrid(rowState);
    stepRowWaiting(rowState, 0);
  }

  // ── 3.6. Публичный API движка (вызывается из Web Worker и локального цикла) ─

  return {
    applyPrefs(nextPrefs) {
      if (!nextPrefs || typeof nextPrefs !== 'object') return;
      const isValidPixelSize = (
        Number.isFinite(nextPrefs.pixelSize) &&
        nextPrefs.pixelSize >= MIN_PIXEL_SIZE_PX &&
        nextPrefs.pixelSize <= MAX_PIXEL_SIZE_PX &&
        nextPrefs.pixelSize !== cellSizePx
      );
      if (isValidPixelSize) {
        const scaleRatio = cellSizePx / nextPrefs.pixelSize;
        cellSizePx = nextPrefs.pixelSize;
        enginePrefs.pixelSize = nextPrefs.pixelSize;
        if (stageState) {
          if (stageState.colLeftCell >= 0) stageState.colLeftCell = Math.floor(stageState.colLeftCell * scaleRatio);
          if (stageState.colRightCell >= 0) stageState.colRightCell = Math.ceil(stageState.colRightCell * scaleRatio);
          if (stageState.occlX0 >= 0) stageState.occlX0 = Math.floor(stageState.occlX0 * scaleRatio);
          if (stageState.occlY0 >= 0) stageState.occlY0 = Math.floor(stageState.occlY0 * scaleRatio);
          if (stageState.occlX1 >= 0) stageState.occlX1 = Math.ceil(stageState.occlX1 * scaleRatio);
          if (stageState.occlY1 >= 0) stageState.occlY1 = Math.ceil(stageState.occlY1 * scaleRatio);
          allocStageBuffers(stageState, stageState.widthPx, stageState.heightPx);
        }
      }
      if (typeof nextPrefs.chatFireEnabled === 'boolean') {
        enginePrefs.chatFireEnabled = nextPrefs.chatFireEnabled;
      }
      if (typeof nextPrefs.overheatEnabled === 'boolean') {
        enginePrefs.overheatEnabled = nextPrefs.overheatEnabled;
      }
      if (stageState) {
        renderStageFrame(stageState, 0);
      }
    },

    setStage(canvas, options) {
      const prevStage = stageState;
      if (prevStage && prevStage.contextCleanups) {
        runCleanups(prevStage.contextCleanups);
      }
      const mode = options.mode === 'home' ? 'home' : 'chat';
      let initialIntensity = 0;
      if (typeof options.intensity === 'number') {
        initialIntensity = options.intensity;
      } else if (prevStage) {
        initialIntensity = prevStage.intensity;
      }

      let modelTier = 1;
      if (typeof options.modelTier === 'number') {
        modelTier = options.modelTier;
      } else if (prevStage) {
        modelTier = prevStage.modelTier;
      }

      let initialPhase = 0;
      if (typeof options.phase === 'number') {
        initialPhase = options.phase;
      } else if (prevStage) {
        initialPhase = prevStage.phase;
      }

      let initialPlasma = 0;
      if (prevStage && typeof prevStage.ohPlasma === 'number') {
        initialPlasma = prevStage.ohPlasma;
      } else if (enginePrefs.overheatEnabled && modelTier >= 3 && mode === 'chat' && initialIntensity > 0.25) {
        initialPlasma = smootherstep((initialIntensity - 0.25) / 0.65);
      }

      let initialHomeMix = mode === 'home' ? 1.0 : 0.0;
      if (prevStage) {
        initialHomeMix = prevStage.homeMix;
      }

      let initialOverheatActive = enginePrefs.overheatEnabled ? 1 : 0;
      if (prevStage && typeof prevStage.ohActive === 'number') {
        initialOverheatActive = prevStage.ohActive;
      }

      const leftCanvas = options.leftCanvas || null;
      const rightCanvas = options.rightCanvas || null;

      stageState = {
        canvas,
        ctx: canvas.getContext('2d', { alpha: false }),
        leftCanvas,
        leftCtx: leftCanvas ? leftCanvas.getContext('2d', { alpha: false }) : null,
        leftImgData: null,
        leftBuf32: null,
        rightCanvas,
        rightCtx: rightCanvas ? rightCanvas.getContext('2d', { alpha: false }) : null,
        rightImgData: null,
        rightBuf32: null,
        onSurfaceChange: typeof options.onSurfaceChange === 'function' ? options.onSurfaceChange : null,
        onContextLost: typeof options.onContextLost === 'function' ? options.onContextLost : null,
        onContextRestored: typeof options.onContextRestored === 'function' ? options.onContextRestored : null,
        isContextLost: false,
        contextCleanups: [],
        surfaceMode: '',
        reportedLeftCols: -1,
        reportedRightStartCol: -1,
        reportedRightCols: -1,
        reportedRows: -1,
        reportedCellSizePx: -1,
        leftCols: 0,
        rightStartCol: 0,
        rightCols: 0,
        wingRows: 0,
        forceFullUpload: true,
        forceLeftUpload: true,
        forceRightUpload: true,
        widthPx: 0,
        heightPx: 0,
        cols: 0,
        rows: 0,
        imgData: null,
        buf32: null,
        prevBuf32: null,
        bgHeat: null,
        mode,
        homeMix: initialHomeMix,
        homeMixV: prevStage ? (prevStage.homeMixV || 0) : 0,
        phase: initialPhase,
        phase2: prevStage && typeof prevStage.phase2 === 'number' ? prevStage.phase2 : initialPhase * 2,
        phase3: prevStage && typeof prevStage.phase3 === 'number' ? prevStage.phase3 : initialPhase * 3,
        fireTime: prevStage && typeof prevStage.fireTime === 'number' ? prevStage.fireTime : 0,
        windTime: prevStage ? (prevStage.windTime || 0) : Math.random() * 100,
        intensity: clamp01(initialIntensity),
        intensityHeat: clamp01(initialIntensity),
        intensityHeatV: prevStage ? (prevStage.intensityHeatV || 0) : 0,
        intensitySpeed: clamp01(initialIntensity),
        intensitySpeedV: prevStage ? (prevStage.intensitySpeedV || 0) : 0,
        targetIntensity: typeof options.targetIntensity === 'number' ? options.targetIntensity : initialIntensity,
        modelTier,
        ohActive: initialOverheatActive,
        ohActiveV: prevStage ? (prevStage.ohActiveV || 0) : 0,
        ohTier: prevStage && typeof prevStage.ohTier === 'number' ? prevStage.ohTier : modelTier,
        ohTierV: prevStage ? (prevStage.ohTierV || 0) : 0,
        ohPlasma: initialPlasma,
        ohPlasmaV: prevStage ? (prevStage.ohPlasmaV || 0) : 0,
        ohInit: Boolean(prevStage && prevStage.ohInit),
        scrollTarget: prevStage ? prevStage.scrollTarget : 0,
        scrollPos: prevStage ? prevStage.scrollPos : 0,
        colLeftCell: typeof options.colLeftCell === 'number' ? options.colLeftCell : -1,
        colRightCell: typeof options.colRightCell === 'number' ? options.colRightCell : -1,
        occlX0: typeof options.occlX0 === 'number' ? options.occlX0 : -1,
        occlY0: typeof options.occlY0 === 'number' ? options.occlY0 : -1,
        occlX1: typeof options.occlX1 === 'number' ? options.occlX1 : -1,
        occlY1: typeof options.occlY1 === 'number' ? options.occlY1 : -1,
        wingVis: prevStage && typeof prevStage.wingVis === 'number' ? prevStage.wingVis : 0,
        wingVisV: prevStage && typeof prevStage.wingVisV === 'number' ? prevStage.wingVisV : 0,
        wingVisInit: Boolean(prevStage && prevStage.wingVisInit),
        chatEmbers: prevStage ? prevStage.chatEmbers : [],
        popSparks: prevStage ? prevStage.popSparks : [],
        downSparks: prevStage ? prevStage.downSparks : [],
        homeEmbers: prevStage ? prevStage.homeEmbers : [],
        homeDownSparks: prevStage ? prevStage.homeDownSparks : [],
        chatSpawnAccum: 0,
        homeSpawnAccum: 0,
        nextPopTimer: 2.4 + Math.random() * 2.6,
        nextDownTimer: 6.0 + Math.random() * 7.0,
        nextHomeDownTimer: 5.0 + Math.random() * 6.0,
        lastPopSide: 1,
        lastDownSide: -1,
        reduced: Boolean(options.reduced),
        visible: options.visible !== false,
      };

      const stageRef = stageState;
      const onLost = () => handleStageContextLost(stageRef);
      const onRestored = () => handleStageContextRestored(stageRef);
      const stageCanvases = [canvas, leftCanvas, rightCanvas];
      for (let i = 0; i < stageCanvases.length; i += 1) {
        const cleanup = bindCanvasContextGuards(stageCanvases[i], onLost, onRestored);
        if (cleanup) stageState.contextCleanups.push(cleanup);
      }

      allocStageBuffers(stageState, options.widthPx, options.heightPx);
      const initCols = Math.min(stageState.cols, Math.max(16, Math.ceil(stageState.widthPx / cellSizePx)));
      const initLayout = computeStageWingLayout(stageState, initCols);
      if (!stageState.wingVisInit) {
        stageState.wingVis = initLayout.targetWingVisibility;
        stageState.wingVisV = 0;
        stageState.wingVisInit = true;
      }
      if (stageState.chatEmbers.length === 0 && stageState.wingVis > 0.1) {
        for (let i = 0; i < 16; i += 1) {
          spawnChatEmber(stageState, Math.random() * 0.85);
        }
      }
      if (stageState.homeEmbers.length === 0) {
        for (let i = 0; i < 28; i += 1) {
          spawnHomeSpark(stageState, Math.random());
        }
      }
      renderStageFrame(stageState, 0);
    },

    resizeStage(options) {
      if (!stageState) return;
      allocStageBuffers(stageState, options.widthPx, options.heightPx);
      if (typeof options.colLeftCell === 'number') stageState.colLeftCell = options.colLeftCell;
      if (typeof options.colRightCell === 'number') stageState.colRightCell = options.colRightCell;
      if (typeof options.occlX0 === 'number') stageState.occlX0 = options.occlX0;
      if (typeof options.occlY0 === 'number') stageState.occlY0 = options.occlY0;
      if (typeof options.occlX1 === 'number') stageState.occlX1 = options.occlX1;
      if (typeof options.occlY1 === 'number') stageState.occlY1 = options.occlY1;
      renderStageFrame(stageState, 0);
    },

    updateStageState(options) {
      if (!stageState) return;
      if (options.mode === 'chat' || options.mode === 'home') stageState.mode = options.mode;
      if (typeof options.targetIntensity === 'number') stageState.targetIntensity = options.targetIntensity;
      if (typeof options.modelTier === 'number') {
        stageState.modelTier = Math.max(0, Math.min(3, options.modelTier));
      }
      if (typeof options.colLeftCell === 'number') stageState.colLeftCell = options.colLeftCell;
      if (typeof options.colRightCell === 'number') stageState.colRightCell = options.colRightCell;
      if (typeof options.occlX0 === 'number') stageState.occlX0 = options.occlX0;
      if (typeof options.occlY0 === 'number') stageState.occlY0 = options.occlY0;
      if (typeof options.occlX1 === 'number') stageState.occlX1 = options.occlX1;
      if (typeof options.occlY1 === 'number') stageState.occlY1 = options.occlY1;
      if (typeof options.reduced === 'boolean') stageState.reduced = options.reduced;
      if (typeof options.visible === 'boolean') {
        const wasVisible = stageState.visible;
        stageState.visible = options.visible;
        if (!stageState.visible) {
          if (stageState.leftCtx && stageState.rightCtx) {
            emitStageSurfaceLayout(stageState, 'none', 0, 0, 0);
          } else if (stageState.buf32 && stageState.ctx) {
            stageState.buf32.fill(palette.backgroundU32);
            stageState.forceFullUpload = true;
            commitFullStageCanvas(stageState);
          }
        } else if (!wasVisible) {
          stageState.forceFullUpload = true;
          stageState.forceLeftUpload = true;
          stageState.forceRightUpload = true;
        }
      }
    },

    pushScroll(deltaCells) {
      if (stageState) {
        stageState.scrollTarget += deltaCells;
      }
    },

    destroyStage() {
      if (stageState && stageState.contextCleanups) {
        runCleanups(stageState.contextCleanups);
      }
      stageState = null;
    },

    getStageSnapshot() {
      if (!stageState) return null;
      return {
        phase: stageState.phase,
        intensity: stageState.intensity,
        homeMix: stageState.homeMix,
      };
    },

    addRow(rowId, canvas, options) {
      const kind = options.kind || 'running';
      const isInstant = Boolean(options.instant || options.reduced);
      let initialIgnite = 0;
      if (kind === 'running') {
        initialIgnite = isInstant ? 1.0 : 0.02;
      }
      let initialCoalFade = 0;
      if (kind === 'done') {
        initialCoalFade = isInstant ? 1.0 : 0.12;
      }

      const rowState = {
        id: rowId,
        canvas,
        ctx: canvas.getContext('2d', { alpha: true }),
        kind,
        overheatTier: typeof options.overheatTier === 'number' ? options.overheatTier : -1,
        cols: 0,
        rows: 0,
        imgData: null,
        buf32: null,
        heat: null,
        prevHeat: null,
        nextHeat: null,
        phase: Math.random() * Math.PI * 2,
        coalPhase: Math.random() * Math.PI * 2,
        seed: Math.random() * 997,
        rng: ((Math.random() * 0xffffffff) | 1) >>> 0,
        ignite: initialIgnite,
        igniteV: 0,
        burnout: 0,
        burnFlareAmp: 1.0,
        burnTier: -1,
        coalFade: initialCoalFade,
        sparks: [],
        coalSparks: [],
        smokes: [],
        spawnAccum: 0,
        smokeAccum: 0,
        fireAccum: 0,
        firePrimed: false,
        renderedStatic: false,
        reduced: Boolean(options.reduced),
        onRowReady: typeof options.onRowReady === 'function' ? options.onRowReady : null,
        onContextLost: typeof options.onContextLost === 'function' ? options.onContextLost : null,
        onContextRestored: typeof options.onContextRestored === 'function' ? options.onContextRestored : null,
        isContextLost: false,
        hasCommittedFrame: false,
        contextCleanups: [],
      };

      const rowCleanup = bindCanvasContextGuards(
        canvas,
        () => {
          if (!rowState.isContextLost) {
            rowState.isContextLost = true;
            if (typeof rowState.onContextLost === 'function') {
              rowState.onContextLost();
            }
          }
        },
        () => {
          if (!isCanvasContextReady(rowState.ctx)) return;
          rowState.isContextLost = false;
          rowState.renderedStatic = false;
          stepRow(rowState, 0, rowState.reduced);
          if (typeof rowState.onContextRestored === 'function') {
            rowState.onContextRestored();
          }
        }
      );
      if (rowCleanup) {
        rowState.contextCleanups.push(rowCleanup);
      }

      allocRowBuffers(rowState, options.widthPx, options.heightPx);
      rowsMap.set(rowId, rowState);

      if (rowState.kind === 'running') {
        const warmupSteps = isInstant ? 8 : 1;
        for (let i = 0; i < warmupSteps; i += 1) {
          stepRowRunning(rowState, ROW_FIRE_TICK_SECONDS);
        }
      } else if (rowState.kind === 'done') {
        const warmupSteps = isInstant ? 6 : 1;
        for (let i = 0; i < warmupSteps; i += 1) {
          stepRowDone(rowState, ROW_FIRE_TICK_SECONDS);
        }
      } else {
        stepRowWaiting(rowState, 0);
      }
    },

    updateRow(rowId, options) {
      const rowState = rowsMap.get(rowId);
      if (!rowState) return;

      // При запуске/обновлении running сначала сохраняем новый tier, а при уходе из running
      // сначала даём applyRowKindTransition зафиксировать burnTier уходящей генерации
      const isEnteringRunning = options.kind === 'running' && rowState.kind !== 'running';
      if (isEnteringRunning && typeof options.overheatTier === 'number') {
        rowState.overheatTier = options.overheatTier;
      }
      if (options.kind && options.kind !== rowState.kind) {
        applyRowKindTransition(rowState, rowState.kind, options.kind);
      }
      if (!isEnteringRunning && typeof options.overheatTier === 'number') {
        rowState.overheatTier = options.overheatTier;
      }
      if (typeof options.reduced === 'boolean') {
        rowState.reduced = options.reduced;
      }
      if (options.widthPx && options.heightPx && allocRowBuffers(rowState, options.widthPx, options.heightPx)) {
        if (rowState.kind === 'running') {
          for (let i = 0; i < 5; i += 1) {
            stepRowRunning(rowState, ROW_FIRE_TICK_SECONDS);
          }
        } else if (rowState.kind === 'done') {
          stepRowDone(rowState, 0);
        } else if (rowState.kind === 'fadeout') {
          stepRowFadeout(rowState, 0);
        } else {
          stepRowWaiting(rowState, 0);
        }
      }
    },

    removeRow(rowId) {
      const existingRow = rowsMap.get(rowId);
      if (existingRow && existingRow.contextCleanups) {
        runCleanups(existingRow.contextCleanups);
      }
      rowsMap.delete(rowId);
    },

    // Принудительно перезаливает пиксельные буферы всех активных холстов в GPU
    // (например, после возврата из полноэкранного режима, Alt+Tab или восстановления контекста)
    forceRepaintAll() {
      if (stageState && stageState.visible && !stageState.isContextLost) {
        stageState.forceFullUpload = true;
        stageState.forceLeftUpload = true;
        stageState.forceRightUpload = true;
        renderStageFrame(stageState, 0);
      }
      for (const rowState of rowsMap.values()) {
        if (rowState.isContextLost || !rowState.buf32 || !rowState.imgData) continue;
        rowState.renderedStatic = false;
        commitRowCanvas(rowState);
      }
    },

    stepStage(deltaSeconds) {
      if (stageState && stageState.visible) {
        renderStageFrame(stageState, deltaSeconds);
      }
    },

    stepRows(deltaSeconds) {
      for (const rowState of rowsMap.values()) {
        stepRow(rowState, deltaSeconds, rowState.reduced);
      }
    },

    step(deltaSeconds) {
      if (stageState && stageState.visible) {
        renderStageFrame(stageState, deltaSeconds);
      }
      for (const rowState of rowsMap.values()) {
        stepRow(rowState, deltaSeconds, rowState.reduced);
      }
    },

    hasActive() {
      return Boolean((stageState && stageState.visible) || rowsMap.size > 0);
    },

    // Оптимальный FPS фоновой сцены в режиме «Авто» без потери визуального качества:
    // • 0 (нативные 144/240 Гц) — скролл чата, переход Home<->Chat или плавный разгон пламени
    // • 60 FPS — активная генерация в текущем чате или волна на Home
    // • 24 FPS — спокойный простой (оригинальный стандарт Pixel Ember: на 12 px сетке неотличимо от 144 FPS, -6x GPU)
    getStageRecommendedFps() {
      if (!stageState || !stageState.visible) return -1;
      const isScrolling = Math.abs(stageState.scrollTarget - stageState.scrollPos) > 0.015;
      const isHomeTransition = stageState.homeMix > 0.005 && stageState.homeMix < 0.995;
      const isIntensitySpringMoving = Math.abs(stageState.targetIntensity - stageState.intensityHeat) > 0.025;
      if (isScrolling || isHomeTransition || isIntensitySpringMoving) {
        return 0;
      }
      if (stageState.intensityHeat > 0.03 || stageState.targetIntensity > 0.03 || stageState.homeMix >= 0.995) {
        return 60;
      }
      return 24;
    },

    // Оптимальный FPS строк сайдбара в режиме «Авто» независимо от фоновой сцены:
    // горящие/перегорающие строки идут на 60 FPS (маленький 220x48 px damage-rect), тлеющие угли — на 24 FPS
    getRowsRecommendedFps() {
      if (rowsMap.size === 0) return -1;
      for (const rowState of rowsMap.values()) {
        if (rowState.kind === 'running' || rowState.kind === 'fadeout' || rowState.kind === 'waiting' || rowState.burnout > 0.001) {
          return 60;
        }
      }
      return 24;
    },
  };
}

// Строит параметры вертикального 4x4 Bayer-перехода сверху вниз (Чат A -> Огонь -> Чат B)
// с шагом строго в размер пикселя живого огня (settings.pixelSize) и полигонами смены слоя,
// спрятанными внутри сплошного ядра огненной волны. Самодостаточна для проверки в Node VM.
function buildFireWaveTransitionSpec(cellSize, rawPaneH, rawPaneW) {
  const safeCellSize = Math.max(4, Math.min(24, Math.round(Number(cellSize) || 12)));
  const safePaneWidth = Math.max(240, Math.round(Number(rawPaneW) || 1440));
  const safePaneHeight = Math.max(200, Math.round(Number(rawPaneH) || 900));
  const cols = Math.max(16, Math.ceil(safePaneWidth / safeCellSize));
  const rows = Math.max(12, Math.ceil(safePaneHeight / safeCellSize));

  const bandWidth = 0.40;
  const solidCore = 0.10;
  const fireGap = bandWidth + solidCore;
  const edgePad = 0.04;
  const totalTravel = 1 + bandWidth + fireGap + edgePad * 2;
  const durationMs = 680;
  const easing = 'cubic-bezier(0.37, 0, 0.63, 1)';
  const easingPoints = [0.37, 0, 0.63, 1];

  const swapOffsetFromFront = bandWidth + solidCore * 0.5;
  const swapStart = -edgePad - swapOffsetFromFront;
  const swapEnd = -edgePad + totalTravel - swapOffsetFromFront;

  const BAYER_MATRIX_4X4 = [
     0.5 / 16,  8.5 / 16,  2.5 / 16, 10.5 / 16,
    12.5 / 16,  4.5 / 16, 14.5 / 16,  6.5 / 16,
     3.5 / 16, 11.5 / 16,  1.5 / 16,  9.5 / 16,
    15.5 / 16,  7.5 / 16, 13.5 / 16,  5.5 / 16,
  ];

  function clamp01(value) {
    if (value <= 0) return 0;
    if (value >= 1) return 1;
    return value;
  }

  function formatPercent(value) {
    return `${(value * 100).toFixed(3)}%`;
  }

  const swapStartPct = formatPercent(swapStart);
  const swapEndPct = formatPercent(swapEnd);

  const oldPolygonFrom = `polygon(0% ${swapStartPct}, 100% ${swapStartPct}, 100% 250%, 0% 250%)`;
  const oldPolygonTo = `polygon(0% ${swapEndPct}, 100% ${swapEndPct}, 100% 250%, 0% 250%)`;
  const newPolygonFrom = `polygon(0% -150%, 100% -150%, 100% ${swapStartPct}, 0% ${swapStartPct})`;
  const newPolygonTo = `polygon(0% -150%, 100% -150%, 100% ${swapEndPct}, 0% ${swapEndPct})`;

  function sampleCellState(colIndex, rowIndex, easedProgress) {
    const progress = clamp01(easedProgress);
    const normY = ((rowIndex + 0.5) * safeCellSize) / safePaneHeight;
    const bayerThreshold = BAYER_MATRIX_4X4[((rowIndex & 3) << 2) | (colIndex & 3)];

    const fireFront = -edgePad + progress * totalTravel;
    const chatBFront = fireFront - fireGap;
    const fireDensity = clamp01((fireFront - normY) / bandWidth);
    const chatBDensity = clamp01((chatBFront - normY) / bandWidth);

    if (chatBDensity > bayerThreshold) return 'new';
    if (fireDensity > bayerThreshold) return 'fire';
    return 'old';
  }

  // Определяет палитру перехода по активности и ступени перегрева исходного и целевого чатов:
  // между неактивными чатами — приглушённый «тлеющий» переход; при активном чате — яркость/цвет по тиру модели.
  function resolvePaletteKey(sourceIsRunning, sourceModelTier, targetIsRunning, targetModelTier, isOverheatEnabled) {
    if (!sourceIsRunning && !targetIsRunning) return 'idle';
    if (!isOverheatEnabled) return 'high';

    const activeTier = targetIsRunning ? targetModelTier : sourceModelTier;
    if (activeTier >= 3) return 'xhigh';
    if (activeTier >= 2) return 'high';
    if (activeTier >= 1) return 'medium';
    return 'low';
  }

  return {
    cellSize: safeCellSize,
    cols,
    rows,
    paneWidth: safePaneWidth,
    paneHeight: safePaneHeight,
    bandWidth,
    solidCore,
    fireGap,
    edgePad,
    totalTravel,
    swapOffsetFromFront,
    swapStart,
    swapEnd,
    durationMs,
    easing,
    easingPoints,
    oldPolygonFrom,
    oldPolygonTo,
    newPolygonFrom,
    newPolygonTo,
    sampleCellState,
    resolvePaletteKey,
  };
}

// ============================================================================
// 4. Чистые вспомогательные функции (FPS, модели Redux и CSS)
// ============================================================================

// Нормализует настройку FPS: 0 означает синхронизацию с нативной герцовкой монитора
function normalizeFpsLimit(rawValue) {
  const numericFps = Number(rawValue);
  if (numericFps === 0) return 0;
  if (!Number.isFinite(numericFps) || numericFps < MIN_FPS_LIMIT) {
    return DEFAULT_FPS_LIMIT;
  }
  return Math.min(MAX_FPS_LIMIT, numericFps);
}

function fpsToFrameIntervalMs(rawValue) {
  const normalizedFps = normalizeFpsLimit(rawValue);
  return normalizedFps === 0 ? 0 : 1000 / normalizedFps;
}

function normalizeBackgroundMode(rawMode) {
  if (rawMode === 'pause' || rawMode === 'full') return rawMode;
  return DEFAULT_BACKGROUND_MODE;
}

// Разделяет склеенные соседние <span> из trigger.textContent (например «Gemini NeonСверхвысокий» или «Gemini NeonExtra High»)
function normalizeModelTierLabel(rawLabel) {
  return String(rawLabel || '')
    .replace(/[_/]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Za-z0-9])([\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])/gu, '$1 $2')
    .replace(/([\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])([A-Za-z0-9])/gu, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

// Ищет явное обозначение уровня мышления (EN / RU / DE / FR / ES / PT / CJK / KO); возвращает -1, если его нет
function detectExplicitEffortTier(rawLabel) {
  const normalizedLabel = normalizeModelTierLabel(rawLabel);
  if (!normalizedLabel) return -1;

  const isExtraHighEn = /\b(?:x[\s-]*high|extra[\s-]*high|ultra[\s-]*high|xh|max(?:\s*effort|\s*thinking)?)\b/i.test(normalizedLabel);
  const isExtraHighLoc = /(?:^|[^\p{L}\p{N}])(?:сверхвысо\p{L}*|экстра[\s-]*высо\p{L}*|ультра[\s-]*высо\p{L}*|максимальн\p{L}*|sehr\s+hoch|tr[eè]s\s+[eé]lev[eé]\p{L}*|tr[eè]s\s+haut\p{L}*|muy\s+alt[oa]|muito\s+alt[oa]|extra\s+alt[oa]|extra\s+hoch)(?=$|[^\p{L}\p{N}])/iu.test(normalizedLabel);
  const isExtraHighCjk = /(?:超高|极高|極高|最高|초고|매우\s*높음)/.test(normalizedLabel);
  if (isExtraHighEn || isExtraHighLoc || isExtraHighCjk) {
    return MODEL_TIER_EXTRA_HIGH;
  }

  const isLowEn = /\b(?:low|minimal|off|none)\b/i.test(normalizedLabel);
  const isLowLoc = /(?:^|[^\p{L}\p{N}])(?:низк\p{L}*|минимальн\p{L}*|слаб\p{L}*|выкл\p{L}*|нет|niedrig\p{L}*|faible|bas(?:se)?|baj[oa]|baix[oa])(?=$|[^\p{L}\p{N}])/iu.test(normalizedLabel);
  const isLowCjk = /(?:低|낮음)/.test(normalizedLabel);
  if (isLowEn || isLowLoc || isLowCjk) {
    return MODEL_TIER_LOW;
  }

  const isMediumEn = /\b(?:med(?:ium)?|balanced)\b/i.test(normalizedLabel);
  const isMediumLoc = /(?:^|[^\p{L}\p{N}])(?:средн\p{L}*|сбалансирован\p{L}*|mittel|moyen(?:ne)?|medi[oa])(?=$|[^\p{L}\p{N}])/iu.test(normalizedLabel);
  const isMediumCjk = /(?:中|보통|중간)/.test(normalizedLabel);
  if (isMediumEn || isMediumLoc || isMediumCjk) {
    return MODEL_TIER_MEDIUM;
  }

  const isHighEn = /\bhigh\b/i.test(normalizedLabel);
  const isHighLoc = /(?:^|[^\p{L}\p{N}])(?:высок\p{L}*|hoch|hoh\p{L}*|[eé]lev[eé]\p{L}*|haut\p{L}*|alt[oa])(?=$|[^\p{L}\p{N}])/iu.test(normalizedLabel);
  const isHighCjk = /(?:高|높음)/.test(normalizedLabel);
  if (isHighEn || isHighLoc || isHighCjk) {
    return MODEL_TIER_HIGH;
  }

  return -1;
}

// Определяет ступень перегрева модели (0 = Low, 1 = Medium, 2 = High, 3 = Extra High).
// Сначала проверяем явный суффикс усилия (включая локализованные названия), и только потом семейство модели.
function classifyModelTier(rawLabel) {
  const normalizedLabel = normalizeModelTierLabel(rawLabel);
  if (!normalizedLabel) return MODEL_TIER_MEDIUM;

  const explicitEffortTier = detectExplicitEffortTier(normalizedLabel);
  if (explicitEffortTier >= 0) {
    return explicitEffortTier;
  }

  if (/\b(?:orchestrator|ultra)\b/i.test(normalizedLabel)) {
    return MODEL_TIER_EXTRA_HIGH;
  }
  if (/\b(?:flash[\s-]*lite|flash|lite|nano|mini|haiku|fast|small|tiny)\b/i.test(normalizedLabel)) {
    return MODEL_TIER_LOW;
  }
  if (/\b(?:opus|o1|o3|gpt-?5(?:\.\d+)?\s*pro)\b/i.test(normalizedLabel)) {
    return MODEL_TIER_HIGH;
  }
  if (/\b(?:pro|thinking|reasoning)\b/i.test(normalizedLabel) && !/\bsonnet\b/i.test(normalizedLabel)) {
    return MODEL_TIER_HIGH;
  }
  return MODEL_TIER_MEDIUM;
}

// Строит словарь «идентификатор/алиас модели -> читаемое имя» из Redux userStatus Antigravity
function buildReduxModelLookup(reduxState) {
  const lookupById = new Map();
  const userStatus = reduxState?.userStatus?.userStatus || reduxState?.userStatus || null;
  const modelConfigs = userStatus?.cascadeModelConfigData?.clientModelConfigs;
  if (!Array.isArray(modelConfigs)) return lookupById;

  for (let configIndex = 0; configIndex < modelConfigs.length; configIndex += 1) {
    const modelConfig = modelConfigs[configIndex];
    if (!modelConfig) continue;

    let modelLabel = String(
      modelConfig.label || modelConfig.displayName || modelConfig.modelId || ''
    ).trim();
    if (!modelLabel) continue;

    const aliasValue = modelConfig.modelOrAlias?.alias;
    // Если локализованный label не содержит явного суффикса усилия, добираем подсказку из alias/modelId
    if (detectExplicitEffortTier(modelLabel) < 0) {
      const hintSource = [aliasValue, modelConfig.modelId].find(
        (candidate) => candidate && detectExplicitEffortTier(candidate) >= 0
      );
      if (hintSource) {
        modelLabel = `${modelLabel} ${String(hintSource).trim()}`;
      }
    }

    const choiceValue = (
      modelConfig.modelOrAlias?.choice?.value ??
      modelConfig.modelOrAlias?.value ??
      modelConfig.model
    );
    if (choiceValue !== undefined && choiceValue !== null && choiceValue !== '') {
      lookupById.set(String(choiceValue), modelLabel);
    }

    if (aliasValue !== undefined && aliasValue !== null && aliasValue !== '') {
      lookupById.set(String(aliasValue), modelLabel);
    }
    if (modelConfig.modelId) {
      lookupById.set(String(modelConfig.modelId), modelLabel);
    }
  }
  return lookupById;
}

function lookupModelLabelFromValue(lookupById, rawValue) {
  if (rawValue === undefined || rawValue === null || rawValue === '') return '';
  if (typeof rawValue === 'object') {
    const nestedValue = (
      rawValue.label ||
      rawValue.displayName ||
      rawValue.choice?.value ||
      rawValue.value ||
      rawValue.model ||
      rawValue.alias ||
      rawValue.modelId
    );
    if (nestedValue !== undefined && nestedValue !== null && nestedValue !== rawValue) {
      return lookupModelLabelFromValue(lookupById, nestedValue);
    }
    return '';
  }

  const keyText = String(rawValue).trim();
  if (!keyText) return '';
  if (lookupById && lookupById.has(keyText)) {
    return lookupById.get(keyText);
  }
  // Неподдерживаемый числовой enum-код без записи в словаре не возвращаем как имя модели
  if (/^\d+$/.test(keyText)) return '';
  return keyText;
}

// Ищет название модели конкретного чата в Redux (byConversation -> trajectorySync -> summary -> default)
function resolveConversationModelLabel(reduxState, lookupById, conversationId, summary, allowDefault = true) {
  const safeId = conversationId && conversationId !== '__home__' ? String(conversationId) : '';
  if (reduxState && safeId) {
    const selection = reduxState.modelSelection?.byConversation?.[safeId];
    const fromSelection = (
      lookupModelLabelFromValue(lookupById, selection?.label) ||
      lookupModelLabelFromValue(lookupById, selection?.model) ||
      lookupModelLabelFromValue(lookupById, selection?.modelOrAlias)
    );
    if (fromSelection) return fromSelection;

    const syncedEntry = reduxState.modelSelection?.trajectorySync?.[safeId];
    const fromSync = (
      lookupModelLabelFromValue(lookupById, syncedEntry?.synced?.label) ||
      lookupModelLabelFromValue(lookupById, syncedEntry?.synced?.model) ||
      lookupModelLabelFromValue(lookupById, syncedEntry?.label) ||
      lookupModelLabelFromValue(lookupById, syncedEntry?.model)
    );
    if (fromSync) return fromSync;
  }

  if (summary && typeof summary === 'object') {
    const fromSummary = (
      lookupModelLabelFromValue(lookupById, summary.modelLabel) ||
      lookupModelLabelFromValue(lookupById, summary.requestedModel) ||
      lookupModelLabelFromValue(lookupById, summary.latestModel) ||
      lookupModelLabelFromValue(lookupById, summary.lastModel) ||
      lookupModelLabelFromValue(lookupById, summary.model) ||
      lookupModelLabelFromValue(lookupById, summary.modelId)
    );
    if (fromSummary) return fromSummary;
  }

  if (allowDefault && reduxState) {
    const defaultSelection = reduxState.modelSelection?.default;
    const fromDefault = (
      lookupModelLabelFromValue(lookupById, defaultSelection?.label) ||
      lookupModelLabelFromValue(lookupById, defaultSelection?.model) ||
      lookupModelLabelFromValue(lookupById, defaultSelection?.modelOrAlias)
    );
    if (fromDefault) return fromDefault;
  }
  return '';
}

// Читает модель именно из серверного состояния траектории (summary / trajectorySync),
// минуя клиентский выбор modelSelection.byConversation, который меняется до отправки следующего хода
function resolveServerRunningModelLabel(reduxState, lookupById, conversationId, summary) {
  const safeId = conversationId && conversationId !== HOME_CONVERSATION_KEY ? String(conversationId) : '';
  if (summary && typeof summary === 'object') {
    const fromSummary = (
      lookupModelLabelFromValue(lookupById, summary.requestedModel) ||
      lookupModelLabelFromValue(lookupById, summary.latestModel) ||
      lookupModelLabelFromValue(lookupById, summary.modelLabel) ||
      lookupModelLabelFromValue(lookupById, summary.lastModel) ||
      lookupModelLabelFromValue(lookupById, summary.model) ||
      lookupModelLabelFromValue(lookupById, summary.modelId)
    );
    if (fromSummary) return fromSummary;
  }

  if (reduxState && safeId) {
    const syncedEntry = reduxState.modelSelection?.trajectorySync?.[safeId];
    const fromSync = (
      lookupModelLabelFromValue(lookupById, syncedEntry?.synced?.label) ||
      lookupModelLabelFromValue(lookupById, syncedEntry?.synced?.model) ||
      lookupModelLabelFromValue(lookupById, syncedEntry?.label) ||
      lookupModelLabelFromValue(lookupById, syncedEntry?.model)
    );
    if (fromSync) return fromSync;
  }
  return '';
}

function normalizeConversationTrackKey(conversationId) {
  const cleanId = String(conversationId || '').trim();
  if (!cleanId || cleanId === HOME_CONVERSATION_KEY) {
    return ACTIVE_CHAT_FALLBACK_KEY;
  }
  return cleanId;
}

function recordPendingLaunchTier(conversationId, tier, nowMs) {
  if (typeof tier !== 'number' || tier < 0) return;
  const trackKey = conversationId ? String(conversationId).trim() : HOME_CONVERSATION_KEY;
  const resolvedKey = trackKey || HOME_CONVERSATION_KEY;
  // Если чат уже выполняется, не перезаписываем модель текущего запуска при отправке в очередь
  if (resolvedKey !== HOME_CONVERSATION_KEY && runningTierByConversationId.has(resolvedKey)) {
    return;
  }
  pendingLaunchByConversationId.set(resolvedKey, { tier, atMs: nowMs });
}

function consumePendingLaunchTier(trackKey, nowMs) {
  const candidateKeys = [trackKey, HOME_CONVERSATION_KEY];
  for (let i = 0; i < candidateKeys.length; i += 1) {
    const key = candidateKeys[i];
    const entry = pendingLaunchByConversationId.get(key);
    if (!entry) continue;
    pendingLaunchByConversationId.delete(key);
    if (nowMs - entry.atMs <= PENDING_LAUNCH_TTL_MS && typeof entry.tier === 'number' && entry.tier >= 0) {
      return entry.tier;
    }
  }
  return -1;
}

function rememberConversationTier(conversationId, tier) {
  if (!conversationId || typeof tier !== 'number' || tier < 0) return;
  if (knownTierByConversationId.size > MAX_KNOWN_TIER_CACHE_SIZE && !knownTierByConversationId.has(conversationId)) {
    const oldestKey = knownTierByConversationId.keys().next().value;
    if (oldestKey !== undefined) {
      knownTierByConversationId.delete(oldestKey);
    }
  }
  knownTierByConversationId.set(conversationId, tier);
}

// Фиксирует ступень модели на момент старта генерации и удерживает её до завершения хода,
// чтобы переключение селектора модели в композере не подменяло пламя уже запущенного запроса
function reconcileConversationRunningTier({ conversationId, isRunning, selectedTier, serverRunningTier, nowMs }) {
  const trackKey = normalizeConversationTrackKey(conversationId);

  if (!isRunning) {
    runningTierByConversationId.delete(trackKey);
    seenIdleConversationIds.add(trackKey);
    if (conversationId && selectedTier >= 0) {
      rememberConversationTier(conversationId, selectedTier);
    }
    return selectedTier;
  }

  if (runningTierByConversationId.has(trackKey)) {
    return runningTierByConversationId.get(trackKey);
  }

  let latchedTier = consumePendingLaunchTier(trackKey, nowMs);
  if (latchedTier < 0) {
    const wasSeenIdle = seenIdleConversationIds.has(trackKey);
    if (!wasSeenIdle && typeof serverRunningTier === 'number' && serverRunningTier >= 0) {
      // Если мод загрузился посреди уже идущей генерации, доверяем серверной траектории,
      // т.к. селектор в композере пользователь мог уже переключить на следующую модель
      latchedTier = serverRunningTier;
    } else if (typeof selectedTier === 'number' && selectedTier >= 0) {
      latchedTier = selectedTier;
    } else if (typeof serverRunningTier === 'number' && serverRunningTier >= 0) {
      latchedTier = serverRunningTier;
    } else {
      latchedTier = MODEL_TIER_MEDIUM;
    }
  }

  runningTierByConversationId.set(trackKey, latchedTier);
  if (conversationId) {
    rememberConversationTier(conversationId, latchedTier);
  }
  return latchedTier;
}

// Освобождает фиксацию модели для фоновых чатов, завершившихся вне видимой части сайдбара
function pruneFinishedRunningTiers(summaryMaps, activeConversationId, isActiveChatRunning) {
  if (!summaryMaps || runningTierByConversationId.size === 0) return;
  const activeTrackKey = normalizeConversationTrackKey(activeConversationId);
  for (const trackKey of Array.from(runningTierByConversationId.keys())) {
    if (trackKey === ACTIVE_CHAT_FALLBACK_KEY) continue;
    if (trackKey === activeTrackKey && isActiveChatRunning) continue;
    const summary = getSummaryForConversationId(summaryMaps, trackKey);
    if (summary && !ctx.state.isSummaryRunning(summary)) {
      runningTierByConversationId.delete(trackKey);
      seenIdleConversationIds.add(trackKey);
    }
  }
}

// Определяет ступень перегрева для строки в сайдбаре, сохраняя зафиксированный tier текущего запуска
function resolveRowModelTier(reduxState, lookupById, conversationId, summary, isSelected, activeModelTier) {
  if (isSelected) {
    if (conversationId && activeModelTier >= 0) {
      rememberConversationTier(conversationId, activeModelTier);
    }
    return activeModelTier;
  }

  if (conversationId && runningTierByConversationId.has(conversationId)) {
    return runningTierByConversationId.get(conversationId);
  }

  const serverLabel = resolveServerRunningModelLabel(reduxState, lookupById, conversationId, summary);
  if (serverLabel) {
    const detectedTier = classifyModelTier(serverLabel);
    if (conversationId) {
      runningTierByConversationId.set(conversationId, detectedTier);
      rememberConversationTier(conversationId, detectedTier);
    }
    return detectedTier;
  }

  const perConversationLabel = resolveConversationModelLabel(reduxState, lookupById, conversationId, summary, false);
  if (perConversationLabel) {
    const detectedTier = classifyModelTier(perConversationLabel);
    if (conversationId) {
      runningTierByConversationId.set(conversationId, detectedTier);
      rememberConversationTier(conversationId, detectedTier);
    }
    return detectedTier;
  }

  if (conversationId && knownTierByConversationId.has(conversationId)) {
    const knownTier = knownTierByConversationId.get(conversationId);
    runningTierByConversationId.set(conversationId, knownTier);
    return knownTier;
  }

  const defaultLabel = resolveConversationModelLabel(reduxState, lookupById, '', null, true);
  if (defaultLabel) {
    const defaultTier = classifyModelTier(defaultLabel);
    if (conversationId) {
      runningTierByConversationId.set(conversationId, defaultTier);
    }
    return defaultTier;
  }
  return -1;
}

function parseCssAlpha(backgroundColor) {
  if (!backgroundColor || backgroundColor === 'transparent' || backgroundColor === 'rgba(0, 0, 0, 0)') {
    return 0;
  }
  const match = /rgba?\(\s*[\d.]+\s*[,\s]\s*[\d.]+\s*[,\s]\s*[\d.]+(?:\s*[,/]\s*([\d.]+))?\s*\)/i.exec(backgroundColor);
  if (!match) return 1;
  if (match[1] === undefined) return 1;
  return parseFloat(match[1]) || 0;
}

// ============================================================================
// 5. Web Worker и резервный цикл отрисовки на главном потоке
// ============================================================================

// Собирает исходный код Web Worker из сериализованного движка createPixelEmberEngine
function buildWorkerSource() {
  const initialFrameMs = fpsToFrameIntervalMs(settings.fpsLimit);
  const initialBgMode = normalizeBackgroundMode(settings.backgroundMode);
  const initialFocused = isWindowFocused;
  return `'use strict';
const createPixelEmberEngine = ${createPixelEmberEngine.toString()};
const engine = createPixelEmberEngine();
let rafId = 0;
let timerId = 0;
let lastTimestampMs = 0;
let accumulatedMs = 0;
let stageAccumMs = 0;
let rowsAccumMs = 0;
let isDocumentHidden = false;
let isWindowFocused = ${initialFocused ? 'true' : 'false'};
let backgroundMode = '${initialBgMode}';
let frameIntervalMs = ${initialFrameMs};
const UNFOCUSED_INTERVAL_MS = ${UNFOCUSED_FRAME_INTERVAL_MS};
const hasWorkerRaf = typeof self.requestAnimationFrame === 'function';

function isBackgroundPaused() {
  return !isWindowFocused && backgroundMode === 'pause';
}

function isBackgroundEco() {
  return !isWindowFocused && backgroundMode === 'eco';
}

function scheduleNextFrame() {
  if (isDocumentHidden || isBackgroundPaused() || !engine.hasActive()) return;

  // Всегда держим OffscreenCanvas синхронизированным с BeginFrame (rAF), даже в эконом-режиме:
  // в Chromium коммит через setTimeout мимо rAF при потере фокуса/fullscreen может сбросить
  // Viz-поверхность OffscreenCanvas в сплошной белый цвет (#FFFFFF). В eco-режиме пустые тики
  // rAF мгновенно выходят без putImageData и почти не тратят GPU.
  if (hasWorkerRaf) {
    if (timerId) {
      self.clearTimeout(timerId);
      timerId = 0;
    }
    if (!rafId) rafId = self.requestAnimationFrame(runWorkerLoop);
    return;
  }

  if (!timerId) {
    const baseDelayMs = isBackgroundEco()
      ? Math.max(Math.round(UNFOCUSED_INTERVAL_MS), Math.round(frameIntervalMs || 0))
      : Math.floor(frameIntervalMs > 0 ? frameIntervalMs : ${MIN_FRAME_ANIMATION_DT_MS});
    const delayMs = Math.max(${MIN_FRAME_ANIMATION_DT_MS}, baseDelayMs);
    timerId = self.setTimeout(() => {
      timerId = 0;
      runWorkerLoop(performance.now());
    }, delayMs);
  }
}

function stopWorkerLoop() {
  if (rafId) {
    self.cancelAnimationFrame(rafId);
    rafId = 0;
  }
  if (timerId) {
    self.clearTimeout(timerId);
    timerId = 0;
  }
  lastTimestampMs = 0;
  accumulatedMs = 0;
  stageAccumMs = 0;
  rowsAccumMs = 0;
}

function runWorkerLoop(timestampMs) {
  rafId = 0;
  if (isDocumentHidden || isBackgroundPaused() || !engine.hasActive()) {
    stopWorkerLoop();
    return;
  }
  scheduleNextFrame();
  if (!lastTimestampMs) lastTimestampMs = timestampMs;
  const rawDeltaMs = Math.min(${MAX_RAW_FRAME_DELTA_MS}, Math.max(0, timestampMs - lastTimestampMs));
  lastTimestampMs = timestampMs;

  if (isBackgroundEco()) {
    stageAccumMs = 0;
    rowsAccumMs = 0;
    const ecoIntervalMs = Math.max(UNFOCUSED_INTERVAL_MS, frameIntervalMs || 0);
    accumulatedMs += rawDeltaMs;
    if (accumulatedMs + 2 < ecoIntervalMs) return;
    const stepSeconds = Math.min(${MAX_ANIMATION_STEP_SECONDS}, accumulatedMs / 1000);
    accumulatedMs = 0;
    engine.step(stepSeconds);
    return;
  }

  if (frameIntervalMs > 0) {
    stageAccumMs = 0;
    rowsAccumMs = 0;
    accumulatedMs += rawDeltaMs;
    if (accumulatedMs + 0.5 < frameIntervalMs) return;
    const stepSeconds = Math.min(${MAX_ANIMATION_STEP_SECONDS}, accumulatedMs / 1000);
    accumulatedMs = accumulatedMs >= frameIntervalMs ? Math.min(frameIntervalMs * 0.5, accumulatedMs % frameIntervalMs) : 0;
    engine.step(stepSeconds);
    return;
  }

  // Режим «Авто»: независимо подбираем частоту для фоновой сцены и строк сайдбара,
  // чтобы горящая строка в сайдбаре не заставляла спокойный боковой огонь перерисовывать весь экран 60-144 раза/сек
  accumulatedMs = 0;
  const stageFps = engine.getStageRecommendedFps();
  if (stageFps === 0) {
    stageAccumMs = 0;
    engine.stepStage(Math.min(${MAX_ANIMATION_STEP_SECONDS}, rawDeltaMs / 1000));
  } else if (stageFps > 0) {
    const stageIntervalMs = 1000 / stageFps;
    stageAccumMs += rawDeltaMs;
    if (stageAccumMs + 0.5 >= stageIntervalMs) {
      const stageSeconds = Math.min(${MAX_ANIMATION_STEP_SECONDS}, stageAccumMs / 1000);
      stageAccumMs = stageAccumMs >= stageIntervalMs ? Math.min(stageIntervalMs * 0.5, stageAccumMs % stageIntervalMs) : 0;
      engine.stepStage(stageSeconds);
    }
  } else {
    stageAccumMs = 0;
  }

  const rowsFps = engine.getRowsRecommendedFps();
  if (rowsFps === 0) {
    rowsAccumMs = 0;
    engine.stepRows(Math.min(${MAX_ANIMATION_STEP_SECONDS}, rawDeltaMs / 1000));
  } else if (rowsFps > 0) {
    const rowsIntervalMs = 1000 / rowsFps;
    rowsAccumMs += rawDeltaMs;
    if (rowsAccumMs + 0.5 >= rowsIntervalMs) {
      const rowsSeconds = Math.min(${MAX_ANIMATION_STEP_SECONDS}, rowsAccumMs / 1000);
      rowsAccumMs = rowsAccumMs >= rowsIntervalMs ? Math.min(rowsIntervalMs * 0.5, rowsAccumMs % rowsIntervalMs) : 0;
      engine.stepRows(rowsSeconds);
    }
  } else {
    rowsAccumMs = 0;
  }
}

self.onmessage = (event) => {
  const message = event.data;
  if (!message || typeof message !== 'object') return;
  switch (message.type) {
    case 'ping':
      self.postMessage({ type: 'pong' });
      break;
    case 'prefs':
      if (message.fpsLimit === 0) {
        frameIntervalMs = 0;
      } else if (Number.isFinite(message.fpsLimit) && message.fpsLimit >= ${MIN_FPS_LIMIT}) {
        frameIntervalMs = 1000 / Math.min(${MAX_FPS_LIMIT}, message.fpsLimit);
      }
      if (message.backgroundMode === 'eco' || message.backgroundMode === 'pause' || message.backgroundMode === 'full') {
        backgroundMode = message.backgroundMode;
      }
      engine.applyPrefs(message);
      if (isDocumentHidden || isBackgroundPaused()) {
        stopWorkerLoop();
      } else if (engine.hasActive()) {
        scheduleNextFrame();
      }
      break;
    case 'visibility':
      isDocumentHidden = Boolean(message.hidden);
      if (isDocumentHidden || isBackgroundPaused()) {
        stopWorkerLoop();
      } else if (engine.hasActive()) {
        scheduleNextFrame();
      }
      break;
    case 'focus':
      isWindowFocused = Boolean(message.focused);
      if (isDocumentHidden || isBackgroundPaused()) {
        stopWorkerLoop();
      } else if (engine.hasActive()) {
        lastTimestampMs = 0;
        scheduleNextFrame();
      }
      break;
    case 'stage-init':
      engine.setStage(message.canvas, {
        ...message,
        onSurfaceChange: (surface) => self.postMessage({ type: 'stage-surface', ...surface }),
        onContextLost: () => self.postMessage({ type: 'context-lost' }),
        onContextRestored: () => self.postMessage({ type: 'context-restored' }),
      });
      if (!isDocumentHidden && !isBackgroundPaused() && engine.hasActive()) scheduleNextFrame();
      break;
    case 'stage-resize':
      engine.resizeStage(message);
      break;
    case 'stage-state':
      engine.updateStageState(message);
      if (!isDocumentHidden && !isBackgroundPaused() && engine.hasActive()) scheduleNextFrame();
      break;
    case 'stage-scroll':
      engine.pushScroll(message.deltaCells || 0);
      break;
    case 'stage-destroy':
      engine.destroyStage();
      if (!engine.hasActive()) stopWorkerLoop();
      break;
    case 'row-init':
      engine.addRow(message.id, message.canvas, {
        ...message,
        onRowReady: (rowId) => self.postMessage({ type: 'row-ready', id: rowId }),
        onContextLost: () => self.postMessage({ type: 'context-lost' }),
        onContextRestored: () => self.postMessage({ type: 'context-restored' }),
      });
      if (!isDocumentHidden && !isBackgroundPaused() && engine.hasActive()) scheduleNextFrame();
      break;
    case 'row-update':
      engine.updateRow(message.id, message);
      break;
    case 'row-destroy':
      engine.removeRow(message.id);
      if (!engine.hasActive()) stopWorkerLoop();
      break;
    case 'force-repaint':
      engine.forceRepaintAll();
      break;
  }
};`;
}

function ensureLocalEngine() {
  if (!workerRuntime.localEngine) {
    workerRuntime.localEngine = createPixelEmberEngine();
    workerRuntime.localEngine.applyPrefs(settings);
  }
  return workerRuntime.localEngine;
}

function runLocalAnimationTick(timestampMs) {
  workerRuntime.localRafId = 0;
  const shouldStop = (
    isDisposed ||
    workerRuntime.status === 'ready' ||
    !workerRuntime.localEngine ||
    !workerRuntime.localEngine.hasActive()
  );
  if (shouldStop) {
    workerRuntime.localLastTimestampMs = 0;
    workerRuntime.localAccumulatedMs = 0;
    return;
  }

  workerRuntime.localRafId = requestAnimationFrame(runLocalAnimationTick);
  if (document.hidden || (!isWindowFocused && backgroundMode === 'pause')) {
    workerRuntime.localLastTimestampMs = timestampMs;
    return;
  }
  if (!workerRuntime.localLastTimestampMs) {
    workerRuntime.localLastTimestampMs = timestampMs;
  }

  const rawDeltaMs = Math.min(
    MAX_RAW_FRAME_DELTA_MS,
    Math.max(0, timestampMs - workerRuntime.localLastTimestampMs)
  );
  workerRuntime.localLastTimestampMs = timestampMs;

  if (!isWindowFocused && backgroundMode === 'eco') {
    workerRuntime.localStageAccumMs = 0;
    workerRuntime.localRowsAccumMs = 0;
    const ecoIntervalMs = Math.max(UNFOCUSED_FRAME_INTERVAL_MS, frameIntervalMs || 0);
    workerRuntime.localAccumulatedMs += rawDeltaMs;
    if (workerRuntime.localAccumulatedMs + 0.5 < ecoIntervalMs) return;

    const stepSeconds = Math.min(MAX_ANIMATION_STEP_SECONDS, workerRuntime.localAccumulatedMs / 1000);
    workerRuntime.localAccumulatedMs = 0;
    workerRuntime.localEngine.step(stepSeconds);
    return;
  }

  if (frameIntervalMs > 0) {
    workerRuntime.localStageAccumMs = 0;
    workerRuntime.localRowsAccumMs = 0;
    workerRuntime.localAccumulatedMs += rawDeltaMs;
    if (workerRuntime.localAccumulatedMs + 0.5 < frameIntervalMs) return;

    const stepSeconds = Math.min(MAX_ANIMATION_STEP_SECONDS, workerRuntime.localAccumulatedMs / 1000);
    workerRuntime.localAccumulatedMs = workerRuntime.localAccumulatedMs >= frameIntervalMs
      ? Math.min(frameIntervalMs * 0.5, workerRuntime.localAccumulatedMs % frameIntervalMs)
      : 0;
    workerRuntime.localEngine.step(stepSeconds);
    return;
  }

  workerRuntime.localAccumulatedMs = 0;
  const stageFps = workerRuntime.localEngine.getStageRecommendedFps();
  if (stageFps === 0) {
    workerRuntime.localStageAccumMs = 0;
    workerRuntime.localEngine.stepStage(Math.min(MAX_ANIMATION_STEP_SECONDS, rawDeltaMs / 1000));
  } else if (stageFps > 0) {
    const stageIntervalMs = 1000 / stageFps;
    workerRuntime.localStageAccumMs += rawDeltaMs;
    if (workerRuntime.localStageAccumMs + 0.5 >= stageIntervalMs) {
      const stageSeconds = Math.min(MAX_ANIMATION_STEP_SECONDS, workerRuntime.localStageAccumMs / 1000);
      workerRuntime.localStageAccumMs = workerRuntime.localStageAccumMs >= stageIntervalMs
        ? Math.min(stageIntervalMs * 0.5, workerRuntime.localStageAccumMs % stageIntervalMs)
        : 0;
      workerRuntime.localEngine.stepStage(stageSeconds);
    }
  } else {
    workerRuntime.localStageAccumMs = 0;
  }

  const rowsFps = workerRuntime.localEngine.getRowsRecommendedFps();
  if (rowsFps === 0) {
    workerRuntime.localRowsAccumMs = 0;
    workerRuntime.localEngine.stepRows(Math.min(MAX_ANIMATION_STEP_SECONDS, rawDeltaMs / 1000));
  } else if (rowsFps > 0) {
    const rowsIntervalMs = 1000 / rowsFps;
    workerRuntime.localRowsAccumMs += rawDeltaMs;
    if (workerRuntime.localRowsAccumMs + 0.5 >= rowsIntervalMs) {
      const rowsSeconds = Math.min(MAX_ANIMATION_STEP_SECONDS, workerRuntime.localRowsAccumMs / 1000);
      workerRuntime.localRowsAccumMs = workerRuntime.localRowsAccumMs >= rowsIntervalMs
        ? Math.min(rowsIntervalMs * 0.5, workerRuntime.localRowsAccumMs % rowsIntervalMs)
        : 0;
      workerRuntime.localEngine.stepRows(rowsSeconds);
    }
  } else {
    workerRuntime.localRowsAccumMs = 0;
  }
}

function ensureLocalLoop() {
  if (workerRuntime.status === 'ready') return;
  if (!workerRuntime.localRafId && workerRuntime.localEngine && workerRuntime.localEngine.hasActive() && !isDisposed) {
    workerRuntime.localLastTimestampMs = 0;
    workerRuntime.localAccumulatedMs = 0;
    workerRuntime.localStageAccumMs = 0;
    workerRuntime.localRowsAccumMs = 0;
    workerRuntime.localRafId = requestAnimationFrame(runLocalAnimationTick);
  }
}

function stopLocalLoop() {
  if (workerRuntime.localRafId) {
    cancelAnimationFrame(workerRuntime.localRafId);
    workerRuntime.localRafId = 0;
  }
  workerRuntime.localLastTimestampMs = 0;
  workerRuntime.localAccumulatedMs = 0;
  workerRuntime.localStageAccumMs = 0;
  workerRuntime.localRowsAccumMs = 0;
}

function terminateWorker() {
  if (workerRuntime.probeTimerId) {
    clearTimeout(workerRuntime.probeTimerId);
    workerRuntime.probeTimerId = 0;
  }
  if (workerRuntime.worker) {
    try {
      workerRuntime.worker.terminate();
    } catch {
      // Воркер мог быть уже завершён средой при закрытии окна
    }
    workerRuntime.worker = null;
  }
  if (workerRuntime.workerBlobUrl) {
    try {
      URL.revokeObjectURL(workerRuntime.workerBlobUrl);
    } catch {
      // Blob URL мог быть уже освобождён после успешного ping/pong
    }
    workerRuntime.workerBlobUrl = '';
  }
}

function postWorkerMessage(payload, transferables) {
  if (workerRuntime.status !== 'ready' || !workerRuntime.worker) return false;
  if (transferables) {
    workerRuntime.worker.postMessage(payload, transferables);
  } else {
    workerRuntime.worker.postMessage(payload);
  }
  return true;
}

function createStageCanvasElement(isHiddenInitially) {
  const canvasElement = document.createElement('canvas');
  canvasElement.className = 'ag-cr-pe-canvas';
  canvasElement.setAttribute('aria-hidden', 'true');
  if (isHiddenInitially) {
    canvasElement.style.display = 'none';
  }
  return canvasElement;
}

// Синхронизирует видимость и геометрию полного холста (Home) и двух узких крыльев огня (Chat)
// без перекрытия центральной ленты сообщений, чтобы не будить композитор на центре окна.
function applyStageSurfaceLayout(mount, surface) {
  if (!mount || !surface) return;
  const mode = surface.mode;
  mount.surfaceMode = mode;

  if (mode === 'none') {
    if (mount.canvas) mount.canvas.style.display = 'none';
    if (mount.leftCanvas) mount.leftCanvas.style.display = 'none';
    if (mount.rightCanvas) mount.rightCanvas.style.display = 'none';
    return;
  }

  if (mode === 'full') {
    if (mount.canvas) mount.canvas.style.display = 'block';
    if (mount.leftCanvas) mount.leftCanvas.style.display = 'none';
    if (mount.rightCanvas) mount.rightCanvas.style.display = 'none';
    return;
  }

  if (mode === 'wings') {
    const cellSize = surface.cellSizePx || pixelCellPx;
    const wingHeightPx = (surface.rows || 0) * cellSize;
    if (mount.leftCanvas) {
      if (surface.leftCols > 0) {
        mount.leftCanvas.style.left = '0px';
        mount.leftCanvas.style.width = `${surface.leftCols * cellSize}px`;
        mount.leftCanvas.style.height = `${wingHeightPx}px`;
        mount.leftCanvas.style.display = 'block';
      } else {
        mount.leftCanvas.style.display = 'none';
      }
    }
    if (mount.rightCanvas) {
      if (surface.rightCols > 0) {
        mount.rightCanvas.style.left = `${surface.rightStartCol * cellSize}px`;
        mount.rightCanvas.style.width = `${surface.rightCols * cellSize}px`;
        mount.rightCanvas.style.height = `${wingHeightPx}px`;
        mount.rightCanvas.style.display = 'block';
      } else {
        mount.rightCanvas.style.display = 'none';
      }
    }
    if (mount.canvas) {
      mount.canvas.style.display = 'none';
    }
  }
}

// Переводит фоновый canvas и узкие боковые крылья в режим OffscreenCanvas внутри Web Worker без рывка фазы
function clearContextRecoveryTimer() {
  if (workerRuntime.contextRecoveryTimerId) {
    clearTimeout(workerRuntime.contextRecoveryTimerId);
    workerRuntime.contextRecoveryTimerId = 0;
  }
}

// Скрывает или возвращает видимость GPU-холстов во время восстановления контекста,
// чтобы пользователь никогда не увидел белые прямоугольники-заглушки Chromium Viz
function setCanvasSurfacesHiddenForRecovery(isHidden) {
  workerRuntime.isSurfaceHiddenForRecovery = isHidden;
  const visibilityValue = isHidden ? 'hidden' : '';
  if (stageMount?.host?.isConnected) {
    stageMount.host.style.visibility = visibilityValue;
  }
  if (sidebarRuntime.fxLayerState?.layerElement?.isConnected) {
    sidebarRuntime.fxLayerState.layerElement.style.visibility = visibilityValue;
  }
}

function requestForceRepaintAll() {
  if (isDisposed || document.hidden) return;
  if (postWorkerMessage({ type: 'force-repaint' })) {
    return;
  }
  if (workerRuntime.localEngine) {
    workerRuntime.localEngine.forceRepaintAll();
  }
}

// Пересоздаёт свежие 2D-холсты на главном потоке, если OffscreenCanvas в Worker потерял GPU-контекст
// или сам Worker завершился с ошибкой после передачи управления
function fallbackFromWorkerToLocalCanvases() {
  clearContextRecoveryTimer();
  workerRuntime.status = 'failed';
  terminateWorker();
  if (isDisposed) return;

  const localEngine = ensureLocalEngine();

  if (stageMount?.host?.isConnected && stageMount.isTransferred) {
    const freshCanvas = createStageCanvasElement(true);
    const freshLeftCanvas = createStageCanvasElement(true);
    const freshRightCanvas = createStageCanvasElement(true);
    const cols = Math.max(16, Math.ceil(stageMount.widthPx / pixelCellPx));
    const rows = Math.max(12, Math.ceil(stageMount.heightPx / pixelCellPx));
    freshCanvas.style.width = `${cols * pixelCellPx}px`;
    freshCanvas.style.height = `${rows * pixelCellPx}px`;

    const previousCanvas = stageMount.canvas;
    const previousLeftCanvas = stageMount.leftCanvas;
    const previousRightCanvas = stageMount.rightCanvas;

    stageMount.host.appendChild(freshCanvas);
    stageMount.host.appendChild(freshLeftCanvas);
    stageMount.host.appendChild(freshRightCanvas);
    stageMount.canvas = freshCanvas;
    stageMount.leftCanvas = freshLeftCanvas;
    stageMount.rightCanvas = freshRightCanvas;
    stageMount.isTransferred = false;
    stageMount.surfaceMode = '';

    const activeMount = stageMount;
    localEngine.setStage(freshCanvas, {
      leftCanvas: freshLeftCanvas,
      rightCanvas: freshRightCanvas,
      widthPx: activeMount.widthPx,
      heightPx: activeMount.heightPx,
      mode: activeMount.mode,
      intensity: activeMount.targetIntensity,
      targetIntensity: activeMount.targetIntensity,
      modelTier: activeMount.modelTier,
      colLeftCell: activeMount.colLeftCell,
      colRightCell: activeMount.colRightCell,
      occlX0: activeMount.occlX0,
      occlY0: activeMount.occlY0,
      occlX1: activeMount.occlX1,
      occlY1: activeMount.occlY1,
      reduced: ctx.state.isMotionReduced(),
      visible: activeMount.isVisible,
      onSurfaceChange: (surface) => applyStageSurfaceLayout(activeMount, surface),
      onContextLost: () => handleCanvasContextLost(false),
      onContextRestored: () => handleCanvasContextRestored(false),
    });

    if (previousCanvas && previousCanvas !== freshCanvas) previousCanvas.remove();
    if (previousLeftCanvas && previousLeftCanvas !== freshLeftCanvas) previousLeftCanvas.remove();
    if (previousRightCanvas && previousRightCanvas !== freshRightCanvas) previousRightCanvas.remove();
  }

  for (const rowMount of rowMounts.values()) {
    if (!rowMount.isTransferred || !rowMount.rowElement?.isConnected) continue;
    const freshCanvas = document.createElement('canvas');
    freshCanvas.className = 'ag-cr-pe-row-fire';
    freshCanvas.setAttribute('aria-hidden', 'true');
    freshCanvas.setAttribute('data-ag-cr-owned', '1');
    const cols = Math.max(18, Math.round(rowMount.widthPx / ROW_CELL_PX) + 4);
    const rows = Math.max(16, Math.round(rowMount.heightPx / ROW_CELL_PX) + ROW_TOP_PAD_CELLS + 1);
    freshCanvas.style.width = `${cols * ROW_CELL_PX}px`;
    freshCanvas.style.height = `${rows * ROW_CELL_PX}px`;
    if (rowMount.canvas?.style?.transform) {
      freshCanvas.style.transform = rowMount.canvas.style.transform;
    }
    if (rowMount.canvas?.style?.clipPath) {
      freshCanvas.style.clipPath = rowMount.canvas.style.clipPath;
    }
    if (rowMount.isHiddenOut) {
      freshCanvas.style.display = 'none';
    }

    const previousCanvas = rowMount.canvas;
    const parentElement = previousCanvas?.parentElement || sidebarRuntime.fxLayerState?.layerElement || rowMount.rowElement;
    parentElement.appendChild(freshCanvas);
    rowMount.canvas = freshCanvas;
    rowMount.isTransferred = false;

    localEngine.addRow(rowMount.id, freshCanvas, {
      widthPx: rowMount.widthPx,
      heightPx: rowMount.heightPx,
      kind: rowMount.kind,
      overheatTier: rowMount.overheatTier,
      instant: true,
      reduced: ctx.state.isMotionReduced(),
      onContextLost: () => handleCanvasContextLost(false),
      onContextRestored: () => handleCanvasContextRestored(false),
    });

    if (previousCanvas && previousCanvas !== freshCanvas) {
      previousCanvas.remove();
    }
  }

  setCanvasSurfacesHiddenForRecovery(false);
  ensureLocalLoop();
}

function handleCanvasContextLost(isFromWorker) {
  if (isDisposed) return;
  setCanvasSurfacesHiddenForRecovery(true);
  if (!isFromWorker || workerRuntime.contextRecoveryTimerId) return;

  // Если Chromium не восстановит OffscreenCanvas за 650 мс — пересобираем чистые 2D-холсты на главном потоке
  workerRuntime.contextRecoveryTimerId = setTimeout(() => {
    workerRuntime.contextRecoveryTimerId = 0;
    if (!isDisposed && workerRuntime.isSurfaceHiddenForRecovery) {
      fallbackFromWorkerToLocalCanvases();
    }
  }, CONTEXT_RECOVERY_TIMEOUT_MS);
}

function handleCanvasContextRestored(isFromWorker) {
  if (isDisposed) return;
  if (isFromWorker) {
    clearContextRecoveryTimer();
  }
  setCanvasSurfacesHiddenForRecovery(false);
  requestForceRepaintAll();
}

function promoteStageMountToWorker(stageSnapshot) {
  if (!stageMount || stageMount.isTransferred || !stageMount.host?.isConnected) {
    return true;
  }
  try {
    // Все три новых OffscreenCanvas стартуют скрытыми и показываются только после первого
    // putImageData + сообщения stage-surface из Worker, исключая вспышку пустой белой поверхности
    const freshCanvas = createStageCanvasElement(true);
    const freshLeftCanvas = createStageCanvasElement(true);
    const freshRightCanvas = createStageCanvasElement(true);
    const cols = Math.max(16, Math.ceil(stageMount.widthPx / pixelCellPx));
    const rows = Math.max(12, Math.ceil(stageMount.heightPx / pixelCellPx));
    freshCanvas.style.width = `${cols * pixelCellPx}px`;
    freshCanvas.style.height = `${rows * pixelCellPx}px`;

    const offscreenCanvas = freshCanvas.transferControlToOffscreen();
    const offscreenLeft = freshLeftCanvas.transferControlToOffscreen();
    const offscreenRight = freshRightCanvas.transferControlToOffscreen();

    const previousCanvas = stageMount.canvas;
    const previousLeftCanvas = stageMount.leftCanvas;
    const previousRightCanvas = stageMount.rightCanvas;

    stageMount.host.appendChild(freshCanvas);
    stageMount.host.appendChild(freshLeftCanvas);
    stageMount.host.appendChild(freshRightCanvas);
    stageMount.canvas = freshCanvas;
    stageMount.leftCanvas = freshLeftCanvas;
    stageMount.rightCanvas = freshRightCanvas;
    stageMount.isTransferred = true;

    workerRuntime.worker.postMessage(
      {
        type: 'stage-init',
        canvas: offscreenCanvas,
        leftCanvas: offscreenLeft,
        rightCanvas: offscreenRight,
        widthPx: stageMount.widthPx,
        heightPx: stageMount.heightPx,
        mode: stageMount.mode,
        intensity: stageSnapshot ? stageSnapshot.intensity : stageMount.targetIntensity,
        targetIntensity: stageMount.targetIntensity,
        modelTier: stageMount.modelTier,
        phase: stageSnapshot ? stageSnapshot.phase : 0,
        colLeftCell: stageMount.colLeftCell,
        colRightCell: stageMount.colRightCell,
        occlX0: stageMount.occlX0,
        occlY0: stageMount.occlY0,
        occlX1: stageMount.occlX1,
        occlY1: stageMount.occlY1,
        reduced: ctx.state.isMotionReduced(),
        visible: stageMount.isVisible,
      },
      [offscreenCanvas, offscreenLeft, offscreenRight]
    );

    if (previousCanvas && previousCanvas !== freshCanvas) previousCanvas.remove();
    if (previousLeftCanvas && previousLeftCanvas !== freshLeftCanvas) previousLeftCanvas.remove();
    if (previousRightCanvas && previousRightCanvas !== freshRightCanvas) previousRightCanvas.remove();
    if (workerRuntime.localEngine) {
      workerRuntime.localEngine.destroyStage();
    }
    return true;
  } catch {
    // OffscreenCanvas может быть заблокирован CSP/Electron — откатываемся на главный поток
    workerRuntime.status = 'failed';
    terminateWorker();
    ensureLocalLoop();
    return false;
  }
}

// Переводит уже смонтированные строки сайдбара на OffscreenCanvas внутри Web Worker
function promoteRowMountsToWorker() {
  for (const rowMount of rowMounts.values()) {
    if (rowMount.isTransferred || !rowMount.rowElement?.isConnected) continue;
    try {
      const freshCanvas = document.createElement('canvas');
      freshCanvas.className = 'ag-cr-pe-row-fire';
      freshCanvas.setAttribute('aria-hidden', 'true');
      const cols = Math.max(18, Math.round(rowMount.widthPx / ROW_CELL_PX) + 4);
      const rows = Math.max(16, Math.round(rowMount.heightPx / ROW_CELL_PX) + ROW_TOP_PAD_CELLS + 1);
      freshCanvas.style.width = `${cols * ROW_CELL_PX}px`;
      freshCanvas.style.height = `${rows * ROW_CELL_PX}px`;
      freshCanvas.style.visibility = 'hidden';
      if (rowMount.canvas?.style?.transform) {
        freshCanvas.style.transform = rowMount.canvas.style.transform;
      }

      const offscreenCanvas = freshCanvas.transferControlToOffscreen();
      const previousCanvas = rowMount.canvas;
      const parentElement = previousCanvas?.parentElement || sidebarRuntime.fxLayerState?.layerElement || rowMount.rowElement;
      parentElement.appendChild(freshCanvas);
      rowMount.canvas = freshCanvas;
      rowMount.isTransferred = true;

      workerRuntime.worker.postMessage(
        {
          type: 'row-init',
          id: rowMount.id,
          canvas: offscreenCanvas,
          widthPx: rowMount.widthPx,
          heightPx: rowMount.heightPx,
          kind: rowMount.kind,
          overheatTier: rowMount.overheatTier,
          instant: true,
          reduced: ctx.state.isMotionReduced(),
        },
        [offscreenCanvas]
      );

      if (previousCanvas && previousCanvas !== freshCanvas) {
        previousCanvas.remove();
      }
      if (workerRuntime.localEngine) {
        workerRuntime.localEngine.removeRow(rowMount.id);
      }
    } catch {
      // Если конкретный canvas строки не переводится в Offscreen, просто оставляем его на месте
    }
  }
}

function promoteMountsToWorker() {
  if (workerRuntime.status !== 'ready' || !workerRuntime.worker) return;
  const stageSnapshot = workerRuntime.localEngine ? workerRuntime.localEngine.getStageSnapshot() : null;
  stopLocalLoop();
  workerRuntime.worker.postMessage({
    type: 'prefs',
    ...settings,
    fpsLimit: normalizeFpsLimit(settings.fpsLimit),
    backgroundMode,
  });

  if (!promoteStageMountToWorker(stageSnapshot)) return;
  promoteRowMountsToWorker();

  // Освобождаем резервные пиксельные буферы главного потока, когда всё передано в Worker
  workerRuntime.localEngine = null;
}

// Запускает Web Worker и проверяет его работоспособность через ping/pong с коротким таймаутом
function ensureWorkerProbed() {
  if (workerRuntime.status !== 'idle') return;
  const isWorkerSupported = (
    typeof Worker === 'function' &&
    typeof Blob === 'function' &&
    typeof HTMLCanvasElement?.prototype?.transferControlToOffscreen === 'function'
  );
  if (!isWorkerSupported) {
    workerRuntime.status = 'failed';
    return;
  }

  workerRuntime.status = 'probing';
  try {
    const workerBlob = new Blob([buildWorkerSource()], { type: 'application/javascript' });
    workerRuntime.workerBlobUrl = URL.createObjectURL(workerBlob);
    workerRuntime.worker = new Worker(workerRuntime.workerBlobUrl);

    workerRuntime.worker.onmessage = (event) => {
      const message = event.data;
      if (message?.type === 'stage-surface') {
        if (!isDisposed && stageMount) {
          applyStageSurfaceLayout(stageMount, message);
        }
        return;
      }
      if (message?.type === 'row-ready') {
        const readyMount = rowMountsById.get(message.id);
        if (!isDisposed && readyMount?.canvas) {
          readyMount.canvas.style.visibility = '';
        }
        return;
      }
      if (message?.type === 'context-lost') {
        handleCanvasContextLost(true);
        return;
      }
      if (message?.type === 'context-restored') {
        handleCanvasContextRestored(true);
        return;
      }
      if (message?.type !== 'pong' || workerRuntime.status !== 'probing') return;
      if (workerRuntime.probeTimerId) {
        clearTimeout(workerRuntime.probeTimerId);
        workerRuntime.probeTimerId = 0;
      }
      if (workerRuntime.workerBlobUrl) {
        try {
          URL.revokeObjectURL(workerRuntime.workerBlobUrl);
        } catch {
          // Освобождение Blob URL после запуска воркера не критично
        }
        workerRuntime.workerBlobUrl = '';
      }
      workerRuntime.status = 'ready';
      if (document.hidden) {
        workerRuntime.worker.postMessage({ type: 'visibility', hidden: true });
      }
      workerRuntime.worker.postMessage({ type: 'focus', focused: isWindowFocused });
      promoteMountsToWorker();
    };

    workerRuntime.worker.onerror = () => {
      fallbackFromWorkerToLocalCanvases();
    };

    workerRuntime.worker.postMessage({ type: 'ping' });
    workerRuntime.probeTimerId = setTimeout(() => {
      workerRuntime.probeTimerId = 0;
      if (workerRuntime.status === 'probing') {
        workerRuntime.status = 'failed';
        terminateWorker();
        ensureLocalLoop();
      }
    }, WORKER_PROBE_TIMEOUT_MS);
  } catch {
    // Создание Blob Worker может быть запрещено политикой CSP — работаем через локальный rAF
    workerRuntime.status = 'failed';
    terminateWorker();
  }
}

// ============================================================================
// 6. Взаимодействие с Antigravity: модель, сцена, геометрия и скролл
// ============================================================================

// Читает текст нативного селектора модели, разделяя вложенные <span> пробелом (иначе в textContent
// название и суффикс усилия склеиваются без пробела, например «Gemini NeonСверхвысокий»)
function readNativeModelTriggerLabel(activeView) {
  const searchScope = activeView?.isConnected ? activeView : document;
  const triggers = searchScope.querySelectorAll?.('[data-testid="model-selector-trigger"]') || [];
  for (let i = 0; i < triggers.length; i += 1) {
    const triggerElement = triggers[i];
    if (!triggerElement?.isConnected || triggerElement.offsetParent === null) continue;
    if (triggerElement.closest?.('[data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"]')) {
      continue;
    }
    const baseText = String(triggerElement.textContent || '').trim();
    const suffixSpans = triggerElement.querySelectorAll?.(':scope > span > span.opacity-70') || [];
    const suffixParts = [];
    for (let spanIndex = 0; spanIndex < suffixSpans.length; spanIndex += 1) {
      const partText = String(suffixSpans[spanIndex].textContent || '').trim();
      if (partText) suffixParts.push(partText);
    }
    if (suffixParts.length > 0) {
      return `${baseText} ${suffixParts.join(' ')}`.trim();
    }
    if (baseText) return baseText;
  }
  return '';
}

// Определяет ступень мощности модели в активном чате (SDK -> DOM-триггер -> кнопки композера -> Redux)
function readActiveModelTier(activeView, reduxState, modelLookup, activeConversationId) {
  let domModelLabel = (
    String(ctx.state.getActiveModelLabel?.() || '').trim() ||
    readNativeModelTriggerLabel(activeView)
  );

  if (!domModelLabel) {
    const searchScope = activeView?.isConnected ? activeView : document;
    const composerElement = searchScope.querySelector?.('[data-testid="agent-input-box"], .surface-composer-card');
    const buttonContainer = composerElement ? (composerElement.parentElement || composerElement) : null;
    const buttons = buttonContainer ? (buttonContainer.querySelectorAll?.('button, [role="button"]') || []) : [];

    for (let buttonIndex = 0; buttonIndex < buttons.length; buttonIndex += 1) {
      const buttonElement = buttons[buttonIndex];
      if (!buttonElement?.isConnected || buttonElement.offsetParent === null) continue;
      const buttonText = normalizeModelTierLabel(buttonElement.textContent);
      if (!buttonText || buttonText.length > 64) continue;
      if (/\b(?:gemini|claude|gpt|opus|sonnet|haiku|flash|neon|carbon|helium|hydrogen|orchestrator|deepseek|qwen|llama)\b/i.test(buttonText)) {
        domModelLabel = buttonText;
        break;
      }
    }
  }

  let modelLabel = domModelLabel;
  // Если DOM-кнопка не дала явного суффикса усилия (например, редкая локализация), добираем каноническое имя из Redux
  if (reduxState && (!modelLabel || detectExplicitEffortTier(modelLabel) < 0)) {
    const reduxModelLabel = resolveConversationModelLabel(reduxState, modelLookup, activeConversationId, null, true);
    if (reduxModelLabel) {
      if (!modelLabel || detectExplicitEffortTier(reduxModelLabel) >= 0) {
        modelLabel = reduxModelLabel;
      }
    }
  }

  if (modelLabel) {
    modelDetectState.lastLabel = modelLabel;
    modelDetectState.lastTier = classifyModelTier(modelLabel);
  }
  return modelDetectState.lastTier;
}

function isOverlayCardCandidate(childElement, elementRect, hostTop, hostBottom, hostRight, rightAnchorPx, maxCardWidthPx, maxCardHeightPx) {
  const isGeometryValid = (
    elementRect.width >= 140 &&
    elementRect.width <= maxCardWidthPx &&
    elementRect.height >= 80 &&
    elementRect.height <= maxCardHeightPx &&
    elementRect.left >= rightAnchorPx &&
    hostRight - elementRect.right <= 56 &&
    elementRect.top >= hostTop - 10 &&
    elementRect.bottom <= hostBottom + 10
  );
  if (!isGeometryValid) return false;

  try {
    const computedStyle = getComputedStyle(childElement);
    if (computedStyle.display === 'none' || computedStyle.visibility === 'hidden' || parseFloat(computedStyle.opacity) < 0.1) {
      return false;
    }
    const hasBackground = parseCssAlpha(computedStyle.backgroundColor) >= 0.25;
    const borderTotalPx = (
      (parseFloat(computedStyle.borderTopWidth) || 0) +
      (parseFloat(computedStyle.borderRightWidth) || 0) +
      (parseFloat(computedStyle.borderBottomWidth) || 0) +
      (parseFloat(computedStyle.borderLeftWidth) || 0)
    );
    const hasBorder = borderTotalPx > 0;
    const hasShadow = Boolean(computedStyle.boxShadow && computedStyle.boxShadow !== 'none');
    const hasInteractiveOrText = Boolean(
      childElement.querySelector?.('button, [role="button"], [role="tab"], a') ||
      (childElement.textContent || '').trim().length > 0
    );
    return (hasBackground || hasBorder || hasShadow) && hasInteractiveOrText;
  } catch {
    // getComputedStyle может бросить на отсоединённом узле при перерисовке React
    return false;
  }
}

// Находит плавающие карточки в правом крыле (например Overview), чтобы мягко погасить огонь вокруг них
function findRightSideOverlayBox(mount, hostLeft, hostTop, stageWidthPx, stageHeightPx, composerRect) {
  const emptyBounds = { x0: -1, y0: -1, x1: -1, y1: -1 };
  if (!mount?.root?.isConnected || stageWidthPx < 420 || stageHeightPx < 200) {
    return emptyBounds;
  }

  const hostRight = hostLeft + stageWidthPx;
  const hostBottom = hostTop + stageHeightPx;
  const rightAnchorPx = composerRect ? composerRect.right - 20 : hostLeft + stageWidthPx * 0.5;
  const maxCardWidthPx = Math.min(400, stageWidthPx * 0.48);
  const maxCardHeightPx = stageHeightPx * 0.94;

  const bfsQueue = [];
  const visitedNodes = new Set();
  const enqueueNode = (nodeElement, depth) => {
    if (nodeElement?.isConnected && !visitedNodes.has(nodeElement)) {
      visitedNodes.add(nodeElement);
      bfsQueue.push({ nodeElement, depth });
    }
  };

  enqueueNode(mount.root, 0);
  if (mount.chatRoot?.isConnected) {
    enqueueNode(mount.chatRoot, 0);
  }

  let bestRect = null;
  let bestAreaPx = 0;
  let visitedCount = 0;

  while (bfsQueue.length > 0 && visitedCount < 96) {
    const { nodeElement, depth } = bfsQueue.shift();
    visitedCount += 1;
    if (!nodeElement.children) continue;

    for (let childIndex = 0; childIndex < nodeElement.children.length; childIndex += 1) {
      const childElement = nodeElement.children[childIndex];
      if (!childElement || visitedNodes.has(childElement)) continue;

      const isIgnoredControl = (
        childElement === mount.host ||
        childElement === mount.composer ||
        mount.composer?.contains?.(childElement) ||
        childElement.classList?.contains?.('ag-cr-pe-stage-host') ||
        childElement.getAttribute?.('data-ag-cr-pe-rail') === '1' ||
        childElement.getAttribute?.('role') === 'tooltip'
      );
      if (isIgnoredControl) continue;

      const testId = childElement.getAttribute?.('data-testid') || '';
      if (
        testId === 'autoscroll-viewport' ||
        testId === 'agent-input-box' ||
        testId === 'pane-titlebar-toolbar' ||
        testId === 'title-menu-bar'
      ) {
        continue;
      }

      const elementRect = childElement.getBoundingClientRect?.();
      if (!elementRect || elementRect.width < 24 || elementRect.height < 24) continue;

      if (isOverlayCardCandidate(childElement, elementRect, hostTop, hostBottom, hostRight, rightAnchorPx, maxCardWidthPx, maxCardHeightPx)) {
        const areaPx = elementRect.width * elementRect.height;
        if (areaPx > bestAreaPx) {
          bestAreaPx = areaPx;
          bestRect = elementRect;
        }
        visitedNodes.add(childElement);
        continue;
      }

      if (depth < 6) {
        enqueueNode(childElement, depth + 1);
      }
    }
  }

  if (!bestRect) return emptyBounds;

  const cols = Math.max(16, Math.ceil(stageWidthPx / pixelCellPx));
  const rows = Math.max(12, Math.ceil(stageHeightPx / pixelCellPx));
  return {
    x0: Math.max(0, Math.floor((bestRect.left - hostLeft - 12) / pixelCellPx)),
    y0: Math.max(0, Math.floor((bestRect.top - hostTop - 12) / pixelCellPx)),
    x1: Math.min(cols, Math.ceil((bestRect.right - hostLeft + 12) / pixelCellPx)),
    y1: Math.min(rows, Math.ceil((bestRect.bottom - hostTop + 12) / pixelCellPx)),
  };
}

// Помечает нижний градиентный scrim над композером, чтобы он не перерезал боковой огонь
function clearComposerScrim(mount, chatRoot, composerElement, composerRect) {
  if (!mount || !chatRoot || !composerElement || !composerRect) return;
  const activeScrims = new Set();
  const scopeElements = [];
  if (composerElement.parentElement) {
    scopeElements.push(composerElement.parentElement);
  }
  const grandParent = composerElement.parentElement?.parentElement;
  if (grandParent && grandParent !== mount.root) {
    scopeElements.push(grandParent);
  }

  for (let scopeIndex = 0; scopeIndex < scopeElements.length; scopeIndex += 1) {
    for (const childElement of scopeElements[scopeIndex].children) {
      const isSelfOrHost = (
        !childElement ||
        childElement === composerElement ||
        composerElement.contains(childElement) ||
        childElement === mount.host ||
        mount.host.contains(childElement)
      );
      if (isSelfOrHost) continue;
      if (!childElement.classList?.contains('pointer-events-none') && !childElement.classList?.contains('absolute')) {
        continue;
      }

      const childRect = childElement.getBoundingClientRect?.();
      if (!childRect || childRect.width < composerRect.width + 40 || childRect.height < 6 || childRect.height > 150) {
        continue;
      }
      if (childRect.bottom < composerRect.top - 140 || childRect.top > composerRect.bottom + 40) {
        continue;
      }

      try {
        const backgroundImage = getComputedStyle(childElement).backgroundImage || '';
        if (backgroundImage && backgroundImage !== 'none' && /gradient/i.test(backgroundImage)) {
          activeScrims.add(childElement);
          if (childElement.getAttribute('data-ag-cr-pe-scrim') !== '1') {
            childElement.setAttribute('data-ag-cr-pe-scrim', '1');
          }
          mount.scrimNodes.add(childElement);
        }
      } catch {
        // Узел мог исчезнуть во время рендера React
      }
    }
  }

  for (const staleElement of Array.from(mount.scrimNodes)) {
    if (!staleElement.isConnected || !activeScrims.has(staleElement)) {
      try {
        staleElement.removeAttribute('data-ag-cr-pe-scrim');
      } catch {
        // Снятый из DOM узел не требует дальнейшей очистки
      }
      mount.scrimNodes.delete(staleElement);
    }
  }
}

// Проставляет data-ag-cr-pe-pass на обёртки активного экрана, открывая фоновый огонь снизу
function syncViewTransparency(mount, activeView) {
  const nextPassNodes = new Set();
  if (mount?.root?.isConnected && activeView?.isConnected && mount.root.contains(activeView)) {
    const stageRect = mount.root.getBoundingClientRect?.();
    const minPassWidthPx = stageRect ? stageRect.width * 0.85 : 200;
    const minPassHeightPx = stageRect ? stageRect.height * 0.85 : 200;

    let currentElement = activeView;
    while (currentElement && currentElement !== mount.root) {
      const hasBrowserHole = (
        currentElement.hasAttribute?.('data-browser-hole') ||
        currentElement.getAttribute?.('data-has-browser-hole') === 'true' ||
        Boolean(currentElement.closest?.('[data-browser-hole]'))
      );
      if (!hasBrowserHole) {
        nextPassNodes.add(currentElement);
      }
      currentElement = currentElement.parentElement;
    }

    const contentAnchor = (
      activeView.querySelector?.('[data-testid="home-greeting"]') ||
      activeView.querySelector?.('[data-testid="autoscroll-viewport"]')
    );
    if (contentAnchor && stageRect) {
      let ancestorElement = contentAnchor.parentElement;
      let depth = 0;
      while (ancestorElement && ancestorElement !== activeView && ancestorElement !== mount.root && depth < 6) {
        depth += 1;
        const isProtectedContainer = (
          ancestorElement.hasAttribute?.('data-browser-hole') ||
          Boolean(ancestorElement.closest?.('[data-browser-hole]')) ||
          Boolean(ancestorElement.matches?.('[role="dialog"], [data-testid="agent-input-box"], .surface-composer-card'))
        );
        if (!isProtectedContainer) {
          const ancestorRect = ancestorElement.getBoundingClientRect?.();
          if (ancestorRect && ancestorRect.width >= minPassWidthPx && ancestorRect.height >= minPassHeightPx) {
            nextPassNodes.add(ancestorElement);
          }
        }
        ancestorElement = ancestorElement.parentElement;
      }
    }
  }

  for (const passElement of nextPassNodes) {
    if (passElement.getAttribute('data-ag-cr-pe-pass') !== '1') {
      passElement.setAttribute('data-ag-cr-pe-pass', '1');
    }
    mount.passNodes.add(passElement);
  }

  for (const staleElement of Array.from(mount.passNodes)) {
    if (!staleElement.isConnected || !nextPassNodes.has(staleElement)) {
      try {
        staleElement.removeAttribute('data-ag-cr-pe-pass');
      } catch {
        // Отсоединённый узел безопасно пропускается при снятии атрибута
      }
      mount.passNodes.delete(staleElement);
    }
  }
}

// Вычисляет границы центральной колонки чтения (по композеру) и прямоугольник окклюзии справа
function computeStageReadingGeometry(mount, hostLeft, hostTop, stageWidthPx, stageHeightPx, shouldForceOcclusionScan = false) {
  let colLeftCell = mount.colLeftCell;
  let colRightCell = mount.colRightCell;
  let occlusionBounds = { x0: -1, y0: -1, x1: -1, y1: -1 };

  if (mount.mode !== 'chat' || !mount.chatRoot?.isConnected) {
    return { colLeftCell, colRightCell, occlusionBounds };
  }

  const isCachedComposerValid = mount.composer?.isConnected && mount.chatRoot.contains(mount.composer);
  const composerElement = isCachedComposerValid
    ? mount.composer
    : (mount.chatRoot.querySelector?.('[data-testid="agent-input-box"], .surface-composer-card') || null);

  if (composerElement !== mount.composer) {
    if (mount.composerResizeObserver && mount.composer) {
      try {
        mount.composerResizeObserver.unobserve(mount.composer);
      } catch {
        // Предыдущий элемент композера мог быть уже удалён
      }
    }
    mount.composer = composerElement;
    if (mount.composerResizeObserver && composerElement) {
      try {
        mount.composerResizeObserver.observe(composerElement);
      } catch {
        // ResizeObserver не критичен, если элемент удалился в тот же кадр
      }
    }
  }

  let composerRect = null;
  if (composerElement) {
    const candidateRect = composerElement.getBoundingClientRect?.();
    if (candidateRect && candidateRect.width > 180) {
      composerRect = candidateRect;
      const rawLeftGapPx = Math.max(0, composerRect.left - hostLeft);
      const rawRightGapPx = Math.max(0, (hostLeft + stageWidthPx) - composerRect.right);
      const padLeftPx = Math.min(28, Math.max(6, Math.round(rawLeftGapPx * 0.14)));
      const padRightPx = Math.min(28, Math.max(6, Math.round(rawRightGapPx * 0.14)));
      colLeftCell = Math.floor(Math.max(0, rawLeftGapPx - padLeftPx) / pixelCellPx);
      colRightCell = Math.ceil(Math.min(stageWidthPx, stageWidthPx - Math.max(0, rawRightGapPx - padRightPx)) / pixelCellPx);
      clearComposerScrim(mount, mount.chatRoot, composerElement, composerRect);
    }
  }

  if (!composerRect) {
    const fallbackColumnWidthPx = Math.min(Math.max(240, stageWidthPx - 48), 768);
    const rawGapPx = Math.max(0, (stageWidthPx - fallbackColumnWidthPx) * 0.5);
    const padPx = Math.min(28, Math.max(6, Math.round(rawGapPx * 0.14)));
    const safeMarginPx = Math.max(0, rawGapPx - padPx);
    colLeftCell = Math.floor(safeMarginPx / pixelCellPx);
    colRightCell = Math.ceil((stageWidthPx - safeMarginPx) / pixelCellPx);
  }

  const nowPerfMs = performance.now();
  const isScanDue = (
    shouldForceOcclusionScan ||
    !mount.cachedOcclusion ||
    (nowPerfMs - (mount.lastOcclusionScanAtMs || 0)) >= OVERLAY_SCAN_INTERVAL_MS
  );
  if (isScanDue) {
    mount.cachedOcclusion = findRightSideOverlayBox(mount, hostLeft, hostTop, stageWidthPx, stageHeightPx, composerRect);
    mount.lastOcclusionScanAtMs = nowPerfMs;
  }
  occlusionBounds = mount.cachedOcclusion;

  // Обновляем два лёгких градиента затухания сверху/снизу строго по центральной колонке чата
  // (замена тяжёлого полноэкранного mask-image на autoscroll-viewport без наложения на боковой огонь)
  syncCenterScrollFades(mount, hostLeft, hostTop, stageWidthPx, stageHeightPx, colLeftCell, colRightCell);
  return { colLeftCell, colRightCell, occlusionBounds };
}

function hideCenterScrollFades(mount) {
  if (!mount) return;
  if (mount.topFadeElement) mount.topFadeElement.style.display = 'none';
  if (mount.bottomFadeElement) mount.bottomFadeElement.style.display = 'none';
}

// Показывает верхний/нижний градиент прокрутки только когда за краем реально скрыт контент чата,
// чтобы над композером не висела лишняя тёмная полоса при отсутствии прокрутки
function updateScrollFadeVisibility(mount, viewportElement) {
  if (!mount?.topFadeElement || !mount?.bottomFadeElement || !viewportElement) {
    hideCenterScrollFades(mount);
    return;
  }
  const hasTopOverflow = viewportElement.scrollTop > 4;
  const remainingBottomPx = viewportElement.scrollHeight - viewportElement.clientHeight - viewportElement.scrollTop;
  const hasBottomOverflow = remainingBottomPx > 4;
  mount.topFadeElement.style.display = hasTopOverflow ? 'block' : 'none';
  mount.bottomFadeElement.style.display = hasBottomOverflow ? 'block' : 'none';
}

function syncCenterScrollFades(mount, hostLeft, hostTop, stageWidthPx, stageHeightPx, colLeftCell, colRightCell) {
  if (!mount?.root?.isConnected || !mount.topFadeElement || !mount.bottomFadeElement) return;
  const chatRoot = mount.chatRoot?.isConnected ? mount.chatRoot : null;
  const viewportElement = chatRoot?.querySelector?.('[data-testid="autoscroll-viewport"]') || null;
  const fadeHost = viewportElement?.parentElement || null;
  if (mount.mode !== 'chat' || !viewportElement || !fadeHost?.isConnected || !mount.isVisible) {
    hideCenterScrollFades(mount);
    return;
  }

  // Монтируем градиенты внутрь обёртки autoscroll-viewport (z-index: 5):
  // так они лежат строго поверх прокручиваемого текста, но НИЖЕ кнопок ↑/↓ (z-20),
  // ниже поля ввода, очереди сообщений и любых всплывающих меню
  let isPositionedHost = false;
  try {
    isPositionedHost = getComputedStyle(fadeHost).position !== 'static';
  } catch {
    // Отсоединённая обёртка безопасно пропускается
  }
  if (!isPositionedHost) {
    hideCenterScrollFades(mount);
    return;
  }

  const hostRect = fadeHost.getBoundingClientRect?.();
  const viewportRect = viewportElement.getBoundingClientRect?.();
  if (!hostRect || !viewportRect || viewportRect.width < 120 || viewportRect.height < 80) {
    hideCenterScrollFades(mount);
    return;
  }

  const composerRect = mount.composer?.isConnected ? mount.composer.getBoundingClientRect?.() : null;
  const hasReadingColumn = colLeftCell >= 0 && colRightCell > colLeftCell;
  let leftEdgePx = viewportRect.left;
  let rightEdgePx = viewportRect.right;

  if (composerRect && composerRect.width >= 180) {
    leftEdgePx = Math.max(viewportRect.left, composerRect.left);
    rightEdgePx = Math.min(viewportRect.right, composerRect.right);
  } else if (hasReadingColumn) {
    leftEdgePx = Math.max(viewportRect.left, hostLeft + colLeftCell * pixelCellPx);
    rightEdgePx = Math.min(viewportRect.right, hostLeft + colRightCell * pixelCellPx);
  }

  const fadeWidthPx = Math.max(0, Math.round(rightEdgePx - leftEdgePx));
  if (fadeWidthPx < 80) {
    hideCenterScrollFades(mount);
    return;
  }

  if (mount.topFadeElement.parentElement !== fadeHost) {
    fadeHost.appendChild(mount.topFadeElement);
  }
  if (mount.bottomFadeElement.parentElement !== fadeHost) {
    fadeHost.appendChild(mount.bottomFadeElement);
  }

  const relLeftPx = Math.max(0, Math.round(leftEdgePx - hostRect.left));
  mount.topFadeElement.style.left = `${relLeftPx}px`;
  mount.topFadeElement.style.width = `${fadeWidthPx}px`;
  mount.bottomFadeElement.style.left = `${relLeftPx}px`;
  mount.bottomFadeElement.style.width = `${fadeWidthPx}px`;

  updateScrollFadeVisibility(mount, viewportElement);
}

function pushStageGeometry(mount, stageWidthPx, stageHeightPx, colLeftCell, colRightCell, occlusionBounds, shouldForceCanvasCss = false) {
  const isSizeChanged = stageWidthPx !== mount.widthPx || stageHeightPx !== mount.heightPx;
  const isColsChanged = colLeftCell !== mount.colLeftCell || colRightCell !== mount.colRightCell;
  const isOcclusionChanged = (
    occlusionBounds.x0 !== mount.occlX0 ||
    occlusionBounds.y0 !== mount.occlY0 ||
    occlusionBounds.x1 !== mount.occlX1 ||
    occlusionBounds.y1 !== mount.occlY1
  );

  mount.widthPx = stageWidthPx;
  mount.heightPx = stageHeightPx;
  mount.colLeftCell = colLeftCell;
  mount.colRightCell = colRightCell;
  mount.occlX0 = occlusionBounds.x0;
  mount.occlY0 = occlusionBounds.y0;
  mount.occlX1 = occlusionBounds.x1;
  mount.occlY1 = occlusionBounds.y1;

  if (isSizeChanged || shouldForceCanvasCss) {
    const cols = Math.max(16, Math.ceil(stageWidthPx / pixelCellPx));
    const rows = Math.max(12, Math.ceil(stageHeightPx / pixelCellPx));
    mount.canvas.style.width = `${cols * pixelCellPx}px`;
    mount.canvas.style.height = `${rows * pixelCellPx}px`;
  }

  if (isSizeChanged || isColsChanged || isOcclusionChanged || shouldForceCanvasCss) {
    const resizePayload = {
      widthPx: stageWidthPx,
      heightPx: stageHeightPx,
      colLeftCell,
      colRightCell,
      occlX0: occlusionBounds.x0,
      occlY0: occlusionBounds.y0,
      occlX1: occlusionBounds.x1,
      occlY1: occlusionBounds.y1,
    };
    if (mount.isTransferred && postWorkerMessage({ type: 'stage-resize', ...resizePayload })) {
      return;
    }
    if (workerRuntime.localEngine) {
      workerRuntime.localEngine.resizeStage(resizePayload);
    }
  }
}

// Вычисляет точные границы видимой области сцены с учётом рамок, верхнего тулбара и скруглений
function resolveStageClipRect(mount, rootRect, activeElement, frameInfo) {
  let rootPadLeft = rootRect.left;
  let rootPadTop = rootRect.top;
  let rootPadRight = rootRect.right;
  let rootPadBottom = rootRect.bottom;

  try {
    const rootComputedStyle = getComputedStyle(mount.root);
    rootPadLeft += parseFloat(rootComputedStyle.borderLeftWidth) || 0;
    rootPadTop += parseFloat(rootComputedStyle.borderTopWidth) || 0;
    rootPadRight -= parseFloat(rootComputedStyle.borderRightWidth) || 0;
    rootPadBottom -= parseFloat(rootComputedStyle.borderBottomWidth) || 0;
  } catch {
    // При недоступном стиле используем внешние границы без бордеров
  }

  let clipLeft = rootPadLeft;
  let clipTop = rootPadTop;
  let clipRight = rootPadRight;
  let clipBottom = rootPadBottom;

  const viewRect = activeElement?.getBoundingClientRect?.() || null;
  if (viewRect && viewRect.width >= MIN_STAGE_DIMENSION_PX && viewRect.height >= MIN_STAGE_DIMENSION_PX) {
    if (viewRect.left - rootPadLeft <= 28) clipLeft = Math.max(clipLeft, viewRect.left);
    if (viewRect.top - rootPadTop <= 72) clipTop = Math.max(clipTop, viewRect.top);
    if (rootPadRight - viewRect.right <= 28) clipRight = Math.min(clipRight, viewRect.right);
    if (rootPadBottom - viewRect.bottom <= 28) clipBottom = Math.min(clipBottom, viewRect.bottom);
  }

  let edgeInsetLeft = 0;
  let edgeInsetTop = 0;
  let edgeInsetRight = 0;
  let edgeInsetBottom = 0;
  if (frameInfo) {
    const fallbackStroke = frameInfo.hasBorder ? 1 : 0;
    edgeInsetLeft = frameInfo.blw > 0 ? frameInfo.blw : fallbackStroke;
    edgeInsetTop = frameInfo.bt > 0 ? frameInfo.bt : fallbackStroke;
    edgeInsetRight = frameInfo.brw > 0 ? frameInfo.brw : fallbackStroke;
    edgeInsetBottom = frameInfo.bb > 0 ? frameInfo.bb : fallbackStroke;

    if ((frameInfo.rect.left + edgeInsetLeft) - rootPadLeft <= 28) {
      clipLeft = Math.max(rootPadLeft, Math.max(clipLeft, frameInfo.rect.left + edgeInsetLeft));
    }
    if ((frameInfo.rect.top + edgeInsetTop) - rootPadTop <= 72) {
      clipTop = Math.max(rootPadTop, Math.max(clipTop, frameInfo.rect.top + edgeInsetTop));
    }
    if (rootPadRight - (frameInfo.rect.right - edgeInsetRight) <= 28) {
      clipRight = Math.min(rootPadRight, Math.min(clipRight, frameInfo.rect.right - edgeInsetRight));
    }
    if (rootPadBottom - (frameInfo.rect.bottom - edgeInsetBottom) <= 28) {
      clipBottom = Math.min(rootPadBottom, Math.min(clipBottom, frameInfo.rect.bottom - edgeInsetBottom));
    }
  }

  if (clipTop - rootPadTop < 20) {
    const titlebarElement = (
      mount.root.querySelector?.('[data-testid="pane-titlebar-toolbar"], [data-testid="title-menu-bar"]') ||
      document.querySelector?.('[data-testid="pane-titlebar-toolbar"]')
    );
    if (titlebarElement?.isConnected) {
      const titlebarRect = titlebarElement.getBoundingClientRect?.();
      const isTopAlignedBar = (
        titlebarRect &&
        titlebarRect.height >= 20 &&
        titlebarRect.height <= 64 &&
        titlebarRect.top >= rootRect.top - 4 &&
        titlebarRect.top - rootRect.top < 20
      );
      if (isTopAlignedBar) {
        let barBottomPx = titlebarRect.bottom;
        const parentElement = titlebarElement.parentElement;
        if (parentElement && parentElement !== mount.root) {
          const parentRect = parentElement.getBoundingClientRect?.();
          if (parentRect && parentRect.height >= titlebarRect.height && parentRect.height <= 64 && parentRect.top >= rootRect.top - 4 && parentRect.bottom >= barBottomPx) {
            barBottomPx = parentRect.bottom;
          }
        }
        clipTop = Math.max(clipTop, barBottomPx);
      }
    }
  }

  return {
    rootPadLeft,
    rootPadTop,
    rootPadRight,
    rootPadBottom,
    clipLeft,
    clipTop,
    clipRight,
    clipBottom,
    edgeInsetLeft,
    edgeInsetTop,
    edgeInsetRight,
    edgeInsetBottom,
  };
}

function syncRoundedSheetFrame(mount, frameInfo, rawRadiusPx) {
  const hasUnevenCorners = Boolean(
    frameInfo && (
      frameInfo.bl < rawRadiusPx - 1 ||
      frameInfo.br < rawRadiusPx - 1 ||
      frameInfo.tl < rawRadiusPx - 1 ||
      frameInfo.tr < rawRadiusPx - 1
    )
  );
  const canRoundFrame = Boolean(
    frameInfo?.el?.isConnected &&
    rawRadiusPx >= 4 &&
    !frameInfo.el.hasAttribute?.('data-browser-hole') &&
    frameInfo.el.getAttribute?.('data-has-browser-hole') !== 'true' &&
    !frameInfo.el.querySelector?.('[data-browser-hole]') &&
    hasUnevenCorners
  );
  const nextFrameElement = canRoundFrame ? frameInfo.el : null;

  if (mount.frameElement && mount.frameElement !== nextFrameElement) {
    try {
      mount.frameElement.removeAttribute('data-ag-cr-pe-frame');
      mount.frameElement.style.removeProperty('--ag-cr-pe-frame-r');
    } catch {
      // Старая рамка могла быть уже отсоединена от DOM
    }
    mount.frameElement = null;
  }

  if (nextFrameElement) {
    const radiusValue = `${Math.round(rawRadiusPx)}px`;
    if (nextFrameElement.getAttribute('data-ag-cr-pe-frame') !== '1') {
      nextFrameElement.setAttribute('data-ag-cr-pe-frame', '1');
    }
    if (nextFrameElement.style.getPropertyValue('--ag-cr-pe-frame-r') !== radiusValue) {
      nextFrameElement.style.setProperty('--ag-cr-pe-frame-r', radiusValue);
    }
    mount.frameElement = nextFrameElement;
  }
}

function measureStageBounds(mount, shouldForceCanvasCss = false) {
  if (!mount?.root?.isConnected) return;
  const rootRect = mount.root.getBoundingClientRect?.();
  if (!rootRect || rootRect.width < MIN_STAGE_DIMENSION_PX || rootRect.height < MIN_STAGE_DIMENSION_PX) {
    return;
  }

  let activeElement = null;
  if (mount.activeView?.isConnected && mount.root.contains(mount.activeView)) {
    activeElement = mount.activeView;
  } else if (mount.chatRoot?.isConnected && mount.root.contains(mount.chatRoot)) {
    activeElement = mount.chatRoot;
  }

  const frameInfo = ctx.dom.findRoundedSheetFrame(activeElement, mount.root, rootRect);
  const clipBounds = resolveStageClipRect(mount, rootRect, activeElement, frameInfo);
  let { clipLeft, clipTop, clipRight, clipBottom } = clipBounds;
  const {
    rootPadLeft,
    rootPadTop,
    rootPadRight,
    rootPadBottom,
    edgeInsetLeft,
    edgeInsetTop,
    edgeInsetRight,
    edgeInsetBottom,
  } = clipBounds;

  const cssCardRadiusPx = ctx.dom.readCssCardRadius(activeElement || mount.root);
  const isInsideInsetShell = Boolean((activeElement || mount.root)?.closest?.('.agy-inset-shell, .agy-sheet'));
  const hasOuterGap = (
    (window.innerHeight - clipBottom) >= 2 ||
    (window.innerWidth - clipRight) >= 2 ||
    (clipTop - rootPadTop) >= 16
  );

  let rawRadiusPx = 0;
  if (frameInfo && frameInfo.maxR >= 3) {
    rawRadiusPx = frameInfo.maxR;
  } else if (cssCardRadiusPx >= 3) {
    rawRadiusPx = cssCardRadiusPx;
  } else if (isInsideInsetShell || hasOuterGap) {
    rawRadiusPx = 12;
  }

  if (!frameInfo && rawRadiusPx >= 3 && isInsideInsetShell) {
    clipLeft += 1;
    clipTop += 1;
    clipRight -= 1;
    clipBottom -= 1;
  }

  syncRoundedSheetFrame(mount, frameInfo, rawRadiusPx);

  const borderPaddingPx = Math.max(edgeInsetLeft, edgeInsetTop, edgeInsetRight, edgeInsetBottom, rawRadiusPx >= 3 ? 1 : 0);
  const cornerRadiusPx = rawRadiusPx >= 3 ? Math.max(2, Math.round(rawRadiusPx - borderPaddingPx)) : 0;
  mount.cornerRadiusPx = cornerRadiusPx;

  const insetTop = Math.max(0, Math.round(clipTop - rootPadTop));
  const insetLeft = Math.max(0, Math.round(clipLeft - rootPadLeft));
  const insetRight = Math.max(0, Math.round(rootPadRight - clipRight));
  const insetBottom = Math.max(0, Math.round(rootPadBottom - clipBottom));
  const clipRadius = cornerRadiusPx > 0 ? `${cornerRadiusPx}px` : '';
  const hostLeft = rootPadLeft + insetLeft;
  const hostTop = rootPadTop + insetTop;
  const stageWidthPx = Math.max(MIN_STAGE_DIMENSION_PX, Math.round((rootPadRight - rootPadLeft) - insetLeft - insetRight));
  const stageHeightPx = Math.max(MIN_STAGE_DIMENSION_PX, Math.round((rootPadBottom - rootPadTop) - insetTop - insetBottom));

  const hasInsetChanged = (
    insetTop !== mount.insetTop ||
    insetLeft !== mount.insetLeft ||
    insetRight !== mount.insetRight ||
    insetBottom !== mount.insetBottom ||
    clipRadius !== mount.clipRadius
  );
  if (hasInsetChanged) {
    mount.insetTop = insetTop;
    mount.insetLeft = insetLeft;
    mount.insetRight = insetRight;
    mount.insetBottom = insetBottom;
    mount.clipRadius = clipRadius;
    mount.host.style.top = `${insetTop}px`;
    mount.host.style.left = `${insetLeft}px`;
    mount.host.style.right = `${insetRight}px`;
    mount.host.style.bottom = `${insetBottom}px`;
    // Используем аппаратное скругление border-radius + overflow: clip вместо тяжёлого clip-path RenderPass
    mount.host.style.borderRadius = clipRadius;
  }

  const geometry = computeStageReadingGeometry(mount, hostLeft, hostTop, stageWidthPx, stageHeightPx, true);
  pushStageGeometry(
    mount,
    stageWidthPx,
    stageHeightPx,
    geometry.colLeftCell,
    geometry.colRightCell,
    geometry.occlusionBounds,
    shouldForceCanvasCss
  );
}

function syncStageReadingGeometry(mount, shouldForceOcclusionScan = false) {
  if (!mount?.host?.isConnected || mount.mode !== 'chat') return;
  const hostRect = mount.host.getBoundingClientRect?.();
  if (!hostRect || hostRect.width < MIN_STAGE_DIMENSION_PX || hostRect.height < MIN_STAGE_DIMENSION_PX) {
    return;
  }
  const hasHostSizeDrift = (
    Math.abs(Math.round(hostRect.width) - mount.widthPx) > 1 ||
    Math.abs(Math.round(hostRect.height) - mount.heightPx) > 1
  );
  if (hasHostSizeDrift) {
    measureStageBounds(mount);
    return;
  }
  const geometry = computeStageReadingGeometry(
    mount,
    hostRect.left,
    hostRect.top,
    mount.widthPx,
    mount.heightPx,
    shouldForceOcclusionScan
  );
  pushStageGeometry(mount, mount.widthPx, mount.heightPx, geometry.colLeftCell, geometry.colRightCell, geometry.occlusionBounds);
}

// Отсекает внутренний скролл таблиц, блоков кода и меню, чтобы параллакс огня реагировал только на ленту чата
function isMainChatScrollTarget(mount, targetElement) {
  if (!targetElement || targetElement.nodeType !== 1) return false;
  const chatRoot = mount.chatRoot?.isConnected ? mount.chatRoot : null;
  if (chatRoot && !chatRoot.contains(targetElement)) return false;
  if (targetElement.getAttribute?.('data-testid') === 'autoscroll-viewport') return true;

  const viewportElement = chatRoot?.querySelector?.('[data-testid="autoscroll-viewport"]') || null;
  if (viewportElement) {
    if (viewportElement.contains(targetElement)) return false;
    if (targetElement.contains(viewportElement) && viewportElement.scrollHeight <= viewportElement.clientHeight + 4) {
      return true;
    }
    return false;
  }

  const isInnerWidget = Boolean(
    targetElement.closest?.('table, pre, code, textarea, [data-testid="agent-input-box"], .surface-composer-card, [role="dialog"], [role="listbox"], [role="menu"]')
  );
  if (isInnerWidget) return false;

  const targetRect = targetElement.getBoundingClientRect?.();
  if (!targetRect || targetRect.height < (mount.heightPx || 600) * 0.55 || targetRect.width < (mount.widthPx || 400) * 0.45) {
    return false;
  }
  return true;
}

function createStageMount(stageRoot, initialMode, activeView, chatRoot, initialIntensity, initialModelTier) {
  const hostElement = document.createElement('div');
  hostElement.className = 'ag-cr-pe-stage-host';
  hostElement.setAttribute('aria-hidden', 'true');
  hostElement.setAttribute('data-ag-cr-owned', '1');

  const canvasElement = createStageCanvasElement(true);
  const leftCanvasElement = createStageCanvasElement(true);
  const rightCanvasElement = createStageCanvasElement(true);
  hostElement.appendChild(canvasElement);
  hostElement.appendChild(leftCanvasElement);
  hostElement.appendChild(rightCanvasElement);

  const topFadeElement = document.createElement('div');
  topFadeElement.className = 'ag-cr-pe-scroll-fade ag-cr-pe-scroll-fade-top';
  topFadeElement.setAttribute('aria-hidden', 'true');
  topFadeElement.setAttribute('data-ag-cr-owned', '1');

  const bottomFadeElement = document.createElement('div');
  bottomFadeElement.className = 'ag-cr-pe-scroll-fade ag-cr-pe-scroll-fade-bottom';
  bottomFadeElement.setAttribute('aria-hidden', 'true');
  bottomFadeElement.setAttribute('data-ag-cr-owned', '1');

  stageRoot.setAttribute('data-ag-cr-pe-root', '1');
  const disposeDecorate = ctx.dom.decorate(stageRoot, 'stage-background');
  stageRoot.insertBefore(hostElement, stageRoot.firstChild);

  const rootRect = stageRoot.getBoundingClientRect?.();
  const initialWidthPx = Math.max(MIN_STAGE_DIMENSION_PX, Math.round(rootRect?.width || stageRoot.clientWidth || 800));
  const initialHeightPx = Math.max(MIN_STAGE_DIMENSION_PX, Math.round(rootRect?.height || stageRoot.clientHeight || 600));
  canvasElement.style.width = `${Math.max(16, Math.ceil(initialWidthPx / pixelCellPx)) * pixelCellPx}px`;
  canvasElement.style.height = `${Math.max(12, Math.ceil(initialHeightPx / pixelCellPx)) * pixelCellPx}px`;

  const mount = {
    root: stageRoot,
    host: hostElement,
    canvas: canvasElement,
    leftCanvas: leftCanvasElement,
    rightCanvas: rightCanvasElement,
    topFadeElement,
    bottomFadeElement,
    surfaceMode: '',
    mode: initialMode,
    activeView: activeView || null,
    chatRoot: chatRoot || null,
    composer: null,
    widthPx: initialWidthPx,
    heightPx: initialHeightPx,
    insetTop: -1,
    insetLeft: -1,
    insetRight: -1,
    insetBottom: -1,
    cornerRadiusPx: 0,
    clipRadius: '',
    colLeftCell: -1,
    colRightCell: -1,
    occlX0: -1,
    occlY0: -1,
    occlX1: -1,
    occlY1: -1,
    targetIntensity: initialIntensity,
    modelTier: initialModelTier,
    isVisible: true,
    lastSeenActiveAtMs: Date.now(),
    isTransferred: false,
    lastScrollTopPx: null,
    scrollTargetElement: null,
    rootResizeObserver: null,
    composerResizeObserver: null,
    onScrollHandler: null,
    scrimNodes: new Set(),
    passNodes: new Set(),
    lastPassView: null,
    lastPassConversationId: '',
    frameElement: null,
    disposeDecorate,
    lastOcclusionScanAtMs: 0,
    cachedOcclusion: null,
  };

  if (typeof ResizeObserver === 'function') {
    mount.rootResizeObserver = new ResizeObserver(() => measureStageBounds(mount));
    mount.rootResizeObserver.observe(stageRoot);
    mount.composerResizeObserver = new ResizeObserver(() => measureStageBounds(mount));
  }

  mount.onScrollHandler = (scrollEvent) => {
    if (mount.mode !== 'chat') return;
    const targetElement = scrollEvent?.target;
    if (!targetElement || typeof targetElement.scrollTop !== 'number' || targetElement.scrollHeight <= targetElement.clientHeight + 20) {
      return;
    }
    if (!isMainChatScrollTarget(mount, targetElement)) return;
    updateScrollFadeVisibility(mount, targetElement);
    if (mount.scrollTargetElement !== targetElement) {
      mount.scrollTargetElement = targetElement;
      mount.lastScrollTopPx = targetElement.scrollTop;
      return;
    }
    if (mount.lastScrollTopPx !== null) {
      const deltaPx = targetElement.scrollTop - mount.lastScrollTopPx;
      if (Math.abs(deltaPx) > 0 && Math.abs(deltaPx) < 1200) {
        const deltaCells = deltaPx / (pixelCellPx * 3.6);
        if (!mount.isTransferred || !postWorkerMessage({ type: 'stage-scroll', deltaCells })) {
          if (workerRuntime.localEngine) {
            workerRuntime.localEngine.pushScroll(deltaCells);
          }
        }
      }
    }
    mount.lastScrollTopPx = targetElement.scrollTop;
  };

  stageRoot.addEventListener('scroll', mount.onScrollHandler, { capture: true, passive: true });
  measureStageBounds(mount);

  const initPayload = {
    widthPx: mount.widthPx,
    heightPx: mount.heightPx,
    mode: mount.mode,
    intensity: initialIntensity,
    targetIntensity: initialIntensity,
    modelTier: initialModelTier,
    colLeftCell: mount.colLeftCell,
    colRightCell: mount.colRightCell,
    occlX0: mount.occlX0,
    occlY0: mount.occlY0,
    occlX1: mount.occlX1,
    occlY1: mount.occlY1,
    reduced: ctx.state.isMotionReduced(),
    visible: true,
  };

  if (workerRuntime.status === 'ready' && workerRuntime.worker) {
    try {
      const offscreenCanvas = canvasElement.transferControlToOffscreen();
      const offscreenLeft = leftCanvasElement.transferControlToOffscreen();
      const offscreenRight = rightCanvasElement.transferControlToOffscreen();
      mount.isTransferred = true;
      workerRuntime.worker.postMessage(
        {
          type: 'stage-init',
          canvas: offscreenCanvas,
          leftCanvas: offscreenLeft,
          rightCanvas: offscreenRight,
          ...initPayload,
        },
        [offscreenCanvas, offscreenLeft, offscreenRight]
      );
      return mount;
    } catch {
      // Если передача OffscreenCanvas не удалась, запускаем сцену локально
      mount.isTransferred = false;
    }
  }

  ensureLocalEngine().setStage(canvasElement, {
    ...initPayload,
    leftCanvas: leftCanvasElement,
    rightCanvas: rightCanvasElement,
    onSurfaceChange: (surface) => applyStageSurfaceLayout(mount, surface),
    onContextLost: () => handleCanvasContextLost(false),
    onContextRestored: () => handleCanvasContextRestored(false),
  });
  ensureLocalLoop();
  return mount;
}

function reparentStageMount(mount, nextRoot) {
  if (!mount || !nextRoot?.isConnected || mount.root === nextRoot) return;
  const previousRoot = mount.root;
  try {
    mount.rootResizeObserver?.unobserve(previousRoot);
  } catch {
    // Предыдущий корень мог быть уже удалён при смене маршрута
  }
  try {
    previousRoot?.removeEventListener('scroll', mount.onScrollHandler, { capture: true });
    previousRoot?.removeAttribute?.('data-ag-cr-pe-root');
    mount.disposeDecorate?.();
  } catch {
    // Старый DOM-контейнер безопасно игнорируется при отсоединении
  }

  mount.root = nextRoot;
  nextRoot.setAttribute('data-ag-cr-pe-root', '1');
  mount.disposeDecorate = ctx.dom.decorate(nextRoot, 'stage-background');
  nextRoot.insertBefore(mount.host, nextRoot.firstChild);

  try {
    mount.rootResizeObserver?.observe(nextRoot);
  } catch {
    // ResizeObserver переподключится при следующем измерении
  }
  nextRoot.addEventListener('scroll', mount.onScrollHandler, { capture: true, passive: true });
  mount.scrollTargetElement = null;
  mount.lastScrollTopPx = null;
  mount.lastPassView = null;
  mount.lastOcclusionScanAtMs = 0;
  measureStageBounds(mount);
}

function destroyStageMount() {
  cancelChatSwitchTransition(true);
  if (!stageMount) return;
  const mount = stageMount;
  stageMount = null;

  try {
    mount.rootResizeObserver?.disconnect();
    mount.composerResizeObserver?.disconnect();
    mount.disposeDecorate?.();
    mount.disposeDecorate = null;
  } catch {
    // Отключение обсерверов при полном демонтаже безопасно игнорируется
  }

  if (mount.onScrollHandler && mount.root) {
    try {
      mount.root.removeEventListener('scroll', mount.onScrollHandler, { capture: true });
    } catch {
      // Корневой узел мог уже исчезнуть
    }
  }

  for (const scrimNode of mount.scrimNodes) {
    try {
      scrimNode.removeAttribute('data-ag-cr-pe-scrim');
    } catch {
      // Отсоединённый scrim-узел не требует очистки
    }
  }
  for (const passNode of mount.passNodes) {
    try {
      passNode.removeAttribute('data-ag-cr-pe-pass');
    } catch {
      // Отсоединённый pass-узел не требует очистки
    }
  }
  if (mount.frameElement) {
    try {
      mount.frameElement.removeAttribute('data-ag-cr-pe-frame');
      mount.frameElement.style.removeProperty('--ag-cr-pe-frame-r');
    } catch {
      // Рамка листа могла быть уже размонтирована
    }
  }
  try {
    mount.host?.remove();
    mount.topFadeElement?.remove();
    mount.bottomFadeElement?.remove();
    mount.root?.removeAttribute?.('data-ag-cr-pe-root');
  } catch {
    // Удаление собственного контейнера сцены безопасно игнорируется
  }

  if (!mount.isTransferred || !postWorkerMessage({ type: 'stage-destroy' })) {
    if (workerRuntime.localEngine) {
      workerRuntime.localEngine.destroyStage();
    }
  }
}

function pushStageState(mount, nextMode, nextIntensity, isNextVisible, nextModelTier) {
  const isReducedMotion = ctx.state.isMotionReduced();
  const resolvedTier = typeof nextModelTier === 'number' ? nextModelTier : mount.modelTier;
  const hasStateChanged = (
    mount.mode !== nextMode ||
    mount.targetIntensity !== nextIntensity ||
    mount.isVisible !== isNextVisible ||
    mount.modelTier !== resolvedTier
  );

  mount.mode = nextMode;
  mount.targetIntensity = nextIntensity;
  mount.isVisible = isNextVisible;
  mount.modelTier = resolvedTier;
  if (!isNextVisible || nextMode !== 'chat') {
    if (mount.topFadeElement) mount.topFadeElement.style.display = 'none';
    if (mount.bottomFadeElement) mount.bottomFadeElement.style.display = 'none';
  }
  if (!hasStateChanged) return;

  const statePayload = {
    mode: nextMode,
    targetIntensity: nextIntensity,
    modelTier: resolvedTier,
    colLeftCell: mount.colLeftCell,
    colRightCell: mount.colRightCell,
    occlX0: mount.occlX0,
    occlY0: mount.occlY0,
    occlX1: mount.occlX1,
    occlY1: mount.occlY1,
    reduced: isReducedMotion,
    visible: isNextVisible,
  };

  if (mount.isTransferred && postWorkerMessage({ type: 'stage-state', ...statePayload })) {
    return;
  }
  if (workerRuntime.localEngine) {
    workerRuntime.localEngine.updateStageState(statePayload);
    if (isNextVisible) ensureLocalLoop();
  }
}

// ============================================================================
// 7. Рендер и UI-логика: переход-волна, левый сайдбар и Turn Rail
// ============================================================================

// ── 7.1. Прямой переход-волна между чатами (View Transition) ──────────────

// Та же 4x4 матрица Байера, что и в движке бокового огня:
// при выравнивании холста перехода по сетке живого огня совпадает даже фаза дизеринга.
const VT_BAYER_4X4 = new Float32Array([
   0.5 / 16,  8.5 / 16,  2.5 / 16, 10.5 / 16,
  12.5 / 16,  4.5 / 16, 14.5 / 16,  6.5 / 16,
   3.5 / 16, 11.5 / 16,  1.5 / 16,  9.5 / 16,
  15.5 / 16,  7.5 / 16, 13.5 / 16,  5.5 / 16,
]);

function packRgbaToAbgr(red, green, blue, alpha) {
  return (
    ((alpha & 255) << 24) |
    ((blue & 255) << 16) |
    ((green & 255) << 8) |
    (red & 255)
  ) >>> 0;
}

// 5 градаций 9-ступенчатых палитр для 4x4 Bayer-перехода (от хвоста к ведущему фронту):
// • idle   — спокойные тёмные угли в тон неактивного бокового огня (не слепит при обычном переключении)
// • low    — тёплое приглушённое пламя без яркого жёлтого
// • medium — живой оранжевый огонь средней яркости
// • high   — полный яркий красно-оранжево-жёлтый огонь
// • xhigh  — перегретый фиолетово-розовый огонь с золотистым фронтом
const VT_WAVE_PALETTES_U32 = {
  idle: new Uint32Array([
    packRgbaToAbgr(38, 19, 15, 255),
    packRgbaToAbgr(52, 20, 13, 255),
    packRgbaToAbgr(70, 21, 11, 255),
    packRgbaToAbgr(92, 22, 10, 255),
    packRgbaToAbgr(115, 25, 8, 255),
    packRgbaToAbgr(138, 28, 7, 255),
    packRgbaToAbgr(158, 32, 6, 255),
    packRgbaToAbgr(180, 37, 5, 255),
    packRgbaToAbgr(202, 44, 4, 255),
  ]),
  low: new Uint32Array([
    packRgbaToAbgr(59, 20, 12, 255),
    packRgbaToAbgr(82, 22, 10, 255),
    packRgbaToAbgr(109, 25, 9, 255),
    packRgbaToAbgr(138, 28, 7, 255),
    packRgbaToAbgr(169, 33, 5, 255),
    packRgbaToAbgr(200, 40, 4, 255),
    packRgbaToAbgr(226, 49, 2, 255),
    packRgbaToAbgr(242, 66, 4, 255),
    packRgbaToAbgr(248, 94, 11, 255),
  ]),
  medium: new Uint32Array([
    packRgbaToAbgr(92, 22, 10, 255),
    packRgbaToAbgr(123, 26, 8, 255),
    packRgbaToAbgr(156, 30, 6, 255),
    packRgbaToAbgr(190, 38, 4, 255),
    packRgbaToAbgr(222, 47, 3, 255),
    packRgbaToAbgr(246, 63, 2, 255),
    packRgbaToAbgr(249, 96, 11, 255),
    packRgbaToAbgr(250, 130, 21, 255),
    packRgbaToAbgr(251, 158, 25, 255),
  ]),
  high: new Uint32Array([
    packRgbaToAbgr(150, 29, 7, 255),
    packRgbaToAbgr(184, 34, 5, 255),
    packRgbaToAbgr(214, 43, 3, 255),
    packRgbaToAbgr(248, 54, 1, 255),
    packRgbaToAbgr(249, 84, 8, 255),
    packRgbaToAbgr(250, 134, 22, 255),
    packRgbaToAbgr(251, 154, 24, 255),
    packRgbaToAbgr(251, 180, 29, 255),
    packRgbaToAbgr(249, 204, 34, 255),
  ]),
  xhigh: new Uint32Array([
    packRgbaToAbgr(72, 24, 94, 255),
    packRgbaToAbgr(114, 33, 146, 255),
    packRgbaToAbgr(154, 44, 181, 255),
    packRgbaToAbgr(184, 61, 180, 255),
    packRgbaToAbgr(208, 84, 164, 255),
    packRgbaToAbgr(230, 94, 112, 255),
    packRgbaToAbgr(248, 102, 28, 255),
    packRgbaToAbgr(251, 176, 30, 255),
    packRgbaToAbgr(249, 204, 34, 255),
  ]),
};

function clampUnit(value) {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

// Точный вычислитель cubic-bezier(x1, y1, x2, y2): синхронизирует Top-Layer холст с GPU clip-path переходом
function evaluateCubicBezier(x1, y1, x2, y2, inputProgress) {
  const targetX = clampUnit(inputProgress);
  if (targetX <= 0) return 0;
  if (targetX >= 1) return 1;

  const coeffAx = 3 * x1 - 3 * x2 + 1;
  const coeffBx = 3 * x2 - 6 * x1;
  const coeffCx = 3 * x1;

  let param = targetX;
  for (let i = 0; i < 6; i += 1) {
    const sampleX = ((coeffAx * param + coeffBx) * param + coeffCx) * param - targetX;
    const slopeX = (3 * coeffAx * param + 2 * coeffBx) * param + coeffCx;
    if (Math.abs(slopeX) < 1e-6) break;
    param = clampUnit(param - sampleX / slopeX);
  }

  const coeffAy = 3 * y1 - 3 * y2 + 1;
  const coeffBy = 3 * y2 - 6 * y1;
  const coeffCy = 3 * y1;
  return clampUnit(((coeffAy * param + coeffBy) * param + coeffCy) * param);
}

// Подготавливает спецификацию вертикального Bayer-перехода сверху вниз и инжектирует GPU clip-path keyframes
function ensureFireWaveCss() {
  if (viewTransitionState.isCssInjected && viewTransitionState.cachedCellSizePx === pixelCellPx && viewTransitionState.specMeta) {
    return;
  }

  const spec = buildFireWaveTransitionSpec(
    pixelCellPx,
    stageMount?.heightPx || window.innerHeight || 900,
    stageMount?.widthPx || window.innerWidth || 1440
  );
  viewTransitionState.cachedCellSizePx = spec.cellSize;
  viewTransitionState.specMeta = {
    cellSize: spec.cellSize,
    bandWidth: spec.bandWidth,
    solidCore: spec.solidCore,
    fireGap: spec.fireGap,
    edgePad: spec.edgePad,
    totalTravel: spec.totalTravel,
    durationMs: spec.durationMs,
    easing: spec.easing,
    easingPoints: spec.easingPoints,
    resolvePaletteKey: spec.resolvePaletteKey,
  };

  if (viewTransitionState.isCssInjected) return;
  viewTransitionState.isCssInjected = true;

  // Горизонтальный срез clip-path строго прячется внутри 100% непрозрачного ядра огненной волны
  // на Top-Layer холсте: ни шва, ни перекрытия текста чата A и чата B, ни тяжёлых PNG-масок.
  viewTransitionCssHandle.setText(
    `html[data-ag-cr-mod-pixel-ember="1"]::view-transition-old(ag-cr-pe-stage) {\n` +
    `  mix-blend-mode: normal !important;\n` +
    `  opacity: 1 !important;\n` +
    `  z-index: 2 !important;\n` +
    `  animation: ag-cr-pe-vt-old ${spec.durationMs}ms ${spec.easing} both !important;\n` +
    `}\n` +
    `html[data-ag-cr-mod-pixel-ember="1"]::view-transition-new(ag-cr-pe-stage) {\n` +
    `  mix-blend-mode: normal !important;\n` +
    `  opacity: 1 !important;\n` +
    `  z-index: 1 !important;\n` +
    `  animation: ag-cr-pe-vt-new ${spec.durationMs}ms ${spec.easing} both !important;\n` +
    `}\n` +
    `@keyframes ag-cr-pe-vt-old {\n` +
    `  from {\n` +
    `    clip-path: ${spec.oldPolygonFrom};\n` +
    `  }\n` +
    `  to {\n` +
    `    clip-path: ${spec.oldPolygonTo};\n` +
    `  }\n` +
    `}\n` +
    `@keyframes ag-cr-pe-vt-new {\n` +
    `  from {\n` +
    `    clip-path: ${spec.newPolygonFrom};\n` +
    `  }\n` +
    `  to {\n` +
    `    clip-path: ${spec.newPolygonTo};\n` +
    `  }\n` +
    `}`
  );
}

function hideFireWaveOverlay(shouldRemoveDom = false) {
  if (viewTransitionState.waveRafId) {
    cancelAnimationFrame(viewTransitionState.waveRafId);
    viewTransitionState.waveRafId = 0;
  }
  viewTransitionState.waveOldMaskAnimation = null;

  if (viewTransitionState.waveBuf32 && viewTransitionState.waveContext && viewTransitionState.waveImageData) {
    viewTransitionState.waveBuf32.fill(0);
    viewTransitionState.waveContext.putImageData(viewTransitionState.waveImageData, 0, 0);
  }

  if (viewTransitionState.waveClipElement) {
    try {
      viewTransitionState.waveClipElement.removeAttribute('data-ag-cr-pe-vt-wave');
    } catch {
      // Атрибут мог быть уже снят при завершении перехода
    }
    viewTransitionState.waveClipElement.style.display = 'none';
    if (shouldRemoveDom) {
      try {
        viewTransitionState.waveClipElement.remove();
      } catch {
        // Элемент мог быть уже удалён вместе с контейнером сцены
      }
      viewTransitionState.waveClipElement = null;
      viewTransitionState.waveCanvasElement = null;
      viewTransitionState.waveContext = null;
      viewTransitionState.waveImageData = null;
      viewTransitionState.waveBuf32 = null;
      viewTransitionState.waveCols = 0;
      viewTransitionState.waveRows = 0;
    }
  }
}

// Подготавливает Top-Layer холст вертикальной Bayer-волны точно по сетке и координатам
// живого бокового огня (.ag-cr-pe-stage-host) или самого целевого листа, если сцена огня выключена.
function prepareLiveFireWaveLayer(stageRoot, targetElement, targetTabKind) {
  const specMeta = viewTransitionState.specMeta;
  if (!stageRoot?.isConnected || !targetElement?.isConnected || !specMeta) return false;

  try {
    if (getComputedStyle(stageRoot).position === 'static') {
      stageRoot.style.position = 'relative';
    }
  } catch {
    // Игнорируем ошибку вычисления position на отсоединённом контейнере
  }

  if (!viewTransitionState.waveClipElement) {
    const clipElement = document.createElement('div');
    clipElement.className = 'ag-cr-pe-vt-wave-clip';
    clipElement.setAttribute('aria-hidden', 'true');
    clipElement.setAttribute('data-ag-cr-owned', '1');

    const canvasElement = document.createElement('canvas');
    canvasElement.className = 'ag-cr-pe-vt-wave-canvas';
    canvasElement.setAttribute('aria-hidden', 'true');
    clipElement.appendChild(canvasElement);

    viewTransitionState.waveClipElement = clipElement;
    viewTransitionState.waveCanvasElement = canvasElement;
    viewTransitionState.waveContext = canvasElement.getContext('2d', { alpha: true });
  }

  if (viewTransitionState.waveClipElement.parentElement !== stageRoot) {
    stageRoot.appendChild(viewTransitionState.waveClipElement);
  }

  const rootRect = stageRoot.getBoundingClientRect?.();
  const targetRect = targetElement.getBoundingClientRect?.();
  const activeMount = stageMount && stageMount.root === stageRoot ? stageMount : null;
  const hostRect = activeMount?.host?.isConnected ? activeMount.host.getBoundingClientRect?.() : null;
  if (!rootRect || !targetRect || targetRect.width < 80 || targetRect.height < 80) {
    return false;
  }

  const hasHostLayout = Boolean(
    activeMount &&
    hostRect &&
    activeMount.insetTop >= 0 &&
    activeMount.widthPx >= MIN_STAGE_DIMENSION_PX &&
    activeMount.heightPx >= MIN_STAGE_DIMENSION_PX
  );

  const cellSize = specMeta.cellSize;
  const clipElement = viewTransitionState.waveClipElement;
  const canvasElement = viewTransitionState.waveCanvasElement;
  let stageWidthPx = Math.round(targetRect.width);
  let stageHeightPx = Math.round(targetRect.height);

  if (hasHostLayout) {
    // Повторяем точные инсеты и скругление stageMount.host — сетка совпадает с живым огнём до 0.000 px
    clipElement.style.top = `${activeMount.insetTop}px`;
    clipElement.style.left = `${activeMount.insetLeft}px`;
    clipElement.style.right = `${activeMount.insetRight}px`;
    clipElement.style.bottom = `${activeMount.insetBottom}px`;
    clipElement.style.width = '';
    clipElement.style.height = '';
    clipElement.style.borderRadius = activeMount.clipRadius || '';
    stageWidthPx = activeMount.widthPx;
    stageHeightPx = activeMount.heightPx;
    viewTransitionState.waveTargetOffsetPxY = targetRect.top - hostRect.top;
  } else {
    let resolvedRadius = '12px';
    try {
      const targetRadius = getComputedStyle(targetElement).borderRadius;
      if (targetRadius && targetRadius !== '0px') {
        resolvedRadius = targetRadius;
      }
    } catch {
      // Используем стандартное скругление листа Antigravity
    }
    clipElement.style.top = `${Math.round(targetRect.top - rootRect.top)}px`;
    clipElement.style.left = `${Math.round(targetRect.left - rootRect.left)}px`;
    clipElement.style.right = '';
    clipElement.style.bottom = '';
    clipElement.style.width = `${stageWidthPx}px`;
    clipElement.style.height = `${stageHeightPx}px`;
    clipElement.style.borderRadius = activeMount?.clipRadius || resolvedRadius;
    viewTransitionState.waveTargetOffsetPxY = 0;
  }

  viewTransitionState.waveTargetHeightPx = targetRect.height;
  clipElement.style.display = 'block';

  const cols = Math.max(16, Math.ceil(stageWidthPx / cellSize));
  const rows = Math.max(12, Math.ceil(stageHeightPx / cellSize));

  // Целократный CSS-размер холста даёт строго квадратные пиксели 1:1 с сеткой живого бокового огня
  canvasElement.style.width = `${cols * cellSize}px`;
  canvasElement.style.height = `${rows * cellSize}px`;

  if (cols !== viewTransitionState.waveCols || rows !== viewTransitionState.waveRows || !viewTransitionState.waveBuf32) {
    viewTransitionState.waveCols = cols;
    viewTransitionState.waveRows = rows;
    canvasElement.width = cols;
    canvasElement.height = rows;
    if (viewTransitionState.waveContext) {
      viewTransitionState.waveImageData = viewTransitionState.waveContext.createImageData(cols, rows);
      viewTransitionState.waveBuf32 = new Uint32Array(viewTransitionState.waveImageData.data.buffer);
    }
  }

  if (viewTransitionState.waveBuf32 && viewTransitionState.waveContext && viewTransitionState.waveImageData) {
    viewTransitionState.waveBuf32.fill(0);
    viewTransitionState.waveContext.putImageData(viewTransitionState.waveImageData, 0, 0);
  }

  const isTargetChat = targetTabKind === 'chat';
  const targetIsRunning = Boolean(isTargetChat && activeMount && activeMount.targetIntensity > 0.25);
  const targetModelTier = (isTargetChat && activeMount && typeof activeMount.modelTier === 'number')
    ? activeMount.modelTier
    : MODEL_TIER_MEDIUM;
  viewTransitionState.wavePaletteKey = specMeta.resolvePaletteKey(
    viewTransitionState.sourceIsRunning,
    viewTransitionState.sourceModelTier,
    targetIsRunning,
    targetModelTier,
    Boolean(settings.overheatEnabled)
  );
  clipElement.setAttribute('data-ag-cr-pe-vt-wave', '1');
  return true;
}

function resolveViewTransitionLinearProgress(nowMs, durationMs) {
  if (!viewTransitionState.waveOldMaskAnimation && typeof document.getAnimations === 'function') {
    const allAnimations = document.getAnimations();
    for (let i = 0; i < allAnimations.length; i += 1) {
      if (allAnimations[i].animationName === 'ag-cr-pe-vt-old') {
        viewTransitionState.waveOldMaskAnimation = allAnimations[i];
        break;
      }
    }
  }

  const maskAnimation = viewTransitionState.waveOldMaskAnimation;
  if (maskAnimation && typeof maskAnimation.currentTime === 'number' && Number.isFinite(maskAnimation.currentTime)) {
    return clampUnit(maskAnimation.currentTime / durationMs);
  }
  return clampUnit((nowMs - viewTransitionState.waveStartedAtMs) / durationMs);
}

// Отрисовывает чистый вертикальный 4x4 Bayer-градиент огня сверху вниз (Чат A -> Огонь -> Чат B)
// строго по целой сетке квадратных пикселей живого бокового огня (0% случайного шума).
function renderLiveBurnWaveFrame(easedProgress) {
  const specMeta = viewTransitionState.specMeta;
  const buf32 = viewTransitionState.waveBuf32;
  const context2d = viewTransitionState.waveContext;
  const imageData = viewTransitionState.waveImageData;
  if (!specMeta || !buf32 || !context2d || !imageData) return;

  const cols = viewTransitionState.waveCols;
  const rows = viewTransitionState.waveRows;
  const cellSize = specMeta.cellSize;
  const targetOffsetPxY = viewTransitionState.waveTargetOffsetPxY;
  const invTargetHeight = 1 / Math.max(1, viewTransitionState.waveTargetHeightPx);

  const bandWidth = specMeta.bandWidth;
  const invBandWidth = 1 / bandWidth;
  const invWaveSpan = 1 / (bandWidth + specMeta.fireGap);

  const fireFront = -specMeta.edgePad + easedProgress * specMeta.totalTravel;
  const chatBFront = fireFront - specMeta.fireGap;
  const minVisibleY = chatBFront - bandWidth;
  const maxVisibleY = fireFront;

  const paletteU32 = VT_WAVE_PALETTES_U32[viewTransitionState.wavePaletteKey] || VT_WAVE_PALETTES_U32.idle;
  const maxPaletteIndex = paletteU32.length - 1;

  buf32.fill(0);
  if (easedProgress <= 0.0005 || easedProgress >= 0.9995) {
    context2d.putImageData(imageData, 0, 0);
    return;
  }

  for (let rowIndex = 0; rowIndex < rows; rowIndex += 1) {
    const normY = ((rowIndex + 0.5) * cellSize - targetOffsetPxY) * invTargetHeight;
    if (normY >= maxVisibleY || normY <= minVisibleY) continue;

    const fireDensity = clampUnit((fireFront - normY) * invBandWidth);
    const chatBDensity = clampUnit((chatBFront - normY) * invBandWidth);
    const colorTone = clampUnit(1 - (fireFront - normY) * invWaveSpan);
    const scaledStop = colorTone * maxPaletteIndex;
    const stopLower = scaledStop | 0;
    const stopUpper = stopLower < maxPaletteIndex ? stopLower + 1 : stopLower;
    const stopFraction = scaledStop - stopLower;

    const bayerRowOffset = (rowIndex & 3) << 2;
    const bufferRowOffset = rowIndex * cols;

    for (let colIndex = 0; colIndex < cols; colIndex += 1) {
      const bayerThreshold = VT_BAYER_4X4[bayerRowOffset | (colIndex & 3)];
      if (fireDensity <= bayerThreshold || chatBDensity > bayerThreshold) continue;

      const paletteIndex = stopFraction > bayerThreshold ? stopUpper : stopLower;
      buf32[bufferRowOffset + colIndex] = paletteU32[paletteIndex];
    }
  }

  context2d.putImageData(imageData, 0, 0);
}

// Запускает покадровый rAF-цикл огненных пикселей, синхронизированный с часами View Transition
function startLiveFireWaveAnimation(expectedSequenceId) {
  const specMeta = viewTransitionState.specMeta;
  if (!specMeta || !viewTransitionState.waveBuf32) return;

  if (viewTransitionState.waveRafId) {
    cancelAnimationFrame(viewTransitionState.waveRafId);
    viewTransitionState.waveRafId = 0;
  }

  const nowMs = performance.now();
  viewTransitionState.waveStartedAtMs = nowMs;
  viewTransitionState.waveLastFrameAtMs = nowMs;
  viewTransitionState.waveOldMaskAnimation = null;

  const [bezierX1, bezierY1, bezierX2, bezierY2] = specMeta.easingPoints;
  const runWaveFrame = (frameTimestampMs) => {
    viewTransitionState.waveRafId = 0;
    if (isDisposed || !viewTransitionState.isActive || viewTransitionState.sequenceId !== expectedSequenceId) {
      return;
    }

    viewTransitionState.waveLastFrameAtMs = frameTimestampMs;
    const linearProgress = resolveViewTransitionLinearProgress(frameTimestampMs, specMeta.durationMs);
    const easedProgress = evaluateCubicBezier(bezierX1, bezierY1, bezierX2, bezierY2, linearProgress);

    renderLiveBurnWaveFrame(easedProgress);

    if (linearProgress < 1) {
      viewTransitionState.waveRafId = requestAnimationFrame(runWaveFrame);
    }
  };

  renderLiveBurnWaveFrame(0);
  viewTransitionState.waveRafId = requestAnimationFrame(runWaveFrame);
}

function clearViewTransitionAttributes(targetElement) {
  try {
    document.documentElement.removeAttribute('data-ag-cr-pe-vt');
  } catch {
    // Атрибут мог быть уже снят
  }
  const resolvedElement = targetElement || viewTransitionState.targetElement;
  try {
    resolvedElement?.removeAttribute?.('data-ag-cr-pe-vt-target');
    resolvedElement?.removeAttribute?.('data-ag-cr-pe-vt-opaque');
    resolvedElement?.style?.removeProperty?.('--ag-cr-pe-vt-radius');
  } catch {
    // Целевой узел мог быть уже размонтирован при переключении вкладки
  }
  if (!targetElement || targetElement === viewTransitionState.targetElement) {
    viewTransitionState.targetElement = null;
  }
}

function resetViewTransitionTargets() {
  viewTransitionState.stageRoot = null;
  viewTransitionState.targetKind = 'chat';
  viewTransitionState.targetKey = '';
  viewTransitionState.targetPageId = '';
  viewTransitionState.targetTabId = '';
  viewTransitionState.targetRowElement = null;
  viewTransitionState.targetConversationId = '';
  viewTransitionState.clickTargetElement = null;
  viewTransitionState.sourceKind = 'chat';
  viewTransitionState.sourcePathname = '';
  viewTransitionState.sourceHadCustomPage = false;
  viewTransitionState.sourceSheetTextSig = '';
  viewTransitionState.keepStageVisibleDuringTransition = false;
}

function cancelChatSwitchTransition(shouldRemoveDom = false) {
  viewTransitionState.sequenceId += 1;
  if (viewTransitionState.waitTimerId) {
    clearTimeout(viewTransitionState.waitTimerId);
    viewTransitionState.waitTimerId = 0;
  }
  const previousTransition = viewTransitionState.transition;
  viewTransitionState.transition = null;
  viewTransitionState.isActive = false;
  viewTransitionState.isWaitingForTarget = false;
  resetViewTransitionTargets();

  if (previousTransition) {
    try {
      previousTransition.skipTransition?.();
    } catch {
      // Переход мог уже завершиться к моменту принудительной отмены
    }
  }
  hideFireWaveOverlay(shouldRemoveDom);
  clearViewTransitionAttributes(null);
}

// Выполняет реальный клик по целевой кнопке/строке сайдбара в обход нашего перехватчика
function dispatchLiveSwitchClick(switchTarget) {
  if (!switchTarget) return false;

  if (switchTarget.kind === 'chat') {
    let liveRow = switchTarget.rowElement?.isConnected ? switchTarget.rowElement : null;
    if (!liveRow && switchTarget.conversationId) {
      const escapedId = CSS.escape(switchTarget.conversationId);
      liveRow = document.querySelector(
        `[data-testid="conversation-row-sidebar"][data-cascade-id="${escapedId}"], ` +
        `[data-testid="conversation-row"][data-cascade-id="${escapedId}"]`
      );
    }

    const isTargetInsideRow = Boolean(
      switchTarget.clickTargetElement?.isConnected && (!liveRow || liveRow.contains(switchTarget.clickTargetElement))
    );
    const clickableElement = isTargetInsideRow
      ? switchTarget.clickTargetElement
      : (liveRow?.querySelector?.('a[href]') || liveRow);
    if (!clickableElement) return false;

    shouldBypassSwitchClick = true;
    try {
      clickableElement.click();
    } finally {
      shouldBypassSwitchClick = false;
    }
    return true;
  }

  let clickableElement = switchTarget.clickTargetElement?.isConnected ? switchTarget.clickTargetElement : null;
  if (!clickableElement && switchTarget.kind === 'custom-page' && switchTarget.pageId) {
    clickableElement = document.querySelector(
      `.ag-cr-sidebar-page-btn[data-ag-cr-sidebar-page="${CSS.escape(switchTarget.pageId)}"]`
    );
  }
  if (!clickableElement && switchTarget.kind === 'native-tab' && switchTarget.tabId) {
    const selector = switchTarget.tabId === 'automations'
      ? '[data-testid="automations-button"]'
      : '[data-testid="plugins-button"]';
    clickableElement = document.querySelector(selector);
  }
  if (!clickableElement) return false;

  shouldBypassSwitchClick = true;
  try {
    clickableElement.click();
  } finally {
    shouldBypassSwitchClick = false;
  }
  return true;
}

// Находит корневой контейнер правой рабочей области для переходов, даже если stageMount ещё не создан
function resolveTransitionStageRoot() {
  if (stageMount?.root?.isConnected) {
    return stageMount.root;
  }
  const activeView = ctx.dom.findVisibleChatRoot() || ctx.dom.findVisibleHomeRoot();
  if (activeView) {
    const persistentRoot = ctx.dom.findPersistentStageRoot(activeView);
    if (persistentRoot?.isConnected) return persistentRoot;
  }

  const auxFirstPane = document.querySelector('[data-testid="aux-pane-split"]')?.children?.[0];
  if (auxFirstPane?.isConnected) {
    const auxRect = auxFirstPane.getBoundingClientRect?.();
    if (auxRect && auxRect.width >= 200 && auxRect.height >= 200) {
      return auxFirstPane;
    }
  }

  const sidebarSplit = document.querySelector('[data-testid="sidebar-split"]');
  if (sidebarSplit?.children) {
    let widestPane = null;
    let widestWidthPx = 0;
    for (let i = 1; i < sidebarSplit.children.length; i += 1) {
      const childElement = sidebarSplit.children[i];
      const childRect = childElement?.getBoundingClientRect?.();
      if (childRect && childRect.width >= 200 && childRect.width > widestWidthPx) {
        widestWidthPx = childRect.width;
        widestPane = childElement;
      }
    }
    if (widestPane) {
      return widestPane.querySelector?.('.agy-sheet') || widestPane;
    }
  }
  return null;
}

// Находит область рабочего листа под верхней полосой заголовка (для Автоматизаций, Плагинов и Home)
function findNativeSheetContentTarget(stageRoot) {
  if (!stageRoot?.isConnected) return null;
  const rootRect = stageRoot.getBoundingClientRect?.();
  if (!rootRect || rootRect.width < 120 || rootRect.height < 120) return null;

  let currentElement = null;
  let widestChildPx = 0;
  const rootChildren = stageRoot.children || [];
  for (let i = 0; i < rootChildren.length; i += 1) {
    const childElement = rootChildren[i];
    if (!childElement || childElement.hasAttribute?.('data-ag-cr-owned')) continue;
    const childRect = childElement.getBoundingClientRect?.();
    if (childRect && childRect.width > widestChildPx && childRect.height >= rootRect.height * 0.6) {
      widestChildPx = childRect.width;
      currentElement = childElement;
    }
  }
  if (!currentElement) return null;

  // Спускаемся сквозь обёртки полной высоты, чтобы отделить titlebar (top: 0..46) от самого листа
  for (let depth = 0; depth < 6; depth += 1) {
    const children = currentElement.children || [];
    let sheetCandidate = null;
    let fullWrapperCandidate = null;
    let fullWrapperCount = 0;

    for (let i = 0; i < children.length; i += 1) {
      const childElement = children[i];
      if (!childElement || childElement.hasAttribute?.('data-ag-cr-owned')) continue;
      const childRect = childElement.getBoundingClientRect?.();
      if (!childRect || childRect.width < rootRect.width * 0.72 || childRect.height < rootRect.height * 0.62) {
        continue;
      }
      const hasTitlebar = Boolean(
        childElement.querySelector?.('[data-testid="pane-titlebar-toolbar"], [data-testid="title-menu-bar"]')
      );
      if (!hasTitlebar && childRect.top >= rootRect.top + 18) {
        sheetCandidate = childElement;
        break;
      }
      if (hasTitlebar) {
        fullWrapperCandidate = childElement;
        fullWrapperCount += 1;
      }
    }

    if (sheetCandidate) return sheetCandidate;
    if (fullWrapperCount === 1 && fullWrapperCandidate) {
      currentElement = fullWrapperCandidate;
      continue;
    }
    break;
  }

  return currentElement;
}

// Находит целевой DOM-лист для View Transition строго ВНЕ живого бокового огня и верхней панели окна
function findViewTransitionContentTarget(stageRoot, tabKind, preferredChatRoot) {
  if (!stageRoot?.isConnected) return null;

  if (tabKind === 'custom-page') {
    const customPageHost =
      stageRoot.querySelector?.('.ag-cr-sidebar-page-host') ||
      document.querySelector('.ag-cr-sidebar-page-host');
    const customBody = customPageHost?.querySelector?.('.ag-cr-sidebar-page-body') || customPageHost;
    if (customBody?.isConnected) return customBody;
  }

  if (tabKind === 'chat') {
    let chatElement = null;
    if (preferredChatRoot?.isConnected && stageRoot.contains(preferredChatRoot)) {
      chatElement = preferredChatRoot;
    } else if (stageMount?.chatRoot?.isConnected && stageRoot.contains(stageMount.chatRoot)) {
      chatElement = stageMount.chatRoot;
    } else {
      chatElement = ctx.dom.findVisibleChatRoot();
    }
    if (
      chatElement &&
      chatElement.isConnected &&
      chatElement !== stageMount?.host &&
      !chatElement.contains(stageMount?.host)
    ) {
      return chatElement;
    }
  }

  return findNativeSheetContentTarget(stageRoot);
}

function bindViewTransitionTarget(nextElement, isOpaqueTarget = false) {
  if (viewTransitionState.targetElement && viewTransitionState.targetElement !== nextElement) {
    try {
      viewTransitionState.targetElement.removeAttribute('data-ag-cr-pe-vt-target');
      viewTransitionState.targetElement.removeAttribute('data-ag-cr-pe-vt-opaque');
      viewTransitionState.targetElement.style?.removeProperty?.('--ag-cr-pe-vt-radius');
    } catch {
      // Предыдущий элемент мог уже быть размонтирован
    }
  }
  viewTransitionState.targetElement = nextElement || null;
  if (!nextElement?.isConnected) return;

  try {
    nextElement.setAttribute('data-ag-cr-pe-vt-target', '1');
    if (isOpaqueTarget) {
      nextElement.setAttribute('data-ag-cr-pe-vt-opaque', '1');
      const radiusValue = stageMount?.clipRadius || '12px';
      nextElement.style?.setProperty?.('--ag-cr-pe-vt-radius', radiusValue);
    } else {
      nextElement.removeAttribute('data-ag-cr-pe-vt-opaque');
      nextElement.style?.removeProperty?.('--ag-cr-pe-vt-radius');
    }
  } catch {
    // Целевой узел безопасно пропускается при внезапном демонтаже
  }
}

function checkMetricsStability(metricHeight, metricCount) {
  if (
    metricHeight === viewTransitionState.lastViewportHeightPx &&
    metricCount === viewTransitionState.lastViewportChildCount
  ) {
    viewTransitionState.stableFrameCount += 1;
  } else {
    viewTransitionState.lastViewportHeightPx = metricHeight;
    viewTransitionState.lastViewportChildCount = metricCount;
    viewTransitionState.stableFrameCount = 0;
  }
  return viewTransitionState.stableFrameCount >= VIEW_TRANSITION_STABLE_FRAMES_REQUIRED;
}

function isChatTargetReady(elapsedMs) {
  if (document.querySelector('.ag-cr-sidebar-page-host')) return false;

  const targetId = viewTransitionState.targetConversationId;
  const currentId = ctx.state.getActiveConversationId();
  let liveRow = viewTransitionState.targetRowElement?.isConnected ? viewTransitionState.targetRowElement : null;
  if (!liveRow && targetId) {
    liveRow = document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${CSS.escape(targetId)}"]`);
  }

  const isRowSelected = Boolean(
    liveRow && (
      liveRow.getAttribute('data-selected') === 'true' ||
      liveRow.getAttribute('aria-current') === 'page' ||
      liveRow.getAttribute('aria-selected') === 'true'
    )
  );
  if (currentId !== targetId && !isRowSelected) return false;

  const chatRoot = ctx.dom.findVisibleChatRoot();
  if (!chatRoot) return false;

  if (stageMount && (stageMount.lastPassView !== chatRoot || stageMount.lastPassConversationId !== currentId)) {
    syncAll(true);
  }

  const viewportElement = chatRoot.querySelector?.('[data-testid="autoscroll-viewport"]');
  if (viewportElement) {
    const viewportHeightPx = Math.round(viewportElement.scrollHeight || 0);
    const childCount = viewportElement.children ? viewportElement.children.length : 0;
    const hasVisibleText = (viewportElement.textContent || '').trim().length > 0;
    const hasRenderedContent = hasVisibleText || viewportHeightPx > (viewportElement.clientHeight || 0) + 8 || childCount > 1;
    if (hasRenderedContent) {
      if (checkMetricsStability(viewportHeightPx, childCount)) {
        syncAll(true);
        return true;
      }
      return false;
    }
  }

  const hasComposerReady = Boolean(chatRoot.querySelector?.('[data-testid="agent-input-box"], .surface-composer-card'));
  if (elapsedMs >= VIEW_TRANSITION_FALLBACK_READY_MS && hasComposerReady) {
    syncAll(true);
    return true;
  }
  return false;
}

function isCustomPageTargetReady(elapsedMs) {
  const pageHost = document.querySelector('.ag-cr-sidebar-page-host');
  if (!pageHost?.isConnected) return false;
  if (viewTransitionState.targetPageId && pageHost.getAttribute('data-ag-cr-page') !== viewTransitionState.targetPageId) {
    return false;
  }

  const mountElement = pageHost.querySelector('.ag-cr-sidebar-page-mount') || pageHost;
  const textLength = (mountElement.textContent || '').trim().length;
  const scrollHeightPx = Math.round(mountElement.scrollHeight || 0);
  const childCount = mountElement.childElementCount || 0;
  if (textLength === 0 && childCount === 0) return false;

  if (checkMetricsStability(scrollHeightPx, textLength)) {
    return true;
  }
  return elapsedMs >= VIEW_TRANSITION_TAB_FALLBACK_READY_MS;
}

function isNativeTabTargetReady(elapsedMs) {
  if (document.querySelector('.ag-cr-sidebar-page-host')) return false;
  if (ctx.dom.findVisibleChatRoot() || ctx.dom.findVisibleHomeRoot()) return false;

  const stageRoot = viewTransitionState.stageRoot?.isConnected
    ? viewTransitionState.stageRoot
    : resolveTransitionStageRoot();
  const sheetElement = findNativeSheetContentTarget(stageRoot);
  if (!sheetElement?.isConnected) return false;

  const textSnippet = (sheetElement.textContent || '').trim().slice(0, 120);
  const routeChanged = (location.pathname || '') !== viewTransitionState.sourcePathname;
  const contentChanged = Boolean(textSnippet) && textSnippet !== viewTransitionState.sourceSheetTextSig;
  const leftOverlayOrChat = viewTransitionState.sourceHadCustomPage || viewTransitionState.sourceKind === 'chat' || viewTransitionState.sourceKind === 'home';
  if (!routeChanged && !contentChanged && !leftOverlayOrChat && elapsedMs < VIEW_TRANSITION_TAB_FALLBACK_READY_MS) {
    return false;
  }

  const scrollHeightPx = Math.round(sheetElement.scrollHeight || 0);
  const textLength = (sheetElement.textContent || '').trim().length;
  if (textLength > 0 && checkMetricsStability(scrollHeightPx, textLength)) {
    return true;
  }
  return elapsedMs >= VIEW_TRANSITION_TAB_FALLBACK_READY_MS && textLength > 0;
}

// Ждёт стабилизации DOM новой вкладки внутри updateCallback View Transition.
// ВАЖНО: используем setTimeout (а не rAF), так как Chromium приостанавливает rAF во время ожидания updateCallback.
function waitForTargetTabReady(expectedSequenceId) {
  return new Promise((resolve) => {
    const pollTargetReadiness = () => {
      viewTransitionState.waitTimerId = 0;
      if (isDisposed || viewTransitionState.sequenceId !== expectedSequenceId) {
        resolve();
        return;
      }

      const elapsedMs = performance.now() - viewTransitionState.waitStartedAtMs;
      if (elapsedMs >= VIEW_TRANSITION_WAIT_TIMEOUT_MS) {
        resolve();
        return;
      }
      if (elapsedMs < VIEW_TRANSITION_MIN_WAIT_MS) {
        viewTransitionState.waitTimerId = setTimeout(pollTargetReadiness, VIEW_TRANSITION_POLL_INTERVAL_MS);
        return;
      }

      let isReady = false;
      if (viewTransitionState.targetKind === 'chat') {
        isReady = isChatTargetReady(elapsedMs);
      } else if (viewTransitionState.targetKind === 'custom-page') {
        isReady = isCustomPageTargetReady(elapsedMs);
      } else {
        isReady = isNativeTabTargetReady(elapsedMs);
      }

      if (isReady) {
        resolve();
        return;
      }
      viewTransitionState.waitTimerId = setTimeout(pollTargetReadiness, VIEW_TRANSITION_POLL_INTERVAL_MS);
    };

    viewTransitionState.waitTimerId = setTimeout(pollTargetReadiness, VIEW_TRANSITION_POLL_INTERVAL_MS);
  });
}

function assignPendingTransitionTarget(switchTarget) {
  viewTransitionState.targetKind = switchTarget.kind;
  viewTransitionState.targetKey = switchTarget.key;
  viewTransitionState.targetPageId = switchTarget.pageId || '';
  viewTransitionState.targetTabId = switchTarget.tabId || '';
  viewTransitionState.targetRowElement = switchTarget.rowElement || null;
  viewTransitionState.targetConversationId = switchTarget.conversationId || '';
  viewTransitionState.clickTargetElement = switchTarget.clickTargetElement || switchTarget.element || null;
  viewTransitionState.waitStartedAtMs = performance.now();
  viewTransitionState.stableFrameCount = 0;
  viewTransitionState.lastViewportHeightPx = -1;
  viewTransitionState.lastViewportChildCount = -1;
}

// Запускает прямой View Transition при переключении вкладки: держит старую вкладку,
// пока новая не стабилизируется, затем проводит 4x4 Bayer-волну сверху вниз
function beginTabSwitchTransition(switchTarget, currentTab) {
  const stageRoot = resolveTransitionStageRoot();
  const initialTarget = findViewTransitionContentTarget(stageRoot, currentTab.kind, stageMount?.chatRoot);
  if (!stageRoot || !initialTarget || typeof document.startViewTransition !== 'function') {
    dispatchLiveSwitchClick(switchTarget);
    return;
  }

  // Если пользователь кликнул вкладку C, пока вкладка A ещё ждёт загрузки вкладки B — перенаправляем в том же переходе
  if (viewTransitionState.isActive && viewTransitionState.isWaitingForTarget) {
    assignPendingTransitionTarget(switchTarget);
    dispatchLiveSwitchClick(switchTarget);
    return;
  }

  if (viewTransitionState.isActive) {
    cancelChatSwitchTransition();
  }

  ensureFireWaveCss();
  // Убеждаемся, что слой волны скрыт до захвата снимка исходной вкладки
  hideFireWaveOverlay(false);

  const sequenceId = ++viewTransitionState.sequenceId;
  const isSourceLiveFireView = currentTab.kind === 'chat' || currentTab.kind === 'home';
  const isSourceOpaque = !isSourceLiveFireView;

  viewTransitionState.isActive = true;
  viewTransitionState.isWaitingForTarget = true;
  viewTransitionState.stageRoot = stageRoot;
  viewTransitionState.sourceKind = currentTab.kind;
  viewTransitionState.sourcePathname = location.pathname || '';
  viewTransitionState.sourceHadCustomPage = currentTab.kind === 'custom-page';
  viewTransitionState.sourceSheetTextSig = (initialTarget.textContent || '').trim().slice(0, 120);
  viewTransitionState.keepStageVisibleDuringTransition = isSourceLiveFireView && switchTarget.kind !== 'chat';
  viewTransitionState.sourceIsRunning = Boolean(currentTab.kind === 'chat' && stageMount && stageMount.targetIntensity > 0.25);
  viewTransitionState.sourceModelTier = (currentTab.kind === 'chat' && stageMount) ? stageMount.modelTier : MODEL_TIER_MEDIUM;
  assignPendingTransitionTarget(switchTarget);

  document.documentElement.setAttribute('data-ag-cr-pe-vt', '1');
  bindViewTransitionTarget(initialTarget, isSourceOpaque);

  try {
    const viewTransition = document.startViewTransition(async () => {
      if (isDisposed || viewTransitionState.sequenceId !== sequenceId) return;
      const didDispatch = dispatchLiveSwitchClick(switchTarget);
      if (!didDispatch) return;

      await waitForTargetTabReady(sequenceId);
      viewTransitionState.isWaitingForTarget = false;

      if (!isDisposed && viewTransitionState.sequenceId === sequenceId) {
        const nextStageRoot = resolveTransitionStageRoot() || stageRoot;
        viewTransitionState.stageRoot = nextStageRoot;

        // Досинхронизируем сцену при входе в чат, чтобы боковой огонь и палитра перегрева были готовы до старта волны
        if (viewTransitionState.targetKind === 'chat') {
          syncAll(true);
        }
        const nextChatRoot = viewTransitionState.targetKind === 'chat' ? ctx.dom.findVisibleChatRoot() : null;
        if (stageMount && nextChatRoot) {
          syncViewTransparency(stageMount, nextChatRoot);
        }

        const nextTarget = findViewTransitionContentTarget(nextStageRoot, viewTransitionState.targetKind, nextChatRoot);
        const isNextOpaque = viewTransitionState.targetKind !== 'chat';
        if (nextTarget) {
          bindViewTransitionTarget(nextTarget, isNextOpaque);
        }

        // Показываем и помечаем Top-Layer холст волны до завершения updateCallback,
        // чтобы Chromium поместил его в ::view-transition-new(ag-cr-pe-wave) ПОВЕРХ обеих вкладок
        prepareLiveFireWaveLayer(nextStageRoot, nextTarget || initialTarget, viewTransitionState.targetKind);
        const settleDelayMs = (viewTransitionState.targetKind === 'chat' && !isSourceLiveFireView)
          ? VIEW_TRANSITION_POLL_INTERVAL_MS * 2
          : VIEW_TRANSITION_POLL_INTERVAL_MS;
        await new Promise((resolve) => setTimeout(resolve, settleDelayMs));
      }
    });

    viewTransitionState.transition = viewTransition;
    if (viewTransition.ready && typeof viewTransition.ready.then === 'function') {
      viewTransition.ready
        .then(() => {
          if (isDisposed || viewTransitionState.sequenceId !== sequenceId) return;
          startLiveFireWaveAnimation(sequenceId);
        })
        .catch(() => {
          // Если Chromium прервал View Transition, волну не показываем — сработает finishCleanup
        });
    }

    const finishCleanup = () => {
      if (viewTransitionState.sequenceId !== sequenceId) return;
      const completedTargetKind = viewTransitionState.targetKind;
      viewTransitionState.isActive = false;
      viewTransitionState.isWaitingForTarget = false;
      viewTransitionState.transition = null;
      resetViewTransitionTargets();
      hideFireWaveOverlay(false);
      clearViewTransitionAttributes(null);
      if (completedTargetKind === 'native-tab' && stageMount) {
        // Сразу снимаем прозрачность листа и гасим фоновый огонь чата после входа на Плагины/Автоматизации
        if (stageMount.lastPassView !== null) {
          stageMount.lastPassView = null;
          syncViewTransparency(stageMount, null);
        }
        pushStageState(stageMount, stageMount.mode, 0.0, false, stageMount.modelTier);
        stageMount.lastSeenActiveAtMs = 0;
      }
      if (!isDisposed) syncAll(true);
    };
    viewTransition.finished.then(finishCleanup, finishCleanup);
  } catch {
    // При отказе startViewTransition выполняем обычный мгновенный переход без задержки
    cancelChatSwitchTransition();
    dispatchLiveSwitchClick(switchTarget);
  }
}

function isNativeNavButtonActive(buttonElement) {
  if (!buttonElement?.isConnected) return false;
  if (
    buttonElement.getAttribute('aria-current') === 'page' ||
    buttonElement.getAttribute('data-selected') === 'true' ||
    buttonElement.getAttribute('data-active') === 'true' ||
    buttonElement.classList?.contains?.('active')
  ) {
    return true;
  }
  try {
    return parseCssAlpha(getComputedStyle(buttonElement).backgroundColor) >= 0.08;
  } catch {
    // Отсоединённый узел не может быть активной вкладкой
    return false;
  }
}

// Определяет текущую открытую вкладку в правой рабочей области
function resolveCurrentTabIdentity() {
  const customPageHost = document.querySelector('.ag-cr-sidebar-page-host');
  if (customPageHost?.isConnected) {
    const pageId = customPageHost.getAttribute('data-ag-cr-page') || '';
    return { kind: 'custom-page', key: `custom:${pageId}`, pageId };
  }

  if (ctx.dom.findVisibleChatRoot()) {
    const conversationId = ctx.state.getActiveConversationId() || '';
    return { kind: 'chat', key: `chat:${conversationId}`, conversationId };
  }

  const homeRoot = ctx.dom.findVisibleHomeRoot();
  if (homeRoot) {
    return { kind: 'home', key: 'home' };
  }

  const pathname = String(location.pathname || '').toLowerCase();
  const pluginsButton = document.querySelector('[data-testid="plugins-button"]');
  const automationsButton = document.querySelector('[data-testid="automations-button"]');
  if (/^\/(?:customizations|plugins)\b/.test(pathname) || isNativeNavButtonActive(pluginsButton)) {
    return { kind: 'native-tab', key: 'native:plugins', tabId: 'plugins' };
  }
  if (/^\/automations\b/.test(pathname) || isNativeNavButtonActive(automationsButton)) {
    return { kind: 'native-tab', key: 'native:automations', tabId: 'automations' };
  }
  return { kind: 'native-tab', key: `native:${pathname || 'unknown'}`, tabId: '' };
}

function findSwitchableSidebarRow(targetElement) {
  if (!targetElement || targetElement.nodeType !== 1) return null;
  const rowElement = targetElement.closest?.('[data-testid="conversation-row-sidebar"], [data-testid="conversation-row"]');
  if (!rowElement || !rowElement.isConnected) return null;

  // Не перехватываем клики по вспомогательным кнопкам внутри строки (удаление, меню «…»)
  const nestedControl = targetElement.closest?.('button, [role="menuitem"], input, textarea, [aria-haspopup="menu"]');
  if (nestedControl && nestedControl !== rowElement && rowElement.contains(nestedControl)) {
    const rowRect = rowElement.getBoundingClientRect?.();
    const controlRect = nestedControl.getBoundingClientRect?.();
    if (!rowRect || !controlRect || controlRect.width < rowRect.width * 0.65) {
      return null;
    }
  }

  const conversationId = rowElement.getAttribute('data-cascade-id') || '';
  if (!conversationId) return null;

  return {
    kind: 'chat',
    key: `chat:${conversationId}`,
    rowElement,
    element: rowElement,
    conversationId,
    clickTargetElement: targetElement.closest?.('a[href]') || rowElement.querySelector?.('a[href]') || rowElement,
  };
}

// Распознаёт клики по переключаемым вкладкам сайдбара (чаты, Автоматизации, Плагины и кастомные страницы модов),
// строго исключая «Новый разговор» и «Настройки»
function findSwitchableSidebarTarget(targetElement) {
  if (!targetElement || targetElement.nodeType !== 1) return null;

  // Исключаем «Настройки», нижний док и «Новый разговор» (в том числе создание чата в проекте)
  if (
    targetElement.closest?.(
      '[data-testid="new-conversation-button"], [data-testid="settings-button"], .ag-cr-sidebar-footer-host'
    )
  ) {
    return null;
  }

  const customPageButton = targetElement.closest?.('.ag-cr-sidebar-page-btn[data-ag-cr-sidebar-page]');
  if (customPageButton?.isConnected) {
    const pageId = customPageButton.getAttribute('data-ag-cr-sidebar-page') || '';
    if (!pageId) return null;
    return {
      kind: 'custom-page',
      key: `custom:${pageId}`,
      pageId,
      element: customPageButton,
      clickTargetElement: customPageButton,
    };
  }

  const chatRowTarget = findSwitchableSidebarRow(targetElement);
  if (chatRowTarget) {
    return chatRowTarget;
  }

  const sidebarElement = ctx.dom.findSidebar?.() || document.querySelector('[data-testid="sidebar-split"] > :first-child');
  if (!sidebarElement || !sidebarElement.contains(targetElement)) {
    return null;
  }

  const navButton = targetElement.closest?.('button, a, [role="button"]');
  if (!navButton?.isConnected || !sidebarElement.contains(navButton)) {
    return null;
  }

  const testId = navButton.getAttribute('data-testid') || '';
  const href = navButton.getAttribute('href') || '';
  const labelText = String(navButton.textContent || navButton.getAttribute('aria-label') || '').trim();

  if (
    href === '/' ||
    href.startsWith('/?') ||
    SIDEBAR_NEW_CONVO_LABEL_RE.test(labelText) ||
    SIDEBAR_SETTINGS_LABEL_RE.test(labelText)
  ) {
    return null;
  }

  if (testId === 'automations-button' || SIDEBAR_AUTOMATIONS_LABEL_RE.test(labelText)) {
    return {
      kind: 'native-tab',
      key: 'native:automations',
      tabId: 'automations',
      element: navButton,
      clickTargetElement: navButton,
    };
  }

  if (testId === 'plugins-button' || href === '/customizations' || SIDEBAR_PLUGINS_LABEL_RE.test(labelText)) {
    return {
      kind: 'native-tab',
      key: 'native:plugins',
      tabId: 'plugins',
      element: navButton,
      clickTargetElement: navButton,
    };
  }

  return null;
}

// ── 7.2. Левый сайдбар: слой эффектов, окклюзия sticky-заголовков и строки ─

function isSidebarHeaderOccluder(hitElement, rowElement, sidebarRoot) {
  if (!hitElement || !sidebarRoot || !rowElement) return false;
  if (hitElement === rowElement || rowElement.contains(hitElement) || hitElement.contains(rowElement)) {
    return false;
  }
  if (!sidebarRoot.contains(hitElement)) return false;
  if (hitElement.closest?.('[role="tooltip"], [role="menu"], [role="dialog"], [data-radix-popper-content-wrapper]')) {
    return false;
  }
  if (hitElement.closest?.('[data-testid="conversation-row-sidebar"], [data-testid="conversation-row"]')) {
    return false;
  }
  return true;
}

function measureSidebarOccluderRect(hitElement, rowElement, sidebarRoot) {
  let currentElement = hitElement;
  let bestRect = currentElement?.getBoundingClientRect?.() || null;
  let stepCount = 0;

  while (currentElement && currentElement !== sidebarRoot && stepCount < 6) {
    stepCount += 1;
    const parentElement = currentElement.parentElement;
    const shouldStopWalk = (
      !parentElement ||
      parentElement === sidebarRoot ||
      parentElement.contains(rowElement) ||
      Boolean(parentElement.querySelector?.('[data-testid="conversation-row-sidebar"], [data-testid="conversation-row"]'))
    );
    if (shouldStopWalk) break;

    const parentRect = parentElement.getBoundingClientRect?.();
    if (!parentRect || parentRect.height > 84) break;
    bestRect = parentRect;
    currentElement = parentElement;
  }
  return bestRect;
}

// Проверяет через elementFromPoint, не ушла ли строка сайдбара под липкий заголовок Projects или футер
function probeRowSidebarOcclusion(rowElement, rowRect, sidebarRoot, sidebarRect, fxLayerRect) {
  const defaultTop = fxLayerRect?.top ?? 0;
  const defaultBottom = fxLayerRect?.bottom ?? (window.innerHeight || 1080);
  if (!rowElement || !rowRect || !sidebarRoot || !sidebarRect || !fxLayerRect || typeof document.elementFromPoint !== 'function') {
    return { isOccluded: false, topBound: defaultTop, bottomBound: defaultBottom };
  }

  let topBound = fxLayerRect.top;
  let bottomBound = fxLayerRect.bottom;

  // Запускаем hit-test только у верхнего/нижнего краёв прокрутки, чтобы не тратить CPU в центре списка
  if (rowRect.top >= fxLayerRect.top + 88 && rowRect.bottom <= fxLayerRect.bottom - 48) {
    return { isOccluded: false, topBound, bottomBound };
  }

  const probeX = Math.round(Math.max(sidebarRect.left + 8, Math.min(sidebarRect.right - 8, rowRect.left + Math.min(rowRect.width * 0.5, 84))));
  const probeTopY = Math.round(Math.max(sidebarRect.top + 2, Math.min(sidebarRect.bottom - 2, rowRect.top + 3)));
  const probeBottomY = Math.round(Math.max(sidebarRect.top + 2, Math.min(sidebarRect.bottom - 2, rowRect.bottom - 3)));

  let hitTopElement = null;
  let hitBottomElement = null;
  try {
    hitTopElement = document.elementFromPoint(probeX, probeTopY);
  } catch {
    // Координаты вне окна в момент сворачивания безопасно игнорируются
  }
  try {
    hitBottomElement = probeBottomY === probeTopY ? hitTopElement : document.elementFromPoint(probeX, probeBottomY);
  } catch {
    // Аналогично для нижней точки пробы
  }

  const isTopOccluded = isSidebarHeaderOccluder(hitTopElement, rowElement, sidebarRoot);
  const isBottomOccluded = isSidebarHeaderOccluder(hitBottomElement, rowElement, sidebarRoot);
  if (isTopOccluded && isBottomOccluded) {
    return { isOccluded: true, topBound, bottomBound };
  }

  if (isTopOccluded) {
    const occluderRect = measureSidebarOccluderRect(hitTopElement, rowElement, sidebarRoot);
    if (occluderRect && occluderRect.bottom > topBound) {
      topBound = occluderRect.bottom;
    }
  }
  if (isBottomOccluded) {
    const occluderRect = measureSidebarOccluderRect(hitBottomElement, rowElement, sidebarRoot);
    if (occluderRect && occluderRect.top < bottomBound) {
      bottomBound = occluderRect.top;
    }
  }

  if (rowRect.bottom <= topBound + 1 || rowRect.top >= bottomBound - 1) {
    return { isOccluded: true, topBound, bottomBound };
  }
  return { isOccluded: false, topBound, bottomBound };
}

// Ищет прилипшие position:sticky заголовки внутри прокручиваемого списка сайдбара и опускает clipTop ниже них
function collectStickySidebarClipTop(scrollElement, sidebarRoot, layerElement, sidebarRect, initialClipTop) {
  let clipTop = initialClipTop;
  let hasFoundSticky = false;
  const stickyHost = scrollElement || sidebarRoot;

  try {
    const candidateElements = new Set();
    const stickyQueryNodes = stickyHost.querySelectorAll?.('[class*="sticky"], [style*="sticky"]');
    if (stickyQueryNodes) {
      for (let i = 0; i < stickyQueryNodes.length && i < 32; i += 1) {
        candidateElements.add(stickyQueryNodes[i]);
      }
    }
    if (scrollElement) {
      const directChildren = scrollElement.children;
      for (let i = 0; i < directChildren.length && i < 16; i += 1) {
        candidateElements.add(directChildren[i]);
        const grandChildren = directChildren[i]?.children;
        if (grandChildren) {
          for (let j = 0; j < grandChildren.length && j < 8; j += 1) {
            candidateElements.add(grandChildren[j]);
          }
        }
      }
    }

    const minHeaderWidthPx = sidebarRect.width * 0.45;
    const stuckRects = [];
    for (const candidateElement of candidateElements) {
      if (!candidateElement || !candidateElement.isConnected || candidateElement === layerElement) continue;
      const testId = candidateElement.getAttribute?.('data-testid');
      if (testId === 'conversation-row-sidebar' || testId === 'conversation-row') continue;
      if (candidateElement.querySelector?.('[data-testid="conversation-row-sidebar"], [data-testid="conversation-row"]')) {
        continue;
      }
      if (getComputedStyle(candidateElement).position !== 'sticky') continue;

      const candidateRect = candidateElement.getBoundingClientRect?.();
      if (!candidateRect || candidateRect.height < 14 || candidateRect.height > 76 || candidateRect.width < minHeaderWidthPx) {
        continue;
      }
      if (candidateRect.top <= clipTop + 20 && candidateRect.bottom > clipTop) {
        stuckRects.push(candidateRect);
      }
    }

    stuckRects.sort((firstRect, secondRect) => firstRect.top - secondRect.top);
    for (let rectIndex = 0; rectIndex < stuckRects.length; rectIndex += 1) {
      const stuckRect = stuckRects[rectIndex];
      if (stuckRect.top <= clipTop + 20 && stuckRect.bottom > clipTop) {
        clipTop = Math.max(clipTop, stuckRect.bottom);
        hasFoundSticky = true;
      }
    }
  } catch {
    // При перестройке DOM сайдбара используем уже найденную верхнюю границу скролла
  }

  return { clipTop, hasFoundSticky };
}

function updateSidebarFxBounds(sampleRowElement) {
  const fxState = sidebarRuntime.fxLayerState;
  if (!fxState?.rootElement?.isConnected || !fxState.layerElement?.isConnected) return;
  const sidebarRect = fxState.rootElement.getBoundingClientRect?.();
  if (!sidebarRect || sidebarRect.width < 60 || sidebarRect.height < 60) return;

  const referenceRow = sampleRowElement?.isConnected ? sampleRowElement : (rowMounts.keys().next().value || null);
  let clipTop = sidebarRect.top;
  let clipBottom = sidebarRect.bottom;
  let hasBounds = false;
  let scrollContainer = null;

  let currentElement = (
    referenceRow?.parentElement ||
    fxState.rootElement.querySelector?.('[data-testid="conversation-list-sidebar"]')?.parentElement ||
    null
  );
  while (currentElement && currentElement !== fxState.rootElement) {
    try {
      const overflowY = getComputedStyle(currentElement).overflowY;
      const isClippingOverflow = (
        overflowY === 'auto' ||
        overflowY === 'scroll' ||
        overflowY === 'overlay' ||
        overflowY === 'hidden' ||
        overflowY === 'clip'
      );
      if (isClippingOverflow) {
        const ancestorRect = currentElement.getBoundingClientRect?.();
        if (ancestorRect && ancestorRect.height > 60) {
          clipTop = Math.max(clipTop, ancestorRect.top);
          clipBottom = Math.min(clipBottom, ancestorRect.bottom);
          hasBounds = true;
          if (!scrollContainer && (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay')) {
            scrollContainer = currentElement;
          }
        }
      }
    } catch {
      // Отсоединённый предок пропускается
    }
    currentElement = currentElement.parentElement;
  }

  const stickyResult = collectStickySidebarClipTop(
    scrollContainer,
    fxState.rootElement,
    fxState.layerElement,
    sidebarRect,
    clipTop
  );
  clipTop = stickyResult.clipTop;
  if (stickyResult.hasFoundSticky) hasBounds = true;

  const topInsetPx = hasBounds ? Math.max(0, Math.round(clipTop - sidebarRect.top)) : 0;
  let bottomInsetPx = hasBounds ? Math.max(0, Math.round(sidebarRect.bottom - clipBottom)) : 0;

  // Оставляем место под футер Creative (например Quota Dock), чтобы огонь не залезал поверх виджетов
  const footerHost = fxState.rootElement.querySelector?.('.ag-cr-sidebar-footer-host');
  if (footerHost?.isConnected) {
    const footerRect = footerHost.getBoundingClientRect?.();
    if (footerRect && footerRect.height > 8) {
      bottomInsetPx = Math.max(bottomInsetPx, Math.max(0, Math.round(sidebarRect.bottom - footerRect.top)));
    }
  }

  if (topInsetPx !== fxState.lastTopPx) {
    fxState.lastTopPx = topInsetPx;
    fxState.layerElement.style.top = `${topInsetPx}px`;
  }
  if (bottomInsetPx !== fxState.lastBottomPx) {
    fxState.lastBottomPx = bottomInsetPx;
    fxState.layerElement.style.bottom = `${bottomInsetPx}px`;
  }
}

// Пересчитывает позиции всех canvas-огней строк за один проход (сначала все чтения layout, затем записи)
function positionAllRowOverlays() {
  const fxState = sidebarRuntime.fxLayerState;
  if (!fxState?.layerElement?.isConnected || rowMounts.size === 0) return;

  updateSidebarFxBounds(null);
  const fxLayerRect = fxState.layerElement.getBoundingClientRect?.();
  const sidebarRect = fxState.rootElement?.getBoundingClientRect?.();
  if (!fxLayerRect || fxLayerRect.height < 20 || !sidebarRect) return;

  const pendingUpdates = [];
  for (const rowMount of rowMounts.values()) {
    if (!rowMount.isInOverlay || !rowMount.rowElement.isConnected || !rowMount.canvas.isConnected) {
      continue;
    }

    const rowRect = rowMount.rowElement.getBoundingClientRect?.();
    const isOutsideViewport = (
      !rowRect ||
      rowRect.width < MIN_ROW_WIDTH_PX ||
      rowRect.height < MIN_ROW_HEIGHT_PX ||
      rowRect.bottom <= fxLayerRect.top + 1 ||
      rowRect.top >= fxLayerRect.bottom - 1
    );
    if (isOutsideViewport) {
      if (!rowMount.isHiddenOut) {
        pendingUpdates.push({ rowMount, shouldHide: true, posX: 0, posY: 0, clipPath: '' });
      }
      continue;
    }

    const occlusion = probeRowSidebarOcclusion(rowMount.rowElement, rowRect, fxState.rootElement, sidebarRect, fxLayerRect);
    if (occlusion.isOccluded) {
      if (!rowMount.isHiddenOut) {
        pendingUpdates.push({ rowMount, shouldHide: true, posX: 0, posY: 0, clipPath: '' });
      }
      continue;
    }

    const posX = Math.round(rowRect.left - fxLayerRect.left - ROW_LEFT_OFFSET_PX);
    const posY = Math.round(rowRect.top - fxLayerRect.top - ROW_TOP_OFFSET_PX);
    const canvasTopPx = rowRect.top - ROW_TOP_OFFSET_PX;
    const canvasHeightPx = (Math.max(16, Math.round(rowMount.heightPx / ROW_CELL_PX) + ROW_TOP_PAD_CELLS + 1)) * ROW_CELL_PX;
    const clipTopPx = occlusion.topBound > fxLayerRect.top + 0.5
      ? Math.max(0, Math.round(occlusion.topBound - canvasTopPx))
      : 0;
    const clipBottomPx = occlusion.bottomBound < fxLayerRect.bottom - 0.5
      ? Math.max(0, Math.round((canvasTopPx + canvasHeightPx) - occlusion.bottomBound))
      : 0;
    const nextClipPath = (clipTopPx > 0 || clipBottomPx > 0)
      ? `inset(${clipTopPx}px 0px ${clipBottomPx}px 0px)`
      : '';

    const hasTransformChanged = (
      rowMount.isHiddenOut ||
      posX !== rowMount.lastX ||
      posY !== rowMount.lastY ||
      nextClipPath !== (rowMount.lastClip || '')
    );
    if (hasTransformChanged) {
      pendingUpdates.push({ rowMount, shouldHide: false, posX, posY, clipPath: nextClipPath });
    }
  }

  for (let updateIndex = 0; updateIndex < pendingUpdates.length; updateIndex += 1) {
    const update = pendingUpdates[updateIndex];
    const { rowMount } = update;
    if (update.shouldHide) {
      rowMount.isHiddenOut = true;
      rowMount.canvas.style.visibility = 'hidden';
      continue;
    }
    if (rowMount.isHiddenOut) {
      rowMount.isHiddenOut = false;
      rowMount.canvas.style.visibility = '';
    }
    rowMount.lastX = update.posX;
    rowMount.lastY = update.posY;
    rowMount.canvas.style.transform = `translate3d(${update.posX}px, ${update.posY}px, 0)`;
    if (update.clipPath !== (rowMount.lastClip || '')) {
      rowMount.lastClip = update.clipPath;
      rowMount.canvas.style.clipPath = update.clipPath;
    }
  }
}

function scheduleOverlayReposition() {
  if (sidebarRuntime.overlayRepositionRafId) return;
  sidebarRuntime.overlayRepositionRafId = requestAnimationFrame(() => {
    sidebarRuntime.overlayRepositionRafId = 0;
    positionAllRowOverlays();
  });
}

function handleSidebarScroll() {
  sidebarRuntime.lastScrollAtMs = performance.now();
  if (rowMounts.size > 0) {
    scheduleOverlayReposition();
  }
  if (sidebarRuntime.scrollEndSyncTimerId) {
    clearTimeout(sidebarRuntime.scrollEndSyncTimerId);
  }
  sidebarRuntime.scrollEndSyncTimerId = setTimeout(() => {
    sidebarRuntime.scrollEndSyncTimerId = 0;
    if (!isDisposed) syncAll(true);
  }, SIDEBAR_SCROLL_END_DELAY_MS);
}

function ensureSidebarScrollGuard() {
  const sidebarElement = ctx.dom.findSidebar();
  if (sidebarRuntime.scrollGuardElement === sidebarElement) {
    return sidebarElement;
  }
  if (sidebarRuntime.scrollGuardElement) {
    try {
      sidebarRuntime.scrollGuardElement.removeEventListener('scroll', handleSidebarScroll, { capture: true });
    } catch {
      // Старый сайдбар мог быть уже удалён при перезагрузке оболочки
    }
    sidebarRuntime.scrollGuardElement = null;
  }
  if (sidebarElement) {
    sidebarElement.addEventListener('scroll', handleSidebarScroll, { capture: true, passive: true });
    sidebarRuntime.scrollGuardElement = sidebarElement;
  }
  return sidebarElement;
}

function ensureSidebarFxLayer(rowElement) {
  const sidebarElement = ensureSidebarScrollGuard();
  if (!sidebarElement || !sidebarElement.contains(rowElement)) return null;

  const existingFx = sidebarRuntime.fxLayerState;
  if (existingFx && existingFx.rootElement === sidebarElement && existingFx.layerElement.isConnected) {
    return existingFx.layerElement;
  }

  destroySidebarFxLayer();

  const layerElement = document.createElement('div');
  layerElement.className = 'ag-cr-pe-sidebar-fx';
  layerElement.setAttribute('aria-hidden', 'true');
  layerElement.setAttribute('data-ag-cr-owned', '1');
  sidebarElement.setAttribute('data-ag-cr-pe-sb-fx-root', '1');
  sidebarElement.appendChild(layerElement);

  let resizeObserver = null;
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => {
      updateSidebarFxBounds(null);
      scheduleOverlayReposition();
    });
    resizeObserver.observe(sidebarElement);
  }

  sidebarRuntime.fxLayerState = {
    rootElement: sidebarElement,
    layerElement,
    resizeObserver,
    lastTopPx: -1,
    lastBottomPx: -1,
  };
  updateSidebarFxBounds(rowElement);
  return layerElement;
}

function destroySidebarFxLayer() {
  if (!sidebarRuntime.fxLayerState) return;
  const fxState = sidebarRuntime.fxLayerState;
  sidebarRuntime.fxLayerState = null;

  try {
    fxState.resizeObserver?.disconnect();
    fxState.layerElement?.remove();
    fxState.rootElement?.removeAttribute?.('data-ag-cr-pe-sb-fx-root');
  } catch {
    // Очистка слоя сайдбара при размонтировании безопасно игнорируется
  }
}

function ensureRowResizeObserver() {
  if (sidebarRuntime.sharedRowResizeObserver || typeof ResizeObserver !== 'function') {
    return sidebarRuntime.sharedRowResizeObserver;
  }
  sidebarRuntime.sharedRowResizeObserver = new ResizeObserver((entries) => {
    for (let entryIndex = 0; entryIndex < entries.length; entryIndex += 1) {
      const entry = entries[entryIndex];
      const currentRow = entry.target;
      const rowMount = rowMounts.get(currentRow);
      if (!rowMount || !currentRow.isConnected) continue;

      const rowWidthPx = Math.round(currentRow.offsetWidth || entry.contentRect?.width || 0);
      const rowHeightPx = Math.round(currentRow.offsetHeight || entry.contentRect?.height || 0);
      const isValidResize = (
        rowWidthPx >= MIN_ROW_WIDTH_PX &&
        rowHeightPx >= MIN_ROW_HEIGHT_PX &&
        (rowWidthPx !== rowMount.widthPx || rowHeightPx !== rowMount.heightPx)
      );
      if (!isValidResize) continue;

      rowMount.widthPx = rowWidthPx;
      rowMount.heightPx = rowHeightPx;
      rowMount.canvas.style.width = `${Math.max(18, Math.round(rowWidthPx / ROW_CELL_PX) + 4) * ROW_CELL_PX}px`;
      rowMount.canvas.style.height = `${Math.max(16, Math.round(rowHeightPx / ROW_CELL_PX) + ROW_TOP_PAD_CELLS + 1) * ROW_CELL_PX}px`;

      if (!rowMount.isTransferred || !postWorkerMessage({ type: 'row-update', id: rowMount.id, widthPx: rowWidthPx, heightPx: rowHeightPx })) {
        if (workerRuntime.localEngine) {
          workerRuntime.localEngine.updateRow(rowMount.id, { widthPx: rowWidthPx, heightPx: rowHeightPx });
        }
      }
    }
    scheduleOverlayReposition();
  });
  return sidebarRuntime.sharedRowResizeObserver;
}

function updateExistingRowMount(existingMount, kind, overheatTier) {
  if (existingMount.fadeoutTimerId) {
    clearTimeout(existingMount.fadeoutTimerId);
    existingMount.fadeoutTimerId = 0;
  }
  if (existingMount.kind === kind && existingMount.overheatTier === overheatTier) {
    return existingMount;
  }
  existingMount.kind = kind;
  existingMount.overheatTier = overheatTier;
  const updatePayload = {
    id: existingMount.id,
    kind,
    overheatTier,
    reduced: ctx.state.isMotionReduced(),
  };
  if (!existingMount.isTransferred || !postWorkerMessage({ type: 'row-update', ...updatePayload })) {
    if (workerRuntime.localEngine) {
      workerRuntime.localEngine.updateRow(existingMount.id, updatePayload);
      ensureLocalLoop();
    }
  }
  return existingMount;
}

function createRowFireCanvas(rowWidthPx, rowHeightPx, isInOverlay, fxLayerElement, rowRect) {
  const canvasElement = document.createElement('canvas');
  canvasElement.className = 'ag-cr-pe-row-fire';
  canvasElement.setAttribute('aria-hidden', 'true');
  canvasElement.setAttribute('data-ag-cr-owned', '1');
  const cols = Math.max(18, Math.round(rowWidthPx / ROW_CELL_PX) + 4);
  const rows = Math.max(16, Math.round(rowHeightPx / ROW_CELL_PX) + ROW_TOP_PAD_CELLS + 1);
  canvasElement.style.width = `${cols * ROW_CELL_PX}px`;
  canvasElement.style.height = `${rows * ROW_CELL_PX}px`;

  let initialX = NaN;
  let initialY = NaN;
  if (isInOverlay && fxLayerElement && rowRect) {
    const fxLayerRect = fxLayerElement.getBoundingClientRect?.();
    if (fxLayerRect) {
      initialX = Math.round(rowRect.left - fxLayerRect.left - ROW_LEFT_OFFSET_PX);
      initialY = Math.round(rowRect.top - fxLayerRect.top - ROW_TOP_OFFSET_PX);
      canvasElement.style.transform = `translate3d(${initialX}px, ${initialY}px, 0)`;
    }
  }
  return { canvasElement, initialX, initialY };
}

function ensureRowMount(rowElement, kind, overheatTier = -1) {
  const fxLayerElement = ensureSidebarFxLayer(rowElement);
  const desiredParent = fxLayerElement || rowElement;
  const isInOverlay = Boolean(fxLayerElement);

  const existingMount = rowMounts.get(rowElement);
  if (existingMount && existingMount.canvas.isConnected && existingMount.canvas.parentElement === desiredParent) {
    return updateExistingRowMount(existingMount, kind, overheatTier);
  }
  if (existingMount) {
    destroyRowMount(rowElement);
  }

  const rowRect = rowElement.getBoundingClientRect?.();
  const rowWidthPx = Math.round(rowElement.offsetWidth || rowRect?.width || 0);
  const rowHeightPx = Math.round(rowElement.offsetHeight || rowRect?.height || 0);
  if (rowWidthPx < MIN_ROW_WIDTH_PX || rowHeightPx < MIN_ROW_HEIGHT_PX) {
    return null;
  }

  const { canvasElement, initialX, initialY } = createRowFireCanvas(
    rowWidthPx,
    rowHeightPx,
    isInOverlay,
    fxLayerElement,
    rowRect
  );
  desiredParent.appendChild(canvasElement);

  const rowId = nextRowMountId++;
  const rowMount = {
    id: rowId,
    rowElement,
    canvas: canvasElement,
    kind,
    overheatTier,
    widthPx: rowWidthPx,
    heightPx: rowHeightPx,
    isTransferred: false,
    isInOverlay,
    fadeoutTimerId: 0,
    lastX: initialX,
    lastY: initialY,
    lastClip: '',
    isHiddenOut: false,
  };
  rowMounts.set(rowElement, rowMount);
  rowMountsById.set(rowId, rowMount);

  const sharedObserver = ensureRowResizeObserver();
  try {
    sharedObserver?.observe(rowElement);
  } catch {
    // ResizeObserver не критичен, если строка исчезнет на следующем кадре
  }

  const initPayload = {
    widthPx: rowWidthPx,
    heightPx: rowHeightPx,
    kind,
    overheatTier,
    reduced: ctx.state.isMotionReduced(),
  };

  if (workerRuntime.status === 'ready' && workerRuntime.worker) {
    try {
      canvasElement.style.visibility = 'hidden';
      const offscreenCanvas = canvasElement.transferControlToOffscreen();
      rowMount.isTransferred = true;
      workerRuntime.worker.postMessage({ type: 'row-init', id: rowId, canvas: offscreenCanvas, ...initPayload }, [offscreenCanvas]);
      return rowMount;
    } catch {
      // Откатываемся на локальный движок при ошибке OffscreenCanvas
      canvasElement.style.visibility = '';
      rowMount.isTransferred = false;
    }
  }

  ensureLocalEngine().addRow(rowId, canvasElement, {
    ...initPayload,
    onContextLost: () => handleCanvasContextLost(false),
    onContextRestored: () => handleCanvasContextRestored(false),
  });
  ensureLocalLoop();
  return rowMount;
}

function destroyRowMount(rowElement) {
  const rowMount = rowMounts.get(rowElement);
  if (!rowMount) return;
  if (rowMount.fadeoutTimerId) {
    clearTimeout(rowMount.fadeoutTimerId);
    rowMount.fadeoutTimerId = 0;
  }
  try {
    sidebarRuntime.sharedRowResizeObserver?.unobserve(rowElement);
    rowMount.canvas?.remove();
  } catch {
    // Элемент строки мог уже быть удалён при перерисовке сайдбара
  }

  rowMounts.delete(rowElement);
  rowMountsById.delete(rowMount.id);

  if (!rowMount.isTransferred || !postWorkerMessage({ type: 'row-destroy', id: rowMount.id })) {
    if (workerRuntime.localEngine) {
      workerRuntime.localEngine.removeRow(rowMount.id);
    }
  }
}

// Плавно дожигает и убирает огонь строки сайдбара (или удаляет сразу, если строка скрыта/вне экрана)
function startRowFadeout(rowElement) {
  const rowMount = rowMounts.get(rowElement);
  if (!rowMount) return;

  const rowRect = rowElement.isConnected ? rowElement.getBoundingClientRect?.() : null;
  const fxBounds = sidebarRuntime.fxLayerState?.layerElement?.isConnected
    ? sidebarRuntime.fxLayerState.layerElement.getBoundingClientRect?.()
    : null;
  const minVisibleY = fxBounds && fxBounds.height > 20 ? fxBounds.top : -20;
  const maxVisibleY = fxBounds && fxBounds.height > 20 ? fxBounds.bottom : ((window.innerHeight || 1080) + 20);
  const isInViewport = Boolean(
    rowRect &&
    rowRect.width >= MIN_ROW_WIDTH_PX &&
    rowRect.height >= MIN_ROW_HEIGHT_PX &&
    !rowMount.isHiddenOut &&
    rowRect.bottom > minVisibleY + 1 &&
    rowRect.top < maxVisibleY - 1
  );

  if (!rowElement.isConnected || !isInViewport || rowMount.kind === 'waiting' || ctx.state.isMotionReduced()) {
    destroyRowMount(rowElement);
    return;
  }
  if (rowMount.kind === 'fadeout') return;

  rowMount.kind = 'fadeout';
  if (!rowMount.isTransferred || !postWorkerMessage({ type: 'row-update', id: rowMount.id, kind: 'fadeout', reduced: false })) {
    if (workerRuntime.localEngine) {
      workerRuntime.localEngine.updateRow(rowMount.id, { kind: 'fadeout', reduced: false });
      ensureLocalLoop();
    }
  }

  rowMount.fadeoutTimerId = setTimeout(() => {
    rowMount.fadeoutTimerId = 0;
    if (rowMounts.get(rowElement) === rowMount && rowMount.kind === 'fadeout') {
      destroyRowMount(rowElement);
      if (rowMounts.size === 0) {
        destroySidebarFxLayer();
      }
    }
  }, ROW_FADEOUT_DURATION_MS);
}

function clearSidebarStates() {
  for (const rowElement of Array.from(rowMounts.keys())) {
    destroyRowMount(rowElement);
  }
  destroySidebarFxLayer();

  for (const rowElement of Array.from(taggedSidebarRows)) {
    try {
      rowElement.removeAttribute('data-ag-cr-pe-state');
      rowElement.removeAttribute('data-ag-cr-pe-overheat');
    } catch {
      // Отсоединённая строка сайдбара безопасно пропускается
    }
    taggedSidebarRows.delete(rowElement);
  }
}

function getSummaryForConversationId(summaryMaps, conversationId) {
  if (!summaryMaps || !conversationId) return null;
  let entry = null;
  if (summaryMaps.primary && Object.hasOwn(summaryMaps.primary, conversationId)) {
    entry = summaryMaps.primary[conversationId];
  } else if (summaryMaps.fallback && Object.hasOwn(summaryMaps.fallback, conversationId)) {
    entry = summaryMaps.fallback[conversationId];
  }
  if (entry?.summary && typeof entry.summary === 'object') {
    return entry.summary;
  }
  return entry;
}

function isCurrentChatRunning(chatRoot, composerElement) {
  if (!chatRoot?.isConnected) return false;
  const activeConversationId = ctx.state.getActiveConversationId();
  if (activeConversationId) {
    const summary = getSummaryForConversationId(ctx.state.getTrajectorySummaries(), activeConversationId);
    if (summary && ctx.state.isSummaryRunning(summary)) {
      return true;
    }
  }

  const buttonScope = composerElement?.isConnected ? (composerElement.parentElement || composerElement) : chatRoot;
  const stopButton = buttonScope.querySelector?.('button[data-testid="input-cancel-button"], button[data-testid="stop-button"]');
  if (stopButton && stopButton.offsetParent !== null) {
    return true;
  }

  const shimmerElement = chatRoot.querySelector?.('.animate-shimmer-text');
  return Boolean(shimmerElement && shimmerElement.offsetParent !== null);
}

function resolveSidebarRowVisualState(rowElement, summaryMaps, activeConversationId, isActiveChatRunning) {
  const conversationId = rowElement.getAttribute('data-cascade-id') || '';
  const isSelected = (
    rowElement.getAttribute('data-selected') === 'true' ||
    rowElement.getAttribute('aria-current') === 'page' ||
    rowElement.getAttribute('aria-selected') === 'true' ||
    (Boolean(conversationId) && Boolean(activeConversationId) && conversationId === activeConversationId)
  );
  const summary = getSummaryForConversationId(summaryMaps, conversationId);
  const isRunning = (
    Boolean(rowElement.querySelector('svg.animate-spin, [class*="animate-spin"]')) ||
    Boolean(summary && ctx.state.isSummaryRunning(summary)) ||
    (isSelected && isActiveChatRunning)
  );
  const isWaiting = !isRunning && Boolean(summary && ctx.state.isSummaryWaiting(summary));

  if (conversationId && isRunning) {
    seenRunningIds.add(conversationId);
    recentlyDoneIds.delete(conversationId);
  } else if (conversationId && seenRunningIds.has(conversationId) && !isRunning) {
    seenRunningIds.delete(conversationId);
    if (!isSelected) recentlyDoneIds.add(conversationId);
  }
  if (conversationId && isSelected && recentlyDoneIds.has(conversationId)) {
    recentlyDoneIds.delete(conversationId);
  }

  const hasUnreadDot = Boolean(
    rowElement.querySelector('.rounded-full[class*="bg-primary"], .rounded-full[class*="bg-orange"], .rounded-full[class*="bg-blue"]')
  );
  const hasUnread = !isRunning && !isWaiting && !isSelected && (
    (Boolean(conversationId) && recentlyDoneIds.has(conversationId)) || hasUnreadDot
  );

  let nextState = '';
  if (isRunning) nextState = 'running';
  else if (isWaiting) nextState = 'waiting';
  else if (hasUnread) nextState = 'done';

  return { conversationId, isSelected, summary, nextState };
}

function applySidebarRowAttributes(rowElement, nextState, rowOverheatTier) {
  if (rowElement.getAttribute('data-ag-cr-pe-state') !== nextState) {
    rowElement.setAttribute('data-ag-cr-pe-state', nextState);
  }
  if (rowOverheatTier >= MODEL_TIER_EXTRA_HIGH) {
    if (rowElement.getAttribute('data-ag-cr-pe-overheat') !== 'xhigh') {
      rowElement.setAttribute('data-ag-cr-pe-overheat', 'xhigh');
    }
  } else if (rowElement.hasAttribute('data-ag-cr-pe-overheat')) {
    rowElement.removeAttribute('data-ag-cr-pe-overheat');
  }
  taggedSidebarRows.add(rowElement);
}

function isSidebarRowVisibleForAnimation(rowElement, clipMinY, clipMaxY, fxBounds, sidebarRect) {
  const rowRect = rowElement.getBoundingClientRect?.();
  const isWithinBounds = Boolean(
    rowRect &&
    rowRect.width >= MIN_ROW_WIDTH_PX &&
    rowRect.height >= MIN_ROW_HEIGHT_PX &&
    rowRect.bottom > clipMinY + 1 &&
    rowRect.top < clipMaxY - 1
  );
  if (!isWithinBounds) return false;
  if (!fxBounds || !sidebarRect) return true;

  const occlusion = probeRowSidebarOcclusion(
    rowElement,
    rowRect,
    sidebarRuntime.fxLayerState.rootElement,
    sidebarRect,
    fxBounds
  );
  return !occlusion.isOccluded;
}

function syncSidebarStates(isActiveChatRunning, activeModelTier, reduxState, modelLookup) {
  if (!settings.sidebarFireEnabled) {
    clearSidebarStates();
    return;
  }

  const rowElements = document.querySelectorAll('[data-testid="conversation-row-sidebar"], [data-testid="conversation-row"]');
  const summaryMaps = ctx.state.getTrajectorySummaries();
  const activeConversationId = ctx.state.getActiveConversationId();
  const effectiveReduxState = reduxState !== undefined ? reduxState : ctx.state.getReduxState?.();
  const resolvedLookup = modelLookup || buildReduxModelLookup(effectiveReduxState);
  const windowHeightPx = window.innerHeight || 1080;

  if (sidebarRuntime.fxLayerState?.layerElement?.isConnected) {
    updateSidebarFxBounds(rowElements[0] || null);
  }

  const fxBounds = sidebarRuntime.fxLayerState?.layerElement?.isConnected
    ? sidebarRuntime.fxLayerState.layerElement.getBoundingClientRect?.()
    : null;
  const sidebarRect = sidebarRuntime.fxLayerState?.rootElement?.isConnected
    ? sidebarRuntime.fxLayerState.rootElement.getBoundingClientRect?.()
    : null;
  const clipMinY = fxBounds && fxBounds.height > 20 ? fxBounds.top : -20;
  const clipMaxY = fxBounds && fxBounds.height > 20 ? fxBounds.bottom : (windowHeightPx + 20);

  const activeRows = new Set();
  const animatedRows = new Set();

  for (let rowIndex = 0; rowIndex < rowElements.length; rowIndex += 1) {
    const rowElement = rowElements[rowIndex];
    if (!rowElement?.isConnected) continue;

    const { conversationId, isSelected, summary, nextState } = resolveSidebarRowVisualState(
      rowElement,
      summaryMaps,
      activeConversationId,
      isActiveChatRunning
    );

    if (conversationId && nextState !== 'running' && (conversationId !== activeConversationId || !isActiveChatRunning)) {
      runningTierByConversationId.delete(conversationId);
      seenIdleConversationIds.add(conversationId);
    }

    if (!nextState) {
      if (rowElement.hasAttribute('data-ag-cr-pe-state') || rowElement.hasAttribute('data-ag-cr-pe-overheat')) {
        rowElement.removeAttribute('data-ag-cr-pe-state');
        rowElement.removeAttribute('data-ag-cr-pe-overheat');
        taggedSidebarRows.delete(rowElement);
      }
      continue;
    }

    activeRows.add(rowElement);
    const rowOverheatTier = (nextState === 'running' && settings.overheatEnabled)
      ? resolveRowModelTier(effectiveReduxState, resolvedLookup, conversationId, summary, isSelected, activeModelTier)
      : -1;
    applySidebarRowAttributes(rowElement, nextState, rowOverheatTier);

    // Анимируем все видимые активные строки без искусственного лимита — скрытые за скроллом отсекаются выше
    if (isSidebarRowVisibleForAnimation(rowElement, clipMinY, clipMaxY, fxBounds, sidebarRect)) {
      animatedRows.add(rowElement);
      ensureRowMount(rowElement, nextState, rowOverheatTier);
    }
  }

  for (const staleRow of Array.from(taggedSidebarRows)) {
    if (!staleRow.isConnected || !activeRows.has(staleRow)) {
      try {
        staleRow.removeAttribute('data-ag-cr-pe-state');
        staleRow.removeAttribute('data-ag-cr-pe-overheat');
      } catch {
        // Удалённая строка сайдбара не требует дальнейшей очистки
      }
      taggedSidebarRows.delete(staleRow);
    }
  }

  for (const mountedRow of Array.from(rowMounts.keys())) {
    if (!mountedRow.isConnected) {
      destroyRowMount(mountedRow);
    } else if (!animatedRows.has(mountedRow)) {
      startRowFadeout(mountedRow);
    }
  }

  if (rowMounts.size > 0) {
    scheduleOverlayReposition();
  } else {
    destroySidebarFxLayer();
  }
}

// ── 7.3. Подложка под точками навигации по репликам (Turn Rail) ───────────

function clearTurnRails() {
  for (const railElement of Array.from(taggedTurnRails)) {
    try {
      railElement.removeAttribute('data-ag-cr-pe-rail');
      railElement.removeAttribute('data-ag-cr-pe-rail-notf');
      for (let i = 0; i < TURN_RAIL_CSS_VARS.length; i += 1) {
        railElement.style.removeProperty(TURN_RAIL_CSS_VARS[i]);
      }
      delete railElement._agCrPeDotCount;
    } catch {
      // Старая панель точек могла уже исчезнуть при смене чата
    }
    taggedTurnRails.delete(railElement);
  }
}

function evaluateTurnRailCandidate(candidateElement, viewRect) {
  const railRect = candidateElement.getBoundingClientRect?.();
  const isLeftNarrowStrip = Boolean(
    railRect &&
    railRect.width >= 4 &&
    railRect.width <= 52 &&
    railRect.height >= 16 &&
    railRect.left >= viewRect.left - 4 &&
    railRect.left <= viewRect.left + 64
  );
  if (!isLeftNarrowStrip) return null;

  let itemElements = candidateElement.querySelectorAll('button, [role="button"], a');
  if (itemElements.length < 2) {
    itemElements = candidateElement.querySelectorAll('.rounded-full');
  }
  if (itemElements.length < 2) return null;

  let dotCount = 0;
  let minLeft = Infinity;
  let maxRight = -Infinity;
  let minTop = Infinity;
  let maxBottom = -Infinity;

  for (let itemIndex = 0; itemIndex < itemElements.length; itemIndex += 1) {
    const itemElement = itemElements[itemIndex];
    if ((itemElement.textContent || '').trim().length > 0) {
      return null;
    }
    const itemRect = itemElement.getBoundingClientRect?.();
    if (!itemRect || itemRect.width < 2 || itemRect.height < 2 || itemRect.width > 30 || itemRect.height > 30) {
      continue;
    }

    let dotRect = itemRect;
    const innerDot = itemElement.querySelector?.('.rounded-full, span, div');
    if (innerDot) {
      const innerRect = innerDot.getBoundingClientRect?.();
      if (innerRect && innerRect.width >= 3 && innerRect.width <= 14 && innerRect.height >= 3 && innerRect.height <= 14) {
        dotRect = innerRect;
      }
    }

    dotCount += 1;
    if (dotRect.left < minLeft) minLeft = dotRect.left;
    if (dotRect.right > maxRight) maxRight = dotRect.right;
    if (dotRect.top < minTop) minTop = dotRect.top;
    if (dotRect.bottom > maxBottom) maxBottom = dotRect.bottom;
  }

  if (dotCount < 2 || (maxRight - minLeft) > 20 || (maxBottom - minTop) < 8) {
    return null;
  }

  return {
    railElement: candidateElement,
    railRect,
    minLeft,
    maxRight,
    minTop,
    maxBottom,
    dotCount,
    firstItemElement: itemElements[0],
    areaScore: railRect.width * railRect.height,
  };
}

function findBestTurnRail(chatRoot, viewRect) {
  const candidates = [];
  const collectCandidates = (parentNode, depth) => {
    if (!parentNode || depth > 5 || !parentNode.children) return;
    for (const childElement of parentNode.children) {
      if (!childElement || childElement.nodeType !== 1) continue;
      const testId = childElement.getAttribute?.('data-testid') || '';
      const isExcluded = (
        testId === 'autoscroll-viewport' ||
        testId === 'agent-input-box' ||
        childElement.classList?.contains?.('ag-cr-pe-stage-host') ||
        childElement.classList?.contains?.('surface-composer-card')
      );
      if (isExcluded) continue;
      candidates.push(childElement);
      collectCandidates(childElement, depth + 1);
    }
  };
  collectCandidates(chatRoot, 0);

  let bestRail = null;
  for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex += 1) {
    const evaluated = evaluateTurnRailCandidate(candidates[candidateIndex], viewRect);
    if (evaluated && (!bestRail || evaluated.areaScore < bestRail.areaScore)) {
      bestRail = evaluated;
    }
  }
  return bestRail;
}

// Находит вертикальную колонку точек навигации по репликам слева и подкладывает под неё тёмную капсулу
function syncChatTurnRail(chatRoot) {
  if (!chatRoot?.isConnected) {
    clearTurnRails();
    return;
  }
  const viewRect = chatRoot.getBoundingClientRect?.();
  if (!viewRect || viewRect.width < 200 || viewRect.height < 160) return;

  const bestRail = findBestTurnRail(chatRoot, viewRect);
  const nextRails = new Set();

  if (bestRail) {
    const { railElement, railRect, minLeft, maxRight, minTop, maxBottom, dotCount, firstItemElement } = bestRail;
    nextRails.add(railElement);

    const isAlreadyTagged = railElement.getAttribute('data-ag-cr-pe-rail') === '1';
    let isHovered = false;
    try {
      isHovered = Boolean(railElement.matches?.(':hover'));
    } catch {
      // Проверка :hover может быть недоступна на отсоединённом узле
    }

    if (!isAlreadyTagged) {
      railElement.setAttribute('data-ag-cr-pe-rail', '1');
    }

    if (!isAlreadyTagged || !isHovered || railElement._agCrPeDotCount !== dotCount) {
      const pillWidthPx = Math.max(14, Math.round((maxRight - minLeft) + 10));
      const pillHeightPx = Math.max(20, Math.round((maxBottom - minTop) + 12));
      railElement.style.setProperty('--ag-cr-pe-rail-left', `${Math.round(((minLeft + maxRight) * 0.5) - pillWidthPx * 0.5 - railRect.left)}px`);
      railElement.style.setProperty('--ag-cr-pe-rail-top', `${Math.round(minTop - 6 - railRect.top)}px`);
      railElement.style.setProperty('--ag-cr-pe-rail-w', `${pillWidthPx}px`);
      railElement.style.setProperty('--ag-cr-pe-rail-h', `${pillHeightPx}px`);
      railElement._agCrPeDotCount = dotCount;

      if (!isHovered) {
        try {
          const computedStyle = getComputedStyle(railElement);
          if (computedStyle.transform === 'none') {
            railElement.setAttribute('data-ag-cr-pe-rail-notf', '1');
          }
          const rowGapPx = parseFloat(computedStyle.rowGap);
          if (Number.isFinite(rowGapPx) && rowGapPx >= 0 && rowGapPx <= 16) {
            railElement.style.setProperty('--ag-cr-pe-rail-gap', `${rowGapPx}px`);
          }
          if (computedStyle.padding) {
            railElement.style.setProperty('--ag-cr-pe-rail-pad', computedStyle.padding);
          }
          if (firstItemElement) {
            const dotHeightPx = parseFloat(getComputedStyle(firstItemElement).height);
            if (Number.isFinite(dotHeightPx) && dotHeightPx >= 4 && dotHeightPx <= 24) {
              railElement.style.setProperty('--ag-cr-pe-dot-h', `${dotHeightPx}px`);
            }
          }
        } catch {
          // Стили могут временно отсутствовать в момент переключения диалога
        }
      }
    }
    taggedTurnRails.add(railElement);
  }

  for (const staleRail of Array.from(taggedTurnRails)) {
    if (!staleRail.isConnected || !nextRails.has(staleRail)) {
      try {
        staleRail.removeAttribute('data-ag-cr-pe-rail');
        staleRail.removeAttribute('data-ag-cr-pe-rail-notf');
      } catch {
        // Отсоединённая колонка точек безопасно пропускается
      }
      taggedTurnRails.delete(staleRail);
    }
  }
}

// ============================================================================
// 8. Главный цикл синхронизации, обработчики событий и жизненный цикл
// ============================================================================

function maybeSyncTurnRail(chatRoot, nowPerfMs, isForced) {
  if (!chatRoot) {
    clearTurnRails();
    turnRailState.lastRootElement = null;
    turnRailState.lastSyncAtMs = 0;
    return;
  }
  const isSyncDue = (
    isForced ||
    chatRoot !== turnRailState.lastRootElement ||
    (nowPerfMs - turnRailState.lastSyncAtMs) >= TURN_RAIL_SYNC_INTERVAL_MS
  );
  if (isSyncDue) {
    turnRailState.lastRootElement = chatRoot;
    turnRailState.lastSyncAtMs = nowPerfMs;
    syncChatTurnRail(chatRoot);
  }
}

function syncMountedStage(activeView, chatRoot, activeConversationId, activeModelTier, isActiveChatRunning, isStageCoveredByPage, nowMs, nowPerfMs, isForced) {
  const nextMode = chatRoot ? 'chat' : 'home';
  const stageRoot = ctx.dom.findPersistentStageRoot(activeView);

  if (stageMount && !stageMount.host.isConnected && !stageRoot) {
    destroyStageMount();
  } else if (stageMount && stageRoot && stageMount.root !== stageRoot) {
    reparentStageMount(stageMount, stageRoot);
  } else if (stageMount && stageRoot && !stageMount.host.isConnected) {
    stageRoot.setAttribute('data-ag-cr-pe-root', '1');
    stageRoot.insertBefore(stageMount.host, stageRoot.firstChild);
    stageMount.lastPassView = null;
    measureStageBounds(stageMount);
  }

  if (!stageRoot) return;

  const targetIntensity = (chatRoot && isActiveChatRunning) ? 1.0 : 0.0;
  // При уходе из чата/Home на кастомную страницу держим огонь живым до конца 680 мс волны,
  // чтобы пламя не пропадало под старым чатом раньше, чем его накроет волна
  const keepLiveForTransition = Boolean(
    viewTransitionState.isActive && viewTransitionState.keepStageVisibleDuringTransition
  );
  const isStageVisible = !isStageCoveredByPage || keepLiveForTransition;

  if (!stageMount) {
    stageMount = createStageMount(stageRoot, nextMode, activeView, chatRoot, targetIntensity, activeModelTier);
    if (!isStageVisible) {
      pushStageState(stageMount, nextMode, targetIntensity, false, activeModelTier);
    }
  } else {
    const hasViewChanged = stageMount.activeView !== activeView || stageMount.chatRoot !== chatRoot;
    stageMount.activeView = activeView;
    stageMount.chatRoot = chatRoot;
    stageMount.lastSeenActiveAtMs = nowMs;
    pushStageState(stageMount, nextMode, targetIntensity, isStageVisible, activeModelTier);

    if (isStageVisible) {
      if (hasViewChanged || !stageMount.clipRadius) {
        if (hasViewChanged) {
          stageMount.scrollTargetElement = null;
          stageMount.lastScrollTopPx = null;
          stageMount.lastOcclusionScanAtMs = 0;
        }
        measureStageBounds(stageMount);
      } else if (nextMode === 'chat') {
        syncStageReadingGeometry(stageMount, Boolean(isForced));
      }
    }
  }

  if (stageMount.lastPassView !== activeView || stageMount.lastPassConversationId !== activeConversationId) {
    stageMount.lastPassView = activeView;
    stageMount.lastPassConversationId = activeConversationId;
    syncViewTransparency(stageMount, activeView);
  }
  if (isStageVisible) {
    maybeSyncTurnRail(chatRoot, nowPerfMs, isForced);
  }
}

// Единая точка синхронизации фоновой сцены, перегрева, Turn Rail и левого сайдбара
function syncAll(isForced) {
  if (isDisposed || document.hidden) return;
  if (!isForced && sidebarRuntime.lastScrollAtMs > 0 && performance.now() - sidebarRuntime.lastScrollAtMs < SIDEBAR_SCROLL_GUARD_MS) {
    return;
  }

  ensureWorkerProbed();
  ensureSidebarScrollGuard();

  const isStageCoveredByPage = Boolean(document.querySelector('.ag-cr-sidebar-page-host'));
  const chatRoot = ctx.dom.findVisibleChatRoot();
  const rawHomeRoot = chatRoot ? null : ctx.dom.findVisibleHomeRoot();
  const isRealHome = Boolean(
    rawHomeRoot && (rawHomeRoot.classList?.contains?.('agy-home') || rawHomeRoot.querySelector?.('[data-testid="home-greeting"]'))
  );
  // Защищаем от ложной вспышки Home во время короткого переключения между двумя чатами
  const homeRoot = (rawHomeRoot && (isRealHome || stageMount?.mode !== 'chat')) ? rawHomeRoot : null;
  const activeView = chatRoot || homeRoot;

  const activeConversationId = ctx.state.getActiveConversationId();
  const reduxState = ctx.state.getReduxState?.() || null;
  const summaryMaps = ctx.state.getTrajectorySummaries();
  const modelLookup = buildReduxModelLookup(reduxState);
  const nowMs = Date.now();
  const nowPerfMs = performance.now();

  let isActiveChatRunning = false;
  if (chatRoot) {
    const isCachedComposer = stageMount?.composer?.isConnected && chatRoot.contains(stageMount.composer);
    const composerElement = isCachedComposer
      ? stageMount.composer
      : chatRoot.querySelector?.('[data-testid="agent-input-box"], .surface-composer-card');
    isActiveChatRunning = isCurrentChatRunning(chatRoot, composerElement);
  }

  const selectedModelTier = readActiveModelTier(activeView, reduxState, modelLookup, activeConversationId);
  const activeSummary = activeConversationId ? getSummaryForConversationId(summaryMaps, activeConversationId) : null;
  const serverRunningLabel = isActiveChatRunning
    ? resolveServerRunningModelLabel(reduxState, modelLookup, activeConversationId, activeSummary)
    : '';
  const serverRunningTier = serverRunningLabel ? classifyModelTier(serverRunningLabel) : -1;
  const activeModelTier = chatRoot
    ? reconcileConversationRunningTier({
        conversationId: activeConversationId,
        isRunning: isActiveChatRunning,
        selectedTier: selectedModelTier,
        serverRunningTier,
        nowMs,
      })
    : selectedModelTier;

  pruneFinishedRunningTiers(summaryMaps, activeConversationId, isActiveChatRunning);

  const isStageWanted = Boolean((chatRoot && settings.chatFireEnabled) || homeRoot);
  const isChatFireDisabled = Boolean(chatRoot && !settings.chatFireEnabled);

  if (activeView && isStageWanted) {
    syncMountedStage(
      activeView,
      chatRoot,
      activeConversationId,
      activeModelTier,
      isActiveChatRunning,
      isStageCoveredByPage,
      nowMs,
      nowPerfMs,
      isForced
    );
  } else if (stageMount) {
    clearTurnRails();
    turnRailState.lastRootElement = null;
    turnRailState.lastSyncAtMs = 0;

    // Не сносим сцену мгновенно во время перехода между чатами, чтобы боковой огонь не мигал;
    // но на нативных нечатовых вкладках (Плагины/Автоматизации) после окончания волны скрываем сразу
    const isOnNativeNonChatTab = (
      /^\/(?:customizations|plugins|automations)\b/i.test(String(location.pathname || '')) ||
      isNativeNavButtonActive(document.querySelector('[data-testid="plugins-button"]')) ||
      isNativeNavButtonActive(document.querySelector('[data-testid="automations-button"]'))
    );
    const isGraceExpired = !viewTransitionState.isActive && (
      isOnNativeNonChatTab ||
      (nowMs - stageMount.lastSeenActiveAtMs > CHAT_SWITCH_GRACE_MS)
    );
    if (isChatFireDisabled || isGraceExpired) {
      if (!stageMount.root.isConnected || !stageMount.host.isConnected || isChatFireDisabled) {
        destroyStageMount();
      } else {
        if (stageMount.lastPassView !== null) {
          stageMount.lastPassView = null;
          syncViewTransparency(stageMount, null);
        }
        pushStageState(stageMount, stageMount.mode, 0.0, false, activeModelTier);
      }
    }
  } else if (chatRoot) {
    if (!isStageCoveredByPage) {
      maybeSyncTurnRail(chatRoot, nowPerfMs, isForced);
    }
  } else {
    clearTurnRails();
    turnRailState.lastRootElement = null;
    turnRailState.lastSyncAtMs = 0;
  }

  syncSidebarStates(isActiveChatRunning, activeModelTier, reduxState, modelLookup);
}

ctx.settings.onChange((nextSettings) => {
  const previousCellPx = pixelCellPx;
  settings = { ...nextSettings };
  pixelCellPx = Number(settings.pixelSize) || DEFAULT_PIXEL_SIZE_PX;
  const normalizedFps = normalizeFpsLimit(settings.fpsLimit);
  frameIntervalMs = fpsToFrameIntervalMs(normalizedFps);
  backgroundMode = normalizeBackgroundMode(settings.backgroundMode);

  postWorkerMessage({
    type: 'prefs',
    ...settings,
    fpsLimit: normalizedFps,
    backgroundMode,
  });
  if (workerRuntime.localEngine) {
    workerRuntime.localEngine.applyPrefs(settings);
  }
  if (stageMount) {
    measureStageBounds(stageMount, pixelCellPx !== previousCellPx);
  }
  if (settings.chatTransitionEnabled === false) {
    cancelChatSwitchTransition(true);
  } else if (pixelCellPx !== previousCellPx || !viewTransitionState.isCssInjected) {
    ensureFireWaveCss();
  }
  syncAll(true);
});

function setWindowFocusedState(nextFocused) {
  if (isWindowFocused === nextFocused) return;
  isWindowFocused = nextFocused;
  postWorkerMessage({ type: 'focus', focused: nextFocused });
  if (nextFocused && !document.hidden && !isDisposed) {
    requestForceRepaintAll();
    syncAll(true);
  }
}

ctx.addEventListener(document, 'visibilitychange', () => {
  postWorkerMessage({ type: 'visibility', hidden: Boolean(document.hidden) });
  if (!document.hidden && !isDisposed) {
    requestForceRepaintAll();
    syncAll(true);
  }
});

// Переключение полноэкранного режима на Windows может сбросить композиторские поверхности OffscreenCanvas —
// принудительно перезаливаем все активные холсты сразу после смены режима
ctx.addEventListener(document, 'fullscreenchange', () => {
  if (!document.hidden && !isDisposed) {
    requestForceRepaintAll();
  }
});

// Antigravity запускается с --disable-features=CalculateNativeWinOcclusion, поэтому при перекрытии
// другим окном document.hidden остаётся false — отслеживаем фокус окна для эконом-режима GPU в фоне
ctx.addEventListener(window, 'blur', () => {
  if (windowBlurTimerId) clearTimeout(windowBlurTimerId);
  windowBlurTimerId = setTimeout(() => {
    windowBlurTimerId = 0;
    const isStillFocused = typeof document.hasFocus === 'function' ? Boolean(document.hasFocus()) : false;
    if (!isStillFocused && !isDisposed) {
      setWindowFocusedState(false);
    }
  }, UNFOCUSED_BLUR_DELAY_MS);
});

ctx.addEventListener(window, 'focus', () => {
  if (windowBlurTimerId) {
    clearTimeout(windowBlurTimerId);
    windowBlurTimerId = 0;
  }
  if (!isDisposed) {
    setWindowFocusedState(true);
  }
});

// Фиксирует выбранную модель в момент отправки сообщения (Enter или клик Send),
// чтобы даже мгновенная смена модели сразу после отправки не сбила тир запущенного хода
function captureComposerLaunchModelTier() {
  if (isDisposed || !settings.overheatEnabled) return;
  const activeConversationId = ctx.state.getActiveConversationId();
  const chatRoot = ctx.dom.findVisibleChatRoot();
  const activeView = chatRoot || ctx.dom.findVisibleHomeRoot();
  const reduxState = ctx.state.getReduxState?.() || null;
  const modelLookup = buildReduxModelLookup(reduxState);
  const selectedTier = readActiveModelTier(activeView, reduxState, modelLookup, activeConversationId);
  recordPendingLaunchTier(activeConversationId || HOME_CONVERSATION_KEY, selectedTier, Date.now());
}

ctx.addEventListener(document, 'keydown', (keyEvent) => {
  if (
    isDisposed ||
    keyEvent.key !== 'Enter' ||
    keyEvent.shiftKey ||
    keyEvent.ctrlKey ||
    keyEvent.metaKey ||
    keyEvent.altKey ||
    keyEvent.isComposing
  ) {
    return;
  }
  const targetElement = keyEvent.target;
  if (!targetElement?.closest?.('[data-testid="agent-input-box"], .surface-composer-card')) {
    return;
  }
  captureComposerLaunchModelTier();
}, { capture: true });

// Перехватываем клик по переключаемым вкладкам сайдбара на фазе capture окна (window),
// строго РАНЬШЕ обработчика core.js на document, чтобы кастомная страница не закрылась до снимка View Transition
ctx.addEventListener(window, 'click', (clickEvent) => {
  if (isDisposed) return;

  const canInterceptTabSwitch = (
    settings.chatTransitionEnabled !== false &&
    clickEvent.isTrusted &&
    !shouldBypassSwitchClick &&
    clickEvent.button === 0 &&
    !clickEvent.ctrlKey &&
    !clickEvent.metaKey &&
    !clickEvent.shiftKey &&
    !clickEvent.altKey &&
    !ctx.state.isMotionReduced() &&
    !document.querySelector('[role="dialog"][aria-modal="true"]')
  );
  if (!canInterceptTabSwitch) return;

  const switchTarget = findSwitchableSidebarTarget(clickEvent.target);
  if (!switchTarget) return;

  const currentTab = resolveCurrentTabIdentity();
  // Переход с экрана Home («Новый разговор») в чат сохраняет штатную арочную волну Home
  if (currentTab.kind === 'home' && switchTarget.kind === 'chat') {
    return;
  }

  const isDifferentTab = Boolean(switchTarget.key) && switchTarget.key !== currentTab.key;
  const isChangingPending = viewTransitionState.isActive && switchTarget.key !== viewTransitionState.targetKey;
  if (!isDifferentTab && !isChangingPending) return;

  clickEvent.preventDefault();
  clickEvent.stopPropagation();
  clickEvent.stopImmediatePropagation();
  beginTabSwitchTransition(switchTarget, currentTab);
}, { capture: true });

ctx.addEventListener(document, 'click', (clickEvent) => {
  if (isDisposed) return;

  const clickedSendButton = clickEvent.target?.closest?.(
    'button[data-testid="send-button"], button[data-testid="input-send-button"], button[type="submit"], button[aria-label*="Send" i], button[aria-label*="Отправ" i]'
  );
  if (
    clickedSendButton &&
    !clickedSendButton.disabled &&
    clickedSendButton.closest?.('[data-testid="agent-input-box"], .surface-composer-card')
  ) {
    captureComposerLaunchModelTier();
  }

  if (!settings.overheatEnabled) return;
  if (modelDetectState.clickSyncTimerId) {
    clearTimeout(modelDetectState.clickSyncTimerId);
  }
  modelDetectState.clickSyncTimerId = setTimeout(() => {
    modelDetectState.clickSyncTimerId = 0;
    if (!isDisposed) syncAll(true);
  }, MODEL_CLICK_SYNC_DELAY_MS);
}, { capture: true });

// Начальная инициализация и периодическая синхронизация состояния
if (typeof ctx.i18n?.onChange === 'function') {
  ctx.i18n.onChange(() => {
    if (!isDisposed) {
      syncAll(true);
    }
  });
}
syncAll(true);
if (settings.chatTransitionEnabled !== false) {
  ensureFireWaveCss();
}
ctx.setInterval(() => syncAll(false), SYNC_INTERVAL_MS);

ctx.onDispose(() => {
  isDisposed = true;
  clearContextRecoveryTimer();
  if (windowBlurTimerId) {
    clearTimeout(windowBlurTimerId);
    windowBlurTimerId = 0;
  }
  if (modelDetectState.clickSyncTimerId) {
    clearTimeout(modelDetectState.clickSyncTimerId);
    modelDetectState.clickSyncTimerId = 0;
  }
  if (sidebarRuntime.scrollEndSyncTimerId) {
    clearTimeout(sidebarRuntime.scrollEndSyncTimerId);
    sidebarRuntime.scrollEndSyncTimerId = 0;
  }
  if (sidebarRuntime.overlayRepositionRafId) {
    cancelAnimationFrame(sidebarRuntime.overlayRepositionRafId);
    sidebarRuntime.overlayRepositionRafId = 0;
  }
  if (sidebarRuntime.scrollGuardElement) {
    try {
      sidebarRuntime.scrollGuardElement.removeEventListener('scroll', handleSidebarScroll, { capture: true });
    } catch {
      // Элемент сайдбара мог быть уже удалён к моменту выгрузки мода
    }
    sidebarRuntime.scrollGuardElement = null;
  }

  stopLocalLoop();
  destroyStageMount();
  clearTurnRails();
  clearSidebarStates();

  try {
    sidebarRuntime.sharedRowResizeObserver?.disconnect();
  } catch {
    // Отключение общего ResizeObserver при выгрузке мода не критично
  }
  sidebarRuntime.sharedRowResizeObserver = null;

  terminateWorker();
  workerRuntime.localEngine = null;
  seenRunningIds.clear();
  recentlyDoneIds.clear();
  knownTierByConversationId.clear();
  runningTierByConversationId.clear();
  seenIdleConversationIds.clear();
  pendingLaunchByConversationId.clear();
  turnRailState.lastRootElement = null;
});

/**
 * Antigravity Creative Mod (tokens) — Агрегация аналитики токенов, рядов графиков и тепловых карт.
 *
 * Объединяет сырые события из transcript-reader.mjs, метаданные диалогов и (при активном моде
 * Accounts) таймлайн аккаунтов из account-tracker.mjs в готовую структуру для дашборда:
 * KPI за сегодня/период, временные ряды (час/день/неделя/месяц), 4-уровневую тепловую карту,
 * разрезы по моделям/проектам/аккаунтам и drill-down.
 */

const cacheBust = new URL(import.meta.url).search || '';
const preferencesModule = await import(`./preferences.mjs${cacheBust}`);
const dateUtils = await import(`./date-utils.mjs${cacheBust}`);
const transcriptReader = await import(`./transcript-reader.mjs${cacheBust}`);
const accountTracker = await import(`./account-tracker.mjs${cacheBust}`);

const {
  getAntigravityRoot,
  getModDataDir,
  readUiPreferences,
  saveUiPreferences,
} = preferencesModule;

const {
  MS_PER_HOUR,
  HOURS_PER_DAY,
  DAYS_PER_WEEK,
  resolveUtcOffsetMinutes,
  extractLocalDateParts,
  shiftDateKey,
  getWeekStartMondayKey,
  shiftMonthKey,
  getBucketKeyForUnit,
  getIsoWeekNumber,
} = dateUtils;

const {
  formatModelInfo,
  clearAnalyticsCaches,
  loadConversationSummaries,
  scanAllTranscripts,
} = transcriptReader;

const {
  normalizeAccountEmail,
  resolveAccountForTimestamp,
  resolveAccountMeta,
} = accountTracker;

export {
  getAntigravityRoot,
  getModDataDir,
  readUiPreferences,
  saveUiPreferences,
  formatModelInfo,
  clearAnalyticsCaches,
};

// ============================================================================
// 1. Константы диапазонов, лимитов и нормализации
// ============================================================================

const VALID_RANGES = new Set(['24h', '7d', '14d', '30d', '90d', 'all']);
const VALID_GROUP_BY = new Set(['hour', 'day', 'week', 'month']);
const VALID_DETAIL_UNITS = new Set(['hour', 'day', 'week', 'month', 'year']);

const DEFAULT_RANGE = '30d';
const DEFAULT_GROUP_BY = 'day';
const FILTER_ALL = 'all';
const NO_WORKSPACE_ID = '__none__';
const UNKNOWN_MODEL_ID = 'unknown';

// Ограничения на длину серий, чтобы защититься от слишком длинных циклов при аномальных датах.
const MAX_DAILY_SERIES_POINTS = 1500;
const MAX_WEEKLY_SERIES_POINTS = 300;
const MAX_MONTHLY_SERIES_POINTS = 120;
const FALLBACK_DAY_LOOKBACK = 29;
const FALLBACK_WEEK_LOOKBACK_DAYS = 83;
const FALLBACK_MONTH_LOOKBACK_DAYS = 180;

// Геометрия 4 уровней тепловой карты (подобрана под квадратные ячейки в контейнере 1080px).
const HEATMAP_DAILY_WEEKS = 44;
const HEATMAP_DAILY_MAX_CELLS = 330;
const HEATMAP_WEEKLY_CELLS = 150;
const HEATMAP_MONTHLY_CELLS = 54;
const HEATMAP_YEARLY_SPAN_YEARS = 5;

// Нелинейная кривая яркости тепловой карты (корень ~0.48 подсвечивает среднюю активность).
const HEATMAP_INTENSITY_GAMMA = 0.48;
const HEATMAP_MIN_ACTIVE_INTENSITY = 0.06;
const HEATMAP_LEVEL_COUNT = 5;

const MAX_TOP_CONVERSATIONS = 80;
const MAX_DETAIL_CONVERSATIONS = 25;
const SUMMARY_RECENT_BUCKETS_LIMIT = 7;
const SUMMARY_TOP_MODELS_LIMIT = 5;

const ONE_BILLION = 1_000_000_000;
const ONE_MILLION = 1_000_000;
const ONE_THOUSAND = 1_000;

// ============================================================================
// 2. Вспомогательные функции работы с бакетами и процентами
// ============================================================================

/**
 * Создаёт пустой счётчик токенов и запросов.
 */
function createEmptyBucket() {
  return {
    input: 0,
    cache: 0,
    output: 0,
    total: 0,
    uncached: 0,
    requests: 0,
    compactions: 0,
  };
}

/**
 * Прибавляет одно событие расхода токенов к целевому бакету.
 */
function addEventToBucket(targetBucket, tokenEvent) {
  targetBucket.input += tokenEvent.inputTokens;
  targetBucket.cache += tokenEvent.cacheTokens;
  targetBucket.output += tokenEvent.outputTokens;
  targetBucket.total += tokenEvent.inputTokens + tokenEvent.cacheTokens + tokenEvent.outputTokens;
  targetBucket.uncached += tokenEvent.inputTokens + tokenEvent.outputTokens;
  targetBucket.requests += 1;
  if (tokenEvent.isCheckpoint) {
    targetBucket.compactions += 1;
  }
}

/**
 * Создаёт расширенный бакет с разбивкой по часам, моделям, аккаунтам и диалогам.
 */
function createDetailedBucket(bucketKey) {
  const hourlyBuckets = Array.from({ length: HOURS_PER_DAY }, (_, hourIndex) => ({
    hour: hourIndex,
    ...createEmptyBucket(),
  }));

  return {
    key: bucketKey,
    ...createEmptyBucket(),
    conversationIds: new Set(),
    models: new Map(),
    accounts: new Map(),
    conversationBuckets: new Map(),
    hourly: hourlyBuckets,
  };
}

/**
 * Возвращает существующий бакет из Map по ключу или создаёт новый через фабрику.
 */
function getOrCreateBucket(bucketMap, bucketKey, factoryFn = createEmptyBucket) {
  let existing = bucketMap.get(bucketKey);
  if (!existing) {
    existing = factoryFn(bucketKey);
    bucketMap.set(bucketKey, existing);
  }
  return existing;
}

/**
 * Добавляет событие в расширенный бакет (общие суммы, час суток, срез по модели, аккаунту и диалогу).
 */
function addEventToDetailedBucket(detailBucket, tokenEvent, conversationId, hourIndex, eventAccountId) {
  addEventToBucket(detailBucket, tokenEvent);
  detailBucket.conversationIds.add(conversationId);
  addEventToBucket(detailBucket.hourly[hourIndex], tokenEvent);

  const modelBucket = getOrCreateBucket(detailBucket.models, tokenEvent.model);
  addEventToBucket(modelBucket, tokenEvent);

  if (eventAccountId) {
    const accountBucket = getOrCreateBucket(detailBucket.accounts, eventAccountId);
    addEventToBucket(accountBucket, tokenEvent);
  }

  const conversationBucket = getOrCreateBucket(detailBucket.conversationBuckets, conversationId);
  addEventToBucket(conversationBucket, tokenEvent);
}

/**
 * Вычисляет процентную долю с округлением до 0.1% (возвращает 0 при нулевом знаменателе).
 */
function computeRoundedPercent(partValue, wholeValue) {
  if (wholeValue <= 0) {
    return 0;
  }
  return Math.round((partValue / wholeValue) * 1000) / 10;
}

/**
 * Возвращает человекочитаемое название диалога (с пометкой [Subagent] для дочерних чатов без своего имени).
 */
function resolveConversationTitle(summaryMeta) {
  if (summaryMeta?.title) {
    return summaryMeta.title;
  }
  if (summaryMeta?.parentTitle) {
    return `[Subagent] ${summaryMeta.parentTitle}`;
  }
  return '';
}

/**
 * Проверяет, относится ли диалог к subagent-задачам по parentId или глубине вложенности.
 */
function isSubagentConversation(summaryMeta) {
  return Boolean(summaryMeta?.parentId || Number(summaryMeta?.nestingDepth || 0) > 0);
}

// ============================================================================
// 3. Разрешение входных параметров и временного окна
// ============================================================================

/**
 * Выбирает валидный диапазон (приоритет: аргумент запроса -> сохранённая настройка -> 30d).
 */
function resolveRangeOption(requestedRange, savedRange) {
  if (VALID_RANGES.has(requestedRange)) {
    return requestedRange;
  }
  if (VALID_RANGES.has(savedRange)) {
    return savedRange;
  }
  return DEFAULT_RANGE;
}

/**
 * Выбирает валидный шаг группировки (приоритет: аргумент запроса -> настройка -> day).
 */
function resolveGroupByOption(requestedGroupBy, savedGroupBy) {
  if (VALID_GROUP_BY.has(requestedGroupBy)) {
    return requestedGroupBy;
  }
  if (VALID_GROUP_BY.has(savedGroupBy)) {
    return savedGroupBy;
  }
  return DEFAULT_GROUP_BY;
}

/**
 * Нормализует фильтр по аккаунту (отключается, если интеграция с Accounts не активна).
 */
function resolveAccountFilter(rawAccountFilter, isAccountTrackingActive) {
  if (!isAccountTrackingActive || !rawAccountFilter || rawAccountFilter === FILTER_ALL) {
    return null;
  }
  const normalizedEmail = normalizeAccountEmail(String(rawAccountFilter));
  return normalizedEmail || null;
}

/**
 * Определяет нижнюю границу временного фильтра для выбранного диапазона.
 * Для '24h' используется скользящее окно 24 часа в миллисекундах, для остальных — календарный день.
 */
function resolveTimeWindow(range, nowMs, todayKey) {
  if (range === '24h') {
    return { startTimestampMs: nowMs - HOURS_PER_DAY * MS_PER_HOUR, startDateKey: null };
  }
  if (range === '7d') {
    return { startTimestampMs: null, startDateKey: shiftDateKey(todayKey, -6) };
  }
  if (range === '14d') {
    return { startTimestampMs: null, startDateKey: shiftDateKey(todayKey, -13) };
  }
  if (range === '30d') {
    return { startTimestampMs: null, startDateKey: shiftDateKey(todayKey, -29) };
  }
  if (range === '90d') {
    return { startTimestampMs: null, startDateKey: shiftDateKey(todayKey, -89) };
  }
  return { startTimestampMs: null, startDateKey: null };
}

// ============================================================================
// 4. Сборка непрерывных рядов графика (chartSeries)
// ============================================================================

/**
 * Формирует одну точку временного ряда из детального бакета (или нулевую точку, если данных не было).
 */
function createSeriesPoint(baseFields, bucketEntry) {
  return {
    ...baseFields,
    input: bucketEntry ? bucketEntry.input : 0,
    cache: bucketEntry ? bucketEntry.cache : 0,
    output: bucketEntry ? bucketEntry.output : 0,
    total: bucketEntry ? bucketEntry.total : 0,
    uncached: bucketEntry ? bucketEntry.uncached : 0,
    requests: bucketEntry ? bucketEntry.requests : 0,
    compactions: bucketEntry ? bucketEntry.compactions : 0,
    conversations: bucketEntry ? bucketEntry.conversationIds.size : 0,
  };
}

/**
 * Вычисляет стартовую дату ряда, когда пользователь выбрал диапазон 'all' или '24h'.
 */
function resolveEffectiveStartDate({ startDateKey, range, minDateSeen, todayKey, fallbackFor24h, fallbackLookbackDays }) {
  if (startDateKey) {
    return startDateKey;
  }
  if (range === '24h') {
    return fallbackFor24h;
  }
  if (minDateSeen && minDateSeen <= todayKey) {
    return minDateSeen;
  }
  return shiftDateKey(todayKey, -fallbackLookbackDays);
}

/**
 * Возвращает число часов для почасового графика (для длинных диапазонов ограничиваем 7 сутками,
 * чтобы SVG-график оставался читаемым).
 */
function resolveHourlyWindowCount(range) {
  if (range === '24h') {
    return 24;
  }
  if (range === '14d') {
    return 336;
  }
  return 168;
}

/**
 * Строит непрерывный почасовой ряд в локальном времени пользователя.
 */
function buildHourlySeries(groupBucketMap, range, nowMs, utcOffsetMinutes) {
  const hourCount = resolveHourlyWindowCount(range);
  const endHourMs = Math.floor(nowMs / MS_PER_HOUR) * MS_PER_HOUR;
  const startHourMs = endHourMs - (hourCount - 1) * MS_PER_HOUR;
  const series = [];

  for (let currentMs = startHourMs; currentMs <= endHourMs; currentMs += MS_PER_HOUR) {
    const localParts = extractLocalDateParts(currentMs, utcOffsetMinutes);
    const bucketEntry = groupBucketMap.get(localParts.hourKey);
    series.push(
      createSeriesPoint(
        { key: localParts.hourKey, date: localParts.dateKey, hour: localParts.hour },
        bucketEntry,
      ),
    );
  }

  return series;
}

/**
 * Строит непрерывный дневной ряд от стартовой даты до сегодняшнего дня включительно.
 */
function buildDailySeries(groupBucketMap, params) {
  const effectiveStartDate = resolveEffectiveStartDate({
    startDateKey: params.startDateKey,
    range: params.range,
    minDateSeen: params.minDateSeen,
    todayKey: params.todayKey,
    fallbackFor24h: params.yesterdayKey,
    fallbackLookbackDays: FALLBACK_DAY_LOOKBACK,
  });

  const series = [];
  let cursorDateKey = effectiveStartDate;
  let guardCounter = 0;

  while (cursorDateKey <= params.todayKey && guardCounter < MAX_DAILY_SERIES_POINTS) {
    const bucketEntry = groupBucketMap.get(cursorDateKey);
    series.push(createSeriesPoint({ key: cursorDateKey, date: cursorDateKey }, bucketEntry));
    cursorDateKey = shiftDateKey(cursorDateKey, 1);
    guardCounter += 1;
  }

  return series;
}

/**
 * Строит непрерывный недельный ряд (каждая неделя начинается в понедельник).
 */
function buildWeeklySeries(groupBucketMap, params) {
  const effectiveStartDate = resolveEffectiveStartDate({
    startDateKey: params.startDateKey,
    range: params.range,
    minDateSeen: params.minDateSeen,
    todayKey: params.todayKey,
    fallbackFor24h: shiftDateKey(params.todayKey, -6),
    fallbackLookbackDays: FALLBACK_WEEK_LOOKBACK_DAYS,
  });

  const startMondayKey = getWeekStartMondayKey(effectiveStartDate);
  const endMondayKey = getWeekStartMondayKey(params.todayKey);
  const series = [];
  let cursorMondayKey = startMondayKey;
  let guardCounter = 0;

  while (cursorMondayKey <= endMondayKey && guardCounter < MAX_WEEKLY_SERIES_POINTS) {
    const bucketEntry = groupBucketMap.get(cursorMondayKey);
    const sundayKey = shiftDateKey(cursorMondayKey, DAYS_PER_WEEK - 1);
    const clampedEndDate = sundayKey > params.todayKey ? params.todayKey : sundayKey;

    series.push(
      createSeriesPoint(
        { key: cursorMondayKey, date: cursorMondayKey, endDate: clampedEndDate },
        bucketEntry,
      ),
    );
    cursorMondayKey = shiftDateKey(cursorMondayKey, DAYS_PER_WEEK);
    guardCounter += 1;
  }

  return series;
}

/**
 * Строит непрерывный помесячный ряд ('YYYY-MM').
 */
function buildMonthlySeries(groupBucketMap, params) {
  const effectiveStartDate = resolveEffectiveStartDate({
    startDateKey: params.startDateKey,
    range: params.range,
    minDateSeen: params.minDateSeen,
    todayKey: params.todayKey,
    fallbackFor24h: params.todayKey,
    fallbackLookbackDays: FALLBACK_MONTH_LOOKBACK_DAYS,
  });

  const startMonthKey = effectiveStartDate.slice(0, 7);
  const endMonthKey = params.todayKey.slice(0, 7);
  const series = [];
  let cursorMonthKey = startMonthKey;
  let guardCounter = 0;

  while (cursorMonthKey <= endMonthKey && guardCounter < MAX_MONTHLY_SERIES_POINTS) {
    const bucketEntry = groupBucketMap.get(cursorMonthKey);
    series.push(createSeriesPoint({ key: cursorMonthKey, date: cursorMonthKey }, bucketEntry));
    cursorMonthKey = shiftMonthKey(cursorMonthKey, 1);
    guardCounter += 1;
  }

  return series;
}

/**
 * Диспетчер построения временного ряда в зависимости от выбранного шага groupBy.
 */
function buildChartSeries(groupBy, groupBucketMap, params) {
  if (groupBy === 'hour') {
    return buildHourlySeries(groupBucketMap, params.range, params.nowMs, params.utcOffsetMinutes);
  }
  if (groupBy === 'week') {
    return buildWeeklySeries(groupBucketMap, params);
  }
  if (groupBy === 'month') {
    return buildMonthlySeries(groupBucketMap, params);
  }
  return buildDailySeries(groupBucketMap, params);
}

// ============================================================================
// 5. Многоуровневые тепловые карты (день / неделя / месяц / год)
// ============================================================================

/**
 * Создаёт сырую ячейку тепловой карты из бакета (или нулевую ячейку для пустых периодов).
 */
function createHeatmapCell(baseFields, bucket) {
  return {
    ...baseFields,
    total: bucket ? bucket.total : 0,
    uncached: bucket ? bucket.uncached : 0,
    input: bucket ? bucket.input : 0,
    cache: bucket ? bucket.cache : 0,
    output: bucket ? bucket.output : 0,
    requests: bucket ? bucket.requests : 0,
  };
}

/**
 * Переводит абсолютный расход токенов в относительную интенсивность [0..1] с гамма-коррекцией.
 */
function computeHeatmapIntensity(value, maxReference) {
  if (value <= 0 || maxReference <= 0) {
    return 0;
  }
  const normalized = Math.pow(Math.min(1, value / maxReference), HEATMAP_INTENSITY_GAMMA);
  const clamped = Math.max(HEATMAP_MIN_ACTIVE_INTENSITY, Math.min(1, normalized));
  return Math.round(clamped * 1000) / 1000;
}

/**
 * Конвертирует интенсивность [0..1] в дискретный уровень цвета (0..5) для стандартных тем.
 */
function computeHeatmapLevel(intensity) {
  if (intensity <= 0) {
    return 0;
  }
  return Math.max(1, Math.min(HEATMAP_LEVEL_COUNT, Math.ceil(intensity * HEATMAP_LEVEL_COUNT)));
}

/**
 * Нормализует массив ячеек тепловой карты, добавляя intensity и level (с кэшем и без кэша).
 */
function normalizeHeatmapCells(rawCells) {
  let maxTotal = 0;
  let maxUncached = 0;
  for (const cell of rawCells) {
    if (cell.total > maxTotal) {
      maxTotal = cell.total;
    }
    if (cell.uncached > maxUncached) {
      maxUncached = cell.uncached;
    }
  }

  const safeMaxTotal = maxTotal || 1;
  const safeMaxUncached = maxUncached || 1;

  return rawCells.map((cell) => {
    const intensityTotal = computeHeatmapIntensity(cell.total, safeMaxTotal);
    const intensityUncached = computeHeatmapIntensity(cell.uncached, safeMaxUncached);
    return {
      ...cell,
      intensityTotal,
      intensityUncached,
      levelTotal: computeHeatmapLevel(intensityTotal),
      levelUncached: computeHeatmapLevel(intensityUncached),
    };
  });
}

/**
 * Строит все 4 масштаба тепловой карты: 44 недели по дням, 150 недель, 54 месяца и 6 лет.
 */
function buildAllHeatmaps(heatmapMaps, heatmapDayStartKey, todayKey) {
  // 1) Дни: 44 недели, выровненные по понедельнику (компактные ячейки ~19px).
  const dailyCells = [];
  let cursorDateKey = getWeekStartMondayKey(heatmapDayStartKey);
  let dayGuard = 0;
  while (cursorDateKey <= todayKey && dayGuard < HEATMAP_DAILY_MAX_CELLS) {
    const bucket = heatmapMaps.day.get(cursorDateKey);
    dailyCells.push(createHeatmapCell({ key: cursorDateKey, date: cursorDateKey }, bucket));
    cursorDateKey = shiftDateKey(cursorDateKey, 1);
    dayGuard += 1;
  }

  // 2) Недели: 30 колонок x 5 строк = 150 недель (от старых слева к новым справа).
  const endMondayKey = getWeekStartMondayKey(todayKey);
  const startMondayKey = shiftDateKey(endMondayKey, -(HEATMAP_WEEKLY_CELLS - 1) * DAYS_PER_WEEK);
  const weeklyCells = [];
  let cursorWeekKey = startMondayKey;
  for (let weekIndex = 0; weekIndex < HEATMAP_WEEKLY_CELLS && cursorWeekKey <= endMondayKey; weekIndex += 1) {
    const bucket = heatmapMaps.week.get(cursorWeekKey);
    const sundayKey = shiftDateKey(cursorWeekKey, DAYS_PER_WEEK - 1);
    const clampedEndDate = sundayKey > todayKey ? todayKey : sundayKey;
    weeklyCells.push(
      createHeatmapCell(
        {
          key: cursorWeekKey,
          date: cursorWeekKey,
          endDate: clampedEndDate,
          weekNum: getIsoWeekNumber(cursorWeekKey),
        },
        bucket,
      ),
    );
    cursorWeekKey = shiftDateKey(cursorWeekKey, DAYS_PER_WEEK);
  }

  // 3) Месяцы: 18 колонок x 3 строки = 54 месяца.
  const endMonthKey = todayKey.slice(0, 7);
  const startMonthKey = shiftMonthKey(endMonthKey, -(HEATMAP_MONTHLY_CELLS - 1));
  const monthlyCells = [];
  let cursorMonthKey = startMonthKey;
  let monthGuard = 0;
  while (cursorMonthKey <= endMonthKey && monthGuard < HEATMAP_MONTHLY_CELLS) {
    const bucket = heatmapMaps.month.get(cursorMonthKey);
    monthlyCells.push(createHeatmapCell({ key: cursorMonthKey, date: cursorMonthKey }, bucket));
    cursorMonthKey = shiftMonthKey(cursorMonthKey, 1);
    monthGuard += 1;
  }

  // 4) Годы: 6 колонок x 1 строка = последние 6 календарных лет.
  const currentYear = Number(todayKey.slice(0, 4));
  const startYear = currentYear - HEATMAP_YEARLY_SPAN_YEARS;
  const yearlyCells = [];
  for (let yearNumber = startYear; yearNumber <= currentYear; yearNumber += 1) {
    const yearKey = String(yearNumber);
    const bucket = heatmapMaps.year.get(yearKey);
    yearlyCells.push(createHeatmapCell({ key: yearKey, date: yearKey }, bucket));
  }

  return {
    day: normalizeHeatmapCells(dailyCells),
    week: normalizeHeatmapCells(weeklyCells),
    month: normalizeHeatmapCells(monthlyCells),
    year: normalizeHeatmapCells(yearlyCells),
  };
}

// ============================================================================
// 6. Пост-обработка KPI, разрезов (модели, проекты, аккаунты) и drill-down
// ============================================================================

/**
 * Считает текущую серию активных дней подряд (включая сегодня или начиная со вчера).
 */
function computeActivityStreakDays(allDailyTotals, todayKey, yesterdayKey) {
  let streakDays = 0;
  let cursorDateKey = allDailyTotals.has(todayKey) ? todayKey : yesterdayKey;
  while (allDailyTotals.has(cursorDateKey)) {
    streakDays += 1;
    cursorDateKey = shiftDateKey(cursorDateKey, -1);
  }
  return streakDays;
}

/**
 * Находит запись с максимальным total среди элементов с ненулевым числом запросов.
 */
function findPeakEntry(entries, requirePositiveRequests = true) {
  let peakEntry = null;
  for (const entry of entries) {
    if (requirePositiveRequests && entry.requests <= 0) {
      continue;
    }
    if (!peakEntry || entry.total > peakEntry.total) {
      peakEntry = entry;
    }
  }
  return peakEntry;
}

/**
 * Преобразует накопленную карту моделей в отсортированный массив с долями и процентом кэша.
 */
function buildModelBreakdown(byModelMap, periodTotals) {
  return [...byModelMap.values()]
    .map(({ conversationIds, ...metrics }) => ({
      ...metrics,
      conversations: conversationIds.size,
      share: computeRoundedPercent(metrics.total, periodTotals.total),
      shareUncached: computeRoundedPercent(metrics.uncached, periodTotals.uncached),
      cacheRate: computeRoundedPercent(metrics.cache, metrics.input + metrics.cache),
    }))
    .sort((firstModel, secondModel) => secondModel.total - firstModel.total);
}

/**
 * Преобразует накопленную карту проектов в отсортированный массив с долями.
 */
function buildWorkspaceBreakdown(byWorkspaceMap, periodTotals) {
  return [...byWorkspaceMap.values()]
    .map(({ conversationIds, ...metrics }) => ({
      ...metrics,
      conversations: conversationIds.size,
      share: computeRoundedPercent(metrics.total, periodTotals.total),
      shareUncached: computeRoundedPercent(metrics.uncached, periodTotals.uncached),
    }))
    .sort((firstWorkspace, secondWorkspace) => secondWorkspace.total - firstWorkspace.total);
}

/**
 * Создаёт заготовку счётчика по одному аккаунту (включая суммы за сегодня и за период).
 */
function createAccountAccumulator(accountId, accountsMetaMap) {
  const meta = resolveAccountMeta(accountId, accountsMetaMap);
  return {
    ...meta,
    ...createEmptyBucket(),
    todayTotal: 0,
    todayUncached: 0,
    todayRequests: 0,
    conversationIds: new Set(),
  };
}

/**
 * Преобразует карту статистики по аккаунтам в отсортированный массив для фильтра аккаунтов.
 * Сначала идут аккаунты с большим расходом, среди нулевых — текущий аккаунт выше остальных.
 */
function buildAccountBreakdown(byAccountMap, allAccountsPeriodTotals) {
  return [...byAccountMap.values()]
    .map(({ conversationIds, ...metrics }) => ({
      ...metrics,
      conversations: conversationIds.size,
      share: computeRoundedPercent(metrics.total, allAccountsPeriodTotals.total),
      shareUncached: computeRoundedPercent(metrics.uncached, allAccountsPeriodTotals.uncached),
      cacheRate: computeRoundedPercent(metrics.cache, metrics.input + metrics.cache),
    }))
    .sort((firstAccount, secondAccount) => {
      if (secondAccount.total !== firstAccount.total) {
        return secondAccount.total - firstAccount.total;
      }
      if (firstAccount.isCurrent !== secondAccount.isCurrent) {
        return firstAccount.isCurrent ? -1 : 1;
      }
      return (firstAccount.email || firstAccount.id).localeCompare(secondAccount.email || secondAccount.id);
    });
}

/**
 * Формирует объект детализации (drill-down) для выбранного бакета графика или ячейки тепловой карты.
 */
function buildBucketDetail(selectedBucket, selectedUnit, detailBucket, summariesMap, accountsMetaMap) {
  if (!selectedBucket || !detailBucket) {
    return null;
  }

  const models = [...detailBucket.models.entries()]
    .map(([modelId, bucket]) => ({
      ...formatModelInfo(modelId),
      ...bucket,
      share: computeRoundedPercent(bucket.total, detailBucket.total),
    }))
    .sort((firstModel, secondModel) => secondModel.total - firstModel.total);

  const accounts = [...detailBucket.accounts.entries()]
    .map(([accountId, bucket]) => {
      const accountMeta = resolveAccountMeta(accountId, accountsMetaMap);
      if (!accountMeta) {
        return null;
      }
      return {
        ...accountMeta,
        ...bucket,
        share: computeRoundedPercent(bucket.total, detailBucket.total),
      };
    })
    .filter(Boolean)
    .sort((firstAccount, secondAccount) => secondAccount.total - firstAccount.total);

  const conversations = [...detailBucket.conversationBuckets.entries()]
    .map(([conversationId, bucket]) => {
      const summaryMeta = summariesMap.get(conversationId);
      return {
        id: conversationId,
        title: resolveConversationTitle(summaryMeta),
        workspace: summaryMeta?.workspace || '',
        isSubagent: isSubagentConversation(summaryMeta),
        ...bucket,
      };
    })
    .sort((firstConversation, secondConversation) => secondConversation.total - firstConversation.total)
    .slice(0, MAX_DETAIL_CONVERSATIONS);

  return {
    key: selectedBucket,
    unit: selectedUnit,
    input: detailBucket.input,
    cache: detailBucket.cache,
    output: detailBucket.output,
    total: detailBucket.total,
    uncached: detailBucket.uncached,
    requests: detailBucket.requests,
    compactions: detailBucket.compactions,
    conversationsCount: detailBucket.conversationIds.size,
    hourly: detailBucket.hourly,
    models,
    accounts,
    conversations,
  };
}

/**
 * Находит ключ с наибольшим числом токенов в переданной карте счётчиков.
 */
function findTopMapKey(tokenCountMap, fallbackKey) {
  let topKey = fallbackKey;
  let maxTokens = -1;
  for (const [entryKey, tokenCount] of tokenCountMap.entries()) {
    if (tokenCount > maxTokens) {
      maxTokens = tokenCount;
      topKey = entryKey;
    }
  }
  return topKey;
}

/**
 * Находит основную модель и (если включена интеграция) основной аккаунт диалога и собирает строку сводки.
 */
function buildConversationRow(
  conversationId,
  summaryMeta,
  workspaceName,
  accumulator,
  utcOffsetMinutes,
  isAccountTrackingActive,
  accountsMetaMap,
) {
  const primaryModelId = findTopMapKey(accumulator.modelTokenCounts, UNKNOWN_MODEL_ID);
  const primaryModelInfo = formatModelInfo(primaryModelId);

  let mainAccountId = null;
  let mainAccountEmail = '';
  let mainAccountName = '';
  let mainAccountColor = '';

  if (isAccountTrackingActive && accumulator.accountTokenCounts.size > 0) {
    const primaryAccountId = findTopMapKey(accumulator.accountTokenCounts, '');
    const accountMeta = resolveAccountMeta(primaryAccountId, accountsMetaMap);
    if (accountMeta) {
      mainAccountId = accountMeta.id;
      mainAccountEmail = accountMeta.email;
      mainAccountName = accountMeta.name;
      mainAccountColor = accountMeta.color;
    }
  }

  return {
    id: conversationId,
    title: resolveConversationTitle(summaryMeta),
    workspace: workspaceName === NO_WORKSPACE_ID ? '' : workspaceName,
    isSubagent: isSubagentConversation(summaryMeta),
    mainModelId: primaryModelId,
    mainModelLabel: primaryModelInfo.label,
    mainModelColor: primaryModelInfo.color,
    mainAccountId,
    mainAccountEmail,
    mainAccountName,
    mainAccountColor,
    lastDate: extractLocalDateParts(accumulator.lastTimestampMs, utcOffsetMinutes).dateKey,
    lastTsMs: accumulator.lastTimestampMs,
    firstTsMs: accumulator.firstTimestampMs,
    activeDays: accumulator.activeDays.size,
    ...accumulator.bucket,
  };
}

/**
 * Записывает событие в глобальные счётчики (все дни, сегодня/вчера и 4 уровня тепловой карты).
 */
function recordGlobalEventMetrics(accumulators, tokenEvent, localParts, todayKey, yesterdayKey, heatmapDayStartKey) {
  const dateKey = localParts.dateKey;
  addEventToBucket(getOrCreateBucket(accumulators.allDailyTotals, dateKey), tokenEvent);

  if (dateKey === todayKey) {
    addEventToBucket(accumulators.todayTotals, tokenEvent);
  }
  if (dateKey === yesterdayKey) {
    addEventToBucket(accumulators.yesterdayTotals, tokenEvent);
  }

  if (dateKey >= heatmapDayStartKey && dateKey <= todayKey) {
    addEventToBucket(getOrCreateBucket(accumulators.heatmaps.day, dateKey), tokenEvent);
  }

  const weekKey = getWeekStartMondayKey(dateKey);
  addEventToBucket(getOrCreateBucket(accumulators.heatmaps.week, weekKey), tokenEvent);
  addEventToBucket(getOrCreateBucket(accumulators.heatmaps.month, localParts.monthKey), tokenEvent);
  addEventToBucket(getOrCreateBucket(accumulators.heatmaps.year, String(localParts.year)), tokenEvent);
}

/**
 * Записывает событие, попавшее в активный диапазон, в агрегаты периода, графика, моделей и проектов.
 */
function recordInRangeEventMetrics(
  accumulators,
  tokenEvent,
  localParts,
  conversationId,
  workspaceName,
  groupBy,
  eventAccountId,
) {
  const dateKey = localParts.dateKey;

  addEventToBucket(accumulators.periodTotals, tokenEvent);
  addEventToBucket(accumulators.hourlyPattern[localParts.hour], tokenEvent);
  accumulators.activeDaysInRange.add(dateKey);

  const dayBucket = getOrCreateBucket(accumulators.dayTotalsInRange, dateKey, (key) => ({
    date: key,
    ...createEmptyBucket(),
    conversationIds: new Set(),
  }));
  addEventToBucket(dayBucket, tokenEvent);
  dayBucket.conversationIds.add(conversationId);

  const primaryBucketKey = getBucketKeyForUnit(localParts, groupBy);
  const groupBucket = getOrCreateBucket(accumulators.groupBuckets, primaryBucketKey, createDetailedBucket);
  addEventToDetailedBucket(groupBucket, tokenEvent, conversationId, localParts.hour, eventAccountId);

  const modelEntry = getOrCreateBucket(accumulators.byModel, tokenEvent.model, (modelId) => ({
    ...formatModelInfo(modelId),
    ...createEmptyBucket(),
    conversationIds: new Set(),
  }));
  addEventToBucket(modelEntry, tokenEvent);
  modelEntry.conversationIds.add(conversationId);

  const workspaceEntry = getOrCreateBucket(accumulators.byWorkspace, workspaceName, (workspaceId) => ({
    id: workspaceId,
    name: workspaceId === NO_WORKSPACE_ID ? '' : workspaceId,
    ...createEmptyBucket(),
    conversationIds: new Set(),
  }));
  addEventToBucket(workspaceEntry, tokenEvent);
  workspaceEntry.conversationIds.add(conversationId);
}

/**
 * Обновляет сводную карту расхода по всем аккаунтам (до фильтра по конкретному аккаунту,
 * чтобы верхний переключатель и нижняя панель всегда показывали цифры каждого профиля).
 */
function recordPerAccountSummary({
  accumulators,
  tokenEvent,
  dateKey,
  todayKey,
  isBeforeWindow,
  eventAccountId,
  conversationId,
  accountsMetaMap,
}) {
  const accountEntry = getOrCreateBucket(accumulators.byAccount, eventAccountId, (id) =>
    createAccountAccumulator(id, accountsMetaMap),
  );

  if (dateKey === todayKey) {
    const eventTotal = tokenEvent.inputTokens + tokenEvent.cacheTokens + tokenEvent.outputTokens;
    const eventUncached = tokenEvent.inputTokens + tokenEvent.outputTokens;
    accountEntry.todayTotal += eventTotal;
    accountEntry.todayUncached += eventUncached;
    accountEntry.todayRequests += 1;
    addEventToBucket(accumulators.allAccountsTodayTotals, tokenEvent);
  }

  if (!isBeforeWindow) {
    addEventToBucket(accountEntry, tokenEvent);
    accountEntry.conversationIds.add(conversationId);
    addEventToBucket(accumulators.allAccountsPeriodTotals, tokenEvent);
  }
}

/**
 * Обрабатывает все события одного диалога, обновляя сводку по аккаунтам, глобальные счётчики,
 * drill-down, агрегаты активного периода и локальную сводку по диалогу.
 */
function accumulateConversationEvents({
  conversationId,
  events,
  workspaceName,
  modelFilter,
  accountFilter,
  isAccountTrackingActive,
  accountTimeline,
  accountsMetaMap,
  utcOffsetMinutes,
  todayKey,
  yesterdayKey,
  heatmapDayStartKey,
  timeWindow,
  groupBy,
  selectedBucket,
  selectedUnit,
  selectedDetailBucket,
  accumulators,
  dateBounds,
}) {
  let conversationAccumulator = null;

  for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
    const tokenEvent = events[eventIndex];
    if (modelFilter && tokenEvent.model !== modelFilter) {
      continue;
    }

    const localParts = extractLocalDateParts(tokenEvent.timestampMs, utcOffsetMinutes);
    const dateKey = localParts.dateKey;
    const isBeforeWindow =
      (timeWindow.startTimestampMs !== null && tokenEvent.timestampMs < timeWindow.startTimestampMs) ||
      (timeWindow.startDateKey !== null && dateKey < timeWindow.startDateKey);

    let eventAccountId = null;
    if (isAccountTrackingActive) {
      eventAccountId = resolveAccountForTimestamp(accountTimeline, tokenEvent.timestampMs);
      if (eventAccountId) {
        recordPerAccountSummary({
          accumulators,
          tokenEvent,
          dateKey,
          todayKey,
          isBeforeWindow,
          eventAccountId,
          conversationId,
          accountsMetaMap,
        });
      }

      if (accountFilter && eventAccountId !== accountFilter) {
        continue;
      }
    }

    if (!dateBounds.minDate || dateKey < dateBounds.minDate) {
      dateBounds.minDate = dateKey;
    }
    if (!dateBounds.maxDate || dateKey > dateBounds.maxDate) {
      dateBounds.maxDate = dateKey;
    }

    recordGlobalEventMetrics(
      accumulators,
      tokenEvent,
      localParts,
      todayKey,
      yesterdayKey,
      heatmapDayStartKey,
    );

    // Drill-down работает независимо от короткого диапазона графика (можно кликать по любому году в тепловой карте).
    if (selectedDetailBucket && getBucketKeyForUnit(localParts, selectedUnit) === selectedBucket) {
      addEventToDetailedBucket(
        selectedDetailBucket,
        tokenEvent,
        conversationId,
        localParts.hour,
        eventAccountId,
      );
    }

    if (isBeforeWindow) {
      continue;
    }

    recordInRangeEventMetrics(
      accumulators,
      tokenEvent,
      localParts,
      conversationId,
      workspaceName,
      groupBy,
      eventAccountId,
    );

    if (!conversationAccumulator) {
      conversationAccumulator = {
        bucket: createEmptyBucket(),
        firstTimestampMs: Infinity,
        lastTimestampMs: 0,
        modelTokenCounts: new Map(),
        accountTokenCounts: new Map(),
        activeDays: new Set(),
      };
    }

    addEventToBucket(conversationAccumulator.bucket, tokenEvent);
    if (tokenEvent.timestampMs < conversationAccumulator.firstTimestampMs) {
      conversationAccumulator.firstTimestampMs = tokenEvent.timestampMs;
    }
    if (tokenEvent.timestampMs > conversationAccumulator.lastTimestampMs) {
      conversationAccumulator.lastTimestampMs = tokenEvent.timestampMs;
    }

    const eventTotalTokens = tokenEvent.inputTokens + tokenEvent.cacheTokens + tokenEvent.outputTokens;
    const previousModelTotal = conversationAccumulator.modelTokenCounts.get(tokenEvent.model) || 0;
    conversationAccumulator.modelTokenCounts.set(tokenEvent.model, previousModelTotal + eventTotalTokens);

    if (eventAccountId) {
      const previousAccountTotal = conversationAccumulator.accountTokenCounts.get(eventAccountId) || 0;
      conversationAccumulator.accountTokenCounts.set(
        eventAccountId,
        previousAccountTotal + eventTotalTokens,
      );
    }

    conversationAccumulator.activeDays.add(dateKey);
  }

  return conversationAccumulator;
}

/**
 * Сортирует доступные списки фильтров: модели по алфавиту, проекты по алфавиту с «Вне проекта» в конце.
 */
function buildSortedAvailableFilters(availableModelsMap, availableWorkspacesSet) {
  const models = [...availableModelsMap.values()].sort((firstModel, secondModel) =>
    firstModel.label.localeCompare(secondModel.label),
  );
  const workspaces = [...availableWorkspacesSet].sort((firstWorkspace, secondWorkspace) => {
    if (firstWorkspace === NO_WORKSPACE_ID) {
      return 1;
    }
    if (secondWorkspace === NO_WORKSPACE_ID) {
      return -1;
    }
    return firstWorkspace.localeCompare(secondWorkspace);
  });
  return { models, workspaces };
}

// ============================================================================
// 7. Главная точка входа аналитики (getTokenAnalytics)
// ============================================================================

/**
 * Собирает полную аналитику расхода токенов с учётом фильтров, интеграции с Accounts,
 * часового пояса и drill-down.
 */
export function getTokenAnalytics(options = {}) {
  const rootDir = getAntigravityRoot();
  const savedPreferences = readUiPreferences(options.dataDir);

  const accountsContext = options.accountsContext || null;
  const isAccountsModActive = Boolean(accountsContext?.isAccountsModActive);
  const isAccountTrackingActive = Boolean(isAccountsModActive && accountsContext?.isSplitEnabled);
  const accountTimeline = accountsContext?.timeline || null;
  const accountsMetaMap = accountsContext?.accountsMetaMap || new Map();

  const range = resolveRangeOption(options.range, savedPreferences.range);
  const groupBy = resolveGroupByOption(options.groupBy, savedPreferences.groupBy);
  const modelFilter = options.model && options.model !== FILTER_ALL ? String(options.model) : null;
  const workspaceFilter =
    options.workspace && options.workspace !== FILTER_ALL ? String(options.workspace) : null;
  const accountFilter = resolveAccountFilter(options.account, isAccountTrackingActive);
  const utcOffsetMinutes = resolveUtcOffsetMinutes(options.utcOffsetMinutes);
  const shouldForceRescan = Boolean(options.forceRescan);
  const selectedBucket = options.selectedBucket ? String(options.selectedBucket) : null;
  const selectedUnit = VALID_DETAIL_UNITS.has(options.selectedUnit) ? options.selectedUnit : groupBy;

  const scanResult = scanAllTranscripts(rootDir, shouldForceRescan);
  const summariesMap = loadConversationSummaries(rootDir);

  const nowMs = Date.now();
  const todayKey = extractLocalDateParts(nowMs, utcOffsetMinutes).dateKey;
  const yesterdayKey = shiftDateKey(todayKey, -1);
  const timeWindow = resolveTimeWindow(range, nowMs, todayKey);
  const heatmapDayStartKey = shiftDateKey(todayKey, -(HEATMAP_DAILY_WEEKS * DAYS_PER_WEEK - 1));

  const availableModelsMap = new Map();
  const availableWorkspacesSet = new Set();
  const selectedDetailBucket = selectedBucket ? createDetailedBucket(selectedBucket) : null;

  const byAccountMap = new Map();
  if (isAccountTrackingActive) {
    // Предзаполняем все аккаунты из мода Accounts, чтобы даже профили с 0 токенов за период были видны.
    for (const accountId of accountsMetaMap.keys()) {
      byAccountMap.set(accountId, createAccountAccumulator(accountId, accountsMetaMap));
    }
  }

  const accumulators = {
    allDailyTotals: new Map(),
    todayTotals: createEmptyBucket(),
    yesterdayTotals: createEmptyBucket(),
    periodTotals: createEmptyBucket(),
    allAccountsPeriodTotals: createEmptyBucket(),
    allAccountsTodayTotals: createEmptyBucket(),
    activeDaysInRange: new Set(),
    dayTotalsInRange: new Map(),
    groupBuckets: new Map(),
    hourlyPattern: Array.from({ length: HOURS_PER_DAY }, (_, hourIndex) => ({
      hour: hourIndex,
      ...createEmptyBucket(),
    })),
    byModel: new Map(),
    byWorkspace: new Map(),
    byAccount: byAccountMap,
    heatmaps: {
      day: new Map(),
      week: new Map(),
      month: new Map(),
      year: new Map(),
    },
  };

  const conversationsInRange = [];
  const dateBounds = { minDate: null, maxDate: null };

  for (const { conversationId, events } of scanResult.conversations) {
    const summaryMeta = summariesMap.get(conversationId);
    const workspaceName = summaryMeta?.workspace || NO_WORKSPACE_ID;
    availableWorkspacesSet.add(workspaceName);

    // Список доступных моделей собирается до фильтров, чтобы выпадающий список всегда оставался полным.
    for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
      const modelId = events[eventIndex].model || UNKNOWN_MODEL_ID;
      if (!availableModelsMap.has(modelId)) {
        availableModelsMap.set(modelId, formatModelInfo(modelId));
      }
    }

    if (workspaceFilter && workspaceName !== workspaceFilter) {
      continue;
    }

    const conversationAccumulator = accumulateConversationEvents({
      conversationId,
      events,
      workspaceName,
      modelFilter,
      accountFilter,
      isAccountTrackingActive,
      accountTimeline,
      accountsMetaMap,
      utcOffsetMinutes,
      todayKey,
      yesterdayKey,
      heatmapDayStartKey,
      timeWindow,
      groupBy,
      selectedBucket,
      selectedUnit,
      selectedDetailBucket,
      accumulators,
      dateBounds,
    });

    if (conversationAccumulator) {
      conversationsInRange.push(
        buildConversationRow(
          conversationId,
          summaryMeta,
          workspaceName,
          conversationAccumulator,
          utcOffsetMinutes,
          isAccountTrackingActive,
          accountsMetaMap,
        ),
      );
    }
  }

  const chartSeries = buildChartSeries(groupBy, accumulators.groupBuckets, {
    range,
    nowMs,
    utcOffsetMinutes,
    todayKey,
    yesterdayKey,
    startDateKey: timeWindow.startDateKey,
    minDateSeen: dateBounds.minDate,
  });

  const heatmaps = buildAllHeatmaps(accumulators.heatmaps, heatmapDayStartKey, todayKey);
  const streakDays = computeActivityStreakDays(accumulators.allDailyTotals, todayKey, yesterdayKey);
  const peakBucket = findPeakEntry(chartSeries, true);
  const peakDay = findPeakEntry(accumulators.dayTotalsInRange.values(), false);
  const peakHour = findPeakEntry(accumulators.hourlyPattern, true);

  const activeDaysCount = accumulators.activeDaysInRange.size;
  const avgPerActiveDay = activeDaysCount > 0 ? Math.round(accumulators.periodTotals.total / activeDaysCount) : 0;
  const avgUncachedPerActiveDay =
    activeDaysCount > 0 ? Math.round(accumulators.periodTotals.uncached / activeDaysCount) : 0;

  const cacheHitRate = computeRoundedPercent(
    accumulators.periodTotals.cache,
    accumulators.periodTotals.input + accumulators.periodTotals.cache,
  );
  const todayCacheHitRate = computeRoundedPercent(
    accumulators.todayTotals.cache,
    accumulators.todayTotals.input + accumulators.todayTotals.cache,
  );

  const byModel = buildModelBreakdown(accumulators.byModel, accumulators.periodTotals);
  const byWorkspace = buildWorkspaceBreakdown(accumulators.byWorkspace, accumulators.periodTotals);
  const byAccount = isAccountTrackingActive
    ? buildAccountBreakdown(accumulators.byAccount, accumulators.allAccountsPeriodTotals)
    : [];

  conversationsInRange.sort(
    (firstConversation, secondConversation) => secondConversation.total - firstConversation.total,
  );

  const bucketDetail = buildBucketDetail(
    selectedBucket,
    selectedUnit,
    selectedDetailBucket,
    summariesMap,
    accountsMetaMap,
  );
  const availableFilters = buildSortedAvailableFilters(availableModelsMap, availableWorkspacesSet);
  const isHourlyCapped =
    groupBy === 'hour' && (range === '30d' || range === '90d' || range === 'all');

  return {
    generatedAt: new Date(nowMs).toISOString(),
    utcOffsetMinutes,
    todayKey,
    yesterdayKey,
    range,
    groupBy,
    filters: {
      model: modelFilter || FILTER_ALL,
      workspace: workspaceFilter || FILTER_ALL,
      account: accountFilter || FILTER_ALL,
    },
    availableFilters,
    accountsIntegration: {
      active: isAccountsModActive,
      enabled: isAccountTrackingActive,
      totalAccounts: accountsMetaMap.size,
      currentAccountEmail: accountsContext?.currentAccountEmail || null,
    },
    allAccountsTotals: isAccountTrackingActive
      ? {
          ...accumulators.allAccountsPeriodTotals,
          todayTotal: accumulators.allAccountsTodayTotals.total,
          todayUncached: accumulators.allAccountsTodayTotals.uncached,
          todayRequests: accumulators.allAccountsTodayTotals.requests,
        }
      : null,
    meta: {
      scannedFiles: scanResult.scannedFiles,
      parsedFiles: scanResult.parsedFiles,
      scanMs: scanResult.scanMs,
      minDate: dateBounds.minDate,
      maxDate: dateBounds.maxDate,
      totalActiveDaysAllTime: accumulators.allDailyTotals.size,
      hourlyCapped: isHourlyCapped,
    },
    kpis: {
      today: { ...accumulators.todayTotals, cacheHitRate: todayCacheHitRate },
      yesterday: accumulators.yesterdayTotals,
      period: {
        ...accumulators.periodTotals,
        activeDays: activeDaysCount,
        conversations: conversationsInRange.length,
        avgPerActiveDay,
        avgUncachedPerActiveDay,
        cacheHitRate,
        streakDays,
        peakHour: peakHour ? peakHour.hour : null,
        peakDay: peakDay
          ? {
              date: peakDay.date,
              total: peakDay.total,
              uncached: peakDay.uncached,
              requests: peakDay.requests,
            }
          : null,
        peakBucket: peakBucket
          ? {
              key: peakBucket.key,
              total: peakBucket.total,
              uncached: peakBucket.uncached,
              requests: peakBucket.requests,
            }
          : null,
      },
    },
    chartSeries,
    periodTable: chartSeries.filter((point) => point.requests > 0).reverse(),
    hourlyPattern: accumulators.hourlyPattern,
    heatmap: heatmaps.day,
    heatmaps,
    byModel,
    byWorkspace,
    byAccount,
    topConversations: conversationsInRange.slice(0, MAX_TOP_CONVERSATIONS),
    bucketDetail,
    preferences: savedPreferences,
  };
}

// ============================================================================
// 8. Текстовое форматирование для отчётов и отладки
// ============================================================================

/**
 * Компактно форматирует число токенов с суффиксами K / M / B (например, 1.45M).
 */
export function formatTokensCompact(value) {
  const numericValue = Number(value || 0);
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
 * Формирует краткую текстовую сводку расхода токенов для логов и CLI-проверок.
 */
export function formatSummaryText(analyticsData) {
  const { kpis, range, groupBy, todayKey, periodTable, byModel } = analyticsData;
  const lines = [
    `Antigravity Token Usage (range=${range}, groupBy=${groupBy}, as of ${todayKey}):`,
    `- Today: ${formatTokensCompact(kpis.today.total)} total (input ${formatTokensCompact(kpis.today.input)}, cache ${formatTokensCompact(kpis.today.cache)}, output ${formatTokensCompact(kpis.today.output)}, ${kpis.today.requests} requests)`,
    `- Period (${kpis.period.activeDays} active days, ${kpis.period.conversations} chats): ${formatTokensCompact(kpis.period.total)} total (fresh input+output ${formatTokensCompact(kpis.period.uncached)}, cache hit ${kpis.period.cacheHitRate}%)`,
    `- Daily average (active days): ${formatTokensCompact(kpis.period.avgPerActiveDay)} total (${formatTokensCompact(kpis.period.avgUncachedPerActiveDay)} fresh)`,
  ];

  if (kpis.period.peakDay) {
    lines.push(
      `- Peak day: ${kpis.period.peakDay.date} — ${formatTokensCompact(kpis.period.peakDay.total)} (${kpis.period.peakDay.requests} requests)`,
    );
  }

  const recentBuckets = periodTable.slice(0, SUMMARY_RECENT_BUCKETS_LIMIT);
  if (recentBuckets.length > 0) {
    lines.push(`Recent (${groupBy}):`);
    for (const bucket of recentBuckets) {
      lines.push(
        `  ${bucket.key}: ${formatTokensCompact(bucket.total)} total (in ${formatTokensCompact(bucket.input)} / cache ${formatTokensCompact(bucket.cache)} / out ${formatTokensCompact(bucket.output)}, ${bucket.requests} reqs)`,
      );
    }
  }

  const topModels = byModel.slice(0, SUMMARY_TOP_MODELS_LIMIT);
  if (topModels.length > 0) {
    lines.push('Top models:');
    for (const modelItem of topModels) {
      lines.push(
        `  ${modelItem.label}: ${formatTokensCompact(modelItem.total)} (${modelItem.share}%, ${modelItem.requests} reqs)`,
      );
    }
  }

  return lines.join('\n');
}

// ============================================================================
// Separator — разделение модели, планировщика и уровня мышления в Antigravity
// ============================================================================
// Назначение:
//   Разворачивает вложенные подменю селектора моделей слева в панели композера
//   в независимые нативные кнопки-пилюли в 100% нативной стилистике Antigravity:
//   - Обычная модель: [✨ Gemini Neon ⌄] [Extra High ⌄]
//   - Модель без effort: [Gemini Fast Lite ⌄]
//   - Orchestrator (с конкретным планировщиком):
//     [Orchestrator ⌄] [✨ Gemini Neon ⌄] [Extra High ⌄]
//   - Orchestrator (Default):
//     [Orchestrator ⌄] [Default (Gemini Pro) ⌄]
// Входы / выходы:
//   Получает SDK-контекст `ctx` от ядра Antigravity Creative, читает живой
//   React-контекст селектора моделей (`effortIndex`, `groups`, `selectedModel`,
//   `setSelectedModel`, `orchestratorPlanners`, `orchestratorPlannerIndex`,
//   `orchestratorPick`) и Redux-стор, не меняя DOM-дерево React внутри кнопки.
// Ограничения:
//   Один самодостаточный файл без `import`/`export` (исполняется через
//   `new Function('ctx', code)`), 0 MCP-инструментов, 0 токенов контекста.
// ============================================================================

// ============================================================================
// 1. Константы, нативные иконки Material Symbols и параметры по умолчанию
// ============================================================================

ctx.claim('composer:model-selector');
ctx.claim('composer:effort-selector');

const MODEL_SELECTOR_TRIGGER_SELECTOR = '[data-testid="model-selector-trigger"]';
const POPUP_OPEN_HTML_ATTR = 'data-ag-cr-sep-popup-open';
const DRAGGING_HTML_ATTR = 'data-ag-cr-sep-dragging';
const SPLIT_TRIGGER_ATTR = 'data-ag-cr-sep-split';
const OPEN_TRIGGER_ATTR = 'data-ag-cr-sep-open';
const BOUND_TRIGGER_ATTR = 'data-ag-cr-sep-bound';
const ITEM_INDEX_ATTR = 'data-ag-cr-sep-item-idx';
const REMEMBERED_EFFORTS_STORAGE_KEY = 'ag-cr-sep-remembered-efforts-v1';

const FIBER_WALK_MAX_DEPTH = 28;
const SYNC_HEARTBEAT_INTERVAL_MS = 1500;
const REFRESH_SPIN_MIN_MS = 550;
const POPUP_GAP_PX = 4;
const POPUP_VIEWPORT_MARGIN_PX = 8;
const TOOLTIP_DELAY_MS = 280;
const TOOLTIP_GAP_PX = 6;
const WHEEL_CYCLE_COOLDOWN_MS = 140;
const PRESS_DRAG_HOLD_CANCEL_MS = 260;
const PRESS_DRAG_THRESHOLD_PX = 10;

const EFFORT_INFO_TOOLTIP = {
  ru: 'Определяет глубину рассуждений модели перед ответом. Показываются только уровни, поддерживаемые текущей моделью.',
  en: 'Controls how much reasoning the model uses before replying. Only levels supported by the current model are shown.',
};
const PLANNER_INFO_TOOLTIP = {
  ru: 'Выбирает модель-планировщик, которую использует Orchestrator.',
  en: 'Selects the planning model used by Orchestrator.',
};

// Точные SVG Material Symbols из живого интерфейса Antigravity.
const ICON_CHEVRON_DOWN =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true" class="ag-cr-sep-pill-chevron"><path d="M466.54-375.23q-6.23-2.31-11.85-7.92L274.92-562.92q-8.31-8.31-8.5-20.88t8.5-21.27T296-613.77t21.08,8.69L480-442.15L642.92-605.08q8.31-8.31 20.88-8.5t21.27,8.5T693.77-584t-8.69,21.08L505.31-383.15q-5.62,5.62-11.85,7.92T480-372.92t-13.46-2.31Z"></path></svg>';

const ICON_CHEVRON_RIGHT =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true" class="ag-cr-sep-footer-chevron"><path d="M517.85-480L354.92-642.92q-8.31-8.31-8.5-20.88t8.5-21.27T376-693.77t21.08,8.69L576.85-505.31q5.62,5.62 7.92,11.85T587.08-480t-2.31,13.46t-7.92,11.85L397.08-274.92q-8.31,8.31-20.88,8.5t-21.27-8.5T346.23-296t8.69-21.08L517.85-480Z"></path></svg>';

const ICON_CHECK =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M382-339.38L727.54-684.92q8.92-8.92 20.88-9.12t21.27,9.12T779-663.54t-9.31,21.38l-362.38,363Q396.46-268.31 382-268.31t-25.31-10.85l-167-167q-8.92-8.92-8.81-21.19t9.42-21.58t21.38-9.31t21.38,9.31L382-339.38Z"></path></svg>';

const ICON_INFO_12 =
  '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M450-290h60V-520H450v230Zm52.92-307.75q9.38-9.29 9.38-23.02t-9.29-23.02T480-653.07t-23.02,9.29t-9.29,23.02t9.38,23.02T480-588.46t22.92-9.29ZM480.07-100q-78.84,0-148.2-29.92T211.18-211.13T129.93-331.76T100-479.93t29.92-148.2t81.21-120.68t120.63-81.25T479.93-860t148.2,29.92t120.68,81.21t81.25,120.63T860-480.07t-29.92,148.2T748.87-211.18T628.24-129.93T480.07-100ZM480-160q134,0 227-93t93-227T707-707T480-800T253-707T160-480t93,227t227,93Zm0-320Z"></path></svg>';

const ICON_INFO_14 =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M450-290h60V-520H450v230Zm52.92-307.75q9.38-9.29 9.38-23.02t-9.29-23.02T480-653.07t-23.02,9.29t-9.29,23.02t9.38,23.02T480-588.46t22.92-9.29ZM480.07-100q-78.84,0-148.2-29.92T211.18-211.13T129.93-331.76T100-479.93t29.92-148.2t81.21-120.68t120.63-81.25T479.93-860t148.2,29.92t120.68,81.21t81.25,120.63T860-480.07t-29.92,148.2T748.87-211.18T628.24-129.93T480.07-100ZM480-160q134,0 227-93t93-227T707-707T480-800T253-707T160-480t93,227t227,93Zm0-320Z"></path></svg>';

const ICON_REFRESH =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.2 8a5.2 5.2 0 1 1-1.35-3.5"/><path d="M13.2 2.7v2.6h-2.6"/></svg>';

const ICON_SPEED_14 =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M479.04-325.92q33.58-1.08 49.27-24.23L689.64-583.84q8.59-12.93-1.95-23.47t-23.49-1.97L430.15-448.31q-23.54,15.69-25.42,48.27t19.42,53.88t54.88,20.23ZM480-780q39.46,0 75.42,7.15t70.12,22.08q12.15,4.85 24.19,17.31t6.15,23.61t-25.42,14.81t-32.31-1.19q-28.08-12.08-57.23-17.92T480-720q-133,0-226.5,93.5T160-400q0,42 11.5,83T204-240H756q23-38 33.5-79T800-404q0-28.31-5.65-58.12t-17.73-57.27q-4.85-12.77-2-24.92t13.46-20.13q9.85-7.25 21.51-4.02t16.5,14.15q17.31,37.69 25.31,74.19T860-405.23q0.62,54.31-12.23,102.65T809.08-208q-7.92,13-22.31,20.5T756-180H204q-16,0-30.19-7.69t-22.88-21.85Q128-249.54 114-296.77T100-400q0-78.38 29.74-147.37t81.19-120.85t120.99-81.82T480-780Zm4.31,295.69Z"></path></svg>';

const ICON_TUNE_14 =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M440-140v-200h60v70h320v60H500v70h-60Zm-300-70v-60h220v60H140Zm160-170v-70H140v-60h160v-70h60v200h-60Zm140-70v-60h380v60H440Zm160-170v-200h60v70h160v60H660v70h-60Zm-460-70v-60h380v60H140Z"></path></svg>';

// ============================================================================
// 2. Чистое ядро расчётов без зависимостей от DOM (тестируется в Node VM)
// ============================================================================

/**
 * Создаёт чистое ядро логики Separator без зависимостей от DOM.
 * Функция сохраняет точное имя `createSeparatorCore`, потому что автотесты
 * `scripts/test-creative.mjs` извлекают её и проверяют в изолированной Node VM.
 */
function createSeparatorCore() {
  const EFFORT_RANK_BY_KEY = {
    off: 0,
    none: 0,
    minimal: 1,
    low: 2,
    medium: 3,
    high: 4,
    xhigh: 5,
    extra_high: 5,
    'extra-high': 5,
    max: 6,
    ultra: 6,
  };

  const EFFORT_LABEL_BY_KEY = {
    off: 'Off',
    none: 'None',
    minimal: 'Minimal',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'Extra High',
    extra_high: 'Extra High',
    'extra-high': 'Extra High',
    max: 'Max',
    ultra: 'Ultra',
  };

  const EFFORT_LABEL_BY_KEY_RU = {
    off: 'Выкл',
    none: 'Нет',
    minimal: 'Минимальный',
    low: 'Низкий',
    medium: 'Средний',
    high: 'Высокий',
    xhigh: 'Сверхвысокий',
    extra_high: 'Сверхвысокий',
    'extra-high': 'Сверхвысокий',
    max: 'Максимальный',
    ultra: 'Ультра',
  };

  const EFFORT_KEY_ALIASES = {
    'extra high': 'xhigh',
    extra_high: 'xhigh',
    'extra-high': 'xhigh',
    'x-high': 'xhigh',
    сверхвысокий: 'xhigh',
    'экстра высокий': 'xhigh',
    'экстра-высокий': 'xhigh',
    'очень высокий': 'xhigh',
    высокий: 'high',
    med: 'medium',
    средний: 'medium',
    низкий: 'low',
    минимальный: 'minimal',
    максимальный: 'max',
    макс: 'max',
    maximum: 'max',
    ультра: 'ultra',
    выкл: 'off',
    выключено: 'off',
    нет: 'none',
  };

  // Порядок строго от длинных/составных уровней к базовым (Сверхвысокий до Высокий, Extra High до High).
  // Используем Unicode-границы вместо ASCII \b, который не работает для кириллицы в JS RegExp.
  const EFFORT_MATCHERS_ORDERED = [
    {
      key: 'xhigh',
      re: /(?:^|[^\p{L}\p{N}])(?:extra[\s-]*high|x-?high|сверхвысокий|экстра[\s-]*высокий|очень\s+высокий)(?=$|[^\p{L}\p{N}])/iu,
    },
    {
      key: 'max',
      re: /(?:^|[^\p{L}\p{N}])(?:maximum|max|максимальный|макс)(?=$|[^\p{L}\p{N}])/iu,
    },
    {
      key: 'ultra',
      re: /(?:^|[^\p{L}\p{N}])(?:ultra|ультра)(?=$|[^\p{L}\p{N}])/iu,
    },
    {
      key: 'minimal',
      re: /(?:^|[^\p{L}\p{N}])(?:minimal|минимальный)(?=$|[^\p{L}\p{N}])/iu,
    },
    {
      key: 'high',
      re: /(?:^|[^\p{L}\p{N}])(?:high|высокий)(?=$|[^\p{L}\p{N}])/iu,
    },
    {
      key: 'medium',
      re: /(?:^|[^\p{L}\p{N}])(?:medium|med|средний)(?=$|[^\p{L}\p{N}])/iu,
    },
    {
      key: 'low',
      re: /(?:^|[^\p{L}\p{N}])(?:low|низкий)(?=$|[^\p{L}\p{N}])/iu,
    },
    {
      key: 'off',
      re: /(?:^|[^\p{L}\p{N}])(?:off|выключено|выкл)(?=$|[^\p{L}\p{N}])/iu,
    },
    {
      key: 'none',
      re: /(?:^|[^\p{L}\p{N}])(?:none|нет)(?=$|[^\p{L}\p{N}])/iu,
    },
  ];

  const TRAILING_EFFORT_PAREN_RE =
    /\s*\((?:extra[\s-]*high|x-?high|сверхвысокий|экстра[\s-]*высокий|очень\s+высокий|maximum|max|максимальный|макс|ultra|ультра|minimal|минимальный|high|высокий|medium|med|средний|low|низкий|off|выключено|выкл|none|нет)\)\s*$/iu;
  const ORCHESTRATOR_LABEL_RE = /^(?:orchestrator|оркестратор)(?=$|[^\p{L}\p{N}])/iu;
  const ORCHESTRATOR_ID_RE = /orchestrator/i;
  const DEFAULT_PLANNER_RE = /^(?:default|по\s+умолчанию|стандартн(?:ый|ая|ое|ые)?)(?=$|[^\p{L}\p{N}])/iu;

  /**
   * Разлепляет склеенный textContent из соседних <span> без пробела
   * (например "Gemini NeonСверхвысокий" -> "Gemini Neon Сверхвысокий",
   * "Gemini NeonExtra High" -> "Gemini Neon Extra High").
   */
  function normalizeConcatenatedText(rawText) {
    return String(rawText || '')
      .replace(/([A-Za-z0-9])([\p{Script=Cyrillic}])/gu, '$1 $2')
      .replace(/([\p{Script=Cyrillic}])([A-Za-z0-9])/gu, '$1 $2')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeEffortKey(rawKey) {
    const cleaned = normalizeConcatenatedText(rawKey).toLowerCase();
    if (Object.prototype.hasOwnProperty.call(EFFORT_KEY_ALIASES, cleaned)) {
      return EFFORT_KEY_ALIASES[cleaned];
    }
    return cleaned;
  }

  /**
   * Извлекает канонический ключ уровня размышления из произвольной RU/EN-строки
   * (включая склеенные DOM-подписи вроде "Gemini NeonСверхвысокий").
   */
  function extractEffortKeyFromText(rawText) {
    const normalized = normalizeConcatenatedText(rawText);
    if (!normalized) {
      return '';
    }
    for (let i = 0; i < EFFORT_MATCHERS_ORDERED.length; i += 1) {
      const matcher = EFFORT_MATCHERS_ORDERED[i];
      if (matcher.re.test(normalized)) {
        return matcher.key;
      }
    }
    return '';
  }

  function getEffortRank(rawKey) {
    const key = normalizeEffortKey(rawKey);
    if (Object.prototype.hasOwnProperty.call(EFFORT_RANK_BY_KEY, key)) {
      return EFFORT_RANK_BY_KEY[key];
    }
    return 50;
  }

  function formatEffortLabel(rawKey, locale = 'en') {
    const key = normalizeEffortKey(rawKey);
    const table = locale === 'ru' ? EFFORT_LABEL_BY_KEY_RU : EFFORT_LABEL_BY_KEY;
    if (Object.prototype.hasOwnProperty.call(table, key)) {
      return table[key];
    }
    const raw = String(rawKey || '').trim();
    if (!raw) {
      return '';
    }
    return raw
      .replace(/[-_]+/g, ' ')
      .replace(/(^|\s)(\p{L})/gu, (_, prefix, ch) => `${prefix}${ch.toUpperCase()}`);
  }

  function localizeTagTitle(rawTagTitle, locale = 'en') {
    const text = String(rawTagTitle || '').trim();
    if (!text) {
      return '';
    }
    if (locale === 'ru') {
      const lower = text.toLowerCase();
      if (lower === 'new') return 'Новинка';
      if (lower === 'beta') return 'Бета';
      if (lower === 'preview') return 'Превью';
    }
    return text;
  }

  function localizeGroupName(rawGroupName, locale = 'en') {
    const text = String(rawGroupName || '').trim();
    if (!text) {
      return '';
    }
    if (locale === 'ru') {
      const lower = text.toLowerCase();
      if (lower === 'recommended') return 'Рекомендуемые';
      if (lower === 'custom') return 'Пользовательские';
      if (lower === 'other') return 'Другие';
      if (lower === 'models') return 'Модели';
    }
    return text;
  }

  function stripEffortFromModelLabel(rawLabel) {
    const text = String(rawLabel || '').trim();
    if (!text) {
      return '';
    }
    return text.replace(TRAILING_EFFORT_PAREN_RE, '').trim();
  }

  function isOrchestratorModel(modelOption) {
    if (!modelOption || typeof modelOption !== 'object') {
      return false;
    }
    const modelId = String(modelOption.modelId || '');
    const label = String(modelOption.label || '');
    return ORCHESTRATOR_ID_RE.test(modelId) || ORCHESTRATOR_LABEL_RE.test(label);
  }

  function iterateMapOrObjectEntries(collection) {
    if (!collection) {
      return [];
    }
    if (typeof collection.entries === 'function') {
      return Array.from(collection.entries());
    }
    if (typeof collection === 'object') {
      return Object.entries(collection);
    }
    return [];
  }

  function isSameModelOption(firstOption, secondOption) {
    if (!firstOption || !secondOption) {
      return false;
    }
    if (firstOption.value !== undefined && secondOption.value !== undefined && firstOption.value === secondOption.value) {
      return true;
    }
    if (firstOption.modelId && secondOption.modelId && firstOption.modelId === secondOption.modelId) {
      return true;
    }
    if (firstOption.label && secondOption.label && firstOption.label === secondOption.label) {
      return true;
    }
    return false;
  }

  /**
   * Извлекает отсортированный список уровней размышления (Low -> Medium -> High -> Extra High)
   * для конкретного семейства моделей из `effortIndex` или `orchestratorPlannerIndex`.
   */
  function resolveEffortEntriesForFamily(effortIndex, familyKey, locale = 'en') {
    if (!effortIndex || !familyKey) {
      return [];
    }
    let familyMap = null;
    if (typeof effortIndex.get === 'function') {
      familyMap = effortIndex.get(familyKey);
    } else if (typeof effortIndex === 'object') {
      familyMap = effortIndex[familyKey];
    }
    if (!familyMap) {
      return [];
    }

    const entries = [];
    for (const [rawEffortKey, option] of iterateMapOrObjectEntries(familyMap)) {
      if (!option || typeof option !== 'object') {
        continue;
      }
      const key = normalizeEffortKey(rawEffortKey);
      if (!key) {
        continue;
      }
      entries.push({
        key,
        rawKey: String(rawEffortKey),
        label: formatEffortLabel(key, locale),
        rank: getEffortRank(key),
        option,
        disabled: Boolean(option.disabled),
      });
    }

    entries.sort((first, second) => {
      if (first.rank !== second.rank) {
        return first.rank - second.rank;
      }
      return first.label.localeCompare(second.label);
    });

    return entries;
  }

  /**
   * Находит семейство модели и текущий ключ уровня мышления в индексе усилий.
   */
  function findModelFamilyInEffortIndex(targetModel, effortIndex, locale = 'en') {
    if (!targetModel || !effortIndex) {
      return null;
    }
    for (const [familyKey, familyMap] of iterateMapOrObjectEntries(effortIndex)) {
      for (const [rawEffortKey, option] of iterateMapOrObjectEntries(familyMap)) {
        if (isSameModelOption(targetModel, option)) {
          return {
            familyKey: String(familyKey),
            effortKey: normalizeEffortKey(rawEffortKey),
            entries: resolveEffortEntriesForFamily(effortIndex, familyKey, locale),
          };
        }
      }
    }
    return null;
  }

  /**
   * Проверяет, полностью ли исчерпана квота модели (0% — единственный индикатор в нативном списке Antigravity).
   */
  function isQuotaExhausted(modelOption) {
    const remaining = modelOption?.quotaInfo?.remainingFraction;
    return typeof remaining === 'number' && Number.isFinite(remaining) && remaining <= 0;
  }

  /**
   * Строит дедуплицированный список семейств моделей для раздельного меню выбора модели.
   */
  function buildModelFamiliesList(modelCtx, locale = 'en') {
    const rawGroups = Array.isArray(modelCtx?.groups) ? modelCtx.groups : [];
    const effortIndex = modelCtx?.effortIndex || null;
    const selectedModel = modelCtx?.selectedModel || null;
    const orchestratorPlanners = Array.isArray(modelCtx?.orchestratorPlanners) ? modelCtx.orchestratorPlanners : [];
    const collapseOrchestrators = orchestratorPlanners.length > 0 && !modelCtx?.isModePresetsActive;
    const selectedFamilyMatch = findModelFamilyInEffortIndex(selectedModel, effortIndex);
    const isSelectedOrchestrator = collapseOrchestrators && isOrchestratorModel(selectedModel);

    const seenKeys = new Set();
    const groups = [];
    let hasAnyIcon = false;

    for (let groupIndex = 0; groupIndex < rawGroups.length; groupIndex += 1) {
      const rawGroup = rawGroups[groupIndex];
      const options = Array.isArray(rawGroup?.options) ? rawGroup.options : [];
      const items = [];

      for (let optIndex = 0; optIndex < options.length; optIndex += 1) {
        const option = options[optIndex];
        if (!option || typeof option !== 'object') {
          continue;
        }

        if (collapseOrchestrators && isOrchestratorModel(option)) {
          if (seenKeys.has('__orchestrator__')) {
            continue;
          }
          seenKeys.add('__orchestrator__');
          items.push({
            id: '__orchestrator__',
            familyKey: '__orchestrator__',
            displayName: 'Orchestrator',
            isOrchestrator: true,
            isSelected: isSelectedOrchestrator,
            defaultOption: option,
            effortEntries: [],
            hasEffort: false,
            disabled: Boolean(option.disabled),
            tagTitle: String(option.tagTitle || ''),
            tagDescription: String(option.tagDescription || option.description || ''),
            iconDetails: null,
            quotaExhausted: isQuotaExhausted(option),
          });
          continue;
        }

        const familyMatch = findModelFamilyInEffortIndex(option, effortIndex);
        if (familyMatch && familyMatch.entries.length >= 2) {
          if (seenKeys.has(familyMatch.familyKey)) {
            continue;
          }
          seenKeys.add(familyMatch.familyKey);

          const entries = familyMatch.entries;
          const isSelected = Boolean(selectedFamilyMatch && selectedFamilyMatch.familyKey === familyMatch.familyKey);
          const activeVariant = isSelected ? selectedModel : option;
          const firstWithTag = entries.find((entry) => entry.option?.tagTitle) || null;
          const firstWithDesc = entries.find((entry) => entry.option?.tagDescription || entry.option?.description) || null;
          const firstWithIcon = entries.find((entry) => entry.option?.iconDetails?.uri || entry.option?.iconDetails?.darkUri) || null;
          const iconDetails = option.iconDetails?.uri || option.iconDetails?.darkUri
            ? option.iconDetails
            : (firstWithIcon?.option?.iconDetails || null);
          if (iconDetails?.uri || iconDetails?.darkUri) {
            hasAnyIcon = true;
          }

          items.push({
            id: familyMatch.familyKey,
            familyKey: familyMatch.familyKey,
            displayName: stripEffortFromModelLabel(option.label) || String(option.label || ''),
            isOrchestrator: false,
            isSelected,
            defaultOption: option.disabled
              ? (entries.find((entry) => !entry.disabled)?.option || option)
              : option,
            effortEntries: entries,
            hasEffort: true,
            disabled: entries.every((entry) => entry.disabled),
            tagTitle: String(option.tagTitle || firstWithTag?.option?.tagTitle || ''),
            tagDescription: String(
              option.tagDescription ||
              option.description ||
              firstWithDesc?.option?.tagDescription ||
              firstWithDesc?.option?.description ||
              ''
            ),
            iconDetails,
            quotaExhausted: isQuotaExhausted(activeVariant),
          });
          continue;
        }

        const singleKey = `single:${option.modelId || option.value || option.label}`;
        if (seenKeys.has(singleKey)) {
          continue;
        }
        seenKeys.add(singleKey);

        const iconDetails = option.iconDetails?.uri || option.iconDetails?.darkUri ? option.iconDetails : null;
        if (iconDetails) {
          hasAnyIcon = true;
        }

        items.push({
          id: singleKey,
          familyKey: '',
          displayName: String(option.label || ''),
          isOrchestrator: false,
          isSelected: isSameModelOption(option, selectedModel),
          defaultOption: option,
          effortEntries: [],
          hasEffort: false,
          disabled: Boolean(option.disabled),
          tagTitle: String(option.tagTitle || ''),
          tagDescription: String(option.tagDescription || option.description || ''),
          iconDetails,
          quotaExhausted: isQuotaExhausted(option),
        });
      }

      if (items.length > 0) {
        groups.push({
          groupName: String(rawGroup?.groupName || ''),
          items,
        });
      }
    }

    const customModels = Array.isArray(modelCtx?.customModels) ? modelCtx.customModels : [];
    if (customModels.length > 0) {
      const customItems = [];
      for (let i = 0; i < customModels.length; i += 1) {
        const customOpt = customModels[i];
        if (!customOpt || typeof customOpt !== 'object') {
          continue;
        }
        const key = `custom:${customOpt.label || i}`;
        if (seenKeys.has(key)) {
          continue;
        }
        seenKeys.add(key);
        const iconDetails = customOpt.iconDetails?.uri || customOpt.iconDetails?.darkUri ? customOpt.iconDetails : null;
        if (iconDetails) {
          hasAnyIcon = true;
        }
        customItems.push({
          id: key,
          familyKey: '',
          displayName: String(customOpt.label || (locale === 'ru' ? 'Пользовательская модель' : 'Custom model')),
          isOrchestrator: false,
          isSelected: isSameModelOption(customOpt, selectedModel),
          defaultOption: customOpt,
          effortEntries: [],
          hasEffort: false,
          disabled: Boolean(customOpt.disabled),
          tagTitle: String(customOpt.tagTitle || ''),
          tagDescription: String(customOpt.tagDescription || customOpt.description || ''),
          iconDetails,
          quotaExhausted: isQuotaExhausted(customOpt),
        });
      }
      if (customItems.length > 0) {
        groups.push({ groupName: 'Custom', items: customItems });
      }
    }

    return { groups, hasAnyIcon };
  }

  /**
   * Выбирает целевой вариант модели (или планировщика Orchestrator) при смене семейства
   * с учётом политики пользователя (`preserve` / `remember` / `default`).
   */
  function resolveTargetVariantOnModelSwitch(
    targetFamilyItem,
    currentEffortKey,
    policy = 'preserve',
    rememberedByFamily = null
  ) {
    if (!targetFamilyItem) {
      return null;
    }
    if (targetFamilyItem.isOrchestrator || !Array.isArray(targetFamilyItem.effortEntries) || targetFamilyItem.effortEntries.length === 0) {
      return targetFamilyItem.defaultOption || null;
    }

    const enabledEntries = targetFamilyItem.effortEntries.filter((entry) => !entry.disabled);
    if (enabledEntries.length === 0) {
      return targetFamilyItem.defaultOption || targetFamilyItem.effortEntries[0]?.option || null;
    }

    const defaultEnabled =
      targetFamilyItem.defaultOption && !targetFamilyItem.defaultOption.disabled
        ? targetFamilyItem.defaultOption
        : enabledEntries[0].option;

    const findByKey = (rawKey) => {
      const norm = normalizeEffortKey(rawKey);
      if (!norm) {
        return null;
      }
      return enabledEntries.find((entry) => entry.key === norm)?.option || null;
    };

    const rememberedKey = targetFamilyItem.familyKey
      ? rememberedByFamily?.[targetFamilyItem.familyKey]
      : '';

    if (policy === 'default') {
      return defaultEnabled;
    }

    if (policy === 'remember') {
      const rememberedOpt = findByKey(rememberedKey);
      if (rememberedOpt) {
        return rememberedOpt;
      }
      return defaultEnabled;
    }

    // Режим по умолчанию 'preserve': сохраняем текущий уровень или мягко подбираем ближайший доступный.
    const desiredKey = normalizeEffortKey(currentEffortKey);
    if (!desiredKey) {
      return findByKey(rememberedKey) || defaultEnabled;
    }

    const exactMatch = findByKey(desiredKey);
    if (exactMatch) {
      return exactMatch;
    }

    const desiredRank = getEffortRank(desiredKey);
    let bestEntry = enabledEntries[0];
    let bestDistance = Math.abs(bestEntry.rank - desiredRank);

    for (let i = 1; i < enabledEntries.length; i += 1) {
      const candidate = enabledEntries[i];
      const distance = Math.abs(candidate.rank - desiredRank);
      const isCloser = distance < bestDistance;
      // При равном расстоянии предпочитаем более экономичный (меньший) уровень.
      const isPreferredTie = distance === bestDistance && candidate.rank < bestEntry.rank;
      if (isCloser || isPreferredTie) {
        bestEntry = candidate;
        bestDistance = distance;
      }
    }

    return bestEntry.option;
  }

  /**
   * Находит конкретную модель планировщика по тексту суффикса нативной кнопки
   * (например «Gemini Neon Extra High», «Gemini Neon Сверхвысокий» или склеенный
   * «Gemini NeonСверхвысокий»), когда `orchestratorPick.model === 0` и
   * Antigravity подставляет глобально настроенный планировщик.
   */
  function matchPlannerFromDomSuffix(planners, plannerIndex, rawDomSuffix) {
    const cleanSuffix = normalizeConcatenatedText(rawDomSuffix).toLowerCase();
    if (!cleanSuffix || !Array.isArray(planners) || planners.length === 0) {
      return null;
    }

    for (let i = 0; i < planners.length; i += 1) {
      const planner = planners[i];
      const normalizedPlannerLabel = normalizeConcatenatedText(planner.label).toLowerCase();
      const match = findModelFamilyInEffortIndex(planner, plannerIndex);
      if (match) {
        const base = normalizeConcatenatedText(stripEffortFromModelLabel(planner.label)).toLowerCase();
        const effEn = formatEffortLabel(match.effortKey, 'en').toLowerCase();
        const effRu = formatEffortLabel(match.effortKey, 'ru').toLowerCase();
        const combinedEn = effEn ? `${base} ${effEn}` : base;
        const combinedRu = effRu ? `${base} ${effRu}` : base;
        if (
          cleanSuffix === combinedEn ||
          cleanSuffix === combinedRu ||
          cleanSuffix === normalizedPlannerLabel
        ) {
          return planner;
        }
      } else if (cleanSuffix === normalizedPlannerLabel) {
        return planner;
      }
    }

    // Запасной семантический матч по базе модели + извлечённому RU/EN уровню рассуждений.
    const suffixEffortKey = extractEffortKeyFromText(cleanSuffix);
    for (let i = 0; i < planners.length; i += 1) {
      const planner = planners[i];
      const match = findModelFamilyInEffortIndex(planner, plannerIndex);
      if (!match) {
        continue;
      }
      const base = normalizeConcatenatedText(stripEffortFromModelLabel(planner.label)).toLowerCase();
      if (base && cleanSuffix.includes(base) && suffixEffortKey && suffixEffortKey === match.effortKey) {
        return planner;
      }
    }
    return null;
  }

  /**
   * Разбирает состояние Orchestrator на 2 независимых подменю (как в оригинале Antigravity):
   * 1) Планировщик (Default / Gemini Neon / Gemini Carbon / Claude Opus 5.5)
   * 2) Уровень размышления планировщика (Low / Medium / High / Extra High — если выбран не Default).
   */
  function buildOrchestratorState(modelCtx, domSuffixText = '', locale = 'en') {
    const planners = Array.isArray(modelCtx?.orchestratorPlanners) ? modelCtx.orchestratorPlanners : [];
    const plannerIndex = modelCtx?.orchestratorPlannerIndex || null;
    const defaultPlanner = modelCtx?.orchestratorDefaultPlanner || null;
    const pickedRaw = modelCtx?.orchestratorPick?.model;
    const cleanDomSuffix = normalizeConcatenatedText(domSuffixText);
    const defaultFallbackLabel = locale === 'ru' ? 'По умолчанию (Gemini Pro)' : 'Default (Gemini Pro)';

    const isExplicitDefault = pickedRaw === 'default';
    const isDomDefault = DEFAULT_PLANNER_RE.test(cleanDomSuffix);
    const hasNumericPick = typeof pickedRaw === 'number' && pickedRaw > 0;

    let isDefault = false;
    let activePlanner = null;

    if (isExplicitDefault) {
      isDefault = true;
    } else if (hasNumericPick) {
      activePlanner = planners.find((item) => item.value === pickedRaw) || defaultPlanner || planners[0] || null;
    } else if (isDomDefault) {
      isDefault = true;
    } else {
      activePlanner =
        matchPlannerFromDomSuffix(planners, plannerIndex, cleanDomSuffix) ||
        defaultPlanner ||
        planners[0] ||
        null;
      if (!activePlanner) {
        isDefault = true;
      }
    }

    const supportsDefault = isExplicitDefault || isDomDefault;
    const activeMatch = !isDefault && activePlanner
      ? findModelFamilyInEffortIndex(activePlanner, plannerIndex, locale)
      : null;

    const plannerFamilies = [];
    const seenFamilies = new Set();
    let hasAnyPlannerIcon = false;

    for (let i = 0; i < planners.length; i += 1) {
      const planner = planners[i];
      if (!planner || typeof planner !== 'object') {
        continue;
      }
      const match = findModelFamilyInEffortIndex(planner, plannerIndex, locale);
      if (match) {
        if (seenFamilies.has(match.familyKey)) {
          continue;
        }
        seenFamilies.add(match.familyKey);
        const firstWithIcon = match.entries.find((e) => e.option?.iconDetails?.uri || e.option?.iconDetails?.darkUri);
        const iconDetails = planner.iconDetails?.uri || planner.iconDetails?.darkUri
          ? planner.iconDetails
          : (firstWithIcon?.option?.iconDetails || null);
        if (iconDetails) {
          hasAnyPlannerIcon = true;
        }
        const isSelected = Boolean(!isDefault && activeMatch && activeMatch.familyKey === match.familyKey);
        const defaultOpt = (defaultPlanner && match.entries.some((e) => isSameModelOption(e.option, defaultPlanner)))
          ? defaultPlanner
          : (match.entries.find((e) => !e.disabled)?.option || planner);
        plannerFamilies.push({
          id: match.familyKey,
          familyKey: match.familyKey,
          displayName: stripEffortFromModelLabel(planner.label) || String(planner.label || ''),
          isOrchestrator: false,
          isSelected,
          defaultOption: defaultOpt,
          effortEntries: match.entries,
          hasEffort: match.entries.length >= 2,
          disabled: match.entries.every((e) => e.disabled),
          iconDetails,
          quotaExhausted: isQuotaExhausted(isSelected ? activePlanner : defaultOpt),
        });
      } else {
        const singleKey = `planner:${planner.modelId || planner.value || planner.label}`;
        if (seenFamilies.has(singleKey)) {
          continue;
        }
        seenFamilies.add(singleKey);
        const iconDetails = planner.iconDetails?.uri || planner.iconDetails?.darkUri ? planner.iconDetails : null;
        if (iconDetails) {
          hasAnyPlannerIcon = true;
        }
        plannerFamilies.push({
          id: singleKey,
          familyKey: '',
          displayName: String(planner.label || ''),
          isOrchestrator: false,
          isSelected: !isDefault && isSameModelOption(planner, activePlanner),
          defaultOption: planner,
          effortEntries: [],
          hasEffort: false,
          disabled: Boolean(planner.disabled),
          iconDetails,
          quotaExhausted: isQuotaExhausted(planner),
        });
      }
    }

    const plannerButtonLabel = isDefault
      ? (cleanDomSuffix && isDomDefault ? cleanDomSuffix : defaultFallbackLabel)
      : (activeMatch
          ? (stripEffortFromModelLabel(activePlanner.label) || String(activePlanner.label || ''))
          : String(activePlanner?.label || defaultFallbackLabel));

    const plannerButtonIcon = !isDefault && activePlanner
      ? (activePlanner.iconDetails?.uri || activePlanner.iconDetails?.darkUri ? activePlanner.iconDetails : null)
      : null;

    const hasPlannerEffort = Boolean(!isDefault && activeMatch && activeMatch.entries.length >= 2);

    return {
      isDefault,
      supportsDefault,
      defaultOptionLabel: cleanDomSuffix && isDomDefault ? cleanDomSuffix : defaultFallbackLabel,
      activePlanner,
      plannerFamilyKey: activeMatch?.familyKey || '',
      plannerButtonLabel,
      plannerButtonIcon,
      plannerFamilies,
      hasAnyPlannerIcon,
      hasPlannerEffort,
      activeEffortKey: hasPlannerEffort ? activeMatch.effortKey : '',
      effortButtonLabel: hasPlannerEffort ? formatEffortLabel(activeMatch.effortKey, locale) : '',
      effortEntries: hasPlannerEffort ? activeMatch.entries : [],
    };
  }

  /**
   * Вычисляет полное состояние UI всех раздельных кнопок (модель + подменю) для конкретного композера.
   */
  function resolveActiveViewState(modelCtx, isTriggerLocked = false, domSuffixText = '', locale = 'en') {
    const emptyPlanner = {
      visible: false,
      label: '',
      iconDetails: null,
      isDefault: false,
      supportsDefault: false,
      defaultOptionLabel: locale === 'ru' ? 'По умолчанию (Gemini Pro)' : 'Default (Gemini Pro)',
      familyKey: '',
      families: [],
      hasAnyIcon: false,
    };
    const emptyEffort = {
      visible: false,
      label: '',
      familyKey: '',
      activeEffortKey: '',
      entries: [],
      targetKind: 'model',
    };

    if (!modelCtx || typeof modelCtx !== 'object') {
      return {
        ready: false,
        isLocked: Boolean(isTriggerLocked),
        isSpecialMode: false,
        isOrchestrator: false,
        selectedModel: null,
        familyKey: '',
        modelDisplayName: '',
        shouldHideNativeSuffix: false,
        hasEffortButton: false,
        activeEffortKey: '',
        effortButtonLabel: '',
        effortEntries: [],
        plannerControl: emptyPlanner,
        effortControl: emptyEffort,
      };
    }

    const selectedModel = modelCtx.selectedModel || null;
    const isBestOfN = Boolean(modelCtx.bestOfNConfig?.isBestOfNEnabled);
    const isModePresets = Boolean(modelCtx.isModePresetsActive);
    const hideThinkingEffort = Boolean(modelCtx.hideThinkingEffort);
    const isSpecialMode = isBestOfN || isModePresets || hideThinkingEffort;

    const orchestratorPlanners = Array.isArray(modelCtx.orchestratorPlanners) ? modelCtx.orchestratorPlanners : [];
    const isOrchestrator = !isSpecialMode && orchestratorPlanners.length > 0 && isOrchestratorModel(selectedModel);

    if (isOrchestrator) {
      const orch = buildOrchestratorState(modelCtx, domSuffixText, locale);
      return {
        ready: true,
        isLocked: Boolean(isTriggerLocked),
        isSpecialMode: false,
        isOrchestrator: true,
        selectedModel,
        familyKey: '__orchestrator__',
        modelDisplayName: 'Orchestrator',
        shouldHideNativeSuffix: true,
        hasEffortButton: orch.hasPlannerEffort,
        activeEffortKey: orch.activeEffortKey,
        effortButtonLabel: orch.effortButtonLabel,
        effortEntries: orch.effortEntries,
        plannerControl: {
          visible: true,
          label: orch.plannerButtonLabel,
          iconDetails: orch.plannerButtonIcon,
          isDefault: orch.isDefault,
          supportsDefault: orch.supportsDefault,
          defaultOptionLabel: orch.defaultOptionLabel,
          familyKey: orch.plannerFamilyKey,
          families: orch.plannerFamilies,
          hasAnyIcon: orch.hasAnyPlannerIcon,
        },
        effortControl: {
          visible: orch.hasPlannerEffort,
          label: orch.effortButtonLabel,
          familyKey: orch.plannerFamilyKey,
          activeEffortKey: orch.activeEffortKey,
          entries: orch.effortEntries,
          targetKind: 'orchestrator',
        },
      };
    }

    if (isSpecialMode || !selectedModel) {
      return {
        ready: true,
        isLocked: Boolean(isTriggerLocked),
        isSpecialMode,
        isOrchestrator: false,
        selectedModel,
        familyKey: '',
        modelDisplayName: String(selectedModel?.label || ''),
        shouldHideNativeSuffix: false,
        hasEffortButton: false,
        activeEffortKey: '',
        effortButtonLabel: '',
        effortEntries: [],
        plannerControl: emptyPlanner,
        effortControl: emptyEffort,
      };
    }

    const familyMatch = findModelFamilyInEffortIndex(selectedModel, modelCtx.effortIndex, locale);
    if (!familyMatch || familyMatch.entries.length < 2) {
      return {
        ready: true,
        isLocked: Boolean(isTriggerLocked),
        isSpecialMode: false,
        isOrchestrator: false,
        selectedModel,
        familyKey: familyMatch?.familyKey || '',
        modelDisplayName: String(selectedModel.label || ''),
        shouldHideNativeSuffix: false,
        hasEffortButton: false,
        activeEffortKey: '',
        effortButtonLabel: '',
        effortEntries: [],
        plannerControl: emptyPlanner,
        effortControl: emptyEffort,
      };
    }

    const effortLabel = formatEffortLabel(familyMatch.effortKey, locale);
    return {
      ready: true,
      isLocked: Boolean(isTriggerLocked),
      isSpecialMode: false,
      isOrchestrator: false,
      selectedModel,
      familyKey: familyMatch.familyKey,
      modelDisplayName: stripEffortFromModelLabel(selectedModel.label) || String(selectedModel.label || ''),
      shouldHideNativeSuffix: true,
      hasEffortButton: true,
      activeEffortKey: familyMatch.effortKey,
      effortButtonLabel: effortLabel,
      effortEntries: familyMatch.entries,
      plannerControl: emptyPlanner,
      effortControl: {
        visible: true,
        label: effortLabel,
        familyKey: familyMatch.familyKey,
        activeEffortKey: familyMatch.effortKey,
        entries: familyMatch.entries,
        targetKind: 'model',
      },
    };
  }

  /**
   * Сверяет живой React-контекст с RU/EN DOM-подписью кнопки (`data-model-label` или склеенный textContent),
   * чтобы отфильтровать устаревший alternate-буфер React. Проверяет извлечённый ключ уровня семантически
   * (Сверхвысокий -> xhigh никогда не пересекается с Высокий -> high).
   */
  function matchesTriggerDomLabel(modelCtx, domLabel, domSuffix = '') {
    const cleanDom = normalizeConcatenatedText(domLabel).toLowerCase();
    if (!cleanDom || !modelCtx?.selectedModel) {
      return false;
    }
    const state = resolveActiveViewState(modelCtx, false, domSuffix, 'en');
    const baseName = normalizeConcatenatedText(state.modelDisplayName).toLowerCase();
    if (!baseName) {
      return false;
    }
    const baseMatches =
      cleanDom.includes(baseName) ||
      (state.isOrchestrator && ORCHESTRATOR_LABEL_RE.test(cleanDom));
    if (!baseMatches) {
      return false;
    }
    if (!state.isOrchestrator && state.effortControl.visible && state.effortControl.activeEffortKey) {
      const domEffortKey = extractEffortKeyFromText(cleanDom) || extractEffortKeyFromText(domSuffix);
      if (domEffortKey) {
        return domEffortKey === state.effortControl.activeEffortKey;
      }
      return false;
    }
    return true;
  }

  /**
   * Возвращает копию списка уровней размышления в выбранном пользователем порядке
   * для выпадающего меню ('desc' — сверху вниз от Extra High к Low, 'asc' — от Low к Extra High).
   */
  function orderEffortEntriesForMenu(effortEntries, sortOrder = 'desc') {
    const list = Array.isArray(effortEntries) ? effortEntries.slice() : [];
    const isAscending = String(sortOrder || 'desc').toLowerCase() === 'asc';
    list.sort((first, second) => {
      if (first.rank !== second.rank) {
        return isAscending ? first.rank - second.rank : second.rank - first.rank;
      }
      return first.label.localeCompare(second.label);
    });
    return list;
  }

  /**
   * Возвращает следующий/предыдущий доступный уровень мышления (для хоткея и колёсика мыши).
   */
  function resolveCycledEffort(effortEntries, currentEffortKey, direction = 1, wrap = true) {
    const enabled = (Array.isArray(effortEntries) ? effortEntries : []).filter((entry) => !entry.disabled);
    if (enabled.length < 2) {
      return null;
    }
    const currentNorm = normalizeEffortKey(currentEffortKey);
    const currentIndex = enabled.findIndex((entry) => entry.key === currentNorm);
    const baseIndex = currentIndex >= 0 ? currentIndex : 0;
    const step = direction < 0 ? -1 : 1;

    let nextIndex = baseIndex + step;
    if (wrap) {
      nextIndex = (nextIndex + enabled.length) % enabled.length;
    } else {
      nextIndex = Math.max(0, Math.min(enabled.length - 1, nextIndex));
    }
    if (nextIndex === baseIndex) {
      return null;
    }
    return enabled[nextIndex];
  }

  /**
   * Разбирает строковую комбинацию клавиш (например 'Alt+E', 'Ctrl+Shift+M') и сверяет с KeyboardEvent.
   */
  function matchesHotkey(event, rawHotkey) {
    const hotkeyText = String(rawHotkey || '').trim();
    if (!hotkeyText || !event) {
      return false;
    }
    const parts = hotkeyText.split('+').map((part) => part.trim().toLowerCase()).filter(Boolean);
    if (parts.length === 0) {
      return false;
    }

    let needCtrl = false;
    let needAlt = false;
    let needShift = false;
    let needMeta = false;
    let mainKey = '';

    for (let i = 0; i < parts.length; i += 1) {
      const token = parts[i];
      if (token === 'ctrl' || token === 'control') needCtrl = true;
      else if (token === 'alt' || token === 'option') needAlt = true;
      else if (token === 'shift') needShift = true;
      else if (token === 'meta' || token === 'cmd' || token === 'command' || token === 'win' || token === 'super') needMeta = true;
      else mainKey = token;
    }

    if (!mainKey) {
      return false;
    }
    if (
      Boolean(event.ctrlKey) !== needCtrl ||
      Boolean(event.altKey) !== needAlt ||
      Boolean(event.shiftKey) !== needShift ||
      Boolean(event.metaKey) !== needMeta
    ) {
      return false;
    }

    const eventKey = String(event.key || '').toLowerCase();
    const eventCode = String(event.code || '').toLowerCase();
    if (eventKey === mainKey) {
      return true;
    }
    if (mainKey.length === 1 && /^[a-z]$/.test(mainKey) && eventCode === `key${mainKey}`) {
      return true;
    }
    if (mainKey.length === 1 && /^[0-9]$/.test(mainKey) && eventCode === `digit${mainKey}`) {
      return true;
    }
    if (mainKey === 'space' && (eventKey === ' ' || eventCode === 'space')) {
      return true;
    }
    if (mainKey === '/' && (eventKey === '/' || eventCode === 'slash')) {
      return true;
    }
    return eventCode === mainKey;
  }

  /**
   * Проверяет, включён ли быстрый выбор удержанием («зажал → навёл → отпустил»)
   * для конкретного типа кнопки ('model' | 'planner' | 'effort').
   */
  function isPressDragEnabledForKind(modSettings, kind) {
    if (!modSettings || modSettings.pressDragSelect === false) {
      return false;
    }
    const scope = String(modSettings.pressDragScope || 'all').trim().toLowerCase();
    if (scope === 'effort') {
      return kind === 'effort';
    }
    if (scope === 'model') {
      return kind === 'model' || kind === 'planner';
    }
    return kind === 'model' || kind === 'planner' || kind === 'effort';
  }

  /**
   * Определяет итоговое действие при отпускании кнопки мыши в режиме выбора удержанием:
   * - 'select'    — курсор наведён на активный пункт меню → мгновенно применить и закрыть;
   * - 'keep-open' — обычный короткий клик по самой кнопке без захода в меню → оставить меню открытым;
   * - 'close'     — курсор увели мимо пунктов / на disabled-пункт → отменить и закрыть меню.
   */
  function resolvePressDragReleaseAction({
    hasHoveredItem = false,
    hoveredDisabled = false,
    pointerOverAnchor = false,
    enteredPopup = false,
    distancePx = 0,
    elapsedMs = 0,
    holdCancelMs = 260,
    dragThresholdPx = 10,
  } = {}) {
    if (hasHoveredItem) {
      return hoveredDisabled ? 'close' : 'select';
    }
    if (enteredPopup) {
      return 'close';
    }
    if (pointerOverAnchor) {
      return 'keep-open';
    }
    if (distancePx <= dragThresholdPx && elapsedMs <= holdCancelMs) {
      return 'keep-open';
    }
    return 'close';
  }

  /**
   * Строит SVG-путь плавной 4-лучевой звезды-искры с центром (cx, cy) и радиусом r.
   */
  function buildSparkleStarPath(cx, cy, r) {
    const c1 = r * 0.08;
    const c2 = r * 0.42;
    const fmt = (n) => Number(n.toFixed(2));
    return (
      `M${fmt(cx)} ${fmt(cy - r)}` +
      `C${fmt(cx + c1)} ${fmt(cy - c2)} ${fmt(cx + c2)} ${fmt(cy - c1)} ${fmt(cx + r)} ${fmt(cy)}` +
      `C${fmt(cx + c2)} ${fmt(cy + c1)} ${fmt(cx + c1)} ${fmt(cy + c2)} ${fmt(cx)} ${fmt(cy + r)}` +
      `C${fmt(cx - c1)} ${fmt(cy + c2)} ${fmt(cx - c2)} ${fmt(cy + c1)} ${fmt(cx - r)} ${fmt(cy)}` +
      `C${fmt(cx - c2)} ${fmt(cy - c1)} ${fmt(cx - c1)} ${fmt(cy - c2)} ${fmt(cx)} ${fmt(cy - r)}Z`
    );
  }

  /**
   * Возвращает спецификацию лаконичной 14×14 иконки-искры для каждого уровня размышления:
   * - off/none: приглушённый контурный ромб
   * - minimal:  малая спокойная контурная искра
   * - low:      малая спокойная залитая искра (мятно-бирюзовая)
   * - medium:   цельная сбалансированная звезда (сине-индиго)
   * - high:     звезда + 1 яркий спутник (тёплый янтарь — выглядит завершённо и на моделях без Extra High)
   * - xhigh:    звезда + 2 спутника (сияющий фиолетово-розовый)
   * - max/ultra: 4-искровое созвездие
   */
  function resolveEffortIconSpec(rawEffortKey) {
    const key = normalizeEffortKey(rawEffortKey);
    if (key === 'off' || key === 'none') {
      return {
        tier: 'off',
        mode: 'stroke',
        strokeWidth: 1.35,
        opacity: 0.52,
        colors: ['currentColor', 'currentColor'],
        stars: [{ cx: 8, cy: 8, r: 4.4 }],
      };
    }
    if (key === 'minimal') {
      return {
        tier: 'minimal',
        mode: 'fill',
        strokeWidth: 0,
        opacity: 0.78,
        colors: ['#94a3b8', '#64748b'],
        stars: [{ cx: 8, cy: 8, r: 3.4 }],
      };
    }
    if (key === 'low') {
      return {
        tier: 'low',
        mode: 'fill',
        strokeWidth: 0,
        opacity: 0.92,
        colors: ['#34d399', '#14b8a6'],
        stars: [{ cx: 8, cy: 8, r: 4.35 }],
      };
    }
    if (key === 'medium') {
      return {
        tier: 'medium',
        mode: 'fill',
        strokeWidth: 0,
        opacity: 1,
        colors: ['#60a5fa', '#6366f1'],
        stars: [{ cx: 8, cy: 8, r: 6.1 }],
      };
    }
    if (key === 'high') {
      return {
        tier: 'high',
        mode: 'fill',
        strokeWidth: 0,
        opacity: 1,
        colors: ['#fbbf24', '#f97316'],
        stars: [
          { cx: 6.4, cy: 9.2, r: 5.6 },
          { cx: 12.6, cy: 3.4, r: 3.0 },
        ],
      };
    }
    if (key === 'xhigh') {
      return {
        tier: 'xhigh',
        mode: 'fill',
        strokeWidth: 0,
        opacity: 1,
        colors: ['#c084fc', '#ec4899'],
        stars: [
          { cx: 6.2, cy: 9.1, r: 5.5 },
          { cx: 12.4, cy: 3.2, r: 3.0 },
          { cx: 13.1, cy: 11.9, r: 2.3 },
        ],
      };
    }
    if (key === 'max' || key === 'ultra') {
      return {
        tier: 'max',
        mode: 'fill',
        strokeWidth: 0,
        opacity: 1,
        colors: ['#e879f9', '#fb7185'],
        stars: [
          { cx: 6.8, cy: 9.0, r: 5.4 },
          { cx: 12.6, cy: 3.2, r: 2.9 },
          { cx: 13.2, cy: 12.0, r: 2.2 },
          { cx: 2.4, cy: 3.5, r: 1.9 },
        ],
      };
    }
    return {
      tier: 'default',
      mode: 'fill',
      strokeWidth: 0,
      opacity: 0.9,
      colors: ['#60a5fa', '#6366f1'],
      stars: [{ cx: 8, cy: 8, r: 5.6 }],
    };
  }

  return {
    normalizeConcatenatedText,
    normalizeEffortKey,
    extractEffortKeyFromText,
    getEffortRank,
    formatEffortLabel,
    localizeTagTitle,
    localizeGroupName,
    stripEffortFromModelLabel,
    isOrchestratorModel,
    resolveEffortEntriesForFamily,
    findModelFamilyInEffortIndex,
    buildModelFamiliesList,
    resolveTargetVariantOnModelSwitch,
    buildOrchestratorState,
    resolveActiveViewState,
    matchesTriggerDomLabel,
    orderEffortEntriesForMenu,
    resolveCycledEffort,
    matchesHotkey,
    isPressDragEnabledForKind,
    resolvePressDragReleaseAction,
    buildSparkleStarPath,
    resolveEffortIconSpec,
  };
}

// ============================================================================
// 3. Состояние рантайма мода
// ============================================================================

const core = createSeparatorCore();
const escapeHtml = ctx.dom.escapeHtml;

function getActiveLocale() {
  return ctx.i18n?.getLocale?.() === 'ru' ? 'ru' : 'en';
}

function t(ruOrMap, enOrParams, maybeParams) {
  if (typeof ctx.i18n?.t === 'function') {
    if (ruOrMap && typeof ruOrMap === 'object') {
      return ctx.i18n.t(ruOrMap, enOrParams);
    }
    return ctx.i18n.t({ ru: ruOrMap, en: enOrParams }, maybeParams);
  }
  const locale = getActiveLocale();
  const template =
    ruOrMap && typeof ruOrMap === 'object'
      ? (ruOrMap[locale] ?? ruOrMap.en ?? ruOrMap.ru ?? '')
      : (locale === 'ru' ? ruOrMap : enOrParams);
  const params = ruOrMap && typeof ruOrMap === 'object' ? enOrParams : maybeParams;
  if (!params || typeof params !== 'object') {
    return String(template || '');
  }
  return String(template || '').replace(/\{(\w+)\}/g, (_, key) =>
    params[key] !== undefined ? String(params[key]) : `{${key}}`
  );
}

let currentLocale = getActiveLocale();
let settings = ctx.settings.all();
let isDisposed = false;
let syncRafId = 0;
let lastWheelCycleAt = 0;

// Активные привязки кнопок композера: triggerEl -> binding
const triggerBindings = new Map();

// Память последнего выбранного уровня размышления по семействам моделей
let rememberedEffortsByFamily = loadRememberedEfforts();

// Состояние текущего открытого выпадающего меню (не более одного одновременно)
let activePopup = null; // { kind: 'model' | 'planner' | 'effort', trigger, anchorBtn, el, items, highlightedIndex }
let closingPopupEl = null;
let closePopupAnimTimerId = 0;

// Состояние жеста «зажал → навёл → отпустил» и защита от двойного click
let pressDragSession = null;
let suppressedClick = null; // { el, until }
let nextSvgGradSeq = 1;

// Состояние компактного тултипа
let tooltipEl = null;
let tooltipShowTimerId = 0;
let tooltipTargetEl = null;

// Подписка на Redux-стор Antigravity
let unsubscribeRedux = null;

// ============================================================================
// 4. Вспомогательные функции работы с памятью, DOM и React Fiber
// ============================================================================

function loadRememberedEfforts() {
  try {
    const raw = window.localStorage?.getItem(REMEMBERED_EFFORTS_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveRememberedEffort(familyKey, effortKey) {
  const cleanFamily = String(familyKey || '').trim();
  const cleanEffort = core.normalizeEffortKey(effortKey);
  if (!cleanFamily || !cleanEffort || cleanFamily === '__orchestrator__') {
    return;
  }
  if (rememberedEffortsByFamily[cleanFamily] === cleanEffort) {
    return;
  }
  rememberedEffortsByFamily[cleanFamily] = cleanEffort;
  try {
    window.localStorage?.setItem(
      REMEMBERED_EFFORTS_STORAGE_KEY,
      JSON.stringify(rememberedEffortsByFamily)
    );
  } catch {
    // Игнорируем ограничения квоты localStorage.
  }
}

/**
 * Считывает текст нативного суффикса подменю из `<span class="opacity-70">` внутри кнопки модели
 * (например `"Extra High"`, `"Gemini Neon Extra High"` или `"Default (Gemini Pro)"`).
 */
function readNativeTriggerSuffix(triggerEl) {
  if (!triggerEl || !triggerEl.isConnected) {
    return '';
  }
  try {
    const suffixSpans = triggerEl.querySelectorAll(':scope > span > span.opacity-70');
    if (suffixSpans.length > 0) {
      const joined = Array.from(suffixSpans, (el) => String(el.textContent || '').trim())
        .filter(Boolean)
        .join(' ')
        .trim();
      if (joined) {
        return joined;
      }
    }
  } catch {
    // Игнорируем ошибку чтения суффикса.
  }
  return '';
}

function readTriggerDomLabel(triggerEl) {
  if (!triggerEl || !triggerEl.isConnected) {
    return '';
  }
  const attrLabel = String(triggerEl.getAttribute('data-model-label') || '').trim();
  if (attrLabel) {
    return core.normalizeConcatenatedText(attrLabel);
  }
  try {
    const walker = document.createTreeWalker(triggerEl, NodeFilter.SHOW_TEXT);
    const chunks = [];
    let node = walker.nextNode();
    while (node) {
      const part = String(node.nodeValue || '').trim();
      if (part) {
        chunks.push(part);
      }
      node = walker.nextNode();
    }
    if (chunks.length > 0) {
      return core.normalizeConcatenatedText(chunks.join(' '));
    }
  } catch {
    // Fallback к textContent.
  }
  return core.normalizeConcatenatedText(triggerEl.textContent || '');
}

/**
 * Извлекает живой React-контекст селектора моделей прямо из дерева Fiber конкретной кнопки.
 * Учитывает двойную буферизацию React (`current` / `alternate`), сверяясь с RU/EN DOM-подписью
 * кнопки, чтобы никогда не вернуть устаревший контекст.
 */
function readModelContextFromTrigger(triggerEl) {
  if (!triggerEl || !triggerEl.isConnected) {
    return null;
  }
  try {
    const reactFiberKey = Object.keys(triggerEl).find((key) => key.startsWith('__reactFiber'));
    let fiber = reactFiberKey ? triggerEl[reactFiberKey] : null;
    const domLabel = readTriggerDomLabel(triggerEl);
    const domSuffix = readNativeTriggerSuffix(triggerEl);

    for (let depth = 0; depth < FIBER_WALK_MAX_DEPTH && fiber; depth += 1) {
      const value = fiber.memoizedProps?.value;
      if (
        value &&
        typeof value === 'object' &&
        value.effortIndex &&
        typeof value.setSelectedModel === 'function'
      ) {
        const altValue = fiber.alternate?.memoizedProps?.value;
        if (
          altValue &&
          altValue !== value &&
          altValue.effortIndex &&
          typeof altValue.setSelectedModel === 'function' &&
          !core.matchesTriggerDomLabel(value, domLabel, domSuffix) &&
          core.matchesTriggerDomLabel(altValue, domLabel, domSuffix)
        ) {
          return altValue;
        }
        return value;
      }
      fiber = fiber.return;
    }
  } catch {
    // React Fiber может перестраиваться в момент размонтирования узла.
  }
  return null;
}

/**
 * Создаёт элемент <img> иконки модели с выставлением `referrerPolicy = 'no-referrer'`
 * строго ДО присвоения `src`, чтобы gstatic отдавал иконку из кэша без Referer-отклонения.
 */
function createModelIconImg(iconUri, className = 'ag-cr-sep-model-icon') {
  const img = document.createElement('img');
  img.className = className;
  img.alt = '';
  img.width = 14;
  img.height = 14;
  img.draggable = false;
  img.decoding = 'sync';
  img.referrerPolicy = 'no-referrer';
  img.setAttribute('aria-hidden', 'true');
  img.setAttribute('referrerpolicy', 'no-referrer');
  img.src = iconUri;
  return img;
}

/**
 * Рендерит SVG 14×14 иконки уровня размышления с уникальным ID градиента,
 * чтобы несколько иконок на странице (кнопка + меню + сплит) не конфликтовали.
 */
function buildEffortIconSvg(rawEffortKey) {
  const spec = core.resolveEffortIconSpec(rawEffortKey);
  const paths = spec.stars.map((s) => core.buildSparkleStarPath(s.cx, s.cy, s.r));
  const useCurrentColor = spec.colors[0] === 'currentColor';
  const opacityAttr = spec.opacity < 1 ? ` opacity="${spec.opacity}"` : '';

  if (useCurrentColor) {
    const paintAttrs = spec.mode === 'stroke'
      ? `fill="none" stroke="currentColor" stroke-width="${spec.strokeWidth}" stroke-linejoin="round"`
      : 'fill="currentColor"';
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" class="ag-cr-sep-effort-icon" data-effort-tier="${spec.tier}"${opacityAttr}>` +
      paths.map((d) => `<path d="${d}" ${paintAttrs}/>`).join('') +
      '</svg>'
    );
  }

  const gradId = `ag-cr-sep-eg-${nextSvgGradSeq}`;
  nextSvgGradSeq += 1;
  const paintAttrs = spec.mode === 'stroke'
    ? `fill="none" stroke="url(#${gradId})" stroke-width="${spec.strokeWidth}" stroke-linejoin="round"`
    : `fill="url(#${gradId})"`;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" class="ag-cr-sep-effort-icon" data-effort-tier="${spec.tier}"${opacityAttr}>` +
    `<defs><linearGradient id="${gradId}" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0%" stop-color="${spec.colors[0]}"/>` +
    `<stop offset="100%" stop-color="${spec.colors[1]}"/>` +
    '</linearGradient></defs>' +
    paths.map((d) => `<path d="${d}" ${paintAttrs}/>`).join('') +
    '</svg>'
  );
}

function isTriggerLocked(triggerEl) {
  if (!triggerEl) {
    return true;
  }
  return (
    triggerEl.getAttribute('aria-disabled') === 'true' ||
    triggerEl.disabled === true
  );
}

/**
 * Подбирает правильный URL иконки модели с учётом тёмной/светлой темы окна Antigravity.
 */
function resolveIconUriForScheme(iconDetails) {
  if (!iconDetails || typeof iconDetails !== 'object') {
    return '';
  }
  const isDark = ctx.state.getColorScheme() === 'dark';
  if (isDark && iconDetails.darkUri) {
    return String(iconDetails.darkUri);
  }
  return String(iconDetails.uri || iconDetails.darkUri || '');
}

/**
 * Находит контейнер-обёртку нативной кнопки модели внутри горизонтальной группы слева.
 */
function resolveTriggerInsertionAnchor(triggerEl) {
  if (!triggerEl || !triggerEl.isConnected) {
    return null;
  }
  const noFocusWrap = triggerEl.closest?.('.no-focus-agent-input');
  if (noFocusWrap && noFocusWrap.parentElement) {
    return noFocusWrap;
  }
  if (triggerEl.parentElement && triggerEl.parentElement.parentElement) {
    return triggerEl.parentElement;
  }
  return triggerEl;
}

/**
 * Находит главную видимую кнопку модели в активном чате или на стартовом экране Home.
 */
function findPrimaryVisibleTrigger() {
  const candidates = Array.from(triggerBindings.keys());
  for (let i = 0; i < candidates.length; i += 1) {
    const trigger = candidates[i];
    if (
      trigger.isConnected &&
      !ctx.dom.isSecondaryPaneNode(trigger) &&
      ctx.dom.isVisuallyVisible(trigger, 24, 14)
    ) {
      return trigger;
    }
  }
  for (let i = 0; i < candidates.length; i += 1) {
    const trigger = candidates[i];
    if (trigger.isConnected && ctx.dom.isVisuallyVisible(trigger, 24, 14)) {
      return trigger;
    }
  }
  return null;
}

// ============================================================================
// 5. Тултип (для кнопок подменю и иконок ⓘ)
// ============================================================================

function hideTooltip() {
  if (tooltipShowTimerId) {
    window.clearTimeout(tooltipShowTimerId);
    tooltipShowTimerId = 0;
  }
  tooltipTargetEl = null;
  if (tooltipEl) {
    tooltipEl.remove();
    tooltipEl = null;
  }
}

function showTooltip(targetEl, text, kbdHint = '', delayMs = TOOLTIP_DELAY_MS) {
  if (pressDragSession) {
    hideTooltip();
    return;
  }
  const cleanText = String(text || '').trim();
  if (!targetEl || !targetEl.isConnected || !cleanText) {
    hideTooltip();
    return;
  }
  hideTooltip();
  tooltipTargetEl = targetEl;

  const mountNow = () => {
    tooltipShowTimerId = 0;
    if (isDisposed || pressDragSession || tooltipTargetEl !== targetEl || !targetEl.isConnected) {
      return;
    }
    if (activePopup && !targetEl.closest?.('.ag-cr-sep-popup')) {
      return;
    }

    const el = document.createElement('div');
    el.className = 'ag-cr-sep-tooltip';
    el.setAttribute('role', 'tooltip');
    el.setAttribute('data-ag-cr-owned', '1');
    el.innerHTML = kbdHint
      ? `<span>${escapeHtml(cleanText)}</span><span class="ag-cr-sep-tooltip-kbd">${escapeHtml(kbdHint)}</span>`
      : escapeHtml(cleanText);
    document.body.appendChild(el);
    tooltipEl = el;

    const targetRect = targetEl.getBoundingClientRect();
    const tipRect = el.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;

    let left = targetRect.left + (targetRect.width - tipRect.width) / 2;
    left = Math.max(POPUP_VIEWPORT_MARGIN_PX, Math.min(vw - tipRect.width - POPUP_VIEWPORT_MARGIN_PX, left));

    let top = targetRect.top - tipRect.height - TOOLTIP_GAP_PX;
    if (top < POPUP_VIEWPORT_MARGIN_PX) {
      top = Math.min(vh - tipRect.height - POPUP_VIEWPORT_MARGIN_PX, targetRect.bottom + TOOLTIP_GAP_PX);
    }

    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;

    window.requestAnimationFrame(() => {
      if (tooltipEl === el) {
        el.classList.add('is-visible');
      }
    });
  };

  if (delayMs <= 0) {
    mountNow();
  } else {
    tooltipShowTimerId = ctx.setTimeout(mountNow, delayMs);
  }
}

// ============================================================================
// 6. Позиционирование и управление всплывающими меню
// ============================================================================

function flushClosingPopup() {
  if (closePopupAnimTimerId) {
    window.clearTimeout(closePopupAnimTimerId);
    closePopupAnimTimerId = 0;
  }
  if (closingPopupEl) {
    try {
      closingPopupEl.remove();
    } catch {
      // Узел мог быть уже удалён.
    }
    closingPopupEl = null;
  }
}

function clearPressDragSession() {
  pressDragSession = null;
  document.documentElement.removeAttribute(DRAGGING_HTML_ATTR);
}

function markSuppressNextClick(el, durationMs = 180) {
  if (!el) {
    return;
  }
  suppressedClick = { el, until: Date.now() + durationMs };
}

function consumeSuppressedClick(el) {
  if (!suppressedClick) {
    return false;
  }
  const match = suppressedClick.el === el && Date.now() <= suppressedClick.until;
  if (match || Date.now() > suppressedClick.until) {
    suppressedClick = null;
  }
  return match;
}

function closeActivePopup({ restoreFocus = false, immediate = false } = {}) {
  clearPressDragSession();
  hideTooltip();
  flushClosingPopup();

  if (!activePopup) {
    document.documentElement.removeAttribute(POPUP_OPEN_HTML_ATTR);
    return;
  }

  const closing = activePopup;
  activePopup = null;
  document.documentElement.removeAttribute(POPUP_OPEN_HTML_ATTR);

  try {
    closing.trigger?.removeAttribute(OPEN_TRIGGER_ATTR);
    if (closing.kind !== 'model' && closing.anchorBtn) {
      closing.anchorBtn.setAttribute('aria-expanded', 'false');
    }
  } catch {
    // Элемент мог уже исчезнуть при смене чата.
  }

  const popupNode = closing.el;
  if (popupNode) {
    popupNode.classList.remove('is-visible');
    if (immediate || ctx.state.isMotionReduced()) {
      try {
        popupNode.remove();
      } catch {
        // Узел мог быть уже удалён.
      }
    } else {
      closingPopupEl = popupNode;
      closePopupAnimTimerId = ctx.setTimeout(() => {
        flushClosingPopup();
      }, 130);
    }
  }

  if (restoreFocus && closing.anchorBtn && closing.anchorBtn.isConnected) {
    try {
      closing.anchorBtn.focus({ preventScroll: true });
    } catch {
      // Игнорируем ошибку фокуса.
    }
  }
}

function positionPopupRelativeToAnchor(popupEl, anchorEl) {
  if (!popupEl || !anchorEl || !anchorEl.isConnected) {
    return;
  }
  const anchorRect = anchorEl.getBoundingClientRect();
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 720;

  popupEl.style.left = '0px';
  popupEl.style.top = '0px';
  const popupRect = popupEl.getBoundingClientRect();

  const spaceAbove = anchorRect.top - POPUP_VIEWPORT_MARGIN_PX - POPUP_GAP_PX;
  const spaceBelow = vh - anchorRect.bottom - POPUP_VIEWPORT_MARGIN_PX - POPUP_GAP_PX;
  const openBelow = popupRect.height > spaceAbove && spaceBelow > spaceAbove;

  const availableHeight = Math.max(120, Math.floor(openBelow ? spaceBelow : spaceAbove));
  popupEl.style.maxHeight = `${Math.min(460, availableHeight)}px`;

  const measuredRect = popupEl.getBoundingClientRect();
  let left = anchorRect.left;
  left = Math.max(POPUP_VIEWPORT_MARGIN_PX, Math.min(vw - measuredRect.width - POPUP_VIEWPORT_MARGIN_PX, left));

  let top;
  if (openBelow) {
    top = anchorRect.bottom + POPUP_GAP_PX;
    popupEl.classList.add('is-below');
  } else {
    top = anchorRect.top - measuredRect.height - POPUP_GAP_PX;
    if (top < POPUP_VIEWPORT_MARGIN_PX) {
      top = POPUP_VIEWPORT_MARGIN_PX;
    }
    popupEl.classList.remove('is-below');
  }

  popupEl.style.left = `${Math.round(left)}px`;
  popupEl.style.top = `${Math.round(top)}px`;
}

function setPopupHighlight(nextIndex) {
  if (!activePopup || !Array.isArray(activePopup.items) || activePopup.items.length === 0) {
    return;
  }
  const items = activePopup.items;
  for (let i = 0; i < items.length; i += 1) {
    items[i].el.classList.toggle('is-highlighted', i === nextIndex);
  }
  activePopup.highlightedIndex = nextIndex;
  if (nextIndex >= 0 && items[nextIndex]?.el?.scrollIntoView) {
    items[nextIndex].el.scrollIntoView({ block: 'nearest' });
  }
}

function movePopupHighlight(delta) {
  if (!activePopup || !Array.isArray(activePopup.items) || activePopup.items.length === 0) {
    return;
  }
  const items = activePopup.items;
  const enabledIndices = [];
  for (let i = 0; i < items.length; i += 1) {
    if (!items[i].disabled) {
      enabledIndices.push(i);
    }
  }
  if (enabledIndices.length === 0) {
    return;
  }
  const currentPos = enabledIndices.indexOf(activePopup.highlightedIndex);
  let nextPos;
  if (currentPos === -1) {
    nextPos = delta < 0 ? enabledIndices.length - 1 : 0;
  } else {
    nextPos = (currentPos + delta + enabledIndices.length) % enabledIndices.length;
  }
  setPopupHighlight(enabledIndices[nextPos]);
}

/**
 * Применяет выбранную модель через нативный `setSelectedModel` и обновляет память усилий.
 */
function applyModelOptionSelection(triggerEl, targetOption, familyKeyForMemory = '', effortKeyForMemory = '') {
  const modelCtx = readModelContextFromTrigger(triggerEl);
  if (!modelCtx || typeof modelCtx.setSelectedModel !== 'function' || !targetOption) {
    return false;
  }
  if (familyKeyForMemory && effortKeyForMemory) {
    saveRememberedEffort(familyKeyForMemory, effortKeyForMemory);
  } else {
    const match = core.findModelFamilyInEffortIndex(targetOption, modelCtx.effortIndex);
    if (match) {
      saveRememberedEffort(match.familyKey, match.effortKey);
    }
  }

  try {
    modelCtx.setSelectedModel(targetOption);
    scheduleSync();
    return true;
  } catch {
    return false;
  }
}

/**
 * Применяет выбранный планировщик Orchestrator через нативный `orchestratorPick.select`.
 */
function applyOrchestratorPlannerSelection(triggerEl, plannerValue, targetOptionForMemory = null) {
  const modelCtx = readModelContextFromTrigger(triggerEl);
  if (!modelCtx || typeof modelCtx.orchestratorPick?.select !== 'function') {
    return false;
  }
  if (targetOptionForMemory) {
    const match = core.findModelFamilyInEffortIndex(targetOptionForMemory, modelCtx.orchestratorPlannerIndex);
    if (match) {
      saveRememberedEffort(match.familyKey, match.effortKey);
    }
  }
  try {
    modelCtx.orchestratorPick.select(plannerValue);
    scheduleSync();
    return true;
  } catch {
    return false;
  }
}

/**
 * Монтирует общую оболочку меню, привязывает hover/click и плавно показывает его над кнопкой.
 */
function mountPopupShell({ kind, trigger, anchorBtn, extraClass = '', highlightInitial = false, buildContent }) {
  closeActivePopup({ immediate: true });
  hideTooltip();

  const popupEl = document.createElement('div');
  popupEl.className = `ag-cr-sep-popup ${extraClass}`.trim();
  popupEl.setAttribute('role', 'menu');
  popupEl.setAttribute('tabindex', '-1');
  popupEl.setAttribute('data-ag-cr-owned', '1');
  popupEl.setAttribute('data-ag-cr-sep-popup', kind);

  popupEl.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });
  popupEl.addEventListener('click', (event) => {
    event.stopPropagation();
  });
  popupEl.addEventListener('mouseleave', () => {
    if (activePopup && activePopup.el === popupEl) {
      setPopupHighlight(-1);
    }
  });

  const interactiveItems = [];
  buildContent(popupEl, interactiveItems);

  for (let i = 0; i < interactiveItems.length; i += 1) {
    interactiveItems[i].el?.setAttribute?.(ITEM_INDEX_ATTR, String(i));
  }

  document.body.appendChild(popupEl);
  document.documentElement.setAttribute(POPUP_OPEN_HTML_ATTR, '1');

  if (kind === 'model') {
    trigger.setAttribute(OPEN_TRIGGER_ATTR, '1');
  } else if (anchorBtn) {
    anchorBtn.setAttribute('aria-expanded', 'true');
  }

  positionPopupRelativeToAnchor(popupEl, anchorBtn);

  const selectedIndex = interactiveItems.findIndex((item) => item.selected && !item.disabled);
  activePopup = {
    kind,
    trigger,
    anchorBtn,
    el: popupEl,
    items: interactiveItems,
    highlightedIndex: highlightInitial ? selectedIndex : -1,
  };

  if (highlightInitial && selectedIndex >= 0) {
    setPopupHighlight(selectedIndex);
  }

  window.requestAnimationFrame(() => {
    if (activePopup && activePopup.el === popupEl) {
      positionPopupRelativeToAnchor(popupEl, anchorBtn);
      popupEl.classList.add('is-visible');
    }
  });
}

// ============================================================================
// 7. Нативные выпадающие меню: Thinking effort, Planner (Orchestrator) и Model
// ============================================================================

function openEffortPopup(triggerEl, effortBtnEl) {
  if (activePopup && activePopup.kind === 'effort' && activePopup.trigger === triggerEl) {
    closeActivePopup();
    return;
  }

  const modelCtx = readModelContextFromTrigger(triggerEl);
  const domSuffix = readNativeTriggerSuffix(triggerEl);
  const state = core.resolveActiveViewState(modelCtx, isTriggerLocked(triggerEl), domSuffix, currentLocale);
  const eff = state.effortControl;
  if (!state.ready || state.isLocked || !eff.visible) {
    return;
  }

  if (modelCtx?.open && typeof modelCtx.setIsOpen === 'function') {
    try {
      modelCtx.setIsOpen(false);
    } catch {
      // Игнорируем ошибку закрытия нативного меню.
    }
  }

  mountPopupShell({
    kind: 'effort',
    trigger: triggerEl,
    anchorBtn: effortBtnEl,
    extraClass: 'is-effort-menu',
    buildContent(popupEl, interactiveItems) {
      const head = document.createElement('div');
      head.className = 'ag-cr-sep-popup-head';

      const title = document.createElement('span');
      title.className = 'ag-cr-sep-popup-title';
      title.textContent = t('Уровень рассуждений', 'Thinking effort');

      const info = document.createElement('span');
      info.className = 'ag-cr-sep-info-icon';
      info.innerHTML = ICON_INFO_14;
      info.addEventListener('mouseenter', () => showTooltip(info, t(EFFORT_INFO_TOOLTIP), '', 140));
      info.addEventListener('mouseleave', hideTooltip);

      head.append(title, info);
      popupEl.appendChild(head);

      const entries = core.orderEffortEntriesForMenu(eff.entries, settings.effortSortOrder || 'desc');
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        const isSelected = entry.key === eff.activeEffortKey;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `ag-cr-sep-item has-icon-slot${isSelected ? ' is-selected' : ''}`;
        btn.setAttribute('role', 'menuitemradio');
        btn.setAttribute('aria-checked', isSelected ? 'true' : 'false');
        if (entry.disabled) {
          btn.disabled = true;
          btn.setAttribute('aria-disabled', 'true');
        }

        const leftWrap = document.createElement('span');
        leftWrap.className = 'ag-cr-sep-item-left';

        const iconSlot = document.createElement('span');
        iconSlot.className = 'ag-cr-sep-model-icon-slot';
        iconSlot.innerHTML = buildEffortIconSvg(entry.key);

        const labelSpan = document.createElement('span');
        labelSpan.className = 'ag-cr-sep-item-name';
        labelSpan.textContent = entry.label;

        leftWrap.append(iconSlot, labelSpan);
        btn.appendChild(leftWrap);

        if (isSelected) {
          const checkSpan = document.createElement('span');
          checkSpan.className = 'ag-cr-sep-check';
          checkSpan.innerHTML = ICON_CHECK;
          btn.appendChild(checkSpan);
        }

        const itemIndex = interactiveItems.length;
        const onSelect = () => {
          if (entry.disabled) {
            return;
          }
          if (!isSelected) {
            if (eff.targetKind === 'orchestrator') {
              applyOrchestratorPlannerSelection(triggerEl, entry.option.value, entry.option);
            } else {
              applyModelOptionSelection(triggerEl, entry.option, eff.familyKey, entry.key);
            }
          }
          closeActivePopup();
        };

        btn.addEventListener('mouseenter', () => {
          if (!entry.disabled) {
            setPopupHighlight(itemIndex);
          }
        });
        btn.addEventListener('click', onSelect);

        interactiveItems.push({
          el: btn,
          disabled: entry.disabled,
          selected: isSelected,
          onSelect,
        });
        popupEl.appendChild(btn);
      }
    },
  });
}

function openPlannerPopup(triggerEl, plannerBtnEl) {
  if (activePopup && activePopup.kind === 'planner' && activePopup.trigger === triggerEl) {
    closeActivePopup();
    return;
  }

  const modelCtx = readModelContextFromTrigger(triggerEl);
  const domSuffix = readNativeTriggerSuffix(triggerEl);
  const state = core.resolveActiveViewState(modelCtx, isTriggerLocked(triggerEl), domSuffix, currentLocale);
  const planner = state.plannerControl;
  if (!state.ready || state.isLocked || !planner.visible) {
    return;
  }

  if (modelCtx?.open && typeof modelCtx.setIsOpen === 'function') {
    try {
      modelCtx.setIsOpen(false);
    } catch {
      // Игнорируем ошибку закрытия нативного меню.
    }
  }

  const switchPolicy = settings.effortSwitchPolicy || 'preserve';

  mountPopupShell({
    kind: 'planner',
    trigger: triggerEl,
    anchorBtn: plannerBtnEl,
    extraClass: 'is-planner-menu',
    buildContent(popupEl, interactiveItems) {
      const head = document.createElement('div');
      head.className = 'ag-cr-sep-popup-head';

      const title = document.createElement('span');
      title.className = 'ag-cr-sep-popup-title';
      title.textContent = t('Планировщик', 'Planner');

      const info = document.createElement('span');
      info.className = 'ag-cr-sep-info-icon';
      info.innerHTML = ICON_INFO_14;
      info.addEventListener('mouseenter', () => showTooltip(info, t(PLANNER_INFO_TOOLTIP), '', 140));
      info.addEventListener('mouseleave', hideTooltip);

      head.append(title, info);
      popupEl.appendChild(head);

      // Если серверный Default (Gemini Pro) доступен для текущего оркестратора — показываем его вверху с разделителем, 1-в-1 как в Avd.
      if (planner.supportsDefault) {
        const defaultBtn = document.createElement('button');
        defaultBtn.type = 'button';
        defaultBtn.className = `ag-cr-sep-item${planner.hasAnyIcon ? ' has-icon-slot' : ''}${planner.isDefault ? ' is-selected' : ''}`;
        defaultBtn.setAttribute('role', 'menuitemradio');
        defaultBtn.setAttribute('aria-checked', planner.isDefault ? 'true' : 'false');

        const leftWrap = document.createElement('span');
        leftWrap.className = 'ag-cr-sep-item-left';
        if (planner.hasAnyIcon) {
          const emptySlot = document.createElement('span');
          emptySlot.className = 'ag-cr-sep-model-icon-slot';
          leftWrap.appendChild(emptySlot);
        }
        const labelSpan = document.createElement('span');
        labelSpan.className = 'ag-cr-sep-item-name';
        labelSpan.textContent = planner.defaultOptionLabel || t('По умолчанию (Gemini Pro)', 'Default (Gemini Pro)');
        leftWrap.appendChild(labelSpan);
        defaultBtn.appendChild(leftWrap);

        if (planner.isDefault) {
          const checkSpan = document.createElement('span');
          checkSpan.className = 'ag-cr-sep-check';
          checkSpan.innerHTML = ICON_CHECK;
          defaultBtn.appendChild(checkSpan);
        }

        const defaultIdx = interactiveItems.length;
        const onSelectDefault = () => {
          applyOrchestratorPlannerSelection(triggerEl, 'default');
          closeActivePopup();
        };
        defaultBtn.addEventListener('mouseenter', () => setPopupHighlight(defaultIdx));
        defaultBtn.addEventListener('click', onSelectDefault);
        interactiveItems.push({
          el: defaultBtn,
          disabled: false,
          selected: planner.isDefault,
          onSelect: onSelectDefault,
        });
        popupEl.appendChild(defaultBtn);

        if (planner.families.length > 0) {
          const divider = document.createElement('div');
          divider.className = 'ag-cr-sep-divider';
          popupEl.appendChild(divider);
        }
      }

      // Чистый нативный список моделей-планировщиков (1-в-1 в стилистике меню Model)
      for (let i = 0; i < planner.families.length; i += 1) {
        const item = planner.families[i];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `ag-cr-sep-item${planner.hasAnyIcon ? ' has-icon-slot' : ''}${item.isSelected ? ' is-selected' : ''}`;
        btn.setAttribute('role', 'menuitemradio');
        btn.setAttribute('aria-checked', item.isSelected ? 'true' : 'false');
        if (item.disabled) {
          btn.disabled = true;
          btn.setAttribute('aria-disabled', 'true');
        }

        const leftWrap = document.createElement('span');
        leftWrap.className = 'ag-cr-sep-item-left';

        if (planner.hasAnyIcon) {
          const iconSlot = document.createElement('span');
          iconSlot.className = 'ag-cr-sep-model-icon-slot';
          const iconUri = resolveIconUriForScheme(item.iconDetails);
          if (iconUri) {
            iconSlot.appendChild(createModelIconImg(iconUri));
          }
          leftWrap.appendChild(iconSlot);
        }

        const nameSpan = document.createElement('span');
        nameSpan.className = 'ag-cr-sep-item-name';
        nameSpan.textContent = item.displayName;
        leftWrap.appendChild(nameSpan);

        const rightWrap = document.createElement('span');
        rightWrap.className = 'ag-cr-sep-item-right';

        if (item.quotaExhausted) {
          const exhaustedIcon = document.createElement('span');
          exhaustedIcon.className = 'ag-cr-sep-quota-exhausted';
          exhaustedIcon.innerHTML = ICON_SPEED_14;
          exhaustedIcon.addEventListener('mouseenter', () => showTooltip(exhaustedIcon, t('Лимит исчерпан', 'Quota reached'), '', 120));
          exhaustedIcon.addEventListener('mouseleave', hideTooltip);
          rightWrap.appendChild(exhaustedIcon);
        }

        if (item.isSelected) {
          const checkSpan = document.createElement('span');
          checkSpan.className = 'ag-cr-sep-check';
          checkSpan.innerHTML = ICON_CHECK;
          rightWrap.appendChild(checkSpan);
        }

        btn.append(leftWrap, rightWrap);

        const itemIdx = interactiveItems.length;
        const onSelect = () => {
          if (item.disabled) {
            return;
          }
          if (item.isSelected) {
            closeActivePopup();
            return;
          }
          const targetOption = core.resolveTargetVariantOnModelSwitch(
            item,
            state.effortControl.activeEffortKey,
            switchPolicy,
            rememberedEffortsByFamily
          );
          if (targetOption) {
            applyOrchestratorPlannerSelection(triggerEl, targetOption.value, targetOption);
          }
          closeActivePopup();
        };

        btn.addEventListener('mouseenter', () => {
          if (!item.disabled) {
            setPopupHighlight(itemIdx);
          }
        });
        btn.addEventListener('click', onSelect);

        interactiveItems.push({
          el: btn,
          disabled: item.disabled,
          selected: item.isSelected,
          onSelect,
        });
        popupEl.appendChild(btn);
      }
    },
  });
}

function openModelPopup(triggerEl) {
  if (activePopup && activePopup.kind === 'model' && activePopup.trigger === triggerEl) {
    closeActivePopup();
    return;
  }

  const modelCtx = readModelContextFromTrigger(triggerEl);
  const domSuffix = readNativeTriggerSuffix(triggerEl);
  const state = core.resolveActiveViewState(modelCtx, isTriggerLocked(triggerEl), domSuffix, currentLocale);
  if (!state.ready || state.isLocked) {
    return;
  }

  // Если включены Best-of-N или Mode Presets — передаём управление нативному меню.
  if (state.isSpecialMode) {
    if (typeof modelCtx.setIsOpen === 'function') {
      modelCtx.setIsOpen(true);
    }
    return;
  }

  const { groups, hasAnyIcon } = core.buildModelFamiliesList(modelCtx, currentLocale);
  const showIconColumn = hasAnyIcon || Boolean(modelCtx.hasModelIcons);
  const showGroupHeaders = groups.length > 1;
  const switchPolicy = settings.effortSwitchPolicy || 'preserve';
  const showNativeLink = settings.showNativeMenuLink !== false && !modelCtx.hidePlanAndUsage;

  mountPopupShell({
    kind: 'model',
    trigger: triggerEl,
    anchorBtn: triggerEl,
    extraClass: 'is-model-menu',
    buildContent(popupEl, interactiveItems) {
      // Шапка: «Модель» / «Model» + кнопка обновления «↻»
      const head = document.createElement('div');
      head.className = 'ag-cr-sep-popup-head';

      const title = document.createElement('span');
      title.className = 'ag-cr-sep-popup-title';
      title.textContent = t('Модель', 'Model');
      head.appendChild(title);

      if (!modelCtx.hideHeaderRefresh && typeof modelCtx.refreshModels === 'function') {
        const refreshLabel = t('Обновить модели', 'Refresh models');
        const refreshBtn = document.createElement('button');
        refreshBtn.type = 'button';
        refreshBtn.className = 'ag-cr-sep-head-btn';
        refreshBtn.setAttribute('aria-label', refreshLabel);
        refreshBtn.innerHTML = ICON_REFRESH;
        refreshBtn.addEventListener('mouseenter', () => showTooltip(refreshBtn, refreshLabel, '', 160));
        refreshBtn.addEventListener('mouseleave', hideTooltip);
        refreshBtn.addEventListener('click', async (event) => {
          event.stopPropagation();
          refreshBtn.classList.add('is-spinning');
          const startedAt = Date.now();
          try {
            await modelCtx.refreshModels();
          } catch {
            // Игнорируем сетевые ошибки обновления списка моделей.
          } finally {
            const elapsed = Date.now() - startedAt;
            const waitMore = Math.max(0, REFRESH_SPIN_MIN_MS - elapsed);
            ctx.setTimeout(() => {
              refreshBtn.classList.remove('is-spinning');
              scheduleSync();
            }, waitMore);
          }
        });
        head.appendChild(refreshBtn);
      }

      popupEl.appendChild(head);

      // Список моделей (1-в-1 нативный стиль без чужеродных точек и вложенных подменю)
      for (let gIdx = 0; gIdx < groups.length; gIdx += 1) {
        const group = groups[gIdx];
        if (showGroupHeaders && group.groupName) {
          if (gIdx > 0) {
            const div = document.createElement('div');
            div.className = 'ag-cr-sep-divider';
            popupEl.appendChild(div);
          }
          const groupTitle = document.createElement('div');
          groupTitle.className = 'ag-cr-sep-group-label';
          groupTitle.textContent = core.localizeGroupName(group.groupName, currentLocale);
          popupEl.appendChild(groupTitle);
        }

        for (let i = 0; i < group.items.length; i += 1) {
          const item = group.items[i];
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `ag-cr-sep-item${showIconColumn ? ' has-icon-slot' : ''}${item.isSelected ? ' is-selected' : ''}`;
          btn.setAttribute('role', 'menuitemradio');
          btn.setAttribute('aria-checked', item.isSelected ? 'true' : 'false');
          if (item.disabled) {
            btn.disabled = true;
            btn.setAttribute('aria-disabled', 'true');
          }

          const leftWrap = document.createElement('span');
          leftWrap.className = 'ag-cr-sep-item-left';

          if (showIconColumn) {
            const iconSlot = document.createElement('span');
            iconSlot.className = 'ag-cr-sep-model-icon-slot';
            const iconUri = resolveIconUriForScheme(item.iconDetails);
            if (iconUri) {
              iconSlot.appendChild(createModelIconImg(iconUri));
            }
            leftWrap.appendChild(iconSlot);
          }

          const nameSpan = document.createElement('span');
          nameSpan.className = 'ag-cr-sep-item-name';
          nameSpan.textContent = item.displayName;
          leftWrap.appendChild(nameSpan);

          // Бейдж «Новинка ⓘ» / «New ⓘ» или одиночная иконка «ⓘ» — точно как в нативном Antigravity
          if (item.tagTitle) {
            const badge = document.createElement('span');
            badge.className = 'ag-cr-sep-badge';
            const badgeText = document.createElement('span');
            badgeText.textContent = core.localizeTagTitle(item.tagTitle, currentLocale);
            badge.appendChild(badgeText);

            if (item.tagDescription) {
              const info = document.createElement('span');
              info.className = 'ag-cr-sep-info-icon';
              info.innerHTML = ICON_INFO_12;
              badge.appendChild(info);
              badge.addEventListener('mouseenter', () => showTooltip(badge, item.tagDescription, '', 100));
              badge.addEventListener('mouseleave', hideTooltip);
            }
            leftWrap.appendChild(badge);
          } else if (item.tagDescription) {
            const info = document.createElement('span');
            info.className = 'ag-cr-sep-info-icon';
            info.innerHTML = ICON_INFO_14;
            info.addEventListener('mouseenter', () => showTooltip(info, item.tagDescription, '', 100));
            info.addEventListener('mouseleave', hideTooltip);
            leftWrap.appendChild(info);
          }

          const rightWrap = document.createElement('span');
          rightWrap.className = 'ag-cr-sep-item-right';

          // Нативный красный спидометр показывается ТОЛЬКО при 0% исчерпанной квоты (как Cbe в Antigravity).
          if (item.quotaExhausted) {
            const exhaustedIcon = document.createElement('span');
            exhaustedIcon.className = 'ag-cr-sep-quota-exhausted';
            exhaustedIcon.innerHTML = ICON_SPEED_14;
            exhaustedIcon.addEventListener('mouseenter', () => showTooltip(exhaustedIcon, t('Лимит исчерпан', 'Quota reached'), '', 120));
            exhaustedIcon.addEventListener('mouseleave', hideTooltip);
            rightWrap.appendChild(exhaustedIcon);
          }

          if (item.isSelected) {
            const check = document.createElement('span');
            check.className = 'ag-cr-sep-check';
            check.innerHTML = ICON_CHECK;
            rightWrap.appendChild(check);
          }

          btn.append(leftWrap, rightWrap);

          const itemIndex = interactiveItems.length;
          const onSelect = () => {
            if (item.disabled) {
              return;
            }
            if (item.isSelected) {
              closeActivePopup();
              return;
            }
            const targetOption = core.resolveTargetVariantOnModelSwitch(
              item,
              state.effortControl.activeEffortKey,
              switchPolicy,
              rememberedEffortsByFamily
            );
            if (targetOption) {
              applyModelOptionSelection(triggerEl, targetOption);
            }
            closeActivePopup();
          };

          btn.addEventListener('mouseenter', () => {
            if (!item.disabled) {
              setPopupHighlight(itemIndex);
            }
          });
          btn.addEventListener('click', onSelect);

          interactiveItems.push({
            el: btn,
            disabled: item.disabled,
            selected: item.isSelected,
            onSelect,
          });
          popupEl.appendChild(btn);
        }
      }

      // Компактный переход в полное нативное меню Antigravity (All Options)
      if (showNativeLink && typeof modelCtx.setIsOpen === 'function') {
        const divider = document.createElement('div');
        divider.className = 'ag-cr-sep-divider';
        popupEl.appendChild(divider);

        const nativeBtn = document.createElement('button');
        nativeBtn.type = 'button';
        nativeBtn.className = `ag-cr-sep-item ag-cr-sep-footer-item${showIconColumn ? ' has-icon-slot' : ''}`;
        nativeBtn.setAttribute('role', 'menuitem');

        const leftWrap = document.createElement('span');
        leftWrap.className = 'ag-cr-sep-item-left';
        const iconSlot = document.createElement('span');
        iconSlot.className = 'ag-cr-sep-model-icon-slot';
        iconSlot.innerHTML = ICON_TUNE_14;
        const textSpan = document.createElement('span');
        textSpan.className = 'ag-cr-sep-item-name';
        textSpan.textContent = t('Все параметры', 'All Options');
        leftWrap.append(iconSlot, textSpan);

        const rightWrap = document.createElement('span');
        rightWrap.className = 'ag-cr-sep-item-right';
        rightWrap.innerHTML = ICON_CHEVRON_RIGHT;

        nativeBtn.append(leftWrap, rightWrap);

        const footerIndex = interactiveItems.length;
        const onOpenNative = () => {
          closeActivePopup();
          const freshCtx = readModelContextFromTrigger(triggerEl);
          if (typeof freshCtx?.setIsOpen === 'function') {
            freshCtx.setIsOpen(true);
          }
        };

        nativeBtn.addEventListener('mouseenter', () => setPopupHighlight(footerIndex));
        nativeBtn.addEventListener('click', onOpenNative);

        interactiveItems.push({
          el: nativeBtn,
          disabled: false,
          selected: false,
          onSelect: onOpenNative,
        });
        popupEl.appendChild(nativeBtn);
      }
    },
  });
}

// ============================================================================
// 8. Монтирование и синхронизация нативных кнопок-подменю на каждом композере
// ============================================================================

function cycleEffortOnTrigger(triggerEl, direction = 1, wrap = true) {
  const modelCtx = readModelContextFromTrigger(triggerEl);
  const domSuffix = readNativeTriggerSuffix(triggerEl);
  const state = core.resolveActiveViewState(modelCtx, isTriggerLocked(triggerEl), domSuffix, currentLocale);
  const eff = state.effortControl;
  if (!state.ready || state.isLocked || !eff.visible) {
    return false;
  }
  const nextEntry = core.resolveCycledEffort(eff.entries, eff.activeEffortKey, direction, wrap);
  if (!nextEntry) {
    return false;
  }
  if (eff.targetKind === 'orchestrator') {
    return applyOrchestratorPlannerSelection(triggerEl, nextEntry.option.value, nextEntry.option);
  }
  return applyModelOptionSelection(triggerEl, nextEntry.option, eff.familyKey, nextEntry.key);
}

function shouldInterceptModelTrigger(triggerEl, event) {
  if (settings.modelMenuMode === 'native') {
    return false;
  }
  if (event?.shiftKey) {
    return false;
  }
  if (isTriggerLocked(triggerEl)) {
    return false;
  }
  const modelCtx = readModelContextFromTrigger(triggerEl);
  const domSuffix = readNativeTriggerSuffix(triggerEl);
  const state = core.resolveActiveViewState(modelCtx, false, domSuffix, currentLocale);
  return Boolean(state.ready && !state.isSpecialMode);
}

function hitTestPressDragAt(clientX, clientY) {
  if (!activePopup || !activePopup.el || !activePopup.el.isConnected) {
    return { insidePopup: false, itemIndex: -1, overAnchor: false };
  }
  const hitEl = document.elementFromPoint(clientX, clientY);
  const insidePopup = Boolean(hitEl && activePopup.el.contains(hitEl));
  let itemIndex = -1;
  if (insidePopup && hitEl) {
    const itemEl = hitEl.closest?.(`[${ITEM_INDEX_ATTR}]`);
    if (itemEl && activePopup.el.contains(itemEl)) {
      const parsed = Number.parseInt(itemEl.getAttribute(ITEM_INDEX_ATTR) || '-1', 10);
      if (Number.isInteger(parsed) && parsed >= 0 && parsed < activePopup.items.length) {
        itemIndex = parsed;
      }
    }
  }

  let overAnchor = Boolean(hitEl && activePopup.anchorBtn?.contains?.(hitEl));
  if (!overAnchor && activePopup.anchorBtn?.isConnected) {
    const rect = activePopup.anchorBtn.getBoundingClientRect();
    overAnchor =
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom;
  }

  return { insidePopup, itemIndex, overAnchor };
}

function handlePressDragButtonDown({ kind, triggerEl, anchorBtn, openFn, event }) {
  // Повторное нажатие по кнопке уже открытого меню сразу закрывает его (и подавляет последующий click).
  if (activePopup && activePopup.kind === kind && activePopup.trigger === triggerEl) {
    closeActivePopup();
    markSuppressNextClick(anchorBtn, 450);
    return true;
  }

  openFn();
  if (!activePopup || activePopup.kind !== kind || activePopup.trigger !== triggerEl) {
    return false;
  }

  pressDragSession = {
    kind,
    triggerEl,
    anchorBtn,
    popupEl: activePopup.el,
    pointerId: event.pointerId,
    downX: event.clientX,
    downY: event.clientY,
    downAt: Date.now(),
    enteredPopup: false,
    hoveredIndex: -1,
  };
  document.documentElement.setAttribute(DRAGGING_HTML_ATTR, '1');
  hideTooltip();
  return true;
}

function updatePressDragMove(clientX, clientY) {
  if (!pressDragSession || !activePopup || activePopup.el !== pressDragSession.popupEl) {
    clearPressDragSession();
    return;
  }
  const { insidePopup, itemIndex } = hitTestPressDragAt(clientX, clientY);
  if (insidePopup) {
    pressDragSession.enteredPopup = true;
  }
  const hoveredItem = itemIndex >= 0 ? activePopup.items[itemIndex] : null;
  if (hoveredItem && !hoveredItem.disabled) {
    pressDragSession.hoveredIndex = itemIndex;
    setPopupHighlight(itemIndex);
  } else {
    pressDragSession.hoveredIndex = -1;
    setPopupHighlight(-1);
  }
}

function finishPressDragRelease(event) {
  const session = pressDragSession;
  if (!session) {
    return;
  }
  if (!activePopup || activePopup.el !== session.popupEl) {
    clearPressDragSession();
    return;
  }

  const { insidePopup, itemIndex, overAnchor } = hitTestPressDragAt(event.clientX, event.clientY);
  if (insidePopup) {
    session.enteredPopup = true;
  }

  const hoveredItem = itemIndex >= 0 ? activePopup.items[itemIndex] : null;
  const distancePx = Math.hypot(event.clientX - session.downX, event.clientY - session.downY);
  const elapsedMs = Date.now() - session.downAt;

  const action = core.resolvePressDragReleaseAction({
    hasHoveredItem: Boolean(hoveredItem),
    hoveredDisabled: Boolean(hoveredItem?.disabled),
    pointerOverAnchor: overAnchor,
    enteredPopup: session.enteredPopup,
    distancePx,
    elapsedMs,
    holdCancelMs: PRESS_DRAG_HOLD_CANCEL_MS,
    dragThresholdPx: PRESS_DRAG_THRESHOLD_PX,
  });

  clearPressDragSession();

  if (action === 'select' && hoveredItem && !hoveredItem.disabled) {
    event.preventDefault();
    event.stopPropagation();
    hoveredItem.onSelect();
    return;
  }

  if (action === 'keep-open') {
    if (overAnchor) {
      markSuppressNextClick(session.anchorBtn, 160);
    }
    return;
  }

  if (overAnchor) {
    markSuppressNextClick(session.anchorBtn, 160);
  }
  closeActivePopup();
}

/**
 * Создаёт нативную кнопку-пилюлю (единый компонент для планировщика и для уровня размышления).
 */
function createSubmenuPillControl({ kind, triggerEl, onOpen, getTooltip, allowWheelCycle = false }) {
  const wrap = document.createElement('div');
  wrap.className = `ag-cr-sep-pill-wrap ag-cr-sep-${kind}-wrap no-focus-agent-input`;
  wrap.setAttribute('data-ag-cr-owned', '1');
  wrap.setAttribute('data-ag-cr-sep-control', kind);
  wrap.hidden = true;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `ag-cr-sep-pill-btn ag-cr-sep-${kind}-btn`;
  btn.setAttribute('data-no-drag', '');
  btn.setAttribute('aria-haspopup', 'menu');
  btn.setAttribute('aria-expanded', 'false');

  const iconHost = document.createElement('span');
  iconHost.style.display = 'none';

  const labelEl = document.createElement('span');
  labelEl.className = 'ag-cr-sep-pill-label';

  btn.append(iconHost, labelEl);
  btn.insertAdjacentHTML('beforeend', ICON_CHEVRON_DOWN);
  wrap.appendChild(btn);

  btn.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || btn.disabled) {
      return;
    }
    event.preventDefault();
    if (core.isPressDragEnabledForKind(settings, kind)) {
      event.stopPropagation();
      handlePressDragButtonDown({
        kind,
        triggerEl,
        anchorBtn: btn,
        openFn: () => onOpen(triggerEl, btn),
        event,
      });
    }
  });

  btn.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });

  btn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (consumeSuppressedClick(btn)) {
      return;
    }
    onOpen(triggerEl, btn);
  });

  btn.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      onOpen(triggerEl, btn);
    }
  });

  btn.addEventListener('mouseenter', () => {
    if (activePopup) {
      return;
    }
    const tip = getTooltip();
    if (tip?.text) {
      showTooltip(btn, tip.text, tip.kbd || '');
    }
  });

  btn.addEventListener('mouseleave', hideTooltip);

  if (allowWheelCycle) {
    btn.addEventListener(
      'wheel',
      (event) => {
        if (!settings.wheelCyclesEffort || activePopup) {
          return;
        }
        const now = Date.now();
        if (now - lastWheelCycleAt < WHEEL_CYCLE_COOLDOWN_MS) {
          event.preventDefault();
          return;
        }
        const direction = event.deltaY < 0 ? 1 : -1;
        if (cycleEffortOnTrigger(triggerEl, direction, false)) {
          lastWheelCycleAt = now;
          event.preventDefault();
        }
      },
      { passive: false }
    );
  }

  let currentIconSig = '';
  function setLeadingIcon(iconDetails) {
    const nextUri = resolveIconUriForScheme(iconDetails);
    const sig = nextUri ? `img:${nextUri}` : '';
    if (sig === currentIconSig) {
      return;
    }
    currentIconSig = sig;
    iconHost.innerHTML = '';
    if (nextUri) {
      iconHost.style.display = 'inline-flex';
      iconHost.appendChild(createModelIconImg(nextUri, 'ag-cr-sep-pill-icon'));
      btn.classList.add('has-leading-icon');
    } else {
      iconHost.style.display = 'none';
      btn.classList.remove('has-leading-icon');
    }
  }

  function setLeadingEffortIcon(effortKey) {
    const norm = core.normalizeEffortKey(effortKey);
    const sig = norm ? `effort:${norm}` : '';
    if (sig === currentIconSig) {
      return;
    }
    currentIconSig = sig;
    iconHost.innerHTML = '';
    if (norm) {
      iconHost.style.display = 'inline-flex';
      iconHost.innerHTML = buildEffortIconSvg(norm);
      btn.classList.add('has-leading-icon');
    } else {
      iconHost.style.display = 'none';
      btn.classList.remove('has-leading-icon');
    }
  }

  return { wrap, btn, labelEl, setLeadingIcon, setLeadingEffortIcon };
}

function bindTrigger(triggerEl) {
  if (triggerBindings.has(triggerEl)) {
    return triggerBindings.get(triggerEl);
  }

  const undecorate = ctx.dom.decorate(triggerEl, 'composer:model-selector');
  triggerEl.setAttribute(BOUND_TRIGGER_ATTR, '1');

  const plannerCtrl = createSubmenuPillControl({
    kind: 'planner',
    triggerEl,
    onOpen: openPlannerPopup,
    getTooltip: () => ({ text: t('Планировщик Orchestrator', 'Orchestrator planner') }),
    allowWheelCycle: false,
  });

  const effortCtrl = createSubmenuPillControl({
    kind: 'effort',
    triggerEl,
    onOpen: openEffortPopup,
    getTooltip: () => ({
      text: t('Уровень рассуждений', 'Thinking effort'),
      kbd: settings.cycleEffortHotkey ? String(settings.cycleEffortHotkey) : '',
    }),
    allowWheelCycle: true,
  });

  const onPointerDownCapture = (event) => {
    if (event.button !== 0) {
      return;
    }
    if (!shouldInterceptModelTrigger(triggerEl, event)) {
      if (activePopup) {
        closeActivePopup();
      }
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    event.stopPropagation();
    if (core.isPressDragEnabledForKind(settings, 'model')) {
      handlePressDragButtonDown({
        kind: 'model',
        triggerEl,
        anchorBtn: triggerEl,
        openFn: () => openModelPopup(triggerEl),
        event,
      });
    }
  };

  const onMouseDownCapture = (event) => {
    if (event.button !== 0) {
      return;
    }
    if (!shouldInterceptModelTrigger(triggerEl, event)) {
      if (activePopup) {
        closeActivePopup();
      }
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    event.stopPropagation();
  };

  const onClickCapture = (event) => {
    if (!shouldInterceptModelTrigger(triggerEl, event)) {
      if (activePopup) {
        closeActivePopup();
      }
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    event.stopPropagation();
    if (consumeSuppressedClick(triggerEl)) {
      return;
    }
    openModelPopup(triggerEl);
  };

  const onKeyDownCapture = (event) => {
    if (!['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
      return;
    }
    if (!shouldInterceptModelTrigger(triggerEl, event)) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    event.stopPropagation();
    openModelPopup(triggerEl);
  };

  triggerEl.addEventListener('pointerdown', onPointerDownCapture, true);
  triggerEl.addEventListener('mousedown', onMouseDownCapture, true);
  triggerEl.addEventListener('click', onClickCapture, true);
  triggerEl.addEventListener('keydown', onKeyDownCapture, true);

  const triggerObserver = new MutationObserver(() => {
    scheduleSync();
  });
  triggerObserver.observe(triggerEl, {
    attributes: true,
    attributeFilter: ['data-model-label', 'aria-disabled', 'aria-expanded'],
    childList: true,
    subtree: true,
  });

  const binding = {
    triggerEl,
    plannerCtrl,
    effortCtrl,
    lastSignature: '',
    dispose() {
      try {
        triggerObserver.disconnect();
      } catch {
        // Обсервер мог быть уже отключён.
      }
      try {
        triggerEl.removeEventListener('pointerdown', onPointerDownCapture, true);
        triggerEl.removeEventListener('mousedown', onMouseDownCapture, true);
        triggerEl.removeEventListener('click', onClickCapture, true);
        triggerEl.removeEventListener('keydown', onKeyDownCapture, true);
        triggerEl.removeAttribute(BOUND_TRIGGER_ATTR);
        triggerEl.removeAttribute(SPLIT_TRIGGER_ATTR);
        triggerEl.removeAttribute(OPEN_TRIGGER_ATTR);
      } catch {
        // Кнопка могла быть уже удалена из DOM.
      }
      try {
        plannerCtrl.wrap.remove();
        effortCtrl.wrap.remove();
      } catch {
        // Обёртки могли быть уже удалены.
      }
      try {
        undecorate();
      } catch {
        // Игнорируем ошибку снятия декорации.
      }
    },
  };

  triggerBindings.set(triggerEl, binding);
  return binding;
}

function syncBinding(binding) {
  const { triggerEl, plannerCtrl, effortCtrl } = binding;
  if (!triggerEl || !triggerEl.isConnected) {
    return;
  }

  // Гарантируем порядок слева направо: [Модель ⌄] -> [Планировщик ⌄ (если Orchestrator)] -> [Effort ⌄]
  const anchor = resolveTriggerInsertionAnchor(triggerEl);
  if (anchor && anchor.parentElement) {
    const parent = anchor.parentElement;
    if (plannerCtrl.wrap.parentElement !== parent || anchor.nextElementSibling !== plannerCtrl.wrap) {
      parent.insertBefore(plannerCtrl.wrap, anchor.nextElementSibling);
    }
    if (effortCtrl.wrap.parentElement !== parent || plannerCtrl.wrap.nextElementSibling !== effortCtrl.wrap) {
      parent.insertBefore(effortCtrl.wrap, plannerCtrl.wrap.nextElementSibling);
    }
  }

  const modelCtx = readModelContextFromTrigger(triggerEl);
  const domSuffix = readNativeTriggerSuffix(triggerEl);
  const locked = isTriggerLocked(triggerEl);
  const state = core.resolveActiveViewState(modelCtx, locked, domSuffix, currentLocale);

  if (state.ready && state.effortControl.visible && state.effortControl.familyKey && state.effortControl.activeEffortKey) {
    saveRememberedEffort(state.effortControl.familyKey, state.effortControl.activeEffortKey);
  }

  const planner = state.plannerControl;
  const effort = state.effortControl;
  const isMutedTone = settings.effortButtonTone === 'muted';
  const plannerIconSig = resolveIconUriForScheme(planner.iconDetails);

  const signature = [
    currentLocale,
    state.ready ? '1' : '0',
    state.shouldHideNativeSuffix ? '1' : '0',
    state.isLocked ? '1' : '0',
    planner.visible ? '1' : '0',
    planner.label,
    plannerIconSig,
    effort.visible ? '1' : '0',
    effort.activeEffortKey,
    effort.label,
    isMutedTone ? 'm' : 'n',
  ].join('|');

  if (signature === binding.lastSignature) {
    return;
  }
  binding.lastSignature = signature;

  if (state.ready && state.shouldHideNativeSuffix) {
    triggerEl.setAttribute(SPLIT_TRIGGER_ATTR, '1');
  } else {
    triggerEl.removeAttribute(SPLIT_TRIGGER_ATTR);
  }

  // Кнопка 2: Планировщик Orchestrator (видна только при выбранном Orchestrator)
  if (state.ready && planner.visible) {
    plannerCtrl.wrap.hidden = false;
    plannerCtrl.labelEl.textContent = planner.label;
    plannerCtrl.setLeadingIcon(planner.iconDetails);
    plannerCtrl.btn.disabled = state.isLocked;
    plannerCtrl.btn.setAttribute('aria-disabled', state.isLocked ? 'true' : 'false');
    plannerCtrl.btn.setAttribute(
      'aria-label',
      t(
        {
          ru: 'Планировщик Orchestrator, текущий: {label}',
          en: 'Orchestrator planner, current: {label}',
        },
        { label: planner.label }
      )
    );
  } else {
    plannerCtrl.wrap.hidden = true;
    if (activePopup && activePopup.kind === 'planner' && activePopup.trigger === triggerEl) {
      closeActivePopup();
    }
  }

  // Кнопка 2 (для обычных моделей) или Кнопка 3 (для Orchestrator): Уровень размышления
  if (state.ready && effort.visible) {
    effortCtrl.wrap.hidden = false;
    effortCtrl.labelEl.textContent = effort.label;
    effortCtrl.setLeadingEffortIcon(effort.activeEffortKey);
    effortCtrl.btn.classList.toggle('is-muted', isMutedTone);
    effortCtrl.btn.disabled = state.isLocked;
    effortCtrl.btn.setAttribute('aria-disabled', state.isLocked ? 'true' : 'false');
    effortCtrl.btn.setAttribute(
      'aria-label',
      t(
        {
          ru: 'Уровень рассуждений, текущий: {label}',
          en: 'Thinking effort, current: {label}',
        },
        { label: effort.label }
      )
    );
  } else {
    effortCtrl.wrap.hidden = true;
    if (activePopup && activePopup.kind === 'effort' && activePopup.trigger === triggerEl) {
      closeActivePopup();
    }
  }
}

function syncAllTriggers() {
  if (isDisposed) {
    return;
  }

  for (const [triggerEl, binding] of Array.from(triggerBindings.entries())) {
    if (!triggerEl.isConnected) {
      if (activePopup && activePopup.trigger === triggerEl) {
        closeActivePopup({ immediate: true });
      }
      binding.dispose();
      triggerBindings.delete(triggerEl);
    }
  }

  const triggers = document.querySelectorAll(MODEL_SELECTOR_TRIGGER_SELECTOR);
  for (let i = 0; i < triggers.length; i += 1) {
    const triggerEl = triggers[i];
    if (!triggerEl || !triggerEl.isConnected) {
      continue;
    }
    const binding = bindTrigger(triggerEl);
    syncBinding(binding);
  }

  if (activePopup) {
    const anchorAlive = activePopup.anchorBtn?.isConnected && ctx.dom.isVisuallyVisible(activePopup.anchorBtn, 16, 12);
    if (!anchorAlive) {
      closeActivePopup();
    }
  }
}

function scheduleSync() {
  if (isDisposed || syncRafId) {
    return;
  }
  syncRafId = window.requestAnimationFrame(() => {
    syncRafId = 0;
    syncAllTriggers();
  });
}

// ============================================================================
// 9. Глобальные обработчики событий, горячие клавиши и подписки
// ============================================================================

function attachReduxWatcher() {
  if (unsubscribeRedux) {
    return;
  }
  const store = ctx.state.findReduxStore();
  if (!store || typeof store.subscribe !== 'function') {
    return;
  }
  let lastSelectionRef = store.getState?.()?.modelSelection;
  let lastUserStatusRef = store.getState?.()?.userStatus;
  unsubscribeRedux = store.subscribe(() => {
    if (isDisposed) {
      return;
    }
    const nextState = store.getState?.();
    if (
      nextState?.modelSelection !== lastSelectionRef ||
      nextState?.userStatus !== lastUserStatusRef
    ) {
      lastSelectionRef = nextState?.modelSelection;
      lastUserStatusRef = nextState?.userStatus;
      scheduleSync();
    }
  });
  ctx.onDispose(() => {
    if (unsubscribeRedux) {
      try {
        unsubscribeRedux();
      } catch {
        // Игнорируем ошибку отписки от Redux.
      }
      unsubscribeRedux = null;
    }
  });
}

ctx.addEventListener(
  document,
  'pointerdown',
  (event) => {
    if (!activePopup) {
      return;
    }
    const target = event.target;
    if (activePopup.el.contains(target)) {
      return;
    }
    if (activePopup.anchorBtn && activePopup.anchorBtn.contains(target)) {
      return;
    }
    closeActivePopup();
  },
  true
);

ctx.addEventListener(
  window,
  'pointermove',
  (event) => {
    if (!pressDragSession) {
      return;
    }
    if (event.pointerId !== undefined && pressDragSession.pointerId !== undefined && event.pointerId !== pressDragSession.pointerId) {
      return;
    }
    if (event.pointerType === 'mouse' && typeof event.buttons === 'number' && (event.buttons & 1) === 0) {
      finishPressDragRelease(event);
      return;
    }
    updatePressDragMove(event.clientX, event.clientY);
  },
  true
);

ctx.addEventListener(
  window,
  'pointerup',
  (event) => {
    if (!pressDragSession) {
      return;
    }
    if (event.pointerId !== undefined && pressDragSession.pointerId !== undefined && event.pointerId !== pressDragSession.pointerId) {
      return;
    }
    finishPressDragRelease(event);
  },
  true
);

ctx.addEventListener(
  window,
  'pointercancel',
  () => {
    if (!pressDragSession) {
      return;
    }
    const wasDragged = pressDragSession.enteredPopup;
    clearPressDragSession();
    if (wasDragged) {
      closeActivePopup();
    }
  },
  true
);

ctx.addEventListener(
  document,
  'keydown',
  (event) => {
    if (isDisposed) {
      return;
    }

    if (activePopup) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeActivePopup({ restoreFocus: true });
        return;
      }
      if (event.key === 'Tab') {
        closeActivePopup();
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        event.stopImmediatePropagation();
        movePopupHighlight(1);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopImmediatePropagation();
        movePopupHighlight(-1);
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        event.stopImmediatePropagation();
        const firstEnabled = activePopup.items.findIndex((item) => !item.disabled);
        if (firstEnabled >= 0) {
          setPopupHighlight(firstEnabled);
        }
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        event.stopImmediatePropagation();
        for (let i = activePopup.items.length - 1; i >= 0; i -= 1) {
          if (!activePopup.items[i].disabled) {
            setPopupHighlight(i);
            break;
          }
        }
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        const current = activePopup.items[activePopup.highlightedIndex];
        if (current && !current.disabled) {
          event.preventDefault();
          event.stopImmediatePropagation();
          current.onSelect();
          return;
        }
      }
    }

    const activeEl = document.activeElement;
    if (activeEl?.closest?.('[role="dialog"], .ag-cr-settings-root')) {
      return;
    }

    const isModelToggleShortcut =
      settings.modelMenuMode !== 'native' &&
      !event.altKey &&
      !event.shiftKey &&
      (event.ctrlKey || event.metaKey) &&
      (event.code === 'Slash' || event.key === '/');
    if (isModelToggleShortcut) {
      const primaryTrigger = findPrimaryVisibleTrigger();
      if (primaryTrigger && shouldInterceptModelTrigger(primaryTrigger, event)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        openModelPopup(primaryTrigger);
        return;
      }
    }

    if (settings.cycleEffortHotkey && core.matchesHotkey(event, settings.cycleEffortHotkey)) {
      const primaryTrigger = findPrimaryVisibleTrigger();
      if (primaryTrigger && cycleEffortOnTrigger(primaryTrigger, 1, true)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }
  },
  true
);

ctx.addEventListener(window, 'resize', () => {
  if (activePopup) {
    positionPopupRelativeToAnchor(activePopup.el, activePopup.anchorBtn);
  }
});

ctx.addEventListener(window, 'blur', () => {
  if (activePopup) {
    closeActivePopup();
  }
});

ctx.observeMutation(
  document.body,
  (mutations) => {
    for (let i = 0; i < mutations.length; i += 1) {
      const mutation = mutations[i];
      if (mutation.addedNodes.length > 0 || mutation.removedNodes.length > 0) {
        let relevant = false;
        for (let j = 0; j < mutation.addedNodes.length; j += 1) {
          const node = mutation.addedNodes[j];
          if (node.nodeType === 1 && !node.hasAttribute?.('data-ag-cr-owned')) {
            if (
              node.matches?.(MODEL_SELECTOR_TRIGGER_SELECTOR) ||
              node.querySelector?.(MODEL_SELECTOR_TRIGGER_SELECTOR)
            ) {
              relevant = true;
              break;
            }
          }
        }
        if (!relevant) {
          for (const triggerEl of triggerBindings.keys()) {
            if (!triggerEl.isConnected) {
              relevant = true;
              break;
            }
          }
        }
        if (relevant) {
          scheduleSync();
          return;
        }
      }
    }
  },
  { childList: true, subtree: true }
);

ctx.settings.onChange((nextSettings) => {
  settings = { ...nextSettings };
  closeActivePopup();
  for (const binding of triggerBindings.values()) {
    binding.lastSignature = '';
  }
  scheduleSync();
});

ctx.i18n?.onChange?.((nextLocale) => {
  currentLocale = nextLocale === 'ru' ? 'ru' : 'en';
  closeActivePopup();
  for (const binding of triggerBindings.values()) {
    binding.lastSignature = '';
  }
  scheduleSync();
});

ctx.setInterval(() => {
  attachReduxWatcher();
  syncAllTriggers();
}, SYNC_HEARTBEAT_INTERVAL_MS);

ctx.onDispose(() => {
  isDisposed = true;
  if (syncRafId) {
    window.cancelAnimationFrame(syncRafId);
    syncRafId = 0;
  }
  closeActivePopup({ immediate: true });
  hideTooltip();
  document.querySelectorAll('[data-ag-cr-sep-popup]').forEach((node) => {
    try {
      node.remove();
    } catch {
      // Узел мог быть уже удалён.
    }
  });
  for (const binding of triggerBindings.values()) {
    binding.dispose();
  }
  triggerBindings.clear();
  suppressedClick = null;
  document.documentElement.removeAttribute(POPUP_OPEN_HTML_ATTR);
  document.documentElement.removeAttribute(DRAGGING_HTML_ATTR);
});

attachReduxWatcher();
syncAllTriggers();

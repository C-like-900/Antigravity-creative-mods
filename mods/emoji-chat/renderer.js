// ============================================================================
// Emoji Chat — Клиентский рендерер для Antigravity Creative
//
// Автоматически подбирает и отображает эмодзи через разделитель перед
// названием каждого чата в левом сайдбаре и в шапке открытого диалога:
// - не изменяет названия чатов в базе Antigravity (чистый UI-слой);
// - синхронно (0 мс, до отрисовки кадра) вставляет кэшированные эмодзи при
//   раскрытии "Show N More", сворачивании/разворачивании проектов и переключениях;
// - фоново предпрогревает скрытые в Redux чаты, чтобы при раскрытии они уже были готовы;
// - при переименовании скрывает префикс на время редактирования, а после
//   сохранения нового названия автоматически переосмысляет эмодзи;
// - добавляет пункт «Change Emoji» под «Rename» в меню троеточия чата для
//   повторного автоподбора нового эмодзи по контексту;
// - при выключении мода бесследно удаляет все вставленные узлы.
// ============================================================================

// ============================================================================
// 1. Чистое тестируемое ядро (проверяется также в изолированной Node VM)
// ============================================================================

function createEmojiChatCore() {
  const FALLBACK_RETRY_COOLDOWN_MS = 5 * 60 * 1000;
  const FAILED_REQUEST_COOLDOWN_MS = 30 * 1000;
  const DEFAULT_MAX_AVOID_HISTORY = 8;

  const PLACEHOLDER_TITLE_RE =
    /^(?:\(?(?:untitled|без\s+названия)\)?|new\s+(?:conversation|chat|thread)|untitled(?:\s+(?:conversation|chat|thread))?|новый\s+(?:разговор|диалог|чат)|новая\s+беседа|(?:беседа|разговор|диалог|чат)\s+без\s+названия|(?:generating|loading|creating|генерация|создание|загрузка)(?:\.{1,3}|…)?|\.{2,}|…+|新对话|新しい会話)$/iu;

  const SEPARATOR_SPECS = {
    dot: { char: '·', className: 'ag-cr-ec-sep-dot' },
    pipe: { char: '│', className: 'ag-cr-ec-sep-pipe' },
    dash: { char: '—', className: 'ag-cr-ec-sep-dash' },
    colon: { char: ':', className: 'ag-cr-ec-sep-colon' },
    space: { char: '', className: 'ag-cr-ec-sep-space' },
  };

  /**
   * Нормализует заголовок чата в стабильный ключ для отслеживания переименований.
   */
  function normalizeTitleKey(rawTitle) {
    return String(rawTitle || '')
      .normalize('NFKC')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  /**
   * Возвращает true, если строка является пустой или временной заглушкой нового чата,
   * для которой ещё рано подбирать смысловой эмодзи.
   */
  function isPlaceholderTitle(rawTitle) {
    const cleaned = String(rawTitle || '').replace(/\s+/g, ' ').trim();
    if (!cleaned) {
      return true;
    }
    return PLACEHOLDER_TITLE_RE.test(cleaned);
  }

  /**
   * Возвращает символ и CSS-класс модификатора для выбранного стиля разделителя.
   */
  function getSeparatorSpec(separatorStyle) {
    return SEPARATOR_SPECS[separatorStyle] || SEPARATOR_SPECS.dot;
  }

  /**
   * Добавляет показанный эмодзи в компактную историю исключений для повторных кликов «Change Emoji».
   */
  function appendAvoidedEmoji(historyList, emoji, maxHistory = DEFAULT_MAX_AVOID_HISTORY) {
    const cleanEmoji = String(emoji || '').trim();
    const base = Array.isArray(historyList) ? historyList.filter((item) => typeof item === 'string' && item.trim()) : [];
    if (!cleanEmoji) {
      return base.slice(-maxHistory);
    }
    const filtered = base.filter((item) => item !== cleanEmoji);
    filtered.push(cleanEmoji);
    return filtered.slice(-maxHistory);
  }

  /**
   * Извлекает короткое имя проекта из file:// URI или файлового пути.
   */
  function extractProjectNameFromUri(rawUri) {
    if (typeof rawUri !== 'string' || !rawUri.trim()) {
      return '';
    }
    let decoded = rawUri.trim().replace(/^file:\/+/i, '');
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // Игнорируем некорректную %-последовательность
    }
    decoded = decoded.replace(/\\/g, '/').replace(/\/+$/, '');
    const parts = decoded.split('/').filter(Boolean);
    return parts.length > 0 ? parts[parts.length - 1] : '';
  }

  /**
   * Преобразует protobuf Timestamp (`{ seconds, nanos }`) или ISO-строку в epoch ms.
   */
  function readSummaryTimestampMs(rawTimestamp) {
    if (!rawTimestamp) {
      return 0;
    }
    if (typeof rawTimestamp === 'number' && Number.isFinite(rawTimestamp)) {
      return rawTimestamp > 1e11 ? rawTimestamp : rawTimestamp * 1000;
    }
    if (typeof rawTimestamp === 'string') {
      const parsed = Date.parse(rawTimestamp);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    if (typeof rawTimestamp === 'object' && rawTimestamp.seconds !== undefined) {
      const sec = Number(rawTimestamp.seconds);
      return Number.isFinite(sec) ? sec * 1000 : 0;
    }
    return 0;
  }

  /**
   * Решает, нужно ли запросить подбор/переосмысление эмодзи на бэкенде.
   * Возвращает `{ needed, isRename }`.
   */
  function evaluateResolutionNeed({
    titleKey,
    cachedEntry,
    inFlightTitleKey,
    lastFailedAtMs = 0,
    nowMs = Date.now(),
    reduxTitleKey = '',
    summaryStoreLoaded = false,
    everHadSummaryStore = false,
    wasRecentlyEdited = false,
  }) {
    if (!titleKey) {
      return { needed: false, isRename: false };
    }
    if (inFlightTitleKey && inFlightTitleKey === titleKey) {
      return { needed: false, isRename: false };
    }

    const isRename = Boolean(cachedEntry && cachedEntry.titleKey && cachedEntry.titleKey !== titleKey);
    if (isRename) {
      // Защита от ложного массового ренейма при временном сбросе Redux trajectorySummaries
      // (когда Antigravity на секунду рендерит системную заглушку вроде «Беседа без названия»):
      // переосмысляем эмодзи только если Redux подтвердил новое название или чат редактировали вручную.
      if (summaryStoreLoaded) {
        if (reduxTitleKey !== titleKey && !wasRecentlyEdited) {
          return { needed: false, isRename: false };
        }
      } else if (everHadSummaryStore && !wasRecentlyEdited) {
        return { needed: false, isRename: false };
      }
      return { needed: true, isRename: true };
    }

    // Если Redux-стор загружен, но у чата там ещё нет реального названия — это системная заглушка
    if (!cachedEntry && summaryStoreLoaded && !reduxTitleKey && !wasRecentlyEdited) {
      return { needed: false, isRename: false };
    }

    if (cachedEntry && cachedEntry.emoji && cachedEntry.titleKey === titleKey) {
      if (cachedEntry.source === 'ai') {
        return { needed: false, isRename: false };
      }
      const fallbackAgeMs = nowMs - Number(cachedEntry.cachedAtMs || 0);
      if (fallbackAgeMs < FALLBACK_RETRY_COOLDOWN_MS) {
        return { needed: false, isRename: false };
      }
    }

    if (lastFailedAtMs > 0 && nowMs - lastFailedAtMs < FAILED_REQUEST_COOLDOWN_MS) {
      return { needed: false, isRename: false };
    }

    return { needed: true, isRename: false };
  }

  /**
   * Отбирает свежие не-архивные чаты из Redux summaries для проактивного предпрогрева кэша,
   * чтобы скрытые за "Show N More" или в свёрнутых проектах чаты открывались уже с эмодзи.
   */
  function selectPrewarmCandidates(summaryMap, maxCount = 60) {
    if (!summaryMap || typeof summaryMap !== 'object') {
      return [];
    }
    const candidates = [];
    const keys = Object.keys(summaryMap);

    for (let i = 0; i < keys.length; i += 1) {
      const cascadeId = keys[i];
      const raw = summaryMap[cascadeId];
      if (!raw || typeof raw !== 'object') {
        continue;
      }
      const inner = raw.summary && typeof raw.summary === 'object' ? raw.summary : raw;
      if (inner.annotations?.archived) {
        continue;
      }

      const title = String(inner.annotations?.title || inner.summary || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (isPlaceholderTitle(title)) {
        continue;
      }

      let project = '';
      if (Array.isArray(inner.workspaces)) {
        for (let w = 0; w < inner.workspaces.length; w += 1) {
          const uri = inner.workspaces[w]?.workspaceFolderAbsoluteUri || inner.workspaces[w]?.gitRootAbsoluteUri || '';
          const extracted = extractProjectNameFromUri(uri);
          if (extracted) {
            project = extracted;
            break;
          }
        }
      }

      const modifiedMs =
        readSummaryTimestampMs(inner.lastModifiedTime) ||
        readSummaryTimestampMs(inner.createdTime) ||
        0;

      candidates.push({
        cascadeId,
        title,
        titleKey: normalizeTitleKey(title),
        project,
        modifiedMs,
      });
    }

    candidates.sort((a, b) => b.modifiedMs - a.modifiedMs);
    return candidates.slice(0, maxCount);
  }

  return {
    FALLBACK_RETRY_COOLDOWN_MS,
    FAILED_REQUEST_COOLDOWN_MS,
    normalizeTitleKey,
    isPlaceholderTitle,
    getSeparatorSpec,
    appendAvoidedEmoji,
    extractProjectNameFromUri,
    readSummaryTimestampMs,
    evaluateResolutionNeed,
    selectPrewarmCandidates,
  };
}

// ============================================================================
// 2. Константы и состояние клиентского контроллера
// ============================================================================

const core = createEmojiChatCore();

const PREFIX_ATTR = 'data-ag-cr-ec-prefix';
const MENU_ITEM_ATTR = 'data-ag-cr-ec-menu-item';
const POP_CLASS = 'ag-cr-ec-pop';
const RETHINKING_CLASS = 'ag-cr-ec-rethinking';
const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Возвращает локализованную подпись пункта меню в соответствии с активным языком Antigravity.
 */
function getChangeEmojiLabel() {
  if (typeof ctx.i18n?.t === 'function') {
    return ctx.i18n.t('Сменить эмодзи', 'Change Emoji');
  }
  return ctx.state?.getLocale?.() === 'ru' ? 'Сменить эмодзи' : 'Change Emoji';
}

const BATCH_DEBOUNCE_MS = 120;
const SINGLE_CHAT_DEBOUNCE_MS = 45;
const PERIODIC_SYNC_INTERVAL_MS = 1200;
const PREWARM_INTERVAL_MS = 10_000;
const PREWARM_MAX_CHATS = 60;
const MAX_CLIENT_BATCH_SIZE = 12;
const RPC_TIMEOUT_MS = 28_000;
const KEBAB_MEMORY_TTL_MS = 2500;
const RECENT_INLINE_EDIT_TTL_MS = 8000;

ctx.claim('sidebar:row-emoji');
ctx.claim('sidebar:chat-menu-emoji');
ctx.claim('header:chat-emoji');

let settings = ctx.settings.all();
let isDisposed = false;
let isCacheLoaded = false;
let isMutatingOwnDom = false;
let isMicrotaskSyncQueued = false;

// Кэш в памяти: cascadeId -> { emoji, titleKey, source, cachedAtMs }
const emojiCache = new Map();
// Очередь чатов на отправку в backend.resolveEmojis: cascadeId -> { cascadeId, title, titleKey, project, isRename, priority }
const queuedItems = new Map();
// Текущие выполняющиеся автозапросы: cascadeId -> titleKey
const inFlightTitleKeys = new Map();
// Чаты, для которых прямо сейчас запущен ручной переподбор «Change Emoji»
const regeneratingCascadeIds = new Set();
// История уже показанных эмодзи по чату (для разнообразного переподбора «Change Emoji»): cascadeId -> { titleKey, emojis }
const avoidHistoryByCascadeId = new Map();
// Метки временных ошибок RPC: `${cascadeId}::${titleKey}` -> timestampMs
const failedRequests = new Map();
// Чаты, которые пользователь только что редактировал вручную (inline input): cascadeId -> timestampMs
const recentlyEditedAtByCascadeId = new Map();

let everHadSummaryStore = false;
let batchFlushTimerId = 0;
let isBatchFlushRunning = false;
let lastPrewarmAtMs = 0;
let rafClickSyncId = 0;
let lastKebabCascadeId = '';
let lastKebabAtMs = 0;

let observedSidebarEl = null;
let sidebarObserver = null;
let observedBreadcrumbEl = null;
let breadcrumbObserver = null;
let bodyPortalObserver = null;

// ============================================================================
// 3. Чтение состояния Antigravity (Redux summaries, проект, режим Rename)
// ============================================================================

/**
 * Возвращает ID чата, название которого пользователь редактирует прямо сейчас (или '').
 */
function getEditingCascadeId(reduxState) {
  const editingId = reduxState?.conversation?.editingCascadeId;
  return typeof editingId === 'string' ? editingId.trim() : '';
}

/**
 * Возвращает запись сводки по ID чата из словаря `trajectorySummaries`.
 */
function getSummaryEntry(summaryMaps, cascadeId) {
  if (!summaryMaps || !cascadeId) {
    return null;
  }
  let raw = null;
  if (summaryMaps.primary && Object.prototype.hasOwnProperty.call(summaryMaps.primary, cascadeId)) {
    raw = summaryMaps.primary[cascadeId];
  } else if (summaryMaps.fallback && Object.prototype.hasOwnProperty.call(summaryMaps.fallback, cascadeId)) {
    raw = summaryMaps.fallback[cascadeId];
  }
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  return raw.summary && typeof raw.summary === 'object' ? raw.summary : raw;
}

/**
 * Определяет читаемое имя проекта/воркспейса для чата (сначала из Redux, затем из заголовка секции сайдбара).
 */
function resolveProjectName(cascadeId, summary, rowElement) {
  const workspaces = summary?.workspaces;
  if (Array.isArray(workspaces)) {
    for (let i = 0; i < workspaces.length; i += 1) {
      const ws = workspaces[i];
      const uri = ws?.workspaceFolderAbsoluteUri || ws?.gitRootAbsoluteUri || '';
      const name = core.extractProjectNameFromUri(uri);
      if (name) {
        return name;
      }
    }
  }

  if (rowElement && rowElement.isConnected) {
    let cursor = rowElement.parentElement;
    let depth = 0;
    while (cursor && depth < 7) {
      const projectHeader = cursor.querySelector?.('[data-testid="project-header"][data-project-label]');
      if (projectHeader && !projectHeader.contains(rowElement)) {
        const label = String(projectHeader.getAttribute('data-project-label') || '').trim();
        if (label) {
          return label;
        }
      }
      cursor = cursor.parentElement;
      depth += 1;
    }
  }

  return '';
}

/**
 * Проверяет, редактируется ли сейчас название чата внутри указанного контейнера.
 */
function hasActiveInlineEditor(containerElement) {
  if (!containerElement || !containerElement.isConnected) {
    return false;
  }
  return Boolean(containerElement.querySelector('input, textarea, [contenteditable="true"]'));
}

// ============================================================================
// 4. Поиск целевых DOM-узлов (строки сайдбара и шапка breadcrumb)
// ============================================================================

/**
 * Находит `<span class="truncate ...">` с чистым текстом названия внутри строки сайдбара.
 */
function findSidebarRowTitleTarget(rowElement) {
  if (!rowElement || !rowElement.isConnected) {
    return null;
  }
  const spans = rowElement.querySelectorAll('span.truncate');
  for (let i = 0; i < spans.length; i += 1) {
    const candidate = spans[i];
    if (
      candidate.closest?.(`[${PREFIX_ATTR}="1"]`) ||
      candidate.closest?.('.agy-row-actions, .agy-row-shortcut-badge, .agy-row-status')
    ) {
      continue;
    }
    return candidate;
  }
  return null;
}

/**
 * Находит строку сайдбара по `cascadeId`.
 */
function findSidebarRowByCascadeId(cascadeId) {
  if (!cascadeId) {
    return null;
  }
  const rows = document.querySelectorAll(
    '[data-testid="conversation-row-sidebar"], [data-testid="conversation-row"]',
  );
  for (let i = 0; i < rows.length; i += 1) {
    if (String(rows[i].getAttribute('data-cascade-id') || '').trim() === cascadeId) {
      return rows[i];
    }
  }
  return null;
}

/**
 * Возвращает актуальные название и проект чата из строки сайдбара или Redux summaries.
 */
function resolveChatDescriptor(cascadeId, rowElement = null) {
  const summaryMaps = ctx.state.getTrajectorySummaries();
  const summary = getSummaryEntry(summaryMaps, cascadeId);
  const resolvedRow = rowElement && rowElement.isConnected ? rowElement : findSidebarRowByCascadeId(cascadeId);

  let rawTitle = '';
  if (resolvedRow) {
    const titleSpan = findSidebarRowTitleTarget(resolvedRow);
    if (titleSpan) {
      rawTitle = String(titleSpan.textContent || '').replace(/\s+/g, ' ').trim();
    }
  }
  if (!rawTitle && summary) {
    rawTitle = String(summary.annotations?.title || summary.summary || '').replace(/\s+/g, ' ').trim();
  }

  const project = resolveProjectName(cascadeId, summary, resolvedRow);
  return {
    title: rawTitle,
    titleKey: core.normalizeTitleKey(rawTitle),
    project,
  };
}

/**
 * Находит контейнер верхней строки навигации (breadcrumb) независимо от языка интерфейса Antigravity:
 * приоритетно по `data-testid="breadcrumb-segment"`, с резервом по EN/RU `aria-label`.
 */
function findHeaderBreadcrumbNav() {
  const firstSegment = document.querySelector('[data-testid="breadcrumb-segment"]');
  if (firstSegment && firstSegment.isConnected) {
    const parentNav = firstSegment.closest('nav');
    if (parentNav && parentNav.isConnected) {
      return parentNav;
    }
  }
  const fallbackNav = document.querySelector(
    'nav[aria-label="Breadcrumb"], nav[aria-label*="навигац" i], nav[aria-label*="крошк" i]',
  );
  return fallbackNav && fallbackNav.isConnected ? fallbackNav : null;
}

/**
 * Находит сегмент названия активного чата в верхней строке навигации (Breadcrumb).
 */
function findHeaderBreadcrumbTarget(breadcrumbNav = findHeaderBreadcrumbNav()) {
  if (!breadcrumbNav || !breadcrumbNav.isConnected) {
    return null;
  }

  const segments = breadcrumbNav.querySelectorAll('[data-testid="breadcrumb-segment"]');
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const segment = segments[i];
    if (!segment || !segment.isConnected) {
      continue;
    }
    if (segment.tagName === 'A' && /project=/i.test(segment.getAttribute('href') || '')) {
      continue;
    }

    const listItem = segment.closest('li') || segment.parentElement;
    if (hasActiveInlineEditor(segment) || hasActiveInlineEditor(listItem)) {
      return { segment, titleSpan: null, editing: true };
    }

    const titleSpan = segment.querySelector('span.truncate') || segment.querySelector('span:not([data-ag-cr-owned="1"])');
    if (titleSpan && !titleSpan.closest?.(`[${PREFIX_ATTR}="1"]`)) {
      return { segment, titleSpan, editing: false };
    }
  }

  return null;
}

// ============================================================================
// 5. Монтирование, обновление и снятие префикса эмодзи в DOM
// ============================================================================

/**
 * Удаляет наш префикс эмодзи внутри указанного контейнера (если присутствует).
 */
function removePrefixIn(containerElement) {
  if (!containerElement || !containerElement.isConnected) {
    return;
  }
  const existing = containerElement.querySelectorAll(`[${PREFIX_ATTR}="1"]`);
  if (existing.length === 0) {
    return;
  }
  isMutatingOwnDom = true;
  try {
    for (let i = 0; i < existing.length; i += 1) {
      existing[i].remove();
    }
  } finally {
    isMutatingOwnDom = false;
  }
}

/**
 * Вставляет или обновляет префикс `<emoji> <separator>` прямо перед `titleSpan`,
 * не затрагивая текст внутри `titleSpan` и не создавая лишних DOM-мутаций.
 */
function renderPrefixBeforeTitle(
  titleSpan,
  { cascadeId = '', emoji, isRethinking = false, isHeader = false, animatePop = false },
) {
  const parentEl = titleSpan?.parentElement;
  if (!parentEl || !parentEl.isConnected) {
    return;
  }

  if (!emoji) {
    removePrefixIn(parentEl);
    return;
  }

  const sepStyle = String(settings.separatorStyle || 'dot');
  const sepSpec = core.getSeparatorSpec(sepStyle);
  const isDim = settings.dimSeparator !== false;

  let prefixEl = parentEl.querySelector(`:scope > [${PREFIX_ATTR}="1"]`);
  let emojiEl = null;
  let sepEl = null;

  const expectedClass = [
    'ag-cr-ec-prefix',
    isHeader ? 'ag-cr-ec-header-prefix' : '',
    isRethinking ? RETHINKING_CLASS : '',
  ]
    .filter(Boolean)
    .join(' ');

  const expectedSepClass = [
    'ag-cr-ec-sep',
    sepSpec.className,
    isDim ? 'ag-cr-ec-sep-dim' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const sameCascade = !cascadeId || !prefixEl?.dataset?.ecCascadeId || prefixEl.dataset.ecCascadeId === cascadeId;
  const emojiChanged = Boolean(sameCascade && prefixEl && prefixEl.dataset.ecEmoji && prefixEl.dataset.ecEmoji !== emoji);

  if (
    prefixEl &&
    prefixEl.nextSibling === titleSpan &&
    prefixEl.dataset.ecCascadeId === cascadeId &&
    prefixEl.dataset.ecEmoji === emoji &&
    prefixEl.dataset.ecSepStyle === sepStyle &&
    prefixEl.dataset.ecSepDim === (isDim ? '1' : '0') &&
    prefixEl.dataset.ecRethinking === (isRethinking ? '1' : '0') &&
    prefixEl.dataset.ecHeader === (isHeader ? '1' : '0')
  ) {
    return;
  }

  isMutatingOwnDom = true;
  try {
    if (!prefixEl) {
      prefixEl = document.createElement('span');
      prefixEl.setAttribute(PREFIX_ATTR, '1');
      prefixEl.setAttribute('data-ag-cr-owned', '1');
      prefixEl.setAttribute('aria-hidden', 'true');

      emojiEl = document.createElement('span');
      emojiEl.className = 'ag-cr-ec-emoji';

      sepEl = document.createElement('span');
      prefixEl.appendChild(emojiEl);
      prefixEl.appendChild(sepEl);
    } else {
      emojiEl = prefixEl.querySelector('.ag-cr-ec-emoji');
      sepEl = prefixEl.querySelector('.ag-cr-ec-sep');
      if (!emojiEl || !sepEl) {
        prefixEl.textContent = '';
        emojiEl = document.createElement('span');
        emojiEl.className = 'ag-cr-ec-emoji';
        sepEl = document.createElement('span');
        prefixEl.appendChild(emojiEl);
        prefixEl.appendChild(sepEl);
      }
    }

    prefixEl.className = expectedClass;
    emojiEl.textContent = emoji;
    sepEl.className = expectedSepClass;
    sepEl.textContent = sepSpec.char;

    prefixEl.dataset.ecCascadeId = cascadeId;
    prefixEl.dataset.ecEmoji = emoji;
    prefixEl.dataset.ecSepStyle = sepStyle;
    prefixEl.dataset.ecSepDim = isDim ? '1' : '0';
    prefixEl.dataset.ecRethinking = isRethinking ? '1' : '0';
    prefixEl.dataset.ecHeader = isHeader ? '1' : '0';

    if (prefixEl.parentElement !== parentEl || prefixEl.nextSibling !== titleSpan) {
      parentEl.insertBefore(prefixEl, titleSpan);
    }

    if ((animatePop || emojiChanged) && sameCascade && !isRethinking && !ctx.state.isMotionReduced()) {
      prefixEl.classList.remove(POP_CLASS);
      void prefixEl.offsetWidth;
      prefixEl.classList.add(POP_CLASS);
    }
  } finally {
    isMutatingOwnDom = false;
  }
}

/**
 * Полностью удаляет все вставленные префиксы мода со всей страницы (для teardown).
 */
function removeAllPrefixes() {
  isMutatingOwnDom = true;
  try {
    document.querySelectorAll(`[${PREFIX_ATTR}="1"]`).forEach((element) => {
      try {
        element.remove();
      } catch {
        // Элемент мог быть уже отсоединён
      }
    });
  } finally {
    isMutatingOwnDom = false;
  }
}

// ============================================================================
// 6. Пункт «Change Emoji» в меню троеточия чата (строго под «Rename»)
// ============================================================================

/**
 * Создаёт монохромную иконку 16×16 (смайлик с искрой AI) в стиле Material Symbols Antigravity.
 */
function createChangeEmojiIconElement() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('xmlns', SVG_NS);
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'text-secondary-foreground shrink-0');

  // Контур смайлика с открытым правым верхним сектором под искру
  const faceArc = document.createElementNS(SVG_NS, 'path');
  faceArc.setAttribute('d', 'M18.24 11.06A7.5 7.5 0 1 1 12.94 5.76');
  svg.appendChild(faceArc);

  // Улыбка
  const smilePath = document.createElementNS(SVG_NS, 'path');
  smilePath.setAttribute('d', 'M8.1 14.7Q11 17.4 13.9 14.7');
  svg.appendChild(smilePath);

  // Глаза
  const leftEye = document.createElementNS(SVG_NS, 'circle');
  leftEye.setAttribute('cx', '8.6');
  leftEye.setAttribute('cy', '11.4');
  leftEye.setAttribute('r', '1');
  leftEye.setAttribute('fill', 'currentColor');
  leftEye.setAttribute('stroke', 'none');
  svg.appendChild(leftEye);

  const rightEye = document.createElementNS(SVG_NS, 'circle');
  rightEye.setAttribute('cx', '13.4');
  rightEye.setAttribute('cy', '11.4');
  rightEye.setAttribute('r', '1');
  rightEye.setAttribute('fill', 'currentColor');
  rightEye.setAttribute('stroke', 'none');
  svg.appendChild(rightEye);

  // 4-лучевая искра в правом верхнем углу
  const sparkle = document.createElementNS(SVG_NS, 'path');
  sparkle.setAttribute('d', 'M18.5 2.2L19.35 4.65L21.8 5.5L19.35 6.35L18.5 8.8L17.65 6.35L15.2 5.5L17.65 4.65Z');
  sparkle.setAttribute('fill', 'currentColor');
  sparkle.setAttribute('stroke', 'none');
  svg.appendChild(sparkle);

  return svg;
}

/**
 * Определяет ID чата и кнопку-триггер, для которых открыто указанное меню действий.
 */
function resolveConversationMenuContext(menuEl) {
  if (!menuEl || !menuEl.isConnected) {
    return null;
  }

  // 1. Самый точный способ — Base UI связывает меню с кнопкой через aria-labelledby
  const labelledBy = String(menuEl.getAttribute('aria-labelledby') || '').trim();
  if (labelledBy) {
    const triggerEl = document.getElementById(labelledBy);
    const rowEl = triggerEl?.closest?.('[data-cascade-id]') || null;
    const cascadeId = String(rowEl?.getAttribute?.('data-cascade-id') || '').trim();
    if (cascadeId) {
      return { cascadeId, rowElement: rowEl, triggerElement: triggerEl };
    }
  }

  // 2. Резерв — кнопка троеточия с aria-expanded="true"
  const expandedBtn = document.querySelector('[data-testid="conversation-kebab"][aria-expanded="true"]');
  if (expandedBtn) {
    const rowEl = expandedBtn.closest?.('[data-cascade-id]') || null;
    const cascadeId = String(rowEl?.getAttribute?.('data-cascade-id') || '').trim();
    if (cascadeId) {
      return { cascadeId, rowElement: rowEl, triggerElement: expandedBtn };
    }
  }

  // 3. Последний кликнутый kebab в пределах короткого окна
  if (lastKebabCascadeId && Date.now() - lastKebabAtMs < KEBAB_MEMORY_TTL_MS) {
    const rowEl = findSidebarRowByCascadeId(lastKebabCascadeId);
    const triggerEl = rowEl?.querySelector?.('[data-testid="conversation-kebab"]') || null;
    return { cascadeId: lastKebabCascadeId, rowElement: rowEl, triggerElement: triggerEl };
  }

  return null;
}

/**
 * Аккуратно закрывает открытое меню Base UI после клика по «Change Emoji».
 */
function closeConversationMenu(menuEl, triggerElement) {
  try {
    const escapeEvent = new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      keyCode: 27,
      bubbles: true,
      cancelable: true,
    });
    if (menuEl && menuEl.isConnected) {
      menuEl.dispatchEvent(escapeEvent);
    } else {
      document.dispatchEvent(escapeEvent);
    }
  } catch {
    // Игнорируем ошибку синтетического Escape
  }

  window.setTimeout(() => {
    if (isDisposed || !menuEl || !menuEl.isConnected) {
      return;
    }
    try {
      document.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          keyCode: 27,
          bubbles: true,
          cancelable: true,
        }),
      );
    } catch {
      // Переходим к запасному закрытию по триггеру
    }
    if (menuEl.isConnected && triggerElement && triggerElement.isConnected) {
      try {
        triggerElement.click();
      } catch {
        // Игнорируем ошибку закрытия
      }
    }
  }, 30);
}

/**
 * Принудительно перезапускает автоподбор эмодзи для конкретного чата по кнопке «Change Emoji».
 */
async function triggerManualEmojiRegeneration(cascadeId, rowElement = null) {
  if (isDisposed || !cascadeId || regeneratingCascadeIds.has(cascadeId)) {
    return;
  }

  const descriptor = resolveChatDescriptor(cascadeId, rowElement);
  if (!descriptor.title || core.isPlaceholderTitle(descriptor.title)) {
    return;
  }

  const cached = emojiCache.get(cascadeId) || null;
  const existingHistory = avoidHistoryByCascadeId.get(cascadeId);
  const baseHistory = existingHistory && existingHistory.titleKey === descriptor.titleKey
    ? existingHistory.emojis
    : [];
  const avoidEmojis = core.appendAvoidedEmoji(baseHistory, cached?.emoji || '');

  avoidHistoryByCascadeId.set(cascadeId, {
    titleKey: descriptor.titleKey,
    emojis: avoidEmojis,
  });

  queuedItems.delete(cascadeId);
  failedRequests.delete(`${cascadeId}::${descriptor.titleKey}`);
  regeneratingCascadeIds.add(cascadeId);

  // Мгновенно запускаем мягкую пульсацию переосмысления в сайдбаре и шапке
  syncAllDom(null);

  const updatedIds = new Set();
  try {
    const response = await ctx.rpc.call(
      'resolveEmojis',
      {
        items: [
          {
            cascadeId,
            title: descriptor.title,
            project: descriptor.project,
            force: true,
            avoidEmojis,
          },
        ],
      },
      RPC_TIMEOUT_MS,
    );

    if (isDisposed) {
      return;
    }

    const entry = response?.entries?.[cascadeId];
    if (entry && typeof entry.emoji === 'string' && entry.emoji) {
      emojiCache.set(cascadeId, {
        emoji: entry.emoji,
        titleKey: entry.titleKey || descriptor.titleKey,
        source: entry.source === 'ai' ? 'ai' : 'fallback',
        cachedAtMs: Number(entry.updatedAt) || Date.now(),
      });
      updatedIds.add(cascadeId);
    }
  } catch {
    // Тихо оставляем текущий эмодзи без спама ошибками в консоль
  } finally {
    regeneratingCascadeIds.delete(cascadeId);
    if (!isDisposed) {
      syncAllDom(updatedIds.size > 0 ? updatedIds : null);
    }
  }
}

/**
 * Создаёт DOM-узел пункта «Change Emoji», точно повторяющий стили и поведение нативного меню Antigravity.
 */
function createChangeEmojiMenuItem(renameItem, { menuEl, cascadeId, rowElement, triggerElement, disabled }) {
  const itemEl = document.createElement('div');
  itemEl.setAttribute('role', 'menuitem');
  itemEl.setAttribute('tabindex', '-1');
  itemEl.setAttribute(MENU_ITEM_ATTR, '1');
  itemEl.setAttribute('data-ag-cr-owned', '1');
  itemEl.dataset.ecCascadeId = cascadeId;
  itemEl.className = `${renameItem.className} ag-cr-ec-menu-item`.trim();

  if (disabled) {
    itemEl.setAttribute('data-disabled', '');
    itemEl.setAttribute('aria-disabled', 'true');
  }

  const iconEl = createChangeEmojiIconElement();
  const labelEl = document.createElement('span');
  labelEl.className = 'truncate';
  labelEl.textContent = getChangeEmojiLabel();

  itemEl.appendChild(iconEl);
  itemEl.appendChild(labelEl);

  const highlightSelf = () => {
    if (itemEl.hasAttribute('data-disabled')) {
      return;
    }
    const siblings = menuEl.querySelectorAll('[role="menuitem"][data-highlighted]');
    for (let i = 0; i < siblings.length; i += 1) {
      if (siblings[i] !== itemEl) {
        siblings[i].removeAttribute('data-highlighted');
      }
    }
    // Снимаем :focus с нативного соседа (например, Rename при открытии меню), чтобы не было двойной подсветки
    const activeEl = document.activeElement;
    if (activeEl && activeEl !== itemEl && activeEl !== menuEl && menuEl.contains(activeEl)) {
      try {
        menuEl.focus({ preventScroll: true });
      } catch {
        // Игнорируем ошибку переноса фокуса
      }
    }
    itemEl.setAttribute('data-highlighted', '');
  };

  const clearSelfHighlight = () => {
    itemEl.removeAttribute('data-highlighted');
  };

  const handleActivate = (event) => {
    if (itemEl.hasAttribute('data-disabled')) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    closeConversationMenu(menuEl, triggerElement);
    void triggerManualEmojiRegeneration(cascadeId, rowElement);
  };

  itemEl.addEventListener('pointerenter', highlightSelf);
  itemEl.addEventListener('pointerleave', clearSelfHighlight);
  itemEl.addEventListener('focus', highlightSelf);
  itemEl.addEventListener('blur', clearSelfHighlight);
  itemEl.addEventListener('click', handleActivate);
  itemEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      handleActivate(event);
    }
  });

  return itemEl;
}

/**
 * Вставляет пункт «Change Emoji» прямо под «Rename» в каждом открытом меню действий чата.
 */
function syncConversationMenus() {
  if (isDisposed) {
    return;
  }

  const menus = document.querySelectorAll('[role="menu"]');
  if (menus.length === 0) {
    return;
  }

  for (let i = 0; i < menus.length; i += 1) {
    const menuEl = menus[i];
    if (!menuEl || !menuEl.isConnected) {
      continue;
    }

    const renameItem = menuEl.querySelector('[data-testid="conversation-rename-menu-item"]');
    if (!renameItem) {
      continue;
    }

    const menuCtx = resolveConversationMenuContext(menuEl);
    if (!menuCtx || !menuCtx.cascadeId) {
      continue;
    }

    const descriptor = resolveChatDescriptor(menuCtx.cascadeId, menuCtx.rowElement);
    const isDisabled =
      regeneratingCascadeIds.has(menuCtx.cascadeId) ||
      !descriptor.title ||
      core.isPlaceholderTitle(descriptor.title);

    const existingItem = menuEl.querySelector(`[${MENU_ITEM_ATTR}="1"]`);
    if (existingItem) {
      if (existingItem.dataset.ecCascadeId === menuCtx.cascadeId) {
        const expectedLabel = getChangeEmojiLabel();
        const labelSpan = existingItem.querySelector('span.truncate');
        isMutatingOwnDom = true;
        try {
          if (labelSpan && labelSpan.textContent !== expectedLabel) {
            labelSpan.textContent = expectedLabel;
          }
          if (isDisabled) {
            existingItem.setAttribute('data-disabled', '');
            existingItem.setAttribute('aria-disabled', 'true');
          } else {
            existingItem.removeAttribute('data-disabled');
            existingItem.removeAttribute('aria-disabled');
          }
          if (renameItem.nextSibling !== existingItem) {
            renameItem.insertAdjacentElement('afterend', existingItem);
          }
        } finally {
          isMutatingOwnDom = false;
        }
        continue;
      }
      isMutatingOwnDom = true;
      try {
        existingItem.remove();
      } finally {
        isMutatingOwnDom = false;
      }
    }

    const changeEmojiItem = createChangeEmojiMenuItem(renameItem, {
      menuEl,
      cascadeId: menuCtx.cascadeId,
      rowElement: menuCtx.rowElement,
      triggerElement: menuCtx.triggerElement,
      disabled: isDisabled,
    });

    isMutatingOwnDom = true;
    try {
      renameItem.insertAdjacentElement('afterend', changeEmojiItem);
    } finally {
      isMutatingOwnDom = false;
    }
  }
}

/**
 * Удаляет все вставленные пункты меню «Change Emoji» (для чистого teardown).
 */
function removeAllMenuItems() {
  isMutatingOwnDom = true;
  try {
    document.querySelectorAll(`[${MENU_ITEM_ATTR}="1"]`).forEach((element) => {
      try {
        element.remove();
      } catch {
        // Элемент мог быть уже отсоединён
      }
    });
  } finally {
    isMutatingOwnDom = false;
  }
}

// ============================================================================
// 7. Очередь батч-запросов к Node-бэкенду (создание, предпрогрев, переименование)
// ============================================================================

/**
 * Ставит чат в очередь на подбор/переосмысление эмодзи и планирует отправку батча.
 * priority: 3 = rename, 2 = видимый в DOM чат, 1 = фоновый предпрогрев скрытого чата.
 */
function enqueueChatResolution({ cascadeId, title, titleKey, project, isRename, priority = 2 }) {
  const existing = queuedItems.get(cascadeId);
  if (existing && existing.titleKey === titleKey) {
    if (priority > existing.priority) {
      existing.priority = priority;
    }
    return;
  }
  queuedItems.set(cascadeId, {
    cascadeId,
    title,
    titleKey,
    project: project || '',
    isRename: Boolean(isRename),
    priority: isRename ? 3 : priority,
  });

  if (batchFlushTimerId) {
    if (isRename) {
      window.clearTimeout(batchFlushTimerId);
      batchFlushTimerId = 0;
    } else {
      return;
    }
  }

  const delayMs = isRename || (priority >= 2 && queuedItems.size <= 3)
    ? SINGLE_CHAT_DEBOUNCE_MS
    : BATCH_DEBOUNCE_MS;
  batchFlushTimerId = window.setTimeout(() => {
    batchFlushTimerId = 0;
    void flushResolutionQueue();
  }, delayMs);
}

/**
 * Отправляет накопленную очередь чатов на бэкенд батчами (с приоритетом ренеймов и видимых чатов).
 */
async function flushResolutionQueue() {
  if (isDisposed || isBatchFlushRunning || queuedItems.size === 0) {
    return;
  }

  isBatchFlushRunning = true;
  try {
    while (!isDisposed && queuedItems.size > 0) {
      const allPending = Array.from(queuedItems.values());
      allPending.sort((first, second) => second.priority - first.priority);
      const chunk = allPending.slice(0, MAX_CLIENT_BATCH_SIZE);

      for (const item of chunk) {
        queuedItems.delete(item.cascadeId);
        inFlightTitleKeys.set(item.cascadeId, item.titleKey);
      }

      syncAllDom(null);

      const updatedIds = new Set();
      try {
        const response = await ctx.rpc.call(
          'resolveEmojis',
          {
            items: chunk.map((item) => ({
              cascadeId: item.cascadeId,
              title: item.title,
              project: item.project,
            })),
          },
          RPC_TIMEOUT_MS,
        );

        if (isDisposed) {
          return;
        }

        const resolvedMap = response?.entries && typeof response.entries === 'object' ? response.entries : {};
        const nowMs = Date.now();

        for (const item of chunk) {
          if (inFlightTitleKeys.get(item.cascadeId) === item.titleKey) {
            inFlightTitleKeys.delete(item.cascadeId);
          }

          const entry = resolvedMap[item.cascadeId];
          if (entry && typeof entry.emoji === 'string' && entry.emoji) {
            emojiCache.set(item.cascadeId, {
              emoji: entry.emoji,
              titleKey: entry.titleKey || item.titleKey,
              source: entry.source === 'ai' ? 'ai' : 'fallback',
              cachedAtMs: Number(entry.updatedAt) || nowMs,
            });
            failedRequests.delete(`${item.cascadeId}::${item.titleKey}`);
            updatedIds.add(item.cascadeId);
          } else {
            failedRequests.set(`${item.cascadeId}::${item.titleKey}`, nowMs);
          }
        }
      } catch {
        const nowMs = Date.now();
        for (const item of chunk) {
          if (inFlightTitleKeys.get(item.cascadeId) === item.titleKey) {
            inFlightTitleKeys.delete(item.cascadeId);
          }
          failedRequests.set(`${item.cascadeId}::${item.titleKey}`, nowMs);
        }
        break;
      }

      syncAllDom(updatedIds.size > 0 ? updatedIds : null);
    }
  } finally {
    isBatchFlushRunning = false;
    if (!isDisposed && queuedItems.size > 0 && !batchFlushTimerId) {
      batchFlushTimerId = window.setTimeout(() => {
        batchFlushTimerId = 0;
        void flushResolutionQueue();
      }, BATCH_DEBOUNCE_MS);
    }
  }
}

/**
 * Проактивно ставит в фоновую очередь чаты из Redux `trajectorySummaries`, которых нет в кэше
 * (включая скрытые за кнопкой "Show N More" и внутри свёрнутых проектов),
 * чтобы при их раскрытии эмодзи вставлялись синхронно за 0 мс.
 */
function prewarmHiddenSummaries(summaryMaps, nowMs) {
  if (!isCacheLoaded || !summaryMaps) {
    return;
  }
  if (nowMs - lastPrewarmAtMs < PREWARM_INTERVAL_MS) {
    return;
  }
  lastPrewarmAtMs = nowMs;

  const primaryMap = summaryMaps.primary || summaryMaps.fallback;
  const candidates = core.selectPrewarmCandidates(primaryMap, PREWARM_MAX_CHATS);

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    if (regeneratingCascadeIds.has(candidate.cascadeId)) {
      continue;
    }
    const cached = emojiCache.get(candidate.cascadeId) || null;
    const inFlightKey = inFlightTitleKeys.get(candidate.cascadeId) || '';
    const failedAtMs = failedRequests.get(`${candidate.cascadeId}::${candidate.titleKey}`) || 0;

    const decision = core.evaluateResolutionNeed({
      titleKey: candidate.titleKey,
      cachedEntry: cached,
      inFlightTitleKey: inFlightKey,
      lastFailedAtMs: failedAtMs,
      nowMs,
    });

    if (decision.needed) {
      enqueueChatResolution({
        cascadeId: candidate.cascadeId,
        title: candidate.title,
        titleKey: candidate.titleKey,
        project: candidate.project,
        isRename: decision.isRename,
        priority: decision.isRename ? 3 : 1,
      });
    }
  }
}

// ============================================================================
// 8. Главный цикл синхронизации сайдбара, шапки и меню чатов
// ============================================================================

/**
 * Проверяет, содержит ли текущая карта `trajectorySummaries` загруженные записи.
 */
function hasLoadedSummaryStore(summaryMaps) {
  if (!summaryMaps || typeof summaryMaps !== 'object') {
    return false;
  }
  const primary = summaryMaps.primary;
  if (primary && typeof primary === 'object' && Object.keys(primary).length > 0) {
    return true;
  }
  const fallback = summaryMaps.fallback;
  return Boolean(fallback && typeof fallback === 'object' && Object.keys(fallback).length > 0);
}

/**
 * Возвращает true, если указанный чат редактировался пользователем в течение последних секунд.
 */
function wasChatRecentlyEdited(cascadeId, nowMs) {
  const editedAt = recentlyEditedAtByCascadeId.get(cascadeId) || 0;
  if (!editedAt) {
    return false;
  }
  if (nowMs - editedAt <= RECENT_INLINE_EDIT_TTL_MS) {
    return true;
  }
  recentlyEditedAtByCascadeId.delete(cascadeId);
  return false;
}

/**
 * Синхронизирует префикс эмодзи для одной строки списка чатов.
 */
function syncSidebarRow(
  rowElement,
  { editingCascadeId, summaryMaps, summaryStoreLoaded, nowMs, animatedCascadeIds },
) {
  const cascadeId = String(rowElement.getAttribute('data-cascade-id') || '').trim();
  if (!cascadeId) {
    return;
  }

  // На время переименования убираем наш префикс — поле ввода должно оставаться чистым
  if (editingCascadeId === cascadeId || hasActiveInlineEditor(rowElement)) {
    recentlyEditedAtByCascadeId.set(cascadeId, nowMs);
    removePrefixIn(rowElement);
    return;
  }

  const titleSpan = findSidebarRowTitleTarget(rowElement);
  if (!titleSpan) {
    return;
  }

  const rawTitle = String(titleSpan.textContent || '').replace(/\s+/g, ' ').trim();
  if (core.isPlaceholderTitle(rawTitle)) {
    removePrefixIn(titleSpan.parentElement);
    return;
  }

  const titleKey = core.normalizeTitleKey(rawTitle);
  const summary = getSummaryEntry(summaryMaps, cascadeId);
  const reduxTitle = String(summary?.annotations?.title || summary?.summary || '')
    .replace(/\s+/g, ' ')
    .trim();
  const reduxTitleKey = core.isPlaceholderTitle(reduxTitle) ? '' : core.normalizeTitleKey(reduxTitle);

  const cached = emojiCache.get(cascadeId) || null;
  const inFlightKey = inFlightTitleKeys.get(cascadeId) || '';
  const failedAtMs = failedRequests.get(`${cascadeId}::${titleKey}`) || 0;
  const wasRecentlyEdited = wasChatRecentlyEdited(cascadeId, nowMs);

  if (isCacheLoaded && !regeneratingCascadeIds.has(cascadeId)) {
    const decision = core.evaluateResolutionNeed({
      titleKey,
      cachedEntry: cached,
      inFlightTitleKey: inFlightKey,
      lastFailedAtMs: failedAtMs,
      nowMs,
      reduxTitleKey,
      summaryStoreLoaded,
      everHadSummaryStore,
      wasRecentlyEdited,
    });

    if (decision.needed) {
      if (decision.isRename) {
        avoidHistoryByCascadeId.delete(cascadeId);
      }
      const project = resolveProjectName(cascadeId, summary, rowElement);
      enqueueChatResolution({
        cascadeId,
        title: rawTitle,
        titleKey,
        project,
        isRename: decision.isRename,
        priority: decision.isRename ? 3 : 2,
      });
    }
  }

  const isRethinking = Boolean(
    regeneratingCascadeIds.has(cascadeId) ||
      (cached &&
        cached.titleKey !== titleKey &&
        (inFlightKey === titleKey || queuedItems.get(cascadeId)?.titleKey === titleKey)),
  );

  if (cached && cached.emoji) {
    renderPrefixBeforeTitle(titleSpan, {
      cascadeId,
      emoji: cached.emoji,
      isRethinking,
      isHeader: false,
      animatePop: Boolean(animatedCascadeIds && animatedCascadeIds.has(cascadeId)),
    });
  } else {
    removePrefixIn(titleSpan.parentElement);
  }
}

/**
 * Синхронизирует префикс эмодзи для названия активного чата в шапке (breadcrumb).
 */
function syncHeaderBreadcrumb({
  activeCascadeId,
  editingCascadeId,
  summaryMaps,
  summaryStoreLoaded,
  nowMs,
  animatedCascadeIds,
}) {
  const breadcrumbNav = findHeaderBreadcrumbNav();
  if (!breadcrumbNav || !breadcrumbNav.isConnected) {
    return;
  }

  if (settings.showInHeader === false || !activeCascadeId) {
    removePrefixIn(breadcrumbNav);
    return;
  }

  const target = findHeaderBreadcrumbTarget(breadcrumbNav);
  if (!target || target.editing || editingCascadeId === activeCascadeId || !target.titleSpan) {
    if (target?.editing || editingCascadeId === activeCascadeId) {
      recentlyEditedAtByCascadeId.set(activeCascadeId, nowMs);
    }
    removePrefixIn(breadcrumbNav);
    return;
  }

  const rawTitle = String(target.titleSpan.textContent || '').replace(/\s+/g, ' ').trim();
  if (core.isPlaceholderTitle(rawTitle)) {
    removePrefixIn(target.segment);
    return;
  }

  const titleKey = core.normalizeTitleKey(rawTitle);
  const summary = getSummaryEntry(summaryMaps, activeCascadeId);
  const reduxTitle = String(summary?.annotations?.title || summary?.summary || '').replace(/\s+/g, ' ').trim();
  const reduxTitleKey = core.isPlaceholderTitle(reduxTitle) ? '' : core.normalizeTitleKey(reduxTitle);

  // Защита от 1-кадровой гонки при переключении чата
  if (reduxTitleKey && reduxTitleKey !== titleKey) {
    removePrefixIn(target.segment);
    return;
  }

  const cached = emojiCache.get(activeCascadeId) || null;
  const inFlightKey = inFlightTitleKeys.get(activeCascadeId) || '';
  const failedAtMs = failedRequests.get(`${activeCascadeId}::${titleKey}`) || 0;
  const wasRecentlyEdited = wasChatRecentlyEdited(activeCascadeId, nowMs);

  if (isCacheLoaded && !regeneratingCascadeIds.has(activeCascadeId)) {
    const decision = core.evaluateResolutionNeed({
      titleKey,
      cachedEntry: cached,
      inFlightTitleKey: inFlightKey,
      lastFailedAtMs: failedAtMs,
      nowMs,
      reduxTitleKey,
      summaryStoreLoaded,
      everHadSummaryStore,
      wasRecentlyEdited,
    });

    if (decision.needed) {
      if (decision.isRename) {
        avoidHistoryByCascadeId.delete(activeCascadeId);
      }
      const project = resolveProjectName(activeCascadeId, summary, null);
      enqueueChatResolution({
        cascadeId: activeCascadeId,
        title: rawTitle,
        titleKey,
        project,
        isRename: decision.isRename,
        priority: decision.isRename ? 3 : 2,
      });
    }
  }

  const isRethinking = Boolean(
    regeneratingCascadeIds.has(activeCascadeId) ||
      (cached &&
        cached.titleKey !== titleKey &&
        (inFlightKey === titleKey || queuedItems.get(activeCascadeId)?.titleKey === titleKey)),
  );

  if (cached && cached.emoji) {
    renderPrefixBeforeTitle(target.titleSpan, {
      cascadeId: activeCascadeId,
      emoji: cached.emoji,
      isRethinking,
      isHeader: true,
      animatePop: Boolean(animatedCascadeIds && animatedCascadeIds.has(activeCascadeId)),
    });
  } else {
    removePrefixIn(target.segment);
  }
}

/**
 * Перепривязывает MutationObserver к сайдбару, верхней навигации и порталу меню в `document.body`.
 */
function ensureDomObservers() {
  const sidebarEl = ctx.dom.findSidebar();
  if (sidebarEl && sidebarEl !== observedSidebarEl) {
    try {
      sidebarObserver?.disconnect?.();
    } catch {
      // Игнорируем ошибку отключения старого обсервера
    }
    observedSidebarEl = sidebarEl;
    sidebarObserver = ctx.observeMutation(
      sidebarEl,
      handleObservedMutations,
      {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['data-cascade-id'],
      },
    );
  }

  const breadcrumbNav = findHeaderBreadcrumbNav();
  const headerContainer = breadcrumbNav?.parentElement || breadcrumbNav || null;
  if (headerContainer && headerContainer !== observedBreadcrumbEl) {
    try {
      breadcrumbObserver?.disconnect?.();
    } catch {
      // Игнорируем ошибку отключения старого обсервера
    }
    observedBreadcrumbEl = headerContainer;
    breadcrumbObserver = ctx.observeMutation(
      headerContainer,
      handleObservedMutations,
      { childList: true, subtree: true, characterData: true },
    );
  }

  if (!bodyPortalObserver && document.body) {
    bodyPortalObserver = ctx.observeMutation(
      document.body,
      handleBodyPortalMutations,
      { childList: true },
    );
  }
}

/**
 * Проверяет, касается ли список DOM-мутаций только наших собственных элементов мода.
 */
function isOnlyOwnDomMutation(mutations) {
  if (!Array.isArray(mutations) || mutations.length === 0) {
    return true;
  }
  const isOwnNode = (node) =>
    Boolean(node?.nodeType === 1 && (node.hasAttribute?.(PREFIX_ATTR) || node.hasAttribute?.(MENU_ITEM_ATTR)));

  for (let i = 0; i < mutations.length; i += 1) {
    const mutation = mutations[i];
    const target = mutation.target;
    const targetEl = target?.nodeType === 1 ? target : target?.parentElement;
    if (targetEl?.closest?.(`[${PREFIX_ATTR}="1"], [${MENU_ITEM_ATTR}="1"]`)) {
      continue;
    }
    if (mutation.type === 'childList') {
      let hasForeignNode = false;
      for (const node of mutation.addedNodes) {
        if (!isOwnNode(node)) {
          hasForeignNode = true;
          break;
        }
      }
      if (!hasForeignNode) {
        for (const node of mutation.removedNodes) {
          if (!isOwnNode(node)) {
            hasForeignNode = true;
            break;
          }
        }
      }
      if (!hasForeignNode) {
        continue;
      }
    }
    return false;
  }
  return true;
}

/**
 * Синхронная (микротасковая, 0 мс до paint) реакция на появление Base UI портала меню в `document.body`.
 */
function handleBodyPortalMutations(mutations) {
  if (isDisposed || isMutatingOwnDom || !Array.isArray(mutations)) {
    return;
  }
  for (let i = 0; i < mutations.length; i += 1) {
    const added = mutations[i].addedNodes;
    for (let j = 0; j < added.length; j += 1) {
      const node = added[j];
      if (node?.nodeType !== 1) {
        continue;
      }
      if (
        node.hasAttribute?.('data-base-ui-portal') ||
        node.getAttribute?.('role') === 'menu' ||
        node.querySelector?.('[role="menu"]')
      ) {
        syncConversationMenus();
        return;
      }
    }
  }
}

/**
 * Синхронная (микротасковая, 0 мс до paint) реакция на любые мутации в сайдбаре и шапке.
 * Гарантирует мгновенное появление кэшированных эмодзи при "Show N More", раскрытии проектов,
 * переключении чатов, закреплении и переименовании без единого кадра голого текста.
 */
function scheduleMicrotaskSync() {
  if (isDisposed || isMicrotaskSyncQueued) {
    return;
  }
  isMicrotaskSyncQueued = true;
  queueMicrotask(() => {
    isMicrotaskSyncQueued = false;
    if (!isDisposed) {
      syncAllDom(null);
    }
  });
}

function handleObservedMutations(mutations) {
  if (isDisposed || isMutatingOwnDom || isOnlyOwnDomMutation(mutations)) {
    return;
  }
  // Вставляем эмодзи сразу в текущем микротаске MutationObserver (ДО отрисовки кадра браузером!)
  syncAllDom(null);
}

/**
 * Полный проход синхронизации всех видимых строк сайдбара, шапки активного чата и открытых меню.
 */
function syncAllDom(animatedCascadeIds = null) {
  if (isDisposed) {
    return;
  }

  ensureDomObservers();

  const reduxState = ctx.state.getReduxState();
  const editingCascadeId = getEditingCascadeId(reduxState);
  const summaryMaps = ctx.state.getTrajectorySummaries();
  const summaryStoreLoaded = hasLoadedSummaryStore(summaryMaps);
  if (summaryStoreLoaded) {
    everHadSummaryStore = true;
  }
  const activeCascadeId = ctx.state.getActiveConversationId();
  const nowMs = Date.now();

  const rowElements = document.querySelectorAll(
    '[data-testid="conversation-row-sidebar"], [data-testid="conversation-row"]',
  );
  for (let i = 0; i < rowElements.length; i += 1) {
    syncSidebarRow(rowElements[i], {
      editingCascadeId,
      summaryMaps,
      summaryStoreLoaded,
      nowMs,
      animatedCascadeIds,
    });
  }

  syncHeaderBreadcrumb({
    activeCascadeId,
    editingCascadeId,
    summaryMaps,
    summaryStoreLoaded,
    nowMs,
    animatedCascadeIds,
  });
  syncConversationMenus();
  prewarmHiddenSummaries(summaryMaps, nowMs);
}

// ============================================================================
// 9. Жизненный цикл мода: первичная загрузка кэша, события, настройки и teardown
// ============================================================================

async function bootstrapCacheAndSync() {
  // Привязываем обсерверы сразу, не дожидаясь ответа getCache
  ensureDomObservers();
  try {
    const response = await ctx.rpc.call('getCache', {}, 8000);
    if (isDisposed) {
      return;
    }
    const entries = response?.entries && typeof response.entries === 'object' ? response.entries : {};
    for (const [cascadeId, entry] of Object.entries(entries)) {
      if (entry && typeof entry.emoji === 'string' && entry.emoji && entry.titleKey) {
        emojiCache.set(cascadeId, {
          emoji: entry.emoji,
          titleKey: entry.titleKey,
          source: entry.source === 'ai' ? 'ai' : 'fallback',
          cachedAtMs: Number(entry.updatedAt) || 0,
        });
      }
    }
  } catch {
    // Даже если первичный getCache временно не удался, разрешаем живое разрешение при следующем тике
  } finally {
    if (!isDisposed) {
      isCacheLoaded = true;
      lastPrewarmAtMs = 0;
      syncAllDom(null);
    }
  }
}

// Фиксируем, для какого чата открывается меню троеточия (страховка на случай повторного использования портала)
ctx.addEventListener(
  document,
  'pointerdown',
  (event) => {
    if (isDisposed) {
      return;
    }
    const target = event.target;
    const kebabBtn = target?.closest?.('[data-testid="conversation-kebab"]');
    if (!kebabBtn) {
      return;
    }
    const rowEl = kebabBtn.closest?.('[data-cascade-id]');
    const cascadeId = String(rowEl?.getAttribute?.('data-cascade-id') || '').trim();
    if (cascadeId) {
      lastKebabCascadeId = cascadeId;
      lastKebabAtMs = Date.now();
    }
  },
  { capture: true, passive: true },
);

// Мгновенная страховка при кликах по элементам сайдбара ("Show More", проекты, фильтры, меню)
ctx.addEventListener(
  document,
  'click',
  (event) => {
    if (isDisposed) {
      return;
    }
    const target = event.target;
    if (observedSidebarEl && target instanceof Node && observedSidebarEl.contains(target)) {
      scheduleMicrotaskSync();
      if (!rafClickSyncId) {
        rafClickSyncId = window.requestAnimationFrame(() => {
          rafClickSyncId = 0;
          if (!isDisposed) {
            syncAllDom(null);
          }
        });
      }
    }
  },
  { capture: true, passive: true },
);

ctx.settings.onChange((nextSettings) => {
  settings = { ...nextSettings };
  syncAllDom(null);
});

if (typeof ctx.i18n?.onChange === 'function') {
  ctx.i18n.onChange(() => {
    if (!isDisposed) {
      syncConversationMenus();
    }
  });
}

ctx.setInterval(() => {
  if (isDisposed || document.hidden) {
    return;
  }
  syncAllDom(null);
}, PERIODIC_SYNC_INTERVAL_MS);

ctx.onDispose(() => {
  isDisposed = true;
  if (batchFlushTimerId) {
    window.clearTimeout(batchFlushTimerId);
    batchFlushTimerId = 0;
  }
  if (rafClickSyncId) {
    window.cancelAnimationFrame(rafClickSyncId);
    rafClickSyncId = 0;
  }
  try {
    sidebarObserver?.disconnect?.();
  } catch {
    // Игнорируем ошибку отключения
  }
  sidebarObserver = null;
  observedSidebarEl = null;
  try {
    breadcrumbObserver?.disconnect?.();
  } catch {
    // Игнорируем ошибку отключения
  }
  breadcrumbObserver = null;
  observedBreadcrumbEl = null;
  try {
    bodyPortalObserver?.disconnect?.();
  } catch {
    // Игнорируем ошибку отключения
  }
  bodyPortalObserver = null;
  queuedItems.clear();
  inFlightTitleKeys.clear();
  regeneratingCascadeIds.clear();
  avoidHistoryByCascadeId.clear();
  recentlyEditedAtByCascadeId.clear();
  removeAllMenuItems();
  removeAllPrefixes();
});

void bootstrapCacheAndSync();

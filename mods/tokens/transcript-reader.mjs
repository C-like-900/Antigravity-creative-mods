/**
 * Antigravity Creative Mod (tokens) — Чтение транскриптов чатов, SQLite-метаданных и кэш.
 *
 * Отвечает за:
 * - потоковое построчное чтение ~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl;
 * - чтение заголовков диалогов, проектов и родительских связей из conversation_summaries.db (node:sqlite);
 * - инкрементальное кэширование по mtime/size с автоочисткой памяти через 5 минут простоя;
 * - нормализацию отображаемых имён и цветов моделей (Gemini / Claude / Preview).
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

const nodeRequire = createRequire(import.meta.url);

// Встроенный модуль node:sqlite доступен в Node 22.5+; при отсутствии просто работаем без БД.
let DatabaseSync = null;
try {
  ({ DatabaseSync } = nodeRequire('node:sqlite'));
} catch {
  // Среда без node:sqlite — заголовки и проекты чатов не загрузятся, но статистика токенов продолжит работать.
  DatabaseSync = null;
}

// ============================================================================
// 1. Константы парсера, моделей и кэша
// ============================================================================

const CACHE_IDLE_EVICT_MS = 5 * 60 * 1000;
const STREAM_CHUNK_BYTES = 65536;
const MIN_TRANSCRIPT_LINE_LENGTH = 20;
const MAX_PARENT_INHERITANCE_DEPTH = 8;
const FALLBACK_PROJECT_ID_LENGTH = 12;

const IGNORED_BRAIN_DIRS = new Set(['tempmediaStorage']);
const OUTSIDE_PROJECT_ID = 'outside-of-project';
const UNKNOWN_MODEL_ID = 'unknown';

// Общий буфер для синхронного потокового чтения: избавляет от лишних аллокаций при скане сотен файлов.
const STREAM_CHUNK_BUFFER = Buffer.allocUnsafe(STREAM_CHUNK_BYTES);

const MODEL_FAMILY_COLORS = {
  'Gemini Neon': '#fa8616',
  'Gemini Hydrogen': '#f9cc22',
  'Gemini Carbon': '#ff5733',
  'Gemini Helium': '#fb923c',
  'Claude Opus': '#e879f9',
  'Claude Sonnet': '#38bdf8',
  Claude: '#c084fc',
  Other: '#94a3b8',
  Unknown: '#857260',
};

const GEMINI_TIER_LABELS = {
  xhigh: 'XHigh',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  flash: 'Flash',
};

const CLAUDE_SUFFIX_LABELS = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  xhigh: 'XHigh',
  thinking: 'Thinking',
};

// ============================================================================
// 2. Состояние инкрементальных кэшей
// ============================================================================

// Кэш таблицы conversation_summaries по максимальному mtime и суммарному размеру db + wal.
let summariesCache = { mtimeMs: 0, size: 0, map: new Map() };

// Кэш разобранных событий транскриптов: conversationId -> { mtimeMs, size, events }.
const transcriptCache = new Map();

// Таймер автоочистки кэшей в памяти при простое (unref, чтобы не держать процесс Node.js).
let cacheEvictTimer = null;

/**
 * Полностью очищает кэши транскриптов и SQLite-сводок и отменяет таймер автоочистки.
 */
export function clearAnalyticsCaches() {
  if (cacheEvictTimer) {
    clearTimeout(cacheEvictTimer);
    cacheEvictTimer = null;
  }
  transcriptCache.clear();
  summariesCache = { mtimeMs: 0, size: 0, map: new Map() };
}

/**
 * Продлевает окно жизни кэша на 5 минут. После простоя кэш сбрасывается,
 * чтобы фоновый процесс Antigravity Creative не удерживал лишнюю оперативную память.
 */
function scheduleIdleCacheEviction() {
  if (cacheEvictTimer) {
    clearTimeout(cacheEvictTimer);
  }
  cacheEvictTimer = setTimeout(() => {
    cacheEvictTimer = null;
    transcriptCache.clear();
    summariesCache = { mtimeMs: 0, size: 0, map: new Map() };
  }, CACHE_IDLE_EVICT_MS);
  cacheEvictTimer.unref?.();
}

// ============================================================================
// 3. Нормализация имён моделей и путей проектов
// ============================================================================

/**
 * Делает первую букву строки заглавной.
 */
function capitalizeFirstLetter(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Преобразует сырой идентификатор модели из transcript.jsonl в человекочитаемое имя,
 * семейство и фирменный цвет для графиков и легенды.
 */
export function formatModelInfo(rawModelId) {
  if (!rawModelId || rawModelId === UNKNOWN_MODEL_ID) {
    return {
      id: UNKNOWN_MODEL_ID,
      label: 'Legacy / Unrecorded',
      family: 'Unknown',
      color: MODEL_FAMILY_COLORS.Unknown,
    };
  }

  const normalizedId = String(rawModelId).toLowerCase();

  const geminiMatch = normalizedId.match(
    /^gemini-(?:\d+(?:\.\d+)?-)?(neon|hydrogen|carbon|helium)(?:-tiered)?(?:-([a-z0-9]+))?/,
  );
  if (geminiMatch) {
    const familySuffix = capitalizeFirstLetter(geminiMatch[1]);
    const family = `Gemini ${familySuffix}`;
    const rawTier = geminiMatch[2] || '';
    const tierLabel = rawTier ? GEMINI_TIER_LABELS[rawTier] || rawTier : '';
    const isTiered = normalizedId.includes('-tiered-');
    const tieredSuffix = isTiered ? ' Tiered' : '';
    const tierSuffix = tierLabel ? ` (${tierLabel})` : '';

    return {
      id: rawModelId,
      label: `${family}${tieredSuffix}${tierSuffix}`,
      family,
      color: MODEL_FAMILY_COLORS[family] || MODEL_FAMILY_COLORS['Gemini Neon'],
    };
  }

  const claudeMatch = normalizedId.match(/^claude-(opus|sonnet|haiku)-(\d+)-(\d+)(?:-(.+))?/);
  if (claudeMatch) {
    const familySuffix = capitalizeFirstLetter(claudeMatch[1]);
    const version = `${claudeMatch[2]}.${claudeMatch[3]}`;
    const rawVariant = claudeMatch[4] || '';
    const variantLabel = rawVariant ? CLAUDE_SUFFIX_LABELS[rawVariant] || rawVariant : '';
    const variantSuffix = variantLabel ? ` (${variantLabel})` : '';
    const family = `Claude ${familySuffix}`;

    return {
      id: rawModelId,
      label: `Claude ${familySuffix} ${version}${variantSuffix}`,
      family,
      color: MODEL_FAMILY_COLORS[family] || MODEL_FAMILY_COLORS.Claude,
    };
  }

  if (normalizedId.startsWith('model_placeholder_')) {
    return {
      id: rawModelId,
      label: rawModelId.replace(/^MODEL_PLACEHOLDER_/i, 'Preview '),
      family: 'Other',
      color: MODEL_FAMILY_COLORS.Other,
    };
  }

  return {
    id: rawModelId,
    label: rawModelId,
    family: 'Other',
    color: MODEL_FAMILY_COLORS.Other,
  };
}

/**
 * Извлекает короткое имя рабочей папки и полный путь из поля workspace_uris (JSON-массив file:// URI).
 * Если URI отсутствует, использует укороченный projectId (кроме служебного 'outside-of-project').
 */
function parseWorkspaceInfo(workspaceUrisRaw, projectId) {
  if (workspaceUrisRaw && typeof workspaceUrisRaw === 'string') {
    try {
      const parsedUris = JSON.parse(workspaceUrisRaw);
      if (Array.isArray(parsedUris) && parsedUris.length > 0 && typeof parsedUris[0] === 'string') {
        let decodedPath = parsedUris[0].replace(/^file:\/+/i, '');
        try {
          decodedPath = decodeURIComponent(decodedPath);
        } catch {
          // Некорректная %-последовательность в URI — оставляем исходный путь как есть.
        }
        decodedPath = decodedPath.replace(/\\/g, '/').replace(/\/+$/, '');
        const segments = decodedPath.split('/').filter(Boolean);
        if (segments.length > 0) {
          return {
            name: segments[segments.length - 1],
            fullPath: decodedPath,
          };
        }
      }
    } catch {
      // Невалидный JSON в колонке workspace_uris — переходим к запасному варианту с projectId.
    }
  }

  if (projectId && projectId !== OUTSIDE_PROJECT_ID) {
    return {
      name: projectId.slice(0, FALLBACK_PROJECT_ID_LENGTH),
      fullPath: '',
    };
  }

  return { name: '', fullPath: '' };
}

// ============================================================================
// 4. Чтение метаданных диалогов из SQLite (conversation_summaries.db)
// ============================================================================

/**
 * Возвращает свежую метку mtime и суммарный размер основной БД и её WAL-журнала,
 * чтобы замечать новые записи даже до checkpoint'а SQLite.
 */
function readSqliteCacheSignature(dbPath) {
  const mainStat = fs.statSync(dbPath);
  const walPath = `${dbPath}-wal`;
  let walMtimeMs = 0;
  let walSize = 0;

  try {
    const walStat = fs.statSync(walPath);
    walMtimeMs = walStat.mtimeMs;
    walSize = walStat.size;
  } catch {
    // Файл -wal отсутствует, когда БД не в WAL-режиме или журнал уже сброшен.
  }

  return {
    mtimeMs: Math.max(mainStat.mtimeMs, walMtimeMs),
    size: mainStat.size + walSize,
  };
}

/**
 * Дозаполняет проект и заголовок родительского чата для subagent-диалогов,
 * поднимаясь вверх по цепочке parentId (с защитой от циклов).
 */
function inheritParentMetadata(summaryMap) {
  for (const summaryItem of summaryMap.values()) {
    const needsInheritance = (!summaryItem.workspace || !summaryItem.title) && Boolean(summaryItem.parentId);
    if (!needsInheritance) {
      continue;
    }

    let parentItem = summaryMap.get(summaryItem.parentId);
    let depth = 0;

    while (parentItem && depth < MAX_PARENT_INHERITANCE_DEPTH) {
      if (!summaryItem.workspace && parentItem.workspace) {
        summaryItem.workspace = parentItem.workspace;
        summaryItem.workspacePath = parentItem.workspacePath;
      }
      if (!summaryItem.title && parentItem.title) {
        summaryItem.parentTitle = parentItem.title;
      }
      if (summaryItem.workspace && (summaryItem.title || summaryItem.parentTitle)) {
        break;
      }
      parentItem = parentItem.parentId ? summaryMap.get(parentItem.parentId) : null;
      depth += 1;
    }
  }
}

/**
 * Загружает карту метаданных диалогов (заголовок, проект, вложенность) из conversation_summaries.db.
 * Результат кэшируется в памяти по mtime + size (с учётом -wal).
 */
export function loadConversationSummaries(rootDir) {
  const dbPath = path.join(rootDir, 'conversation_summaries.db');
  if (!DatabaseSync || !fs.existsSync(dbPath)) {
    return summariesCache.map;
  }

  try {
    const signature = readSqliteCacheSignature(dbPath);
    const isCacheFresh =
      summariesCache.map.size > 0 &&
      summariesCache.mtimeMs === signature.mtimeMs &&
      summariesCache.size === signature.size;

    if (isCacheFresh) {
      return summariesCache.map;
    }

    const database = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const rows = database
        .prepare(
          `SELECT conversation_id, title, workspace_uris, project_id, parent_conversation_id, nesting_depth, last_modified_time
           FROM conversation_summaries`,
        )
        .all();

      const summaryMap = new Map();
      for (const row of rows) {
        const workspaceInfo = parseWorkspaceInfo(row.workspace_uris, row.project_id);
        summaryMap.set(row.conversation_id, {
          id: row.conversation_id,
          title: row.title || '',
          workspace: workspaceInfo.name,
          workspacePath: workspaceInfo.fullPath,
          projectId: row.project_id || '',
          parentId: row.parent_conversation_id || '',
          nestingDepth: Number(row.nesting_depth || 0),
          lastModifiedTime: row.last_modified_time || '',
        });
      }

      inheritParentMetadata(summaryMap);

      summariesCache = {
        mtimeMs: signature.mtimeMs,
        size: signature.size,
        map: summaryMap,
      };
      scheduleIdleCacheEviction();
      return summaryMap;
    } finally {
      database.close();
    }
  } catch {
    // БД может быть кратковременно заблокирована Antigravity — возвращаем последний валидный кэш.
    return summariesCache.map;
  }
}

// ============================================================================
// 5. Потоковый парсер transcript.jsonl и инкрементальное сканирование
// ============================================================================

/**
 * Разбирает одну JSONL-строку транскрипта. Перед JSON.parse делает дешёвую проверку подстрок,
 * чтобы пропускать тысячи служебных строк без токенов почти за нулевое время.
 */
function parseTranscriptLine(lineText, targetEvents) {
  if (!lineText || lineText.length < MIN_TRANSCRIPT_LINE_LENGTH) {
    return;
  }

  const hasTokenField =
    lineText.includes('"input_tokens"') ||
    lineText.includes('"output_tokens"') ||
    lineText.includes('"cache_read_tokens"');

  if (!hasTokenField) {
    return;
  }

  let parsedRow;
  try {
    parsedRow = JSON.parse(lineText);
  } catch {
    // Недописанная строка активного чата или повреждённый JSON — безопасно пропускаем.
    return;
  }

  const inputTokens = Number(parsedRow.input_tokens || 0);
  const cacheTokens = Number(parsedRow.cache_read_tokens || 0);
  const outputTokens = Number(parsedRow.output_tokens || 0);

  if (inputTokens === 0 && cacheTokens === 0 && outputTokens === 0) {
    return;
  }

  const timestampMs = parsedRow.created_at ? Date.parse(parsedRow.created_at) : NaN;
  if (!Number.isFinite(timestampMs)) {
    return;
  }

  targetEvents.push({
    timestampMs,
    inputTokens,
    cacheTokens,
    outputTokens,
    model: parsedRow.model || UNKNOWN_MODEL_ID,
    isCheckpoint: parsedRow.type === 'CHECKPOINT',
    hasError: Boolean(parsedRow.error),
  });
}

/**
 * Читает один файл transcript.jsonl чанками по 64 КБ через StringDecoder,
 * чтобы не загружать многомегабайтные логи целиком в память и не рвать UTF-8 символы на границах чанков.
 */
function parseTranscriptFile(filePath) {
  const events = [];
  let fileDescriptor = -1;

  try {
    fileDescriptor = fs.openSync(filePath, 'r');
    const utf8Decoder = new StringDecoder('utf8');
    let leftoverText = '';

    while (true) {
      const bytesRead = fs.readSync(fileDescriptor, STREAM_CHUNK_BUFFER, 0, STREAM_CHUNK_BYTES, null);
      if (bytesRead <= 0) {
        break;
      }

      const chunkText = leftoverText + utf8Decoder.write(STREAM_CHUNK_BUFFER.subarray(0, bytesRead));
      let lineStart = 0;
      let newlineIndex = chunkText.indexOf('\n', lineStart);

      while (newlineIndex !== -1) {
        parseTranscriptLine(chunkText.slice(lineStart, newlineIndex), events);
        lineStart = newlineIndex + 1;
        newlineIndex = chunkText.indexOf('\n', lineStart);
      }

      leftoverText = lineStart < chunkText.length ? chunkText.slice(lineStart) : '';
    }

    const trailingText = leftoverText + utf8Decoder.end();
    if (trailingText) {
      parseTranscriptLine(trailingText, events);
    }
  } catch {
    // Файл мог исчезнуть или быть заблокирован во время чтения — возвращаем уже собранные события.
    return events;
  } finally {
    if (fileDescriptor !== -1) {
      try {
        fs.closeSync(fileDescriptor);
      } catch {
        // Ошибка закрытия дескриптора после сбоя чтения не критична.
      }
    }
  }

  return events;
}

/**
 * Сканирует все папки диалогов внутри brain/ и инкрементально обновляет кэш транскриптов.
 * Файлы с неизменными mtime и size не перечитываются, пока не передан флаг shouldForceRescan.
 */
export function scanAllTranscripts(rootDir, shouldForceRescan = false) {
  const brainDir = path.join(rootDir, 'brain');
  if (!fs.existsSync(brainDir)) {
    return { conversations: [], scannedFiles: 0, parsedFiles: 0, scanMs: 0 };
  }

  const scanStartedAt = performance.now();
  if (shouldForceRescan) {
    transcriptCache.clear();
  }

  let directoryEntries;
  try {
    directoryEntries = fs.readdirSync(brainDir, { withFileTypes: true });
  } catch {
    // Если папка brain недоступна для чтения, возвращаем пустой результат вместо падения RPC.
    return { conversations: [], scannedFiles: 0, parsedFiles: 0, scanMs: 0 };
  }

  const seenConversationIds = new Set();
  let scannedFiles = 0;
  let parsedFiles = 0;

  for (const dirEntry of directoryEntries) {
    if (!dirEntry.isDirectory()) {
      continue;
    }

    const conversationId = dirEntry.name;
    if (IGNORED_BRAIN_DIRS.has(conversationId)) {
      continue;
    }

    const transcriptPath = path.join(
      brainDir,
      conversationId,
      '.system_generated',
      'logs',
      'transcript.jsonl',
    );

    let fileStat;
    try {
      fileStat = fs.statSync(transcriptPath);
    } catch {
      // У диалога ещё нет файла transcript.jsonl — пропускаем папку.
      continue;
    }

    seenConversationIds.add(conversationId);
    scannedFiles += 1;

    const cachedEntry = transcriptCache.get(conversationId);
    const isUnchanged =
      Boolean(cachedEntry) &&
      cachedEntry.mtimeMs === fileStat.mtimeMs &&
      cachedEntry.size === fileStat.size;

    if (!isUnchanged) {
      const events = parseTranscriptFile(transcriptPath);
      transcriptCache.set(conversationId, {
        mtimeMs: fileStat.mtimeMs,
        size: fileStat.size,
        events,
      });
      parsedFiles += 1;
    }
  }

  // Удаляем из кэша диалоги, папки которых были удалены пользователем.
  for (const cachedId of transcriptCache.keys()) {
    if (!seenConversationIds.has(cachedId)) {
      transcriptCache.delete(cachedId);
    }
  }

  const conversations = [];
  for (const [conversationId, cacheEntry] of transcriptCache.entries()) {
    if (cacheEntry.events.length > 0) {
      conversations.push({
        conversationId,
        events: cacheEntry.events,
      });
    }
  }

  scheduleIdleCacheEviction();
  const elapsedMs = Math.round((performance.now() - scanStartedAt) * 10) / 10;

  return {
    conversations,
    scannedFiles,
    parsedFiles,
    scanMs: elapsedMs,
  };
}

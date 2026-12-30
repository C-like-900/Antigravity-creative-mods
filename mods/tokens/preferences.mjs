/**
 * Antigravity Creative Mod (tokens) — Хранение пользовательских настроек интерфейса.
 *
 * Отвечает за:
 * - поиск корневой папки данных Antigravity (~/.gemini/antigravity);
 * - определение каталога хранения данных мода (с учётом hostDataDir и env-переменной);
 * - чтение и атомарное сохранение ui-preferences.json (тема, язык, диапазон, шаг графика).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// ============================================================================
// 1. Константы и настройки по умолчанию
// ============================================================================

const PREFERENCES_FILENAME = 'ui-preferences.json';
const MOD_DATA_SUBDIR = 'tokens';
const UNRESOLVED_TEMPLATE_TOKEN = '${';

const SUPPORTED_LANGUAGES = new Set(['auto', 'ru', 'en']);
const SUPPORTED_CHART_TYPES = new Set(['line', 'bar']);

export const DEFAULT_UI_PREFERENCES = {
  preset: 'auto',
  lang: 'auto',
  range: '30d',
  groupBy: 'day',
  heatmapUnit: 'day',
  chartType: 'line',
  includeCache: true,
  custom: {
    accent: '#fa8616',
    bgPage: '#16120e',
    bgSurface: '#201a15',
    textMain: '#fff2e5',
    border: '#4a3220',
  },
};

// ============================================================================
// 2. Разрешение путей хранения
// ============================================================================

/**
 * Возвращает корневую директорию Antigravity, где лежат brain/ и conversation_summaries.db.
 * Если задана переменная окружения ANTIGRAVITY_DATA_DIR и путь существует, используется она.
 */
export function getAntigravityRoot() {
  const customRoot = process.env.ANTIGRAVITY_DATA_DIR;
  if (customRoot && fs.existsSync(customRoot)) {
    return customRoot;
  }
  return path.join(os.homedir(), '.gemini', 'antigravity');
}

/**
 * Возвращает директорию хранения данных мода tokens и гарантирует её существование на диске.
 * Игнорирует env-переменную с нераскрытыми шаблонами вида "${...}".
 */
export function getModDataDir(hostDataDir) {
  const rawEnvDir = process.env.AG_CREATIVE_TOKENS_DATA_DIR;
  const hasValidEnvDir =
    typeof rawEnvDir === 'string' &&
    rawEnvDir.trim().length > 0 &&
    !rawEnvDir.includes(UNRESOLVED_TEMPLATE_TOKEN);

  let targetDir = '';
  if (hasValidEnvDir) {
    targetDir = path.resolve(rawEnvDir.trim());
  } else {
    const baseDataDir =
      hostDataDir || path.join(os.homedir(), '.gemini', 'antigravity', 'creative', 'data');
    targetDir = path.join(baseDataDir, MOD_DATA_SUBDIR);
  }

  fs.mkdirSync(targetDir, { recursive: true });
  return targetDir;
}

/**
 * Возвращает полный путь к JSON-файлу с сохранёнными настройками интерфейса.
 */
function getPreferencesFilePath(hostDataDir) {
  return path.join(getModDataDir(hostDataDir), PREFERENCES_FILENAME);
}

/**
 * Создаёт свежую копию настроек по умолчанию, чтобы исключить мутацию константы.
 */
function cloneDefaultPreferences() {
  return {
    ...DEFAULT_UI_PREFERENCES,
    custom: { ...DEFAULT_UI_PREFERENCES.custom },
  };
}

// ============================================================================
// 3. Чтение и запись настроек интерфейса
// ============================================================================

/**
 * Читает сохранённые настройки UI с диска и дополняет отсутствующие поля значениями по умолчанию.
 */
export function readUiPreferences(hostDataDir) {
  try {
    const filePath = getPreferencesFilePath(hostDataDir);
    if (!fs.existsSync(filePath)) {
      return cloneDefaultPreferences();
    }

    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return {
      ...DEFAULT_UI_PREFERENCES,
      ...parsed,
      custom: {
        ...DEFAULT_UI_PREFERENCES.custom,
        ...(parsed?.custom || {}),
      },
    };
  } catch {
    // Повреждённый или недоступный JSON не должен ломать аналитику — откатываемся к дефолту.
    return cloneDefaultPreferences();
  }
}

/**
 * Объединяет частичное обновление (patch) с текущими настройками UI и сохраняет их на диск.
 */
export function saveUiPreferences(patch = {}, hostDataDir) {
  try {
    const previousPrefs = readUiPreferences(hostDataDir);
    const nextPrefs = {
      ...previousPrefs,
      custom: {
        ...previousPrefs.custom,
      },
    };

    if (patch.preset !== undefined) {
      nextPrefs.preset = String(patch.preset);
    }
    if (SUPPORTED_LANGUAGES.has(patch.lang)) {
      nextPrefs.lang = patch.lang;
    }
    if (patch.range !== undefined) {
      nextPrefs.range = String(patch.range);
    }
    if (patch.groupBy !== undefined) {
      nextPrefs.groupBy = String(patch.groupBy);
    }
    if (patch.heatmapUnit !== undefined) {
      nextPrefs.heatmapUnit = String(patch.heatmapUnit);
    }
    if (SUPPORTED_CHART_TYPES.has(patch.chartType)) {
      nextPrefs.chartType = patch.chartType;
    }
    if (patch.includeCache !== undefined) {
      nextPrefs.includeCache = Boolean(patch.includeCache);
    }
    if (patch.custom && typeof patch.custom === 'object') {
      nextPrefs.custom = {
        ...previousPrefs.custom,
        ...patch.custom,
      };
    }

    const filePath = getPreferencesFilePath(hostDataDir);
    fs.writeFileSync(filePath, JSON.stringify(nextPrefs, null, 2), 'utf8');
    return { ok: true, preferences: nextPrefs };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}

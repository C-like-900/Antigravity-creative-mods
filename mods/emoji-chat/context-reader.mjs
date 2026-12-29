// ============================================================================
// Emoji Chat — Извлечение короткого контекста чата из transcript.jsonl
// Читает только начало файла (~24 КБ) для мгновенного извлечения первого
// пользовательского запроса (<USER_REQUEST>) без чтения гигантских логов.
// ============================================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_ANTIGRAVITY_DIR = path.join(os.homedir(), '.gemini', 'antigravity');
const MAX_HEAD_READ_BYTES = 24 * 1024;
const MAX_CONTEXT_CHARS = 240;
const SAFE_CASCADE_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;

/**
 * Очищает первый промпт пользователя от служебных XML-обёрток Antigravity,
 * длинных путей/кода и лишних переносов строк, оставляя суть запроса.
 */
export function extractCleanUserPromptSnippet(rawContent, maxChars = MAX_CONTEXT_CHARS) {
  if (typeof rawContent !== 'string' || !rawContent.trim()) {
    return '';
  }

  let text = rawContent;
  const userRequestMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (userRequestMatch && userRequestMatch[1]) {
    text = userRequestMatch[1];
  } else {
    text = text
      .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, ' ')
      .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, ' ')
      .replace(/<[^>]{1,48}>/g, ' ');
  }

  // Убираем громоздкие блоки кода и URL, сохраняя смысловые слова пользователя
  text = text
    .replace(/```[\s\S]*?```/g, ' [code] ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Извлекает короткий сниппет первого сообщения пользователя из файла `transcript.jsonl`
 * указанного диалога (читая строго первые 24 КБ с диска).
 */
export function readConversationContextSnippet(cascadeId, antigravityRoot = DEFAULT_ANTIGRAVITY_DIR) {
  const cleanId = String(cascadeId || '').trim();
  if (!SAFE_CASCADE_ID_RE.test(cleanId)) {
    return '';
  }

  const transcriptPath = path.join(
    antigravityRoot,
    'brain',
    cleanId,
    '.system_generated',
    'logs',
    'transcript.jsonl',
  );

  let fd = null;
  try {
    if (!fs.existsSync(transcriptPath)) {
      return '';
    }
    fd = fs.openSync(transcriptPath, 'r');
    const buffer = Buffer.allocUnsafe(MAX_HEAD_READ_BYTES);
    const bytesRead = fs.readSync(fd, buffer, 0, MAX_HEAD_READ_BYTES, 0);
    if (bytesRead <= 0) {
      return '';
    }

    const headText = buffer.subarray(0, bytesRead).toString('utf8');
    const lines = headText.split(/\r?\n/);

    for (let i = 0; i < Math.min(lines.length, 6); i += 1) {
      const rawLine = lines[i].trim();
      if (!rawLine || !rawLine.startsWith('{')) {
        continue;
      }
      try {
        const entry = JSON.parse(rawLine);
        const isUserMessage =
          entry?.type === 'USER_INPUT' ||
          entry?.source === 'USER_EXPLICIT' ||
          entry?.role === 'user';
        if (isUserMessage && typeof entry.content === 'string') {
          const snippet = extractCleanUserPromptSnippet(entry.content);
          if (snippet) {
            return snippet;
          }
        }
      } catch {
        // Первая строка могла оказаться длиннее 24 КБ — вытаскиваем <USER_REQUEST> регуляркой из сырого буфера
        const fallbackContentMatch = rawLine.match(/"content"\s*:\s*"((?:\\.|[^"\\]){1,12000})/);
        if (fallbackContentMatch && fallbackContentMatch[1]) {
          try {
            const unescaped = JSON.parse(`"${fallbackContentMatch[1]}"`);
            const snippet = extractCleanUserPromptSnippet(unescaped);
            if (snippet) {
              return snippet;
            }
          } catch {
            // Игнорируем обрезанный escape в конце буфера
          }
        }
      }
    }
  } catch {
    // Файл транскрипта может ещё не существовать или быть временно занят
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Игнорируем ошибку закрытия дескриптора
      }
    }
  }

  return '';
}

/**
 * Извлекает читаемое имя проекта из file:// URI или пути воркспейса.
 */
export function extractProjectNameFromUri(rawUri) {
  if (typeof rawUri !== 'string' || !rawUri.trim()) {
    return '';
  }
  let decoded = rawUri.trim().replace(/^file:\/+/i, '');
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Оставляем исходную строку при битой %-последовательности
  }
  decoded = decoded.replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = decoded.split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : '';
}

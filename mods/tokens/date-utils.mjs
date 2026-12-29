/**
 * Antigravity Creative Mod (tokens) — Чистые утилиты дат, часовых поясов и календарных ключей.
 *
 * Все расчёты ведутся через UTC-методы поверх сдвинутой на utcOffsetMinutes метки времени,
 * чтобы серверная группировка по часам, дням, неделям и месяцам точно совпадала с локальным
 * временем браузера пользователя независимо от часового пояса процесса Node.js.
 */

// ============================================================================
// 1. Временные константы
// ============================================================================

export const MS_PER_MINUTE = 60 * 1000;
export const MS_PER_HOUR = 60 * MS_PER_MINUTE;
export const MS_PER_DAY = 24 * MS_PER_HOUR;

export const HOURS_PER_DAY = 24;
export const DAYS_PER_WEEK = 7;

// Допустимый диапазон смещений часовых поясов IANA: от UTC-14 до UTC+14 (±840 минут).
const MAX_UTC_OFFSET_MINUTES = 14 * 60;
const ISO_THURSDAY_DAY_NUMBER = 4;

// ============================================================================
// 2. Вспомогательное форматирование
// ============================================================================

/**
 * Дополняет целое число ведущим нулём до двух знаков (например, 7 -> '07').
 */
function padTwoDigits(numberValue) {
  return String(numberValue).padStart(2, '0');
}

/**
 * Форматирует UTC-дату в строковый ключ дня 'YYYY-MM-DD'.
 */
function formatUtcDateKey(utcDate) {
  const year = utcDate.getUTCFullYear();
  const month = padTwoDigits(utcDate.getUTCMonth() + 1);
  const day = padTwoDigits(utcDate.getUTCDate());
  return `${year}-${month}-${day}`;
}

/**
 * Форматирует UTC-дату в строковый ключ месяца 'YYYY-MM'.
 */
function formatUtcMonthKey(utcDate) {
  const year = utcDate.getUTCFullYear();
  const month = padTwoDigits(utcDate.getUTCMonth() + 1);
  return `${year}-${month}`;
}

// ============================================================================
// 3. Конвертация меток времени и календарные сдвиги
// ============================================================================

/**
 * Валидирует смещение часового пояса в минутах (положительное для восточных поясов, например +420).
 * Если значение не передано или вне допустимого диапазона, берёт локальный пояс ОС.
 */
export function resolveUtcOffsetMinutes(utcOffsetMinutes) {
  const numericOffset = Number(utcOffsetMinutes);
  if (Number.isFinite(numericOffset) && Math.abs(numericOffset) <= MAX_UTC_OFFSET_MINUTES) {
    return Math.round(numericOffset);
  }
  return -new Date().getTimezoneOffset();
}

/**
 * Разбирает Unix-время в миллисекундах на локальные компоненты даты и готовые ключи бакетов.
 */
export function extractLocalDateParts(timestampMs, utcOffsetMinutes) {
  const shiftedDate = new Date(timestampMs + utcOffsetMinutes * MS_PER_MINUTE);
  const year = shiftedDate.getUTCFullYear();
  const month = shiftedDate.getUTCMonth() + 1;
  const day = shiftedDate.getUTCDate();
  const hour = shiftedDate.getUTCHours();
  const dayOfWeek = shiftedDate.getUTCDay();

  const dateKey = `${year}-${padTwoDigits(month)}-${padTwoDigits(day)}`;
  const hourKey = `${dateKey} ${padTwoDigits(hour)}:00`;
  const monthKey = `${year}-${padTwoDigits(month)}`;

  return {
    year,
    month,
    day,
    hour,
    dayOfWeek,
    dateKey,
    hourKey,
    monthKey,
  };
}

/**
 * Сдвигает ключ дня 'YYYY-MM-DD' на указанное число календарных дней (вперёд или назад).
 */
export function shiftDateKey(dateKey, deltaDays) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const shiftedDate = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatUtcDateKey(shiftedDate);
}

/**
 * Возвращает ключ понедельника ('YYYY-MM-DD') для недели, в которую попадает указанная дата.
 * Неделя начинается с понедельника по стандарту ISO-8601.
 */
export function getWeekStartMondayKey(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  const dayOfWeek = utcDate.getUTCDay();

  // Воскресенье (0) относится к предыдущему понедельнику (-6 дней), остальные дни — к (1 - dayOfWeek).
  const offsetToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  utcDate.setUTCDate(utcDate.getUTCDate() + offsetToMonday);
  return formatUtcDateKey(utcDate);
}

/**
 * Сдвигает ключ месяца 'YYYY-MM' на заданное количество месяцев.
 */
export function shiftMonthKey(monthKey, deltaMonths) {
  const [year, month] = monthKey.split('-').map(Number);
  const shiftedDate = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  return formatUtcMonthKey(shiftedDate);
}

/**
 * Возвращает строковый ключ бакета для нужной гранулярности (hour / day / week / month / year).
 */
export function getBucketKeyForUnit(localDateParts, unit) {
  if (unit === 'hour') {
    return localDateParts.hourKey;
  }
  if (unit === 'week') {
    return getWeekStartMondayKey(localDateParts.dateKey);
  }
  if (unit === 'month') {
    return localDateParts.monthKey;
  }
  if (unit === 'year') {
    return String(localDateParts.year);
  }
  return localDateParts.dateKey;
}

/**
 * Вычисляет номер недели по ISO-8601 (1..53) для заданной даты 'YYYY-MM-DD'.
 */
export function getIsoWeekNumber(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day));

  // По ISO-8601 неделя принадлежит тому году, в который попадает её четверг.
  const isoDayOfWeek = utcDate.getUTCDay() || DAYS_PER_WEEK;
  utcDate.setUTCDate(utcDate.getUTCDate() + ISO_THURSDAY_DAY_NUMBER - isoDayOfWeek);

  const yearStartUtc = new Date(Date.UTC(utcDate.getUTCFullYear(), 0, 1));
  const daysSinceYearStart = (utcDate - yearStartUtc) / MS_PER_DAY;
  return Math.ceil((daysSinceYearStart + 1) / DAYS_PER_WEEK);
}

// ============================================================================
// Emoji Chat — Валидация Unicode-эмодзи и локальный семантический fallback
// Используется:
// 1) для строгой валидации ответа AI (ровно 1 валидный Unicode-эмодзи без текста);
// 2) как мгновенный офлайн-резерв, если нет сети, токена или исчерпан лимит API.
// ============================================================================

const GRAPHEME_SEGMENTER =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('en', { granularity: 'grapheme' })
    : null;

// Extended_Pictographic исключает обычные ASCII-цифры 0-9, #, * (в отличие от \p{Emoji})
const EXTENDED_PICTOGRAPHIC_RE = /\p{Extended_Pictographic}/u;
const REGIONAL_FLAG_RE = /^[\u{1F1E6}-\u{1F1FF}]{2}$/u;
const KEYCAP_RE = /^[0-9#*]\uFE0F?\u20E3$/u;
const MAX_EMOJI_CODE_UNITS = 20;

/**
 * Проверяет, является ли один графемный кластер валидным визуальным эмодзи.
 */
export function isValidSingleEmojiGrapheme(grapheme) {
  if (typeof grapheme !== 'string') {
    return false;
  }
  const trimmed = grapheme.trim();
  if (!trimmed || trimmed.length > MAX_EMOJI_CODE_UNITS) {
    return false;
  }
  return (
    EXTENDED_PICTOGRAPHIC_RE.test(trimmed) ||
    REGIONAL_FLAG_RE.test(trimmed) ||
    KEYCAP_RE.test(trimmed)
  );
}

/**
 * Извлекает ровно один первый валидный Unicode-эмодзи из произвольной строки (ответа модели).
 * Возвращает пустую строку, если валидного эмодзи нет.
 */
export function extractSingleEmoji(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return '';
  }

  const cleaned = rawText.trim();
  if (GRAPHEME_SEGMENTER) {
    for (const segment of GRAPHEME_SEGMENTER.segment(cleaned)) {
      const candidate = segment.segment;
      if (isValidSingleEmojiGrapheme(candidate)) {
        return candidate;
      }
    }
    return '';
  }

  // Запасной путь без Intl.Segmenter
  const match = cleaned.match(/\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/u);
  return match ? match[0] : '';
}

// ============================================================================
// Двуязычная семантическая база (RU + EN) для офлайн-резерва
// Использует Unicode-границу слова (?:^|[^\p{L}\p{N}_]), чтобы одинаково точно
// работать и для кириллицы, и для латиницы (ASCII \b не работает с кириллицей).
// ============================================================================

/**
 * Компилирует список корней слов/фраз в Unicode-безопасное регулярное выражение.
 */
function compileWordBoundaryRule(emoji, weight, stems) {
  const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}_])(?:${stems.join('|')})`, 'iu');
  return [emoji, weight, pattern];
}

const SEMANTIC_RULES = [
  // Огонь / анимации / графика / дизайн / темы
  compileWordBoundaryRule('🔥', 12, [
    'ember', 'fire', 'flame', 'blaze', 'burn', 'hotfix',
    'огон', 'огн', 'плам', 'угл', 'перегрев', 'искр',
  ]),
  compileWordBoundaryRule('🎨', 11, [
    'theme', 'color', 'colour', 'palette', 'design', 'creative', 'css', 'style', 'figma', 'canvas', 'pixel', 'art', 'ui', 'ux',
    'тем[аыуе]', 'цвет', 'палитр', 'дизайн', 'стил', 'оформлен', 'кастомизац', 'пиксел', 'рисован', 'интерфейс',
  ]),
  compileWordBoundaryRule('✨', 9, [
    'spark', 'magic', 'polish', 'glow', 'animation', 'animate', 'transition', 'motion',
    'анимац', 'переход', 'сияни', 'полировк', 'маги', 'украш',
  ]),
  compileWordBoundaryRule('🖼️', 10, [
    'image', 'photo', 'picture', 'icon', 'svg', 'logo', 'avatar', 'wallpaper', 'screenshot',
    'баннер', 'иконк', 'картинк', 'фото', 'скриншот', 'аватар', 'логотип', 'обои',
  ]),

  // Эмодзи / чат / переписка / уведомления
  compileWordBoundaryRule('😄', 12, [
    'emoji', 'emoticon', 'sticker', 'smiley',
    'эмодзи', 'эмоджи', 'смайл', 'стикер',
  ]),
  compileWordBoundaryRule('🔔', 10, [
    'notif', 'alert', 'remind', 'alarm', 'toast', 'sound',
    'уведомлен', 'напоминан', 'сигнал', 'звонок', 'тост',
  ]),
  compileWordBoundaryRule('📧', 10, [
    'email', 'mail', 'gmail', 'inbox', 'letter', 'newsletter',
    'почт', 'письм', 'рассылк',
  ]),
  compileWordBoundaryRule('💬', 8, [
    'greeting', 'hello', 'chat', 'comment', 'message', 'dialog',
    'переписк', 'привет', 'диалог', 'разговор', 'комментар', 'сообщен',
  ]),

  // Ошибки / баги / отладка / тесты / безопасность
  compileWordBoundaryRule('🐛', 12, [
    'bug', 'crash', 'error', 'exception', 'issue', 'broken', 'glitch', 'fail', 'debug',
    'баг', 'ошибк', 'краш', 'вылет', 'слом', 'отладк', 'дебаг', 'глюк', 'падает', 'упал',
  ]),
  compileWordBoundaryRule('🔧', 10, [
    'fix', 'repair', 'patch', 'troubleshoot', 'resolve', 'dependenc', 'path', 'config',
    'почин', 'исправ', 'фикс', 'патч', 'зависимост', 'настройк', 'конфиг',
  ]),
  compileWordBoundaryRule('🧪', 11, [
    'test', 'spec', 'jest', 'vitest', 'pytest', 'assert', 'qa', 'coverage',
    'тест', 'проверк', 'эксперимент',
  ]),
  compileWordBoundaryRule('🔬', 11, [
    'scien', 'research', 'validat', 'hypothesis', 'study', 'paper', 'thesis', 'experiment',
    'научн', 'исследован', 'гипотез', 'валидац', 'анализ', 'лаборатор',
  ]),
  compileWordBoundaryRule('🛡️', 11, [
    'security', 'auth', 'oauth', 'jwt', 'csrf', 'xss', 'encrypt', 'decrypt', 'cipher', 'aes', 'password', 'secret', 'credential', 'ssl', 'tls',
    'безопасност', 'шифр', 'парол', 'защит', 'доступ', 'авториз',
  ]),
  compileWordBoundaryRule('🔐', 10, [
    'login', 'signin', 'sign-in', 'account', 'profile', 'session', 'keychain',
    'аккаунт', 'учетк', 'учётк', 'профил', 'вход', 'сесси', 'ключ',
  ]),

  // Токены / аналитика / графики / квоты / время / финансы
  compileWordBoundaryRule('📊', 12, [
    'token', 'usage', 'analytic', 'metric', 'chart', 'graph', 'dashboard', 'stat', 'report', 'heatmap',
    'токен', 'аналитик', 'метрик', 'график', 'статистик', 'отчет', 'отчёт', 'дашборд', 'расход',
  ]),
  compileWordBoundaryRule('⏱️', 11, [
    'quota', 'limit', 'rate', 'timer', 'delay', 'schedule', 'cron', 'interval', 'countdown', 'timeout', 'reset',
    'квот', 'лимит', 'таймер', 'отложен', 'расписан', 'задержк', 'интервал', 'сброс',
  ]),
  compileWordBoundaryRule('🚀', 11, [
    'deploy', 'release', 'launch', 'publish', 'ship', 'send', 'fast', 'speed', 'perf', 'optimi', 'boost', 'mvp',
    'старт', 'запуск', 'релиз', 'деплой', 'отправк', 'ускор', 'оптимиз', 'быстр',
  ]),
  compileWordBoundaryRule('💰', 11, [
    'price', 'cost', 'billing', 'payment', 'stripe', 'money', 'budget', 'invoice', 'finance', 'bank', 'crypto', 'salary',
    'цен[аыу]', 'оплат', 'деньг', 'бюджет', 'финанс', 'счет', 'счёт', 'биллинг', 'зарплат', 'крипт',
  ]),

  // Игры / Minecraft / 3D / медиа / музыка / видео
  compileWordBoundaryRule('⛏️', 12, [
    'minecraft', 'mcmod', 'forge', 'fabric', 'neoforge', 'voxel', 'block', 'ore', 'mine',
    'майнкрафт', 'шахт', 'руда',
  ]),
  compileWordBoundaryRule('🎮', 11, [
    'game', 'unity', 'unreal', 'godot', 'steam', 'rpg', 'fps', 'shader', 'level', 'boss', 'quest',
    'игр', 'гейм', 'квест', 'персонаж', 'уровен', 'шейдер',
  ]),
  compileWordBoundaryRule('🎵', 12, [
    'music', 'audio', 'soundcloud', 'spotify', 'track', 'song', 'playlist', 'mp3', 'wav', 'podcast',
    'музык', 'аудио', 'звук', 'трек', 'песн', 'плейлист', 'подкаст',
  ]),
  compileWordBoundaryRule('🎬', 11, [
    'video', 'movie', 'film', 'youtube', 'stream', 'ffmpeg', 'clip', 'render', 'cinema',
    'видео', 'фильм', 'кино', 'стрим', 'монтаж', 'ролик', 'клип',
  ]),

  // Разработка / языки / архитектура / базы данных / сети / инфраструктура
  compileWordBoundaryRule('🗄️', 11, [
    'sql', 'sqlite', 'postgres', 'mysql', 'mongo', 'redis', 'database', 'db', 'schema', 'migration', 'table', 'query',
    'баз[аыу]\\s+данн', 'бд(?![\\p{L}\\p{N}_])', 'таблиц', 'миграц',
  ]),
  compileWordBoundaryRule('🔌', 11, [
    'plugin', 'extension', 'addon', 'mod', 'integrat', 'powertoys', 'webhook', 'mcp', 'sdk', 'bridge', 'api',
    'плагин', 'расширен', 'мод(?![\\p{L}\\p{N}_]|ел)', 'интеграц', 'подключ', 'апи', 'шлюз', 'мост',
  ]),
  compileWordBoundaryRule('⚙️', 10, [
    'c\\+\\+', 'cpp', 'rust', 'compiler', 'engine', 'core', 'system', 'kernel', 'runtime', 'worker', 'thread', 'process', 'binary', 'native', 'build', 'webpack', 'vite', 'automation', 'workflow',
    'компил', 'движок', 'ядр', 'рантайм', 'систем', 'сборк', 'натив', 'процесс', 'автоматизац',
  ]),
  compileWordBoundaryRule('🌐', 10, [
    'web', 'http', 'browser', 'chrome', 'cdp', 'dom', 'html', 'site', 'landing', 'url', 'dns', 'proxy', 'cors', 'fetch', 'network', 'i18n', 'l10n', 'localiz',
    'сайт', 'браузер', 'веб', 'сеть', 'интернет', 'страниц', 'домен', 'прокси', 'локализац',
  ]),
  compileWordBoundaryRule('📱', 11, [
    'mobile', 'android', 'ios', 'iphone', 'ipad', 'swift', 'flutter', 'react\\s+native', 'apk',
    'мобил', 'андроид', 'айфон', 'приложен',
  ]),
  compileWordBoundaryRule('🐳', 12, [
    'docker', 'container', 'kubernetes', 'k8s', 'helm', 'compose', 'pod',
    'докер', 'контейнер', 'кубер',
  ]),
  compileWordBoundaryRule('🐧', 11, [
    'linux', 'ubuntu', 'debian', 'arch', 'bash', 'shell', 'wsl', 'unix',
    'линукс', 'убунту', 'терминал', 'консол',
  ]),
  compileWordBoundaryRule('🪟', 10, [
    'windows', 'powershell', 'win32', 'registry', 'exe', 'msi',
    'виндовс', 'реестр', 'павершелл',
  ]),
  compileWordBoundaryRule('🐙', 11, [
    'git', 'github', 'gitlab', 'commit', 'branch', 'merge', 'pull\\s+request', 'repo',
    'гит', 'коммит', 'ветк', 'репозитор', 'мерж',
  ]),
  compileWordBoundaryRule('📦', 10, [
    'package', 'npm', 'pip', 'cargo', 'zip', 'archive', 'bundle', 'export', 'import', 'module',
    'пакет', 'архив', 'бандл', 'модул', 'экспорт', 'импорт', 'установк',
  ]),
  compileWordBoundaryRule('🔀', 10, [
    'separator', 'divider', 'split', 'router', 'routing', 'redirect', 'switch', 'toggle', 'queue',
    'разделител', 'сплит', 'маршрут', 'переключ', 'очеред',
  ]),
  compileWordBoundaryRule('♻️', 10, [
    'refactor', 'cleanup', 'clean', 'rewrite', 'migrat', 'port', 'translat', 'convert',
    'рефактор', 'очистк', 'перепис', 'перенос', 'перевод', 'конверт',
  ]),
  compileWordBoundaryRule('🏗️', 10, [
    'architect', 'structur', 'scaffold', 'blueprint', 'implement', 'framework', 'platform',
    'архитектур', 'структур', 'каркас', 'платформ', 'реализац',
  ]),

  // AI / Графы / Алгоритмы / Тексты / Документы / Учёба
  compileWordBoundaryRule('🧠', 11, [
    'ai(?![\\p{L}\\p{N}_])', 'llm', 'gpt', 'gemini', 'claude', 'model', 'neural', 'ml(?![\\p{L}\\p{N}_])', 'nlp', 'embedding', 'rag', 'agent', 'prompt',
    'нейросет', 'модел', 'агент', 'промпт', 'интеллект', 'граф',
  ]),
  compileWordBoundaryRule('📝', 10, [
    'text', 'spell', 'grammar', 'correct', 'restor', 'edit', 'draft', 'note', 'markdown', 'doc', 'readme', 'copy', 'write',
    'текст', 'орфограф', 'грамматик', 'коррекц', 'заметк', 'документ', 'стать', 'редакт',
  ]),
  compileWordBoundaryRule('🎓', 12, [
    'master', 'diploma', 'university', 'college', 'exam', 'course', 'student', 'lecture', 'homework',
    'магистратур', 'диплом', 'универ', 'вуз', 'экзамен', 'курс', 'учеб', 'учёб', 'студент', 'лекц', 'домашк', 'реферат',
  ]),
  compileWordBoundaryRule('📚', 10, [
    'book', 'library', 'wiki', 'guide', 'manual', 'tutorial', 'learn', 'knowledge',
    'книг', 'библиотек', 'учебник', 'справочник', 'руководств', 'обучен', 'знани',
  ]),

  // Управление задачами / спринты / планы / идеи
  compileWordBoundaryRule('🏃', 11, ['sprint', 'agile', 'scrum', 'runner', 'спринт', 'забег', 'прогон']),
  compileWordBoundaryRule('📋', 10, [
    'plan', 'roadmap', 'todo', 'task', 'checklist', 'backlog', 'kanban', 'jira', 'linear',
    'план', 'задач', 'чеклист', 'дорожн', 'список\\s+дел',
  ]),
  compileWordBoundaryRule('💡', 10, [
    'idea', 'brainstorm', 'concept', 'pitch', 'invent', 'insight',
    'иде[яию]', 'концепц', 'мозгов', 'придум', 'задумк',
  ]),
  compileWordBoundaryRule('🔍', 10, [
    'search', 'find', 'lookup', 'inspect', 'audit', 'review', 'explore', 'scan',
    'поиск', 'найти', 'проверить', 'аудит', 'ревью', 'обзор', 'инспекц', 'скан',
  ]),

  // Жизнь / путешествия / еда / здоровье / дом / природа / транспорт
  compileWordBoundaryRule('✈️', 11, [
    'travel', 'trip', 'flight', 'hotel', 'vacation', 'visa', 'ticket', 'airport',
    'путешеств', 'поездк', 'отпуск', 'билет', 'отел', 'перелет', 'перелёт', 'виз[аы]',
  ]),
  compileWordBoundaryRule('🍳', 11, [
    'recipe', 'cook', 'food', 'dinner', 'lunch', 'breakfast', 'coffee', 'tea', 'cake', 'restaurant',
    'рецепт', 'готов', 'еда', 'ужин', 'обед', 'завтрак', 'кофе', 'чай', 'торт', 'блюд', 'борщ', 'суп', 'пицц',
  ]),
  compileWordBoundaryRule('🏋️', 11, [
    'workout', 'gym', 'fitness', 'sport', 'health', 'diet', 'sleep', 'doctor',
    'тренировк', 'спорт', 'зал', 'фитнес', 'здоров', 'диет', 'сон', 'врач',
  ]),
  compileWordBoundaryRule('🚗', 11, [
    'car(?![\\p{L}\\p{N}_])', 'cars(?![\\p{L}\\p{N}_])', 'automobile', 'auto(?![\\p{L}\\p{N}_])', 'drive', 'route', 'map(?![\\p{L}\\p{N}_])', 'traffic',
    'машин', 'авто(?![\\p{L}\\p{N}_])', 'автомобил', 'двигател', 'дорог', 'маршрут', 'карт[аы]', 'такси',
  ]),
  compileWordBoundaryRule('🏠', 10, [
    'home', 'house', 'apartment', 'rent', 'furniture', 'room',
    'дом(?![\\p{L}\\p{N}_])', 'квартир', 'ремонт', 'мебел', 'комнат', 'жиль',
  ]),
  compileWordBoundaryRule('🐾', 11, ['cat', 'dog', 'pet', 'animal', 'vet', 'кот', 'кошк', 'собак', 'питом', 'животн']),
  compileWordBoundaryRule('🌱', 10, ['plant', 'garden', 'nature', 'flower', 'tree', 'eco', 'weather', 'растен', 'сад', 'природ', 'цвет[оы]', 'дерев', 'погод']),
  compileWordBoundaryRule('🎁', 10, ['gift', 'birthday', 'party', 'holiday', 'christmas', 'new\\s+year', 'подар', 'праздник', 'день\\s+рожден', 'новый\\s+год']),
  compileWordBoundaryRule('⚖️', 10, ['law', 'legal', 'contract', 'tax', 'court', 'rights', 'закон', 'юрид', 'договор', 'налог', 'суд', 'прав[ао]']),
  compileWordBoundaryRule('📐', 10, ['math', 'geometry', 'algebra', 'calc', 'formula', 'physics', 'matrix', 'vector', 'математ', 'геометр', 'алгебр', 'формул', 'физик', 'матриц', 'вектор']),
  compileWordBoundaryRule('🌌', 10, ['space', 'star', 'planet', 'cosmos', 'astronomy', 'galaxy', 'orbit', 'космос', 'звезд', 'планет', 'астроном', 'орбит', 'галактик']),
];

// Тематические альтернативы для кнопки «Change Emoji» в офлайн-режиме,
// чтобы повторный переподбор всегда предлагал свежий уместный эмодзи по теме
const CATEGORY_ALTERNATIVES = {
  '🔥': ['🌋', '☄️', '🧨', '🕯️'],
  '🎨': ['🖌️', '🌈', '🎭', '✏️'],
  '✨': ['🌟', '💫', '🪄', '🎇'],
  '🖼️': ['📷', '🎞️', '🧩', '🖌️'],
  '😄': ['😎', '🤩', '🥳', '🎭'],
  '🔔': ['📣', '📢', '⏰', '🛎️'],
  '📧': ['✉️', '📨', '📬', '📮'],
  '💬': ['🗨️', '💭', '🗣️', '📝'],
  '🐛': ['🐞', '🪲', '🩺', '🔎'],
  '🔧': ['🛠️', '🪛', '🔩', '🧰'],
  '🧪': ['🧫', '🧬', '⚗️', '✅'],
  '🔬': ['🔭', '🧬', '⚗️', '📑'],
  '🛡️': ['🔒', '🗝️', '🧱', '🚨'],
  '🔐': ['🔑', '🪪', '👤', '🛡️'],
  '📊': ['📈', '📉', '🧮', '🪙'],
  '⏱️': ['⏳', '⏲️', '🕰️', '⚡'],
  '🚀': ['🛸', '⚡', '🎯', '✈️'],
  '💰': ['💵', '💳', '🪙', '🏦'],
  '⛏️': ['🧱', '🪨', '💎', '🪓'],
  '🎮': ['🕹️', '👾', '🏆', '🎲'],
  '🎵': ['🎶', '🎧', '🎸', '🎹'],
  '🎬': ['🎥', '🎞️', '📺', '🍿'],
  '🗄️': ['🗃️', '💾', '🧱', '📊'],
  '🔌': ['🧩', '🔗', '⚡', '🛠️'],
  '⚙️': ['🔩', '🛠️', '🖥️', '⚡'],
  '🌐': ['🕸️', '📡', '🧭', '🛰️'],
  '📱': ['📲', '⌚', '📟', '📡'],
  '🐳': ['📦', '🚢', '🧱', '☁️'],
  '🐧': ['💻', '⌨️', '🖥️', '⚙️'],
  '🪟': ['🖥️', '💻', '⚙️', '🗂️'],
  '🐙': ['🌿', '🌳', '🔀', '📦'],
  '📦': ['🎁', '🗃️', '🧰', '🗂️'],
  '🔀': ['✂️', '🎛️', '🧭', '⚡'],
  '♻️': ['🧹', '🔄', '✨', '🛠️'],
  '🏗️': ['🏛️', '🧱', '📐', '🗺️'],
  '🧠': ['🤖', '🔮', '⚡', '🧬'],
  '📝': ['✍️', '📄', '🗒️', '🖋️'],
  '🎓': ['🏫', '📖', '📜', '🏅'],
  '📚': ['📖', '🔖', '🗂️', '🧠'],
  '🏃': ['⚡', '🏁', '🎯', '🔥'],
  '📋': ['🗂️', '📌', '✅', '🗓️'],
  '💡': ['⚡', '🌟', '🧠', '🔮'],
  '🔍': ['🔎', '🕵️', '🧭', '📡'],
  '✈️': ['🗺️', '🧳', '🌍', '🚂'],
  '🍳': ['🍲', '🍕', '☕', '🍰'],
  '🏋️': ['🏃', '🥇', '💪', '🧘'],
  '🚗': ['🚙', '🛣️', '⛽', '🗺️'],
  '🏠': ['🏡', '🛋️', '🔑', '🪴'],
  '🐾': ['🐱', '🐶', '🦊', '🦉'],
  '🌱': ['🌿', '🌳', '🌻', '🍃'],
  '🎁': ['🎉', '🎈', '🎊', '🎂'],
  '⚖️': ['📜', '🏛️', '📋', '🔍'],
  '📐': ['📏', '🧮', '📊', '♾️'],
  '🌌': ['🪐', '🚀', '🌟', '🔭'],
};

// Разнообразный нейтральный пул на крайний случай, когда ни одно правило не совпало
const NEUTRAL_FALLBACK_EMOJIS = ['🧭', '🧩', '📌', '⚡', '🔮', '🗂️', '💎', '🛰️', '🪄', '🏷️'];

/**
 * Стабильный хэш FNV-1a (32-bit) для детерминированного выбора резервного эмодзи.
 */
function hashString(input) {
  let hash = 2166136261;
  const text = String(input || '');
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Подбирает наиболее подходящий эмодзи локально (офлайн), оценивая название чата (главный вес),
 * контекст первого сообщения и имя проекта (дополнительный вес).
 * Если передан непустой `avoidEmojis` (кнопка «Change Emoji»), выбирает следующий уместный вариант.
 */
export function pickFallbackEmoji({
  title = '',
  context = '',
  project = '',
  isRename = false,
  avoidEmojis = [],
} = {}) {
  const cleanTitle = String(title || '').trim();
  const cleanContext = String(context || '').trim();
  const cleanProject = String(project || '').trim();

  const avoidList = Array.isArray(avoidEmojis)
    ? avoidEmojis.map((value) => extractSingleEmoji(value)).filter(Boolean)
    : [];
  const avoidSet = new Set(avoidList);

  // Если в самом названии уже есть валидный эмодзи и пользователь не просит сменить именно его — берём его
  const embedded = extractSingleEmoji(cleanTitle);
  if (embedded && !avoidSet.has(embedded)) {
    return embedded;
  }

  // При переименовании новое название имеет повышенный приоритет над старым контекстом
  const titleMultiplier = isRename ? 3.5 : 2.5;
  const contextMultiplier = isRename ? 0.5 : 1.0;
  const projectMultiplier = isRename ? 0.35 : 0.65;

  const matchedRules = [];
  for (let i = 0; i < SEMANTIC_RULES.length; i += 1) {
    const [emoji, weight, pattern] = SEMANTIC_RULES[i];
    let score = 0;

    if (cleanTitle && pattern.test(cleanTitle)) {
      score += weight * titleMultiplier;
    }
    if (cleanContext && pattern.test(cleanContext)) {
      score += weight * contextMultiplier;
    }
    if (cleanProject && pattern.test(cleanProject)) {
      score += weight * projectMultiplier;
    }

    if (score > 0) {
      matchedRules.push({ emoji, score, index: i });
    }
  }

  matchedRules.sort((first, second) => second.score - first.score || first.index - second.index);

  // Обычный режим (без avoidEmojis): возвращаем ровно лучший совпадающий эмодзи
  if (avoidSet.size === 0) {
    if (matchedRules.length > 0) {
      return matchedRules[0].emoji;
    }
    const seed = cleanTitle || cleanContext || cleanProject || 'chat';
    return NEUTRAL_FALLBACK_EMOJIS[hashString(seed) % NEUTRAL_FALLBACK_EMOJIS.length];
  }

  // Режим «Change Emoji»: строим упорядоченный список тематических альтернатив без повторов
  const candidates = [];
  const seenCandidates = new Set();
  const pushCandidate = (emoji) => {
    if (emoji && !seenCandidates.has(emoji)) {
      seenCandidates.add(emoji);
      candidates.push(emoji);
    }
  };

  for (const match of matchedRules) {
    pushCandidate(match.emoji);
    const alts = CATEGORY_ALTERNATIVES[match.emoji];
    if (Array.isArray(alts)) {
      for (const alt of alts) {
        pushCandidate(alt);
      }
    }
  }

  const seed = cleanTitle || cleanContext || cleanProject || 'chat';
  const baseOffset = hashString(seed) % NEUTRAL_FALLBACK_EMOJIS.length;
  for (let step = 0; step < NEUTRAL_FALLBACK_EMOJIS.length; step += 1) {
    pushCandidate(NEUTRAL_FALLBACK_EMOJIS[(baseOffset + step) % NEUTRAL_FALLBACK_EMOJIS.length]);
  }

  for (const candidate of candidates) {
    if (!avoidSet.has(candidate)) {
      return candidate;
    }
  }

  // Если все кандидаты уже были перебраны — начинаем цикл заново, но избегаем последнего показанного
  const lastShown = avoidList[avoidList.length - 1] || '';
  return candidates.find((candidate) => candidate !== lastShown) || candidates[0] || '✨';
}

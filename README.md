# Antigravity Creative — Official Mods

Официальная коллекция модов для [**Antigravity Creative**](https://github.com/C-like-900/Antigravity-creative) — автономной 0-token платформы кастомизации **Google Antigravity**.

Все моды доступны для установки в 1 клик и автоматических обновлений внутри **Antigravity → ⚙ Settings → ANTIGRAVITY CREATIVE → + Добавить мод** через [каталог модов](https://github.com/C-like-900/Antigravity-creative-registry).

## Моды в репозитории

| Мод | ID | Версия | Описание |
|---|---|---|---|
| **Extra Send** | `extra-send` | `1.2.0` | Радиальное меню по удержанию (или ПКМ / хоткею) кнопки отправки: отложенная отправка по таймеру и умная отправка по лимитам с ожиданием реального сброса квоты. |
| **Pixel Ember** | `pixel-ember` | `2.0.0` | Живая пиксельная тема с физикой огня в Web Worker, режимом перегрева по мощности модели, умным сплит-режимом и горящими/перегорающими/тлеющими строками сайдбара. |
| **Quota Dock** | `quota-dock` | `1.0.0` | Лаконичный автономный виджет остатка 5-часовых и недельных лимитов Gemini/Claude над кнопкой Settings с таймерами сброса и тихим автообновлением. |
| **Separator** | `separator` | `1.0.0` | Разделяет объединённый селектор модели слева в панели чата на две независимые нативные кнопки: выбор модели и быстрый список доступных уровней мышления. |
| **Token Usage** | `tokens` | `2.1.0` | Интерактивная аналитика расхода токенов (Input / Cache / Output) по часам, дням, неделям и месяцам, фильтры по моделям/проектам/аккаунтам, тепловая карта и экспорт в Markdown. |

## Установка

### Через встроенный каталог (рекомендуется)
1. Установите ядро [**Antigravity Creative**](https://github.com/C-like-900/Antigravity-creative).
2. Откройте `⚙ Settings → ANTIGRAVITY CREATIVE → Creative Mods → + Добавить мод`.
3. Нажмите **Установить** на нужном моде — обновления будут приходить автоматически из **GitHub Releases**.

### По прямой ссылке GitHub
В каталоге нажмите **«+ По ссылке GitHub»** и укажите ссылку на папку нужного мода, например:
`https://github.com/C-like-900/Antigravity-creative-mods/tree/main/mods/pixel-ember`

## Автоматическая сборка релизов

Репозиторий использует GitHub Actions workflow [`.github/workflows/release-mods.yml`](.github/workflows/release-mods.yml):
- при повышении `"version"` в `mods/<mod-id>/manifest.json` и отправке изменений в `main` проверяется синтаксис всех `.js`/`.mjs` файлов, собирается `<mod-id>-<version>.zip` и публикуется стабильный GitHub Release с тегом `<mod-id>-v<version>`;
- [реестр каталога](https://github.com/C-like-900/Antigravity-creative-registry) автоматически подтягивает новый релиз и пересчитывает `SHA-256`.

## Лицензия

[MIT](./LICENSE)

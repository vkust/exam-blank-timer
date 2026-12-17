# Инструкции для ИИ-агентов и разработчиков

Репозиторий: https://github.com/vkust/exam-blank-timer

Этот файл — единственный источник инструкций для агентов. Перед изменениями прочитайте его целиком.

## Что это за проект

Веб-приложение для проведения экзамена в аудитории: показывает бланки ЕГЭ / итогового сочинения (изображения и PDF), таймер экзамена, большой экран времени на весь экран (автооткрытие через 2 минуты после начала экзамена, по умолчанию на тёмном фоне), позволяет рисовать поверх бланка (перо, ластик, цвета, толщина, отмена/повтор) и экспортировать результат в PNG. Есть админ-панель с паролем для управления бланками (включая кадрирование/масштаб встроенных), пресетами длительности, настройками экрана времени и обновлениями по релизам GitHub, а также отдельная страница «Мониторинг компьютеров» с выбранными бланками и локальными таймерами других устройств.

Стек:
- клиент: React 19 + JSX, сборка `esbuild` в IIFE `dist/app.js` (основное приложение) и `dist/monitor.js` (страница мониторинга); свои CSS-стили без Tailwind и без внешних CDN; системные шрифты;
- сервер: чистый Node.js (ESM, без внешних зависимостей) — `scripts/server.mjs`: статика `dist/`, JSON API, SSE, загрузка файлов, вход в админку, обновления;
- супервизор: `scripts/start.mjs` запускает `server.mjs` и перезапускает его после обновления (код выхода 75);
- PDF: `pdfjs-dist@4.10.38` (локально, без CDN); воркер `pdf.worker.min.mjs` копируется в `dist/` при сборке;
- PWA: `public/manifest.webmanifest`, service worker `dist/sw.js` генерируется при сборке;
- тесты: `node:test` (`tests/time.test.mjs`); CI `.github/workflows/ci.yml`; релизы `.github/workflows/release.yml` (теги `v*`).

## Команды

```bash
npm install
npm run build      # сборка клиента в dist/ + генерация dist/sw.js
npm start          # супервизор + сервер: http://localhost:4173/
npm run dev        # build + start
npm test           # юнит-тесты (time.js)
npm run package    # после build: универсальные архивы release/exam-blank-timer-v<версия>.tar.gz и .zip
npm run package:portable # после build: автономные архивы Windows/Linux со встроенным Node.js 22 + npm
```

Переменные окружения (см. `.env.example`, `.env` подхватывается через `node --env-file-if-exists=.env`):
- `ADMIN_PASSWORD` — пароль админ-панели (по умолчанию `exam-admin`, сервер предупреждает);
- `PORT` (4173), `HOST` (0.0.0.0), `DATA_DIR` (`./server-data`), `SESSION_SECRET`;
- `TRUST_PROXY` — доверять `X-Forwarded-For`/`X-Real-IP` от обратного прокси: по умолчанию `loopback` (только `127.0.0.1`/`::1`), `0`/`false`/`off` — не доверять, `all`/`any`/`*` — любому адресу (только если порт Node недоступен напрямую), либо список IP через запятую;
- `BASE_PATH` — необязательный префикс пути (например `/app`; по умолчанию пусто — корень `/`) для прямого обслуживания Node под подпутём без прокси, обрезающего префикс; нормализуется (`/app/` → `/app`), не должен задаваться при prefix-stripping прокси;
- `UPDATE_REPO` (например `vkust/exam-blank-timer`) — переопределить репозиторий для релизов (по умолчанию берётся из `repository` в `package.json`);
- `GITHUB_TOKEN` / `GH_TOKEN` — необязательный токен для приватного репозитория или повышенного лимита GitHub API.

Не коммитить: `node_modules/`, `dist/`, `server-data/`, `.env`, `archive/`, `release/`, `logs/`.

## Архитектура и ключевые файлы

```
public/
  index.html, monitor.html, styles.css, manifest.webmanifest, icons/, samples/   # статика → dist/
src/
  main.jsx                    # createRoot, ErrorBoundary, регистрация SW
  monitor.jsx                 # точка входа страницы мониторинга (/monitor.html → dist/monitor.js)
  App.jsx                     # глобальное состояние (SSE), локальный таймер, админ-авторизация, загрузка файлов, heartbeat мониторинга
  config.js                   # BUILTIN_SAMPLES, DEFAULT_PRESETS, DEFAULT_TIME_BOARD, DRAWING, LIMITS, LABELS
  components/
    BigTimePanel.jsx          # полноэкранный экран времени (статус → таймер → прогресс → часы → начало/окончание)
    SampleEditorModal.jsx     # редактор бланка (встроенного/загруженного, изображение/PDF): кроп + поля + масштаб
    SampleThumbnail.jsx       # превью: изображение/отредактированное изображение/первая страница PDF (с учётом правки)
    Sidebar.jsx               # часы + имя компьютера (desktop-чип; mobile-кнопка в действиях), карточка времени, статус/таймер, сброс/админка/fullscreen
    Stage.jsx                 # показ изображения или PDF (постранично), правка бланка, история штрихов, экспорт PNG
    DrawingCanvas.jsx         # Pointer Events, сглаженные штрихи, курсор-круг, DPR
    Toolbar.jsx               # док просмотра (Рисовать, Кадрировать, Загрузить, Скачать PNG, Убрать) и док рисования
    SamplePicker.jsx          # экран выбора бланков: один раздел «Бланк» (все образцы), drag&drop
    TimeSettingsModal.jsx     # локальное время экзамена (без даты), пресеты, кнопка «Сейчас» под выбором начала
    ComputerNameModal.jsx     # ввод своего имени компьютера (для мониторинга), пустое поле — имя по умолчанию
    WheelPicker.jsx           # колесо выбора с клавиатурой и защитой от гонок
    AdminPanel.jsx            # вкладки: Образцы / Пресеты экзамена / Экран времени / Обновления + ссылка «Мониторинг»
    MonitorPage.jsx           # мониторинг: вход по паролю, опрос /api/admin/clients, виды карточки/список/минималистичный, поиск/фильтры/сортировка, заметки
    AdminLoginModal.jsx       # ввод пароля админки
    Modal.jsx, ConfirmDialog.jsx, ErrorBoundary.jsx, Icons.jsx
  utils/
    time.js                   # чистые функции: buildTimeSchedule, getExamStatus, getExamOccurrence,
                              # shouldAutoOpenTimeBoard, timeBoardAutoKey, formatDuration...
    drawing.js                # нормализация/отрисовка штрихов, exportCompositePng
    pdf.js                    # pdfjs-dist: загрузка PDF, рендер страницы в blob URL, кэш превью первой страницы
    samples.js                # isPdfSample, normalizeBuiltinEdit, isMeaningfulEdit, editOutputSize, createEditedImageUrl
    api.js                    # HTTP-клиент к /api/*, ApiError
    storage.js                # безопасный localStorage, ключи, кэш состояния, токен, локальные правки
    clientName.js             # defaultComputerName(clientId) и normalizeComputerName (общие для клиента и сервера)
    localFiles.js             # IndexedDB (exam-local-db/files) для локально загруженных файлов обычного пользователя
    image.js                  # processUploadFile: проверка/сжатие изображений и проверка PDF (%PDF-)
  hooks/
    useEditedImageSrc.js      # hook: применяет правку встроенного бланка и возвращает blob URL
scripts/
  build.mjs                   # esbuild + копирование public/ → dist/ + генерация sw.js (версия кэша по содержимому)
  start.mjs                   # супервизор для npm start: перезапускает server.mjs после обновления (exit code 75)
  server.mjs                  # HTTP-сервер, API, auth, SSE, раздача статики и uploads, заметки мониторинга
  updater.mjs                 # UpdateManager: проверка релизов GitHub API, установка архива релиза, откат
  package-release.mjs         # универсальные архивы release/exam-blank-timer-v<версия>.{tar.gz,zip}
  package-portable.mjs        # автономные архивы release/...-windows-x64.zip и ...-linux-x64.tar.gz (Node.js + npm внутри; NSSM и установщик службы в Windows)
  release-files.mjs           # общий список RELEASE_INCLUDE, REQUIRED_BUILD_FILES, копирование и проверки
  windows/
    install-service.cmd/.ps1  # установка службы Windows ExamTimer через NSSM (порт 89, корень URL, автозапуск, пароль, firewall, логи)
    uninstall-service.cmd/.ps1 # удаление службы и правила брандмауэра (файлы, .env, server-data сохраняются)
tests/time.test.mjs
.github/workflows/ci.yml      # CI на push/PR: npm ci, npm test, npm run build
.github/workflows/release.yml # на тег v*: тесты, сборка, package, package:portable, smoke-тест Linux-архива, GitHub Release с 4 архивами
```

## Модель данных (важно!)

**Глобально на сервере** (`DATA_DIR`, по умолчанию `server-data/`):
- `state.json`: `{ version, updatedAt, presets, timeBoard, hiddenBuiltins, builtinLabels, builtinEdits, customEdits, customSamples }` — бланки, пресеты и настройки экрана времени. `timeBoard`: `{ autoOpen, delayMinutes, theme, showCurrentTime, showSchedule, showProgress }` (по умолчанию `autoOpen: true`, `delayMinutes: 2`, `theme: 'dark'`, все `show*: true`). `builtinLabels`: `{ [builtinId]: 'Новое название' }` (переопределения названий встроенных бланков; совпадение с оригиналом удаляет запись). `builtinEdits` / `customEdits`: `{ [id]: { crop: { x, y, width, height }, scale } }` — нормализованный кадр [0..1] и масштаб 0.25–4 для встроенных и загруженных бланков соответственно (по умолчанию записи нет). **Расписания экзамена здесь нет и быть не должно.**
- `uploads/<id>` — загруженные изображения или PDF; метаданные (`id`, `label`, `width`, `height`, `size`, `mime`, `createdAt`) в `state.json`; публичный URL — `api/uploads/<id>`; `mime` = `application/pdf` для PDF.
- `installed-release.json` — сведения об установленном релизе (`tag`, `version`, `name`, `installedAt`, `repo`).
- `update-status.json` — результат последнего обновления (`lastUpdate`), переживает перезапуск сервера.
- `monitor-notes.json` — заметки/названия из карточек мониторинга: `{ version: 1, updatedAt, notes: { [clientId]: { text, updatedAt } } }`. Нормализация `sanitizeMonitorNote` (пробелы схлопываются, trim, до 200 символов), лимит 1000 записей (вытесняется самая старая по `updatedAt`); пустая строка удаляет запись. Запись атомарная через очередь `monitorNotesQueue` (tmp + rename), в `state.json` не входит и SSE не вызывает.

**Локально в браузере** (у каждого устройства своё):
- `exam.v4.schedule` — время экзамена `{ startMinutes, endMinutes }` (время суток, без даты; ночной переход поддерживается);
- `exam.v4.timeBoardAuto` — ключ сессии, в которой большой экран времени уже автооткрывался (чтобы не открывать повторно после закрытия; сбрасывается при сбросе таймера);
- `exam.v3.selectedSample` — выбранный бланк (`builtin:<id>` или `custom:<id>`);
- `exam.v3.strokes.<ключ>` — черновик рисунка (нормализованные координаты [0..1] и толщина как доля ширины);
- `exam.v4.stateCache` — кэш последнего глобального состояния для офлайна;
- `exam.v4.adminToken` — `{ token, expiresAt }`;
- `exam.v4.localEdits` — локальные правки кадр/масштаб обычного пользователя: `{ [sampleId]: edit | null }` (`null` — явно сбросить/скрыть глобальную правку в этом браузере);
- `exam.v4.clientId` — постоянный идентификатор браузера (`client-<uuid>`) для heartbeat страницы мониторинга;
- `exam.v4.computerName` — своё имя компьютера (строка до 40 символов после нормализации); если ключа нет или строка пустая, используется `defaultComputerName(clientId)` вида «Компьютер XXXX»;
- `exam.v4.monitorView` — выбранный вид страницы мониторинга (`cards` | `list` | `mini`, по умолчанию `cards`);
- `exam.v4.monitorSort` — выбранная сортировка мониторинга (`online` | `name` | `blank` | `timer` | `remaining` | `recent`, по умолчанию `online`);
- локально загруженные файлы обычного пользователя — IndexedDB `exam-local-db` (store `files`, записи `{ id, label, blob, mime, width, height, createdAt }`), ключи выбранного образца — `local:<id>`.

**Только в оперативной памяти сервера** (не на диске): `monitorClients` в `scripts/server.mjs` — для каждого `clientId` хранятся `name`, `firstSeen`, `lastSeen`, `clockOffsetMs`, `schedule`, `selected`, `ip`, `device`; офлайн-записи удаляются через 2 часа, лимит 500 записей. В `state.json` / `uploads/` эти данные не пишутся и при перезапуске сервера исчезают. Заметки администратора из карточек при этом лежат отдельно в `monitor-notes.json` и переживают перезапуск.

Требования продукта: **глобально синхронизируются бланки, пресеты и настройки экрана времени; время экзамена у каждого устройства своё**. Не добавляйте расписание обратно в `state.json` (на сервер на диске). Настройки экрана времени (`timeBoard`) — глобальные (админка → «Экран времени»), а факт автооткрытия — локальный для каждого устройства. Для мониторинга браузер сам отправляет своё расписание и выбранный бланк в `POST /api/client/heartbeat`; сервер принимает их только как временную телеметрию в память.

## API (все ответы JSON, ошибки `{ error }`)

- `GET /api/state` — публичное глобальное состояние (без schedule).
- `GET /api/events` — SSE: событие `state` при каждом изменении + при подключении.
- `GET /api/uploads/:id` — файл из `uploads/`.
- `POST /api/client/heartbeat` (публичный, без токена) `{ clientId, name, schedule, selected, now }` → `{ ok: true, now, onlineTimeoutMs }`. `clientId` — строка 8..80 символов `[a-zA-Z0-9_-]`; `name` — строка (пробелы схлопываются, обрезается до 40 символов; пустая/отсутствующая заменяется на `defaultComputerName(clientId)`, не строка → 400); `schedule` — `{ startMinutes, endMinutes }` (целые 0..1439, не равны) или `null`; `selected` — `{ key, label, type }` (`type`: `builtin|custom|local`; label обрезается до 200 символов) или `null`; `now` — локальное время клиента (смещение к серверу ограничивается ±24 ч). Данные пишутся только в `monitorClients` (память).
- `POST /api/admin/login` `{ password }` → `{ token, expiresAt }` (HMAC-SHA256, TTL 12 ч, rate limit 10 попыток / 5 мин на IP).
- Защищённые (`Authorization: Bearer <token>`):
  - `GET /api/admin/clients` — `{ now, onlineTimeoutMs, clients }`: список компьютеров для мониторинга, отсортирован по онлайну, затем по `name`, затем по названию бланка; у каждого `clientId`, `name`, `note` (заметка администратора или `''`), `firstSeen`, `lastSeen`, `online`, `clockOffsetMs`, `schedule`, `selected`, `ip`, `device`.
  - `PUT /api/admin/clients/:clientId/note` `{ note }` — сохранить/очистить заметку или название компьютера в `monitor-notes.json`: `note` обязан быть строкой (иначе 400), нормализуется (пробелы схлопываются, trim, до 200 символов), пустая строка удаляет запись; ответ `{ ok: true, clientId, note, updatedAt }` (`updatedAt: null` после удаления); не рассылает SSE и не меняет `state.json`.
  - `PUT /api/admin/presets` `{ presets }`
  - `PUT /api/admin/time-board` `{ timeBoard }` — строгая валидация: `autoOpen/show*` boolean, `delayMinutes` целое 0..180, `theme` `'dark'|'light'`
  - `PUT /api/admin/hidden` `{ hiddenBuiltins }`
  - `PUT /api/admin/sample-edits/:id` `{ edit }` — единый эндпоинт для встроенных (`builtinEdits`) и загруженных (`customEdits`) бланков: `edit` = `{ crop:{x,y,width,height}, scale }` или `null` для сброса; сервер строго проверяет границы кадра (x,y≥0, width,height>0, x+width≤1, y+height≤1) и scale 0.25..4; неизвестный id → 404. Старый путь `PUT /api/admin/builtin-edits/:id` поддерживается как алиас.
  - `PATCH /api/admin/builtin-samples/:id` `{ label }` — переименовать встроенный бланк (`builtinLabels`)
  - `POST /api/admin/samples` (сырые байты файла; заголовки `X-File-Label`, `X-Image-Width`, `X-Image-Height`; проверка сигнатуры JPEG/PNG/WebP/GIF/**PDF** (`%PDF-`), лимит 45 МБ)
  - `PATCH /api/admin/samples/:id` `{ label }` — переименовать загруженный файл
  - `DELETE /api/admin/samples/:id` — удалить загруженный файл (вместе с `customEdits[id]`)
  - `GET /api/admin/update/check` — запрос `GET https://api.github.com/repos/<repo>/releases/latest`, сравнение с текущей версией/установленным тегом; возвращает `{ repo, checkedAt, current, latest, updateAvailable, ahead, dirty }`.
  - `POST /api/admin/update/apply` — запускает установку релиза в фоне: `202 { started, from, to, toVersion, startedAt }`, либо `200 { started:false, alreadyLatest:true, check }`.
  - `GET /api/admin/update/status` — `{ running, phase, log, error, lastUpdate, current }`.

Мутации состояния сериализуются очередью и сохраняются атомарно (tmp + rename), после чего рассылается SSE.

## Мониторинг компьютеров

- Страница `/monitor.html` (`public/monitor.html` + `src/monitor.jsx` → `dist/monitor.js`, компонент `src/components/MonitorPage.jsx`) показывает компьютеры/браузеры, где открыто приложение, и их локальные таймеры. Вход на страницу — по паролю администратора (`POST /api/admin/login`), токен хранится в том же `localStorage` (`exam.v4.adminToken`), что и у основной админки; при 401 токен очищается и снова показывается форма входа. Ссылка «Мониторинг» в шапке `AdminPanel.jsx` (`a.btn.admin-monitor-btn`, `href="./monitor.html"`, `target="_blank"`) открывает страницу в новой вкладке.
- Данные на странице (вид по умолчанию — «Карточки»): карточки компьютеров (крупное акцентное имя компьютера `.monitor-computer-name`, под ним вторичная приглушённая строка `.monitor-device-meta` из названия браузера/ОС `.monitor-browser` и IP `.monitor-ip`, признак «в сети» / «не в сети · N мин назад», имя открытого бланка с меткой «локально» для `selected.type === 'local'`, статус таймера, `HH:MM:SS` обратного отсчёта, расписание ЧЧ:ММ — ЧЧ:ММ, прогресс-бар, внизу поле заметки `.monitor-note-field`) и сводка «Компьютеров в сети / Идут экзамены / Ожидают начала». Опрос `GET /api/admin/clients` каждые 2,5 с; обратный отсчёт тикает локально каждую секунду; статусы считаются через `getExamStatus(schedule, now + clockOffsetMs)` из `src/utils/time.js` (то есть по локальному времени компьютера). Пустой список — подсказка открыть приложение на другом компьютере. Тема — светлая, адаптивная (`.monitor-*` в `public/styles.css`).
- Виды, сортировка и фильтры мониторинга: состояние `view` (`cards` | `list` | `mini`) и `sort` (`online` | `name` | `blank` | `timer` | `remaining` | `recent`) сохраняются в `STORAGE.MONITOR_VIEW`/`STORAGE.MONITOR_SORT` (`exam.v4.monitorView`/`exam.v4.monitorSort`) через `safeGet`/`safeSet`. Панель `.monitor-toolbar` содержит поиск `.monitor-search-input` (по имени, заметке, бланку, браузеру, IP, статусу; кнопка очистки `.monitor-search-clear`), кастомный выпадающий список сортировки `SortDropdown` (`.monitor-sort-dropdown` / `.monitor-sort-button` role=combobox с `aria-expanded`/`aria-controls`/`aria-activedescendant`, `.monitor-sort-menu` role=listbox, `.monitor-sort-option` role=option с `.is-active`/`.is-selected`; управление мышью через `onMouseEnter` и клавиатурой ArrowUp/ArrowDown/Home/End/Enter/Space/Escape/Tab, закрытие по клику вне меню; **не заменять обратно на нативный `<select>`** — он дёргался и перескакивал пункты при ежесекундном ре-рендере), 6 сортировок: `online` — в сети затем имя по умолчанию, `name`, `blank`, `timer` по приоритету running→waiting→finished→idle и остатку, `remaining` — активные running/waiting по возрастанию `rem`, затем finished, затем idle (внутри по имени), `recent` по `lastSeen`; переключатель видов `.monitor-view-switch`/`.monitor-view-btn` (Карточки/Список/Минималистичный с `IconCards`/`IconList`/`IconCompact`, `aria-pressed`) и чипы `.monitor-filter-chip` с counts: Все, В сети, Не в сети, Идут, Ожидают, Завершены, Без таймера + переключатель «С заметкой» (`onlyNotes`); при активных фильтрах показывается `.monitor-filter-reset`, счётчик «Показано X из Y», при пустом результате — `.monitor-empty-filtered` с кнопкой сброса. Фильтры/поиск не сохраняются между перезагрузками. В мобильной вёрстке (≤640px) `.monitor-sort-dropdown` растягивается на всю строку, `.monitor-sort-menu` — width 100%.
- Компоненты видов в `MonitorPage.jsx`: `ClientCard` (`.monitor-card`, подробные блоки), `ClientListRow`/`.monitor-list` (таблица-сетка с заголовками Компьютер/Бланк/Таймер/Заметка, на ≤900px строки складываются в столбец с `data-label`), `ClientMiniCard`/`.monitor-mini-grid` (компактные карточки: имя+статус, бланк+таймер, браузер/IP, поле заметки; `.monitor-mini-countdown`, `.monitor-mini-status`). Сетка/адаптив: `.monitor-grid`, `.monitor-mini-grid` (≤640px одна колонка), мобильный тулбар (≤640px: поиск и сорт на всю ширину, кнопки видов stretch, чипы фильтров в одну строку с горизонтальной прокруткой), на ≤380px у кнопок видов скрываются иконки для 320px.
- Поле заметки: компонент `MonitorNoteField` внутри `MonitorPage.jsx` (`.monitor-note-field` — `position:relative`, без подписи `.monitor-note-label`). Внутри слева иконка редактирования `.monitor-note-icon` (`IconPen` 13px, `pointer-events:none`), `<input type="text">` с `id=monitor-note-<clientId>`, `maxLength=200`, плейсхолдером «Заметка…», `aria-label` «Заметка для компьютера <имя>» и `title` с подсказкой; при наличии текста статуса к input добавляется `.has-status` (резерв места справа). Статус `.monitor-note-status` позиционируется абсолютно справа внутри поля: «Сохранение…», «Сохранено» (исчезает через 1,8 с), ошибка. Сохранение — по `Enter` (вызывает blur) или при потере фокуса (`onBlur` → `api.saveMonitorNote` = `PUT /api/admin/clients/:clientId/note`), `Escape` откатывает к сохранённому и снимает фокус. Опрос не перезаписывает поле, пока оно в фокусе, идёт сохранение или есть локальная несохранённая правка; после ответа сервера и при внешнем изменении заметки поле синхронизируется. При 401 вызывается `handleAuthExpired` (очистка токена и форма входа).
- Имя компьютера: `App.jsx` хранит `customComputerName` (`STORAGE.CLIENT_NAME` = `exam.v4.computerName`, нормализуется `normalizeComputerName`, до 40 символов) и вычисляет `computerName = customComputerName || defaultComputerName(clientId)` (например, «Компьютер 3FA8»). Изменить имя можно в `ComputerNameModal.jsx` — на десктопе по кнопке-чипу `.computer-name-chip` под часами в `Sidebar.jsx`, на мобильных (часы скрыты) по кнопке `.side-btn-name` с иконкой монитора в `.sidebar-actions`. Пустое поле сохраняется как удаление `exam.v4.computerName` и возврат к имени по умолчанию; при сбросе таймера имя не очищается. При сохранении имени `App.jsx` сразу отправляет heartbeat (зависимость `computerName` в эффекте).
- Heartbeat в `App.jsx`: `clientId` из `STORAGE.CLIENT_ID` (`exam.v4.clientId`, генерируется `uid('client')`), `name: computerName`, `schedule`, `selected` (`{ key, label, type }` текущего `selectedSample` или `null`), `now: Date.now()`. Отправляется сразу при запуске, каждые 5 секунд, при возврате вкладки (`visibilitychange`/`focus`), `online` и через 120 мс после смены имени компьютера, расписания или выбранного бланка. Ошибки сети игнорируются; при `navigator.onLine === false` отправка пропускается.
- Сервер (`scripts/server.mjs`): `CLIENT_ONLINE_TIMEOUT_MS = 15000`, `CLIENT_RETENTION_MS = 2 ч`, `MAX_MONITOR_CLIENTS = 500` (при переполнении вытесняется самая старая запись), `clockOffsetMs = clamp(clientNow - serverNow, ±24 ч)`. Имя проверяется `sanitizeHeartbeatName` (нестрока → 400, пустое → `defaultComputerName(clientId)`, нормализация `normalizeComputerName`), устройство определяется по `User-Agent` (`Windows/macOS/Linux/Android/iOS · Chrome/Firefox/Edge/Opera/Safari`). Периодическая чистка раз в минуту (`setInterval(...).unref()`).
- Реальный IP клиента: `normalizeIp` (снимает `::ffff:`, `::1` → `127.0.0.1`, `[IPv6]:port`/`IPv4:port`, проверяет `net.isIP`), `trustProxy` из `TRUST_PROXY` (по умолчанию loopback, `0/false/off`, `all/any/*`, список IP), `getClientIp(req)` возвращает адрес сокета либо, если сокет — доверенный прокси, последний валидный адрес из `X-Forwarded-For` (защита от подмены левого значения), иначе `X-Real-IP`, иначе адрес сокета. Используется для `ip` в `heartbeat` (мониторинг) и для лимита попыток входа `/api/admin/login` (а не `req.socket.remoteAddress`). При `HOST=127.0.0.1` за IIS/ARR или nginx на этом же сервере доверие по умолчанию безопасно; при прокси на другом хосте задать его IP в `TRUST_PROXY`; при прямом доступе без прокси — `TRUST_PROXY=0`.
- `BASE_PATH` (например `/app`; по умолчанию пусто — корень `/`): в `http.createServer` до маршрутизации запрос с точным `basePath` получает `302` на `${basePath}/` (с query), запросы вне `${basePath}/` получают `404`, префикс срезается из `url.pathname`; дальше работают обычные `/api/*` и статика. Клиент использует относительные URL (`./app.js`, `api/...`, `./monitor.html`, `./sw.js`), поэтому при открытии `/app/` всё работает без правок клиента; `BASE_PATH` не нужен, если прокси сам обрезает подпуть (IIS/nginx). В README есть пример `web.config` для IIS с подпутём `/app` (ARR+URL Rewrite: `responseBufferLimit="0"`, отключение динамического сжатия для SSE, `maxAllowedContentLength=52428800`).
- **Важно:** heartbeat не должен менять глобальное состояние, `state.json`, `uploads/` и не должен рассылать SSE; `/api/admin/clients` и `PUT /api/admin/clients/:clientId/note` обязаны вызывать `requireAdmin`; имена и таймеры остаются локальными (сервер не хранит их на диске; на диске сохраняются только заметки администратора в `monitor-notes.json`). IP для мониторинга берётся только через `getClientIp(req)` (не `req.socket.remoteAddress`), чтобы работали реальные адреса за доверенным прокси; не доверять `X-Forwarded-For` от нетrusted-адресов и не включать `TRUST_PROXY=all` по умолчанию.

## Большой экран времени

- Компонент `src/components/BigTimePanel.jsx` (портал в `body`, `position: fixed; inset: 0`, `z-index: 240`, `role="dialog"`). Тема: `.theme-dark` (по умолчанию) / `.theme-light`.
- Шапка: слева только иконка часов (`IconClock` 34px в `.tb-brand` 44×44, без текста), справа кнопки «Во весь экран» и «Вернуться» (`.tb-btn`, 44px высотой, `justify-content:center`, `text-align:center`, контент центрирован).
- При идущем экзамене статус — «До окончания экзамена осталось» (в `BigTimePanel` собственный `STATUS_TEXT`, в сайдбаре остаётся «До конца осталось»).
- Иерархия элементов по важности: статус (pill) → оставшееся время (крупнейший `HH:MM:SS`) → прогресс-бар → текущее время `HH:MM` → начало и окончание. Текущее время (`.tb-clock`) и значения начала/окончания (`.tb-schedule-value`) имеют один размер шрифта (`clamp(2rem, 4.2vw, 4.2rem)`), подписи (`.tb-label`) и значения центрированы. За ≤5 минут до конца таймер получает класс `is-urgent` (пульсация). Состав регулируется `showCurrentTime`, `showSchedule`, `showProgress`.
- Логика в `src/utils/time.js`: `getExamOccurrence(schedule, now)` возвращает `{ startAt, endAt }` текущей/сегодняшней сессии (для ночного экзамена после полуночи — вчерашнюю), `timeBoardAutoKey(...)`, `shouldAutoOpenTimeBoard({ schedule, now, settings, alreadyOpenedKey })`.
- В `App.jsx`: эффект автооткрытия срабатывает, когда `status === 'running'`, `now >= occurrence.startAt + delayMinutes*60000`, ключ сессии ещё не сохранён и не открыты модалки/админка; ключ пишется в `localStorage.exam.v4.timeBoardAuto`. Пока панель открыта и порог наступил, ключ тоже фиксируется, чтобы после закрытия не открывать её повторно. Если пользователь открыл панель вручную до порога и закрыл до него — автооткрытие в срок сработает; если после порога — нет.
- Ручное открытие: клик по таймеру в `Sidebar` (`button.timer-open`) или клавиша `T`; закрытие: кнопка «Вернуться», `Esc` (capture-listener в `BigTimePanel`), повторное `T`. Внутри панели есть кнопка браузерного fullscreen (если поддерживается).
- Админка, вкладка «Экран времени»: черновик настроек, переключатели, задержка 0–180, выбор темы, кнопка «Значения по умолчанию», сохранение через `PUT /api/admin/time-board` (нужен токен), inline-ошибки, защита от закрытия с несохранёнными изменениями. SSE-обновление `state` применяет новые настройки у всех клиентов, включая уже открытый экран времени.

## PDF-бланки

- Определение PDF: `isPdfSample(sample)` в `src/utils/samples.js` (`sample.mime === 'application/pdf'` или расширение `.pdf`). `normalizeClientState` в `App.jsx` сохраняет `mime` у `customSamples`; `publicState` сервера обязан отдавать `mime`.
- Загрузка: `processUploadFile` (`src/utils/image.js`) проверяет сигнатуру `%PDF-`, лимит `LIMITS.MAX_UPLOAD_BYTES` (40 МБ) и возвращает файл без сжатия. Серверный `detectFileMime` принимает JPEG/PNG/WebP/GIF/PDF; лимит тела — 45 МБ.
- Рендер: `src/utils/pdf.js` (pdfjs-dist 4.10.38). `scripts/build.mjs` копирует `node_modules/pdfjs-dist/build/pdf.worker.min.mjs` → `dist/pdf.worker.min.mjs`; `GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', document.baseURI)`. Воркер попадает в precache service worker.
- `Stage.jsx`: для PDF загружает документ (`loadPdfDocument`), рендерит текущую страницу в JPEG-blob URL (`renderPdfPageToBlobUrl`, ширина до 1600px / высота до 2400px; при наличии правки кадр/масштаб применяется к отрисованной странице) и показывает через существующий `<img class="stage-image">`; черновики штрихов хранятся под ключом `` `${sample.key}#p${page}` ``. При `numPages > 1` показывается `.pdf-pager` (справа сверху, `z-index: 46`): кнопки «Предыдущая/Следующая страница» и «Страница X из Y». Экспорт PNG добавляет номер страницы в имя файла. Эффект отрисовки страницы зависит от `editKey`, поэтому сохранение правки сразу перерисовывает PDF.
- Превью PDF в списках: `SampleThumbnail.jsx` → `getPdfThumbnail(src)` (кэш data-URL первых страниц), затем при наличии правки `useEditedImageSrc(baseUrl, edit)` применяет кадр/масштаб; fallback-бейдж «PDF». Поддерживает как `sample.src`, так и `sample.url` (у `customSamples` из админки).
- При удалении/переключении PDF blob-URL и PDF-документ освобождаются (`URL.revokeObjectURL`, `doc.destroy()`).

## Экран выбора и админка образцов

- В `src/config.js` все встроенные `BUILTIN_SAMPLES` имеют `group: 'Бланк'`. `SamplePicker.jsx` принимает единый проп `samples` и выводит **один раздел «Бланк»** (без «Мои файлы»): в `App.jsx` туда передаётся `pickerSamples = [...visibleBuiltins, ...customSamples, ...localResolved]`. Заголовок `.picker-section-title` центрирован (`justify-content:center; text-align:center; width:100%`).
- Локальные файлы (`sample.type === 'local'`) на карточке в `SamplePicker.jsx` помечаются ненавязчивым бейджем `.sample-local-badge` («локально») в правом верхнем углу миниатюры с `title` «Файл загружен локально и виден только в этом браузере»; `aria-label` карточки дополняется уточнением «(локальный файл, только в этом браузере)». Встроенные и глобальные файлы с сервера не помечаются.
- Кнопка «Загрузить файл с устройства» (`.btn.btn-primary.btn-lg` внутри `.picker-actions`): компактная (`padding: 11px 20px`, `font-size: 11px`, `border-radius: 15px`, высота ~41px) и с увеличенным нижним отступом (`.picker` padding-bottom 76px на десктопе, 56px на мобильных + `.picker-actions` padding-bottom 8px) — не прилегает к нижней границе экрана.
- В `AdminPanel.jsx` вкладка «Образцы» показывает «Мои файлы» (глобальные файлы с сервера) и «Встроенные бланки»; у обоих типов строк одинаковые действия: поле названия (`admin-name-input`), кнопка с `IconCrop` (редактирование кадра/масштаба), кнопка с `IconTrash` (удаление). У встроенных: `onRenameBuiltin` → `PATCH /api/admin/builtin-samples/:id`, удаление → подтверждение → `onToggleBuiltin(id, false)` (добавляет в `hiddenBuiltins`). Удалённые встроенные отображаются в отдельном разделе «Скрытые бланки» с кнопкой «Вернуть» (`onToggleBuiltin(id, true)`). У загруженных: `onRenameCustom` → `PATCH /api/admin/samples/:id`, удаление → `DELETE /api/admin/samples/:id`.
- Кнопка удаления встроенного не удаляет файл из `public/samples` — она лишь скрывает бланк глобально (безопасно для обновлений из релизов).
- **Загрузка из админки** (`onUploadFiles` с `{ select: true, fromAdmin: true }`): всегда глобальная (сервер), требует действующей админ-сессии (если её нет — окно входа с `pendingRef = { type: 'upload', files, select, fromAdmin: true }`). После успешной загрузки `uploadFilesWithToken` выбирает последний загруженный образец и автоматически закрывает админку (`setAdminOpen(false)`).
- **Загрузка с основной страницы** (`requestUploadFiles(files, { select: true, fromAdmin: false })`): если `hasAdminSession` (есть действующий `adminToken`) — глобально через `uploadFilesWithToken`; если нет — **локально** через `uploadFilesLocal` (без запроса пароля): `processUploadFile` → запись blob в IndexedDB (`idbPutLocalFile`) → объект добавлется в `localSamples`, выбирается ключ `local:<id>`, тост «загружен локально — доступен только в этом браузере». На сервер ничего не уходит. При перезагрузке локальные файлы подгружаются из IndexedDB (эффект в `App.jsx`, состояние `localFilesLoaded`; до его завершения `selectedKey` с `local:`/`custom:` не сбрасывается).
- В доке просмотра (`Toolbar.jsx`) есть кнопка «Кадрировать» (`onEditSample`), открывающая редактор для текущего выбранного бланка. `App.jsx` (`handleOpenSampleEditor`) **всегда** открывает `SampleEditorModal` сразу, без запроса пароля.

## Редактирование бланков (кадр и масштаб)

- Правка неразрушающая. Глобально (администратор): для встроенных — `state.builtinEdits[id]`, для загруженных — `state.customEdits[id]`. Локально (обычный пользователь, без админ-сессии, а также всегда для файлов `type === 'local'`): `localStorage.exam.v4.localEdits[id] = edit | null`. Формат `{ crop: { x, y, width, height } (доли 0..1), scale (0.25..4) }`. Полный кадр + scale=1 считается отсутствием правки (`isMeaningfulEdit` → сохраняется `null`).
- Приоритет правок в `App.jsx`: `effectiveEditFor(id, globalEdit)` — если `hasAdminSession`, показывается глобальная правка; иначе локальная из `localEdits` (если ключ есть, включая `null`), иначе глобальная. Для локальных файлов всегда используется `localEdits`. При глобальном сохранении админом локальный override этого id удаляется. `handleSaveSampleEdit(sample, edit)`: при `sample.type === 'local' || !hasAdminSession` пишет в `localEdits` (тост «сохранено локально (только в этом браузере)»), иначе вызывает `PUT /api/admin/sample-edits/:id`.
- Применение: `createEditedImageUrl(src, edit)` (`src/utils/samples.js`) рисует вырезанную область на canvas с учётом `scale` (ограничение 24 Мп) и возвращает JPEG blob URL. `Stage.jsx` использует его для загрузки изображения; для PDF — `renderPdfPageToBlobUrl(doc, page, edit)`; `SampleThumbnail.jsx` + `hooks/useEditedImageSrc.js` — для превью в списках (включая PDF: базовая миниатюра + `useEditedImageSrc`). Экспорт PNG и черновики штрихов работают уже с отредактированным изображением.
- UI: `SampleEditorModal.jsx` (рендерится в `App.jsx` по состоянию `editingSample`, открывается из админки или с основной страницы): интерактивная рамка кропа (перетаскивание центра и 4 углов внутри рамки, `overflow:hidden` у `.crop-stage`, `touch-action:none`), числовые поля X/Y/Ширина/Высота в %, масштаб 50–200% (range), расчёт итогового размера, кнопки «Весь бланк», «Сбросить всё», «Отмена», «Сохранить». Для PDF предпросмотром служит первая страница (`renderPdfFirstPagePreview`), правка применяется ко всем страницам; подзаголовок в модалке — «Бланк «…»».
- Глобальное сохранение (администратор) — `PUT /api/admin/sample-edits/:id` (`onSave(payload)` в модалке → `handleSaveSampleEdit` в `App.jsx`); после ответа сервер рассылает SSE `state`, и правка сразу применяется на всех устройствах. В строке админки при наличии правки выводится пометка «изменены кадр/масштаб». Локальное сохранение (обычный пользователь) — только `setLocalEdits` + `localStorage`, без запросов к серверу.
- Важно: при вводе X/Y раньше ширины/высоты значения ограничиваются текущим размером кадра (clamp `0..1-width`), поэтому поля задают кадр последовательно; перетаскивание углов уменьшает кадр, после чего рамку можно двигать.

## Система обновлений (по релизам GitHub)

Обновления смотрят **только на GitHub Releases** (последний опубликованный релиз), а не на коммиты `main`. Это работает и для серверов, запущенных не из git-клона.

Релиз:
1. Поднять версию в `package.json` (например `4.2.0`), обновить `CHANGELOG.md`, закоммитить и запушить в `main`.
2. Поставить тег и запушить его: `git tag v4.2.0 && git push origin v4.2.0`. Workflow `.github/workflows/release.yml` прогонит тесты/сборку, выполнит `npm run package`, затем `npm run package:portable`, дымовым тестом запустит Linux-портативный архив и создаст GitHub Release `v4.2.0`: GitHub прикладывает исходники (tarball/zip), а workflow — четыре архива через `gh release create ... release/exam-blank-timer-*.tar.gz release/exam-blank-timer-*.zip`: универсальные `exam-blank-timer-v4.2.0.tar.gz`/`.zip` и автономные `exam-blank-timer-v4.2.0-windows-x64.zip`/`exam-blank-timer-v4.2.0-linux-x64.tar.gz`.
3. Сервер в админке → «Обновления» → «Проверить обновления» → «Обновить сейчас». Штатный самообновлятор по-прежнему скачивает `latest.tarballUrl` (исходный архив релиза) и пересобирает клиент; готовые архивы нужны для ручного развёртывания.

`scripts/release-files.mjs` (общий модуль упаковки):
- `RELEASE_INCLUDE`: `dist/`, `public/`, `src/`, `scripts/`, `tests/`, `package.json`, `package-lock.json`, `README.md`, `CHANGELOG.md`, `AGENTS.md`, `.env.example`, `.gitignore`; `REQUIRED_BUILD_FILES`: `dist/index.html`, `monitor.html`, `app.js`, `monitor.js`, `sw.js`, `pdf.worker.min.mjs`;
- `ensureReleaseInputs(root)` проверяет наличие сборки и файлов, `copyReleaseFiles(root, destDir)` копирует их в staging; в архивы не попадают `node_modules`, `server-data`, `.git`, `.env`, `archive`, `release`.

`scripts/package-release.mjs` (`npm run package`, запускать после `npm run build`):
- читает версию из `package.json`, создаёт staging-папку `exam-blank-timer-v<версия>` и копирует файлы через `release-files.mjs`;
- упаковывает универсальные `release/exam-blank-timer-v<версия>.tar.gz` (системный `tar`) и `.zip` (`bsdtar -a` в Windows, `zip` или `python3 -m zipfile` в Unix), затем удаляет staging; папка `release/` в `.gitignore`;
- универсальный архив готов к запуску без `node_modules`: распаковать и `npm start` (нужен установленный Node.js 22+); `npm install` нужен только для пересборки/обновления.

`scripts/package-portable.mjs` (`npm run package:portable`, запускать после `npm run build`):
- запрашивает `https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt`, находит актуальный Node.js 22 LTS (`node-v22.x.y-win-x64.zip` и `node-v22.x.y-linux-x64.tar.gz`), скачивает оба дистрибутива с проверкой SHA-256 во временную папку; также скачивает `https://nssm.cc/release/nssm-2.24.zip` с проверкой SHA-256 (`727d1e42275c605e0f04aba98095c38a8e1e46def453cdffce42869428aa6743`) и берёт из него `win64/nssm.exe`;
- собирает `release/exam-blank-timer-v<версия>-windows-x64.zip` (папка `exam-blank-timer-v<версия>-windows-x64`): файлы приложения + `node/node.exe`, `npm.cmd`, `npx.cmd`, `node_modules/npm`, `LICENSE` + `start.cmd` (CRLF; `chcp 65001`, добавляет `%~dp0node` в `PATH`, запускает `node\node.exe --env-file-if-exists=.env scripts\start.mjs`, при ошибке `pause`) + `install-service.cmd`, `install-service.ps1`, `uninstall-service.cmd`, `uninstall-service.ps1` в корне + `service/nssm.exe` и `service/NSSM-README.txt`; архив создаётся `bsdtar -a` в Windows, `zip`/`python3 -m zipfile` в Unix;
- собирает `release/exam-blank-timer-v<версия>-linux-x64.tar.gz` (папка `...-linux-x64`): файлы приложения + `node/bin/node` (0755), `node/lib/node_modules/npm`, `node/LICENSE`, обёртки `node/bin/npm` и `node/bin/npx` (sh-скрипты, вызывающие соседний `node`), `start.sh` (LF, 0755; `PATH="$PWD/node/bin:$PATH"` и `exec ./node/bin/node --env-file-if-exists=.env scripts/start.mjs`); архив — `tar -czf`;
- в Windows при распаковке linux-дистрибутива `bsdtar` не создаёт симлинки `bin/npm|npx|corepack`, поэтому они исключаются (`--exclude`) — они не нужны, обёртки создаются заново; на Linux архив распаковывается целиком;
- автономные архивы не содержат `node_modules`: после распаковки сервер работает сразу через `start.cmd`/`start.sh` без установленного Node.js/npm; при обновлении через админку (`updater.mjs`) `node/`, `start.cmd`, `start.sh`, `install-service.*`, `uninstall-service.*`, `service/` остаются на месте (в исходном релизе их нет, апдейтер их не удаляет), а `updater.mjs` сам находит встроенный npm (`findBundledNpmCli`: Windows `node_modules/npm/bin/npm-cli.js` рядом с `node.exe`, Linux `../lib/node_modules/npm/bin/npm-cli.js`) и запускает его через `process.execPath` — PATH для npm не обязателен (но NSSM-службе всё равно задаётся `AppEnvironmentExtra PATH=<node>;...`; нужна сеть для npm);
- workflow релиза после упаковки делает smoke-тест: распаковывает Linux-портативный архив, запускает `./start.sh` на порту 4391 с временным `DATA_DIR`, проверяет `/api/state` и `/monitor.html` (200), затем завершает процесс.

Установщик службы Windows (`scripts/windows/install-service.ps1`, файлы `.ps1` должны сохранять UTF-8 BOM для Windows PowerShell 5.1; `.cmd` — ASCII, при нехватке прав перезапускают себя через `Start-Process -Verb RunAs`):
- параметры: `-Port` (по умолчанию 89), `-BasePath` (по умолчанию `/` — корень URL; можно указать подпуть, например `/app`), `-ServiceName` (`ExamTimer`), `-AdminPassword` (если не задан — сохраняет существующий из `.env`, кроме `exam-admin`, иначе генерирует 16 символов), `-SkipFirewall`;
- требует права администратора, наличие `node\node.exe` и `service\nssm.exe`; `Set-EnvValue` обновляет в `.env` ключи `PORT`, `HOST=0.0.0.0`, `BASE_PATH`, `TRUST_PROXY=0`, `ADMIN_PASSWORD`, `SESSION_SECRET` (генерирует при отсутствии), сохраняя остальные строки/переменные; файл пишется UTF-8 без BOM;
- предупреждает, если `$AppDir` внутри `C:\inetpub\wwwroot` (`.env`/`server-data` могут быть доступны через IIS), и после остановки/удаления старой службы проверяет, свободен ли порт (`Get-NetTCPConnection -LocalPort`), иначе бросает ошибку с PID/именем процесса (частая причина `SERVICE_PAUSED`: порт занят вручную запущенным `start.cmd`);
- пересоздаёт службу через NSSM: `node\node.exe --env-file-if-exists=.env scripts/start.mjs`, `AppDirectory=<корень архива>`, `AppEnvironmentExtra PATH=<node>;<PATH>`, `Start SERVICE_AUTO_START`, логи `logs\service.out.log`/`service.err.log` с ротацией 5 МБ (`AppRotateFiles/Online/Bytes`), `AppExit Default Restart`, `AppRestartDelay 3000`; затем запускает `nssm start` без немедленного throw (код возврата логируется), проверяет `http://127.0.0.1:<port><base>/api/state` (до 20 с; при `Stopped`/`Paused` прекращает ожидание) и при неудаче показывает статус службы, последние строки `service.err.log` и `service.out.log`, команду ручного запуска и бросает ошибку; при `-SkipFirewall` пропускает, иначе через `netsh advfirewall` добавляет правило `Exam Timer (TCP <port>)`; печатает URL, логи, путь данных и сгенерированный пароль;
- `uninstall-service.ps1`: останавливает и удаляет службу через NSSM (fallback `sc.exe delete`), удаляет правила брандмауэра `Exam Timer (TCP *` (плюс по порту из `.env`), файлы/`.env`/`server-data`/логи не трогает;
- для локальной проверки без прав администратора можно копировать скрипт во временную папку, убрать проверку администратора, подменить `$NssmExe` на stub-cmd, который логирует аргументы и на `start` запускает сервер, и проверить генерацию `.env`, порядок команд NSSM и health-check; реальная установка службы требует прав администратора Windows.

`scripts/updater.mjs`:
- `check()`: `getRepoSlug` (env `UPDATE_REPO` → `repository` из `package.json` → `vkust/exam-blank-timer`), `fetchLatestRelease` через GitHub API (заголовки с `User-Agent`, опционально `Authorization` из `GITHUB_TOKEN`/`GH_TOKEN`), `getCurrentInfo` (версия из `package.json`, установленный тег из `installed-release.json` или выведенный `v<version>`, опционально git-ветка/коммит/`dirty`). `updateAvailable = installedTag !== latest.tag && compareVersions(current.version, latest.version) <= 0`; `ahead = current.version > latest.version`.
- `runUpdate()`:
  1. скачивает `latest.tarballUrl` во временную папку (`os.tmpdir()/exam-release-update-*`), лимит 120 МБ;
  2. распаковывает системным `tar -xzf ... --strip-components=1` (на Windows 10+ есть bsdtar, на Linux/macOS tar есть);
  3. проверяет наличие `package.json` и `scripts/server.mjs`;
  4. делает резервную копию всех текущих файлов верхнего уровня, кроме защищённых (`server-data`, `.env`, `node_modules`, `.git`, `archive`);
  5. заменяет файлы верхнего уровня файлами релиза (защищённые записи не трогает);
  6. `npm install --no-audit --no-fund`, только если изменился `package-lock.json` или нет `node_modules`;
  7. `npm run build`;
  8. если сервер запущен из git-клона — `git fetch --tags --force origin` и `git checkout --force <tag>` (чтобы дерево осталось чистым; detached HEAD — это нормально);
  9. пишет `server-data/installed-release.json` и `update-status.json` (`ok:true`, `fromTag`, `toTag`, `toVersion`), затем вызывает `restart()`. `server.mjs` (`scheduleRestart`) закрывает SSE/HTTP и завершается с кодом 75; супервизор `scripts/start.mjs` поднимает сервер заново.
- При ошибке после применения файлов: откат — удаляются затронутые файлы релиза, возвращается резервная копия, при изменённом lock выполняется `npm install`, затем `npm run build`; `lastUpdate.ok=false`, лог сохраняется в `update-status.json`. Временная папка удаляется в `finally`.
- `start()` отказывает (409), если обновление уже идёт, рабочее дерево git-репозитория грязное или текущая версия новее последнего релиза.
- Админ-панель, вкладка «Обновления»: проверка, карточка релиза (тег, название, дата, ссылка, описание), кнопка «Обновить сейчас», прогресс с фазами (`download`, `extract`, `backup`, `apply`, `install`, `build`, `done`), живой лог; опрос `update/status` каждые 800 мс продолжается при недоступности сервера во время перезапуска; после успеха (`lastUpdate.ok && lastUpdate.toTag === job.to`) страница перезагружается.
- При изменении схемы API/обновлений обновляйте `README.md`, этот файл и при необходимости `scripts/updater.mjs` + UI.

## Правила разработки

1. **Перед коммитом:** `npm test` и `npm run build` должны проходить. Коммиты в `main` должны быть рабочими; релиз создаётся только из проверенного коммита.
2. **Стиль:** UI-тексты на русском; классов утилит Tailwind нет — только `public/styles.css`; иконки — SVG-компоненты из `Icons.jsx`; внешние CDN/шрифты не подключать.
3. **Доступность:** подписи `aria-label`/`title` у иконочных кнопок, закрытие модалок по `Esc` (через `Modal.jsx` со стеком), видимый фокус.
4. **Хранилище:** только через `src/utils/storage.js` (try/catch) и `src/utils/api.js`. Не использовать `localStorage.clear()`.
5. **Рисунок:** не ломать нормализованные координаты и ширину-долю; изменения размера/fullscreen не должны терять штрихи; экспорт рисует штрихи на отдельном overlay-канвасе (ластик не должен вырезать изображение).
6. **Таймер и экран времени:** функции в `src/utils/time.js` чистые и покрыты тестами; локальное расписание валидируется `isValidSchedule`; глобальные настройки `timeBoard` валидируются на сервере (`sanitizeTimeBoard`); не ломать ручное открытие/закрытие и однократность автооткрытия.
7. **Секреты:** пароль админки только на сервере (`ADMIN_PASSWORD`), в клиент не попадает; не логировать пароли/токены; новые админские эндпоинты обязаны вызывать `requireAdmin`.
8. **Service worker:** `scripts/build.mjs` исключает из кэширования пути `/api/` и `sw.js`; при добавлении новых API-путей сохраняйте это правило.
9. **Файлы, которые нельзя удалять автоматически:** `server-data/` (настройки и загруженные бланки пользователей), `.env`.
10. **Документация:** изменения API, хранилищ, команд, релизов или процесса обновления отражайте в `README.md` и `AGENTS.md`. Других файлов инструкций для агентов не создавать.
11. **Релизы:** версия в `package.json` = тег без `v` (например `4.4.0` ↔ `v4.4.0`); после изменений, ломающих совместимость API, поднимать minor-версию; перед тегом обновлять `CHANGELOG.md`; в GitHub Release обязательно прикладывать готовые к развёртыванию архивы `exam-blank-timer-v<версия>.tar.gz` и `.zip` (`npm run package`), а также автономные `exam-blank-timer-v<версия>-windows-x64.zip` и `exam-blank-timer-v<версия>-linux-x64.tar.gz` со встроенным Node.js 22 LTS и npm (`npm run package:portable`, workflow делает оба шага + smoke-тест Linux-архива); не коммитить `release/`.
12. **PDF и редактор бланков:** не удалять копирование воркера в `scripts/build.mjs`; `pdf.worker.min.mjs` должен быть в `dist/` и precache; новые места показа образцов должны использовать `SampleThumbnail`/`isPdfSample`; серверная валидация `builtinEdits`/`customEdits` обязательна; встроенные и загруженные бланки в админке должны оставаться с одинаковым набором действий (название, кадр/масштаб, удаление); не переименовывать `SampleEditorModal.jsx` обратно в `BuiltinEditorModal.jsx`.
13. **Локальный режим обычного пользователя:** кнопки «Загрузить файл с устройства» и «Кадрировать» на основной странице не должны требовать вход в админ-панель — без админ-сессии они работают только локально (IndexedDB + `exam.v4.localEdits`) и не обращаются к серверным эндпоинтам; не возвращать раздел «Мои файлы» на экран выбора (`SamplePicker` — один раздел «Бланк»).
14. **Мониторинг компьютеров:** данные heartbeat хранятся только в памяти (`monitorClients`), не пишутся в `state.json`/`uploads/` и не рассылаются через SSE; `POST /api/client/heartbeat` — публичный с валидацией (включая `name`: нормализация, лимит 40, fallback на `defaultComputerName(clientId)`), `GET /api/admin/clients` и `PUT /api/admin/clients/:clientId/note` — только через `requireAdmin`; заметки карточек сохраняются в `monitor-notes.json` (до 200 символов, нормализация, пустая удаляет запись, без SSE); на карточке имя компьютера — акцентное, браузер/ОС и IP — вторичные и приглушённые; поле заметки `.monitor-note-field` — без подписи `.monitor-note-label`, с иконкой редактирования `.monitor-note-icon` и плейсхолдером «Заметка…», не должно перезаписываться опросом во время ввода; сохранять три вида (`.monitor-card`, `.monitor-list-row`, `.monitor-mini-card`), сортировку (6 вариантов, включая «По оставшемуся времени»), кастомный выпадающий список сортировки и фильтры/поиск с чипами и счётчиками, выбранные вид/сортировку хранить в `exam.v4.monitorView`/`exam.v4.monitorSort`; при сборке должен получаться `dist/monitor.js` и `dist/monitor.html`; не убирать ссылку «Мониторинг» из `AdminPanel.jsx`; IP клиента — только через `getClientIp(req)` с доверием к прокси по `TRUST_PROXY`.
15. **Служба Windows и автономные архивы:** в Windows-портативном архиве должны быть `install-service.cmd/.ps1`, `uninstall-service.cmd/.ps1` в корне, `service/nssm.exe` (NSSM 2.24, SHA-256 проверяется в `package-portable.mjs`) и `start.cmd`; установщик по умолчанию ставит автозапускаемую службу `ExamTimer` на порту 89 с `BASE_PATH=` (корень URL `/`), `HOST=0.0.0.0`, `TRUST_PROXY=0`, генерирует пароль при отсутствии, добавляет правило брандмауэра, проверяет health-check и не перетирает `server-data`/`.env` (кроме управляемых ключей); `updater.mjs` должен использовать встроенный npm рядом с `process.execPath` (работает в службе без PATH); `.ps1` файлы держать в UTF-8 BOM, `.cmd` — ASCII; локальные `release/`, `logs/`, `server-data/`, `.env` не коммитить.

## Типовые задачи

- **Добавить встроенный бланк:** файл в `public/samples/`, запись в `BUILTIN_SAMPLES` (`src/config.js`), `npm run build`.
- **Добавить админский API-эндпоинт:** маршрут в `handleApi` (`scripts/server.mjs`) после `requireAdmin`, мутация через `mutate`, метод в `src/utils/api.js`, обработчик в `App.jsx` с обработкой 401 (`handleAuthError`), UI в `AdminPanel.jsx`.
- **Изменить систему обновлений:** `scripts/updater.mjs` + маршруты `update/*` в `server.mjs` + `AdminPanel.jsx` (вкладка «Обновления»); проверять перезапуск через `scripts/start.mjs` (код 75) и откат при ошибке сборки.
- **Локальная проверка обновления:** опубликовать релиз `vX.Y.Z` на GitHub (версия в `package.json` должна быть `X.Y.Z`), в админке нажать «Проверить обновления» → «Обновить сейчас»; сервер скачает архив релиза, установит, пересоберёт и перезапустится.
- **Сервер без git:** достаточно скопировать папку проекта (без `.git`), установить зависимости и запустить `npm start`; обновления из релизов работают так же. Для IIS на Windows Server с подпутём (например `/app`): автономный архив + Node на `127.0.0.1:4173` + IIS reverse proxy подпути (см. README, `web.config`); реальный IP клиента работает через `TRUST_PROXY=loopback` (по умолчанию) и `X-Forwarded-For` от ARR. Альтернатива без прокси — служба Windows на отдельном порту: по умолчанию `install-service.cmd -Port 89` даёт корень `http://сервер:89/` и реальный IP напрямую из TCP (подпуть можно задать `-BasePath /app`), либо `PORT=80` на свободном IP:80 (IIS не должен занимать этот же IP:80).
- **Тесты:** `npm test` (чистая логика). E2E-сценарии выполняются в headless Chrome через CDP (в репозиторий не входят); при ручной проверке покрывайте: рисование/ресайз/экспорт, локальность таймера, вход в админку, загрузку/удаление файлов, пресеты, скрытие бланков, SSE, страницу мониторинга (несколько браузеров с разными бланками/таймерами и статусами, вход по паролю, обновление при смене бланка, три вида отображения, сортировки (включая «По оставшемуся времени» и стабильность кастомного меню при наведении/перерисовках), поиск/фильтры и сброс, поле заметки с иконкой/плейсхолдером «Заметка…», сохранение и смена заметок, реальный IP за прокси, отсутствие изменений глобального состояния), установку службы Windows и архивы, обновления по релизам.

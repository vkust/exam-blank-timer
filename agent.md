# Инструкции для ИИ-агентов и разработчиков

Репозиторий: https://github.com/vkust/exam-blank-timer

Этот файл описывает устройство проекта, правила работы и типовые задачи. Перед изменениями прочитайте его целиком.

## Что это за проект

Веб-приложение для проведения экзамена в аудитории: показывает бланки ЕГЭ / итогового сочинения, таймер экзамена, позволяет рисовать поверх бланка (перо, ластик, цвета, толщина, отмена/повтор) и экспортировать результат в PNG. Есть админ-панель с паролем для управления бланками, пресетами длительности и обновлениями из GitHub.

Стек:
- клиент: React 19 + JSX, сборка `esbuild` в один IIFE `dist/app.js`; свои CSS-стили без Tailwind и без внешних CDN; системные шрифты;
- сервер: чистый Node.js (ESM, без внешних зависимостей) — `scripts/server.mjs`: статика `dist/`, JSON API, SSE, загрузка файлов, вход в админку, автообновление;
- PWA: `public/manifest.webmanifest`, service worker `dist/sw.js` генерируется при сборке;
- тесты: `node:test` (`tests/time.test.mjs`).

## Команды

```bash
npm install
npm run build      # сборка клиента в dist/ + генерация dist/sw.js
npm start          # сервер: статика + API на http://localhost:4173/
npm run dev        # build + start
npm test           # юнит-тесты (time.js)
```

Переменные окружения (см. `.env.example`, `.env` подхватывается через `node --env-file-if-exists=.env`):
- `ADMIN_PASSWORD` — пароль админ-панели (по умолчанию `exam-admin`, сервер предупреждает);
- `PORT` (4173), `HOST` (0.0.0.0), `DATA_DIR` (`./server-data`), `SESSION_SECRET`.

Не коммитить: `node_modules/`, `dist/`, `server-data/`, `.env`, `archive/`.

## Архитектура и ключевые файлы

```
public/
  index.html, styles.css, manifest.webmanifest, icons/, samples/   # статика → dist/
src/
  main.jsx                    # createRoot, ErrorBoundary, регистрация SW
  App.jsx                     # глобальное состояние (SSE), локальный таймер, админ-авторизация, загрузка файлов
  config.js                   # BUILTIN_SAMPLES, DEFAULT_PRESETS, DRAWING (ширины, цвета), LIMITS, LABELS
  components/
    Sidebar.jsx               # часы, карточка времени, статус/таймер, кнопки сброса/админки/fullscreen
    Stage.jsx                 # показ бланка, ResizeObserver-подгонка, история штрихов, экспорт PNG, автоскрытие дока
    DrawingCanvas.jsx         # Pointer Events, сглаженные штрихи, курсор-круг, DPR
    Toolbar.jsx               # док просмотра и док рисования
    SamplePicker.jsx          # экран выбора бланков, drag&drop
    TimeSettingsModal.jsx     # локальное время экзамена (без даты), пресеты, «Начать сейчас»
    WheelPicker.jsx           # колесо выбора с клавиатурой и защитой от гонок
    AdminPanel.jsx            # вкладки: Образцы / Пресеты экзамена / Обновления
    AdminLoginModal.jsx       # ввод пароля админки
    Modal.jsx, ConfirmDialog.jsx, ErrorBoundary.jsx, Icons.jsx
  utils/
    time.js                   # чистые функции: buildTimeSchedule, getExamStatus, formatDuration...
    drawing.js                # нормализация/отрисовка штрихов, exportCompositePng
    api.js                    # HTTP-клиент к /api/*, ApiError
    storage.js                # безопасный localStorage, ключи, кэш состояния, токен
    image.js                  # проверка/сжатие загружаемых изображений
scripts/
  build.mjs                   # esbuild + копирование public/ → dist/ + генерация sw.js (версия кэша по содержимому)
  start.mjs                   # супервизор для npm start: запускает server.mjs и перезапускает его после обновления (exit code 75)
  server.mjs                  # HTTP-сервер, API, auth, SSE, раздача статики и uploads
  updater.mjs                 # UpdateManager: git fetch/merge, npm install/build, откат, перезапуск
tests/time.test.mjs
```

## Модель данных (важно!)

**Глобально на сервере** (`DATA_DIR`, по умолчанию `server-data/`):
- `state.json`: `{ version, updatedAt, presets, hiddenBuiltins, customSamples }` — только бланки и пресеты. **Расписания экзамена здесь нет и быть не должно.**
- `uploads/<id>` — загруженные изображения; метаданные (`id`, `label`, `width`, `height`, `size`, `mime`, `createdAt`) лежат в `state.json`; публичный URL — `api/uploads/<id>`.
- `update-status.json` — результат последнего обновления (`lastUpdate`), переживает перезапуск сервера.

**Локально в браузере** (у каждого устройства своё):
- `exam.v4.schedule` — время экзамена `{ startMinutes, endMinutes }` (время суток, без даты; ночной переход поддерживается);
- `exam.v3.selectedSample` — выбранный бланк (`builtin:<id>` или `custom:<id>`);
- `exam.v3.strokes.<ключ>` — черновик рисунка (нормализованные координаты [0..1] и толщина как доля ширины);
- `exam.v4.stateCache` — кэш последнего глобального состояния для офлайна;
- `exam.v4.adminToken` — `{ token, expiresAt }`.

Требование продукта: **глобально синхронизируются только бланки и пресеты; время экзамена у каждого устройства своё**. Не добавляйте расписание обратно на сервер.

## API (все ответы JSON, ошибки `{ error }`)

- `GET /api/state` — публичное глобальное состояние (без schedule).
- `GET /api/events` — SSE: событие `state` при каждом изменении + при подключении.
- `GET /api/uploads/:id` — файл из `uploads/`.
- `POST /api/admin/login` `{ password }` → `{ token, expiresAt }` (HMAC-SHA256, TTL 12 ч, rate limit 10 попыток / 5 мин на IP).
- Защищённые (`Authorization: Bearer <token>`):
  - `PUT /api/admin/presets` `{ presets }`
  - `PUT /api/admin/hidden` `{ hiddenBuiltins }`
  - `POST /api/admin/samples` (сырые байты изображения; заголовки `X-File-Label`, `X-Image-Width`, `X-Image-Height`; проверка сигнатуры JPEG/PNG/WebP/GIF, лимит 30 МБ)
  - `PATCH /api/admin/samples/:id` `{ label }`
  - `DELETE /api/admin/samples/:id`
  - `GET /api/admin/update/check` — `git fetch origin`, сведения о текущем/последнем коммите, списке изменений, `updateAvailable`, `dirty`.
  - `POST /api/admin/update/apply` — запускает обновление в фоне: `202 { started, from, to, startedAt }`, либо `200 { started:false, alreadyLatest:true, check }`.
  - `GET /api/admin/update/status` — `{ running, phase, log, error, lastUpdate, current }`.

Мутации состояния сериализуются очередью и сохраняются атомарно (tmp + rename), после чего рассылается SSE.

## Система обновлений

- Сервер разворачивается как git-репозиторий (ветка `main`, remote `origin` → GitHub). `scripts/updater.mjs`:
  1. `check()`: `git fetch --prune origin`, сравнение `HEAD` с `origin/<branch>`, список коммитов, проверка `git status --porcelain --untracked-files=no` на незакоммиченные изменения.
  2. `start()`/`runUpdate()`: отказ при грязном дереве или уже идущем обновлении; `git merge --ff-only origin/<branch>`; при изменении `package-lock.json` или отсутствии `node_modules` — `npm install --no-audit --no-fund`; всегда `npm run build`; при ошибке — откат `git reset --hard <oldCommit>`, при необходимости `npm install` и пересборка; результат пишется в `server-data/update-status.json`.
  3. При успехе `server.mjs` (`scheduleRestart`) закрывает SSE и HTTP-сервер и завершается с кодом `75`. Супервизор `scripts/start.mjs` (его запускает `npm start`) видит код 75 и через 300 мс поднимает `server.mjs` заново с тем же окружением. Новый процесс подхватывает `lastUpdate` из `update-status.json`. При прямом запуске `node scripts/server.mjs` (без `EXAM_SUPERVISED=1`) используется резервный вариант с отсоединённым процессом.
- Админ-панель, вкладка «Обновления»: проверка, список коммитов, кнопка «Обновить сейчас», живой лог и фазы; опрос `update/status` каждые 800 мс продолжается при недоступности сервера во время перезапуска; после успеха страница перезагружается.
- Ограничения: обновление работает только если сервер запущен из git-клона с доступом к `origin` (публичный репозиторий — без creds; приватный — нужны сохранённые credentials/deploy key); незакоммиченные изменения в отслеживаемых файлах блокируют обновление; `server-data/`, `.env`, `dist/`, `node_modules/` не затрагиваются git-операциями (игнорируются).
- При изменении схемы API/обновлений обновляйте `README.md`, этот файл и при необходимости `scripts/updater.mjs` + UI.

## Правила разработки

1. **Перед коммитом:** `npm test` и `npm run build` должны проходить. Коммиты в `main` должны быть рабочими: сервер в любой момент может их подтянуть.
2. **Стиль:** UI-тексты на русском; классов утилит Tailwind нет — только `public/styles.css`; иконки — SVG-компоненты из `Icons.jsx`; внешние CDN/шрифты не подключать.
3. **Доступность:** подписи `aria-label`/`title` у иконочных кнопок, закрытие модалок по `Esc` (через `Modal.jsx` со стеком), видимый фокус.
4. **Хранилище:** только через `src/utils/storage.js` (try/catch) и `src/utils/api.js`. Не использовать `localStorage.clear()`.
5. **Рисунок:** не ломать нормализованные координаты и ширину-долю; изменения размера/fullscreen не должны терять штрихи; экспорт рисует штрихи на отдельном overlay-канвасе (ластик не должен вырезать изображение).
6. **Таймер:** функции в `src/utils/time.js` чистые и покрыты тестами; локальное расписание валидируется `isValidSchedule`.
7. **Секреты:** пароль админки только на сервере (`ADMIN_PASSWORD`), в клиент не попадает; не логировать пароли/токены; новые админские эндпоинты обязаны вызывать `requireAdmin`.
8. **Service worker:** `scripts/build.mjs` исключает из кэширования пути `/api/` и `sw.js`; при добавлении новых API-путей сохраняйте это правило.
9. **Файлы, которые нельзя удалять автоматически:** `server-data/` (настройки и загруженные бланки пользователей), `.env`.
10. **Документация:** изменения API, хранилищ, команд или процесса обновления отражайте в `README.md` и `agent.md`.

## Типовые задачи

- **Добавить встроенный бланк:** файл в `public/samples/`, запись в `BUILTIN_SAMPLES` (`src/config.js`), `npm run build`.
- **Добавить админский API-эндпоинт:** маршрут в `handleApi` (`scripts/server.mjs`) после `requireAdmin`, мутация через `mutate`, метод в `src/utils/api.js`, обработчик в `App.jsx` с обработкой 401 (`handleAuthError`), UI в `AdminPanel.jsx`.
- **Изменить систему обновлений:** `scripts/updater.mjs` + маршруты `update/*` в `server.mjs` + `AdminPanel.jsx` (вкладка «Обновления») + `scripts/build.mjs` не забыть проверить перезапуск на Windows (отсоединённый процесс, освобождение порта).
- **Локальная проверка обновления:** запушить коммит в `origin/main`, в запущенном сервере открыть админку → «Обновления» → «Проверить обновления» → «Обновить сейчас»; сервер подтянет коммит, пересоберёт `dist/` и перезапустится.
- **Тесты:** `npm test` (чистая логика). E2E-сценарии выполняются в headless Chrome через CDP (в репозиторий не входят); при ручной проверке покрывайте: рисование/ресайз/экспорт, локальность таймера, вход в админку, загрузку/удаление файлов, пресеты, скрытие бланков, SSE, обновления.

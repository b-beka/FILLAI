# Настройки, свободный граф, стекло и уровни: план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Человек сам расставляет граф, у приложения есть настройки и тема «Стекло», а уровни показываются кольцами вокруг пользователя и сферы.

**Architecture:** Настройки хранятся в `users.preferences`, браузер служит быстрым кэшем. Режимы графа меняют только домашние точки узлов. Режимы уровней — отдельный расчёт домашних точек и камеры, поэтому ручная расстановка не затрагивается.

**Tech Stack:** FastAPI, SQLAlchemy, Alembic, Supabase, Next.js 14, TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-05-settings-free-graph-levels-design.md`

## Global Constraints

- Ветка `redesign-figma`. Никогда не отправлять на GitHub.
- Коммиты: `git -c user.name="Tlektes Bekzhan" -c user.email="tlektesbekzan777@gmail.com" commit`, в конце сообщения `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Не запускать `npm run build` и `npm ci`. Проверка: `npx tsc --noEmit -p .` и `npm test` в `frontend`, `venv/Scripts/python -m pytest -q` в `backend`.
- Тесты не трогают настоящую базу и модель. Значения из `backend/.env` не печатать.
- Без новых зависимостей. Анимировать только `transform`, `opacity`, canvas. `prefers-reduced-motion` соблюдается.
- Четыре темы: `silver`, `dark`, `light`, `glass`. Контраст текста не ниже 4.5:1.
- Комментарии на русском, одинарные кавычки.

## Review Focus

1. Обновление страницы и заход с другого браузера: расстановка на месте.
2. Сбой сохранения или нет сети: всё работает, данные не теряются, ошибка спокойная.
3. Режим сферы, когда в ней один курс или нет пройденных уроков.
4. Удалённый курс или неизвестный id в `positions`: ничего не падает.
5. Вход и выход из аккаунта: чужие настройки не показываются.

---

### Task 1: Настройки в аккаунте

**Files:**
- Modify: `backend/app/db_models.py`, `backend/app/schemas.py`, `backend/app/routers/auth.py`
- Create: `backend/alembic/versions/<id>_user_preferences.py`
- Test: `backend/tests/test_preferences.py`

**Interfaces:**
- Produces: `User.preferences` (JSON, nullable).
- Produces: `UserResponse.preferences: dict | None`.
- Produces: `PATCH /api/auth/me/preferences`, тело — любые из полей `theme`, `glass_blur`, `graph_mode`, `positions`; ответ — итоговый `preferences`. Поля сливаются: непереданные не меняются. Для `positions`: `null` очищает, иначе объект заменяет прежний.

- [ ] **Step 1: Написать падающие тесты**

Без токена 401; слияние полей; неверная `theme` 422; `glass_blur` 41 и -1 дают 422, 0 и 40 проходят; `graph_mode` только `free`, `fixed`; 201 позиция 422; `NaN` и бесконечность 422; `positions: null` очищает; `/me` отдаёт `preferences`; настройки одного пользователя не видны другому.

- [ ] **Step 2: Запустить и убедиться, что падают**
- [ ] **Step 3: Реализовать модель, схему, эндпоинт**

Изменение JSON отмечать через `flag_modified`, иначе SQLAlchemy не сохранит.

- [ ] **Step 4: Запустить все тесты бэкенда**
- [ ] **Step 5: Миграция на Supabase**

Run: `cd backend && venv/Scripts/alembic upgrade head && venv/Scripts/alembic current`
Expected: новая ревизия `(head)`, RLS на `users` остаётся.

- [ ] **Step 6: Коммит**

### Task 2: Экран настроек, стекло и луч

**Files:**
- Create: `frontend/src/lib/preferences.tsx`, `frontend/src/lib/preferences.test.ts`, `frontend/src/app/settings/page.tsx`
- Modify: `frontend/src/lib/api.ts`, `frontend/src/app/layout.tsx`, `frontend/src/app/globals.css`, `frontend/src/components/Shell.tsx`, `frontend/src/components/Sidebar.tsx`, `frontend/src/app/page.tsx`

**Interfaces:**
- Consumes: `PATCH /api/auth/me/preferences`, `user.preferences`.
- Produces: `PreferencesProvider`, `usePreferences(): { prefs, update(partial), saveError }`, где `prefs = { theme, glassBlur, graphMode, positions }`.
- Produces: чистая `mergePreferences(local, remote, userChanged): Prefs`; `update` пишет в браузер сразу, в аккаунт через 800 мс и объединяет частые изменения.
- Produces: тема `glass`; CSS-переменная `--glass-blur`.

**Требования:** скрипт в `layout.tsx` ставит тему и размытие до отрисовки. После входа настройки аккаунта важнее браузерных; после выхода чужие позиции очищаются. Без входа работает раздел «Внешний вид». Страница `/settings`: разделы «Внешний вид», «Граф», «Аккаунт», стандартные строки с подписью и элементом управления, радиокнопки тем с образцами, ползунок размытия виден только при стекле. Раздел «Граф»: выбор режима и кнопка «Вернуть граф к авторасстановке». Меню тем в боковой панели заменить ссылкой на настройки. Луч и параллакс перенести на главную: класс `.bg-canvas` только на главной, остальные страницы получают спокойный фон `--canvas-flat`, он задан для всех тем. Стекло: `backdrop-filter`, запасной непрозрачный фон через `@supports not`.

- [ ] **Step 1: Написать падающие тесты**

`preferences.test.ts`: `mergePreferences`: удалённые значения важнее после входа; неверная тема из браузера заменяется на `silver`; `glassBlur` ограничивается 0–40; смена пользователя очищает `positions`; пустой `remote` не стирает локальные настройки того же пользователя.

- [ ] **Step 2: Запустить и убедиться, что падают**
- [ ] **Step 3: Реализовать `preferences.tsx`**
- [ ] **Step 4: Реализовать страницу, тему и перенос луча**
- [ ] **Step 5: Проверить и закоммитить**

### Task 3: Свободный режим и фиксация

**Files:**
- Modify: `frontend/src/lib/layout.ts`, `frontend/src/lib/layout.test.ts`, `frontend/src/components/Graph.tsx`, `frontend/src/app/page.tsx`

**Interfaces:**
- Consumes: `usePreferences`.
- Produces: `homePoints(auto: Map<string, Point>, positions, mode): Map<string, Point>`.
- Produces: проп `LivingGraph.onNodeMoved?(id: string, p: Point)`, вызывается при отпускании перетащенного узла.

**Требования:** `free`: дом узла — сохранённая позиция, иначе расчётная. Отпущенный узел остаётся на месте. `fixed`: дом только расчётный, узел возвращается, `positions` не меняются. Узел `me` тоже можно двигать в свободном режиме. Неизвестные id игнорируются. Подгонка вида учитывает итоговые домашние точки. В `fixed` перетаскивание сохраняет лёгкую реакцию соседей. Страница друзей работает без изменений.

- [ ] **Step 1: Написать падающие тесты**

`homePoints`: `free` берёт сохранённую позицию; без неё расчётную; `fixed` игнорирует сохранённые; неизвестный id не появляется; NaN в позиции игнорируется.

- [ ] **Step 2: Запустить и убедиться, что падают**
- [ ] **Step 3: Реализовать и подключить**
- [ ] **Step 4: Проверить и закоммитить**

### Task 4: Уровни на кольцах

**Files:**
- Modify: `backend/app/routers/progress.py`, `backend/app/schemas.py`, `backend/tests/test_skills.py`
- Modify: `frontend/src/lib/layout.ts`, `frontend/src/lib/layout.test.ts`, `frontend/src/components/Graph.tsx`, `frontend/src/app/page.tsx`, `frontend/src/lib/api.ts`, `frontend/src/app/globals.css`
- Delete: `frontend/src/components/SkillPanel.tsx`

**Interfaces:**
- Produces: `GET /api/progress/skills` отдаёт `{ overall_percent, skills: [{ id, sphere, icon, percent, level, subtopics: [{ id, label, icon, percent, level }] }] }`.
- Produces: `ringRadius(percent: number, outer: number): number`; `ringPoints(items: {id, percent}[], center: Point, base: number, outer: number): Map<string, Point>`.
- Produces: `cameraFor(center: Point, area): View`.
- Produces: проп `LivingGraph.view?: 'graph' | 'levels' | { sphere: string }`, рендер колец.

**Правила:** подтема — доля пройденных уроков, сфера — среднее подтем, общий — среднее сфер; округление вниз, не больше 100. Уровни: 0–24 «Новичок», 25–49 «Базовый», 50–74 «Уверенный», 75–100 «Сильный». Кольца: четыре окружности на равном шаге, дальнее 0–24, ближнее 75–100, ближе к центру светлее. Цвет из CSS-переменных, во всех темах.

Клик по `me` включает режим уровней: сферы съезжают по своему лучу на кольцо, прочие узлы скрыты, в центре общий процент. Клик по сфере: камера приближается, сфера в центре, подтемы на кольцах вокруг неё, чужие узлы гаснут и не ловят клики. Выход: клик по фону, Esc, кнопка «Назад». В этих режимах узлы не перетаскиваются, а `positions` не меняются. Точные проценты в подписи узла. Пустое состояние: «Создайте первый курс, и здесь появятся уровни». Сфера без подтем не падает. Сбой загрузки показывает спокойное сообщение и кнопку «Повторить». При `prefers-reduced-motion` переходы без анимации.

- [ ] **Step 1: Написать падающие тесты**

`test_skills.py`: дерево; сфера как среднее подтем; общий как среднее сфер; границы 24, 25, 49, 50, 74, 75; не больше 100; чужие данные не считаются.

`layout.test.ts`: `ringRadius` по границам уменьшается с ростом процента и лежит на четырёх кольцах; `ringPoints` не даёт совпадающих точек при 12 элементах на одном кольце; луч сферы сохраняется; `cameraFor` ставит центр в середину области.

- [ ] **Step 2: Запустить и убедиться, что падают**
- [ ] **Step 3: Реализовать бэкенд**
- [ ] **Step 4: Реализовать расчёты и режимы**
- [ ] **Step 5: Проверить и закоммитить**

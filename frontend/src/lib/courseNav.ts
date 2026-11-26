// Навигация по экрану курса: следующий шаг, память последнего места, прогресс с сервера

export const TAB_ORDER = ['theory', 'video', 'practice'] as const;
export type TabId = (typeof TAB_ORDER)[number];
// Главы внутри Практики
export type Chapter = 'task' | 'test';

const TAB_LABEL: Record<TabId, string> = { theory: 'Теория', video: 'Видео', practice: 'Практика' };

const isTab = (t: unknown): t is TabId => typeof t === 'string' && (TAB_ORDER as readonly string[]).includes(t);

// Старые ссылки ?tab=task и ?tab=test открывают Практику на нужной главе; незнакомое значение - Теория
export function normalizeTab(raw: unknown): { tab: TabId; chapter?: Chapter } {
  if (raw === 'task' || raw === 'test') return { tab: 'practice', chapter: raw };
  return { tab: isTab(raw) ? raw : 'theory' };
}

export interface Step {
  m: number;
  tab: TabId;
  label: string;
  nextModule?: boolean;
}

// Шаг после текущего: Теория -> Видео -> Практика -> следующий модуль; на последней практике шага нет
export function nextStep(moduleCount: number, m: number, tab: string): Step | null {
  const at = TAB_ORDER.indexOf(normalizeTab(tab).tab);
  if (at < TAB_ORDER.length - 1) {
    const next = TAB_ORDER[at + 1];
    return { m, tab: next, label: TAB_LABEL[next] };
  }
  if (m + 1 < moduleCount) return { m: m + 1, tab: 'theory', label: 'Следующий модуль', nextModule: true };
  return null;
}

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

const lastKey = (courseId: string) => `fillai:last:${courseId}`;

// Хранилище может быть недоступно (приватный режим) — тогда просто ничего не помним
export function saveLast(store: KeyValueStore, courseId: string, m: number, tab: string): void {
  try {
    // Мусор вместо места не пишем и старую запись убираем
    // Старые значения task/test пишем как практику
    if (!Number.isInteger(m) || m < 0 || (!isTab(tab) && tab !== 'task' && tab !== 'test')) return store.removeItem?.(lastKey(courseId));
    store.setItem(lastKey(courseId), JSON.stringify({ m, tab: normalizeTab(tab).tab }));
  } catch {}
}

// Курс удалён: место в нём больше не нужно
export function forgetLast(store: KeyValueStore, courseId: string): void {
  try {
    store.removeItem?.(lastKey(courseId));
  } catch {}
}

export function loadLast(store: KeyValueStore, courseId: string, moduleCount: number): { m: number; tab: TabId; chapter?: Chapter } | null {
  try {
    const raw = store.getItem(lastKey(courseId));
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (!Number.isInteger(v?.m) || v.m < 0 || !(isTab(v?.tab) || v?.tab === 'task' || v?.tab === 'test')) {
      // Запись неверной формы больше не нужна
      store.removeItem?.(lastKey(courseId));
      return null;
    }
    // Модулей ещё нет (курс не загружен) — запись не трогаем; вне курса — не используем, но и не стираем без данных
    if (moduleCount <= 0) return null;
    if (v.m >= moduleCount) {
      store.removeItem?.(lastKey(courseId));
      return null;
    }
    return { m: v.m, ...normalizeTab(v.tab) };
  } catch {
    return null;
  }
}

// «из N уроков» с верным склонением: 1 урока, 21 урока, 2 уроков
export function lessonsLabel(done: number, total: number): string {
  const word = total % 10 === 1 && total % 100 !== 11 ? 'урока' : 'уроков';
  return `${done} из ${total} ${word}`;
}

export function progressView(server: { completed_lesson_ids?: string[]; total_lessons: number } | null) {
  const done = new Set(server?.completed_lesson_ids ?? []);
  const total = server?.total_lessons ?? 0;
  const percent = total > 0 ? Math.min(100, Math.round((done.size * 100) / total)) : 0;
  return { done, total, percent, label: lessonsLabel(done.size, total) };
}

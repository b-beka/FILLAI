'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, tokens, type RemotePrefs } from './api';
import { useAuth } from './auth';
import { POSITIONS_LIMIT } from './layout';
import { cleanStyles, type NodeStyles } from './nodeStyle';

export const THEMES = [
  { id: 'silver', label: 'Серебро', swatch: 'linear-gradient(125deg, #303030, #6a6a6a 50%, #303030)' },
  { id: 'dark', label: 'Тёмная', swatch: 'linear-gradient(125deg, #0b0b0b, #1b1b1b 50%, #0b0b0b)' },
  { id: 'light', label: 'Светлая', swatch: 'linear-gradient(125deg, #ececec, #bdbdbd 50%, #ececec)' },
  { id: 'glass', label: 'Стекло', swatch: 'linear-gradient(125deg, #1c2748, #3d4f8f 50%, #17536a)' },
] as const;

export type Theme = (typeof THEMES)[number]['id'];
export type GraphMode = 'free' | 'fixed';
export type Positions = Record<string, { x: number; y: number }>;
export interface Prefs {
  theme: Theme;
  glassBlur: number;
  glassRefraction: number;
  graphMode: GraphMode;
  positions: Positions;
  nodeStyles: NodeStyles;
}
export type PrefsUpdate = Partial<Prefs>;

export const DEFAULT_PREFS: Prefs = { theme: 'silver', glassBlur: 20, glassRefraction: 60, graphMode: 'free', positions: {}, nodeStyles: {} };
export const BLUR_MIN = 0;
export const BLUR_MAX = 40;
export const REFRACTION_MIN = 0;
export const REFRACTION_MAX = 100;

const PREFS_KEY = 'fill-prefs';
const OWNER_KEY = 'fill-prefs-owner';
const UNSAVED_KEY = 'fill-prefs-unsaved';
const LEGACY_THEME_KEY = 'fill-theme';
const SAVE_DELAY = 800;

const isTheme = (v: unknown): v is Theme => THEMES.some((t) => t.id === v);
const isMode = (v: unknown): v is GraphMode => v === 'free' || v === 'fixed';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function cleanBlur(v: unknown, fallback: number): number {
  return isNum(v) ? Math.min(BLUR_MAX, Math.max(BLUR_MIN, Math.round(v))) : fallback;
}

// 0 выключает преломление
function cleanRefraction(v: unknown, fallback: number): number {
  return isNum(v) ? Math.min(REFRACTION_MAX, Math.max(REFRACTION_MIN, Math.round(v))) : fallback;
}

// Оставляет только конечные координаты и не больше POSITIONS_LIMIT узлов (как проверяет бэкенд)
function cleanPositions(v: unknown): Positions {
  const out: Positions = {};
  if (!v || typeof v !== 'object') return out;
  for (const [id, p] of Object.entries(v as Record<string, unknown>)) {
    if (Object.keys(out).length >= POSITIONS_LIMIT) break;
    const pos = p as { x?: unknown; y?: unknown } | null;
    if (pos && isNum(pos.x) && isNum(pos.y)) out[id] = { x: pos.x, y: pos.y };
  }
  return out;
}

// Приводит что угодно из браузера к допустимым настройкам
export function sanitize(raw: Partial<Prefs> | null | undefined): Prefs {
  const r = raw ?? {};
  return {
    theme: isTheme(r.theme) ? r.theme : DEFAULT_PREFS.theme,
    glassBlur: cleanBlur(r.glassBlur, DEFAULT_PREFS.glassBlur),
    glassRefraction: cleanRefraction(r.glassRefraction, DEFAULT_PREFS.glassRefraction),
    graphMode: isMode(r.graphMode) ? r.graphMode : DEFAULT_PREFS.graphMode,
    positions: cleanPositions(r.positions),
    nodeStyles: cleanStyles(r.nodeStyles),
  };
}

// Слияние после входа: значения из аккаунта важнее браузерных, но пустое или неполное
// удалённое не стирает локальное. userChanged — вошёл другой человек: чужие позиции не берём
export function mergePreferences(local: Partial<Prefs> | null, remote: RemotePrefs | null | undefined, userChanged: boolean): Prefs {
  const base = sanitize(local);
  if (userChanged) {
    base.positions = {};
    base.nodeStyles = {};
  }
  const r = remote ?? {};
  return {
    theme: isTheme(r.theme) ? r.theme : base.theme,
    glassBlur: isNum(r.glass_blur) ? cleanBlur(r.glass_blur, base.glassBlur) : base.glassBlur,
    glassRefraction: isNum(r.glass_refraction) ? cleanRefraction(r.glass_refraction, base.glassRefraction) : base.glassRefraction,
    graphMode: isMode(r.graph_mode) ? r.graph_mode : base.graphMode,
    positions: r.positions && typeof r.positions === 'object' ? cleanPositions(r.positions) : base.positions,
    nodeStyles: r.node_styles && typeof r.node_styles === 'object' ? cleanStyles(r.node_styles) : base.nodeStyles,
  };
}

// Имена полей для PATCH; сброс позиций уходит как {}: ключ остаётся в аккаунте, и другой браузер тоже очистится
export function toRemotePatch(p: PrefsUpdate): RemotePrefs {
  const out: RemotePrefs = {};
  if (p.theme !== undefined) out.theme = p.theme;
  if (p.glassBlur !== undefined) out.glass_blur = p.glassBlur;
  if (p.glassRefraction !== undefined) out.glass_refraction = p.glassRefraction;
  if (p.graphMode !== undefined) out.graph_mode = p.graphMode;
  if (p.positions !== undefined) out.positions = p.positions;
  // Как и позиции: пустая карта цветов уходит как {} и очищает аккаунт
  if (p.nodeStyles !== undefined) out.node_styles = p.nodeStyles;
  return out;
}

// Очередь сохранения помечена владельцем: отложенное изменение A никогда не уйдёт в аккаунт B
export interface Queue {
  owner: string | null;
  patch: PrefsUpdate;
}
export const EMPTY_QUEUE: Queue = { owner: null, patch: {} };

export function queueChange(q: Queue, userId: string, partial: PrefsUpdate): Queue {
  return q.owner === userId ? { owner: userId, patch: { ...q.patch, ...partial } } : { owner: userId, patch: { ...partial } };
}

export function canSend(q: Queue, userId: string | null): boolean {
  return !!userId && q.owner === userId && Object.keys(q.patch).length > 0;
}

// После слияния с аккаунтом поля, которые человек менял локально до ответа сервера, остаются его
export function keepLocalChanges(merged: Prefs, local: Prefs, dirty: ReadonlySet<keyof Prefs>): Prefs {
  const out = { ...merged };
  for (const k of dirty) (out as Record<string, unknown>)[k] = local[k];
  return out;
}

// Правки считаются «до первого слияния» только пока человек входит (есть токен), но аккаунт ещё не сведён.
// Анонимные правки в аккаунт не попадают
export function tracksDirty(hasToken: boolean, mergedFor: string | null): boolean {
  return hasToken && mergedFor === null;
}

// Смена пользователя (A -> B) выбрасывает правки, сделанные до этого; первый вход после загрузки их сохраняет
export function scopeDirty(dirty: ReadonlySet<keyof Prefs>, prevUserId: string | null, nextUserId: string): Set<keyof Prefs> {
  return prevUserId !== null && prevUserId !== nextUserId ? new Set() : new Set(dirty);
}

// Первое слияние с аккаунтом: что показать и что отправить.
// Тема, размытие, преломление, режим: аккаунт важнее, свои значения уходят, только если в аккаунте пусто или человек их менял сам.
// Позиции и цвета из браузера в аккаунт не отправляются, кроме правок этого человека в момент входа
export function planLogin(
  local: Prefs,
  remote: RemotePrefs | null | undefined,
  userChanged: boolean,
  dirty: ReadonlySet<keyof Prefs>,
): { next: Prefs; send: PrefsUpdate } {
  const next = keepLocalChanges(mergePreferences(local, remote, userChanged), local, dirty);
  const send: PrefsUpdate = {};
  if (dirty.has('theme') || remote?.theme === undefined) send.theme = next.theme;
  if (dirty.has('glassBlur') || remote?.glass_blur === undefined) send.glassBlur = next.glassBlur;
  if (dirty.has('glassRefraction') || remote?.glass_refraction === undefined) send.glassRefraction = next.glassRefraction;
  if (dirty.has('graphMode') || remote?.graph_mode === undefined) send.graphMode = next.graphMode;
  if (dirty.has('positions')) send.positions = next.positions;
  // Цвета из браузера в аккаунт тоже не отправляются, кроме правок этого человека в момент входа
  if (dirty.has('nodeStyles')) send.nodeStyles = next.nodeStyles;
  return { next, send };
}

// Поля, которые не удалось сохранить в аккаунте, переживают перезагрузку: запись помечена владельцем
const PREF_FIELDS: readonly (keyof Prefs)[] = ['theme', 'glassBlur', 'glassRefraction', 'graphMode', 'positions', 'nodeStyles'];

export interface Unsaved {
  owner: string;
  fields: (keyof Prefs)[];
}

export function parseUnsaved(raw: string | null): Unsaved | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { owner?: unknown; fields?: unknown };
    if (typeof v?.owner !== 'string' || !Array.isArray(v.fields)) return null;
    return { owner: v.owner, fields: v.fields.filter((f): f is keyof Prefs => PREF_FIELDS.includes(f as keyof Prefs)) };
  } catch {
    return null;
  }
}

// Чужие несохранённые поля не читаем: они не должны уйти в другой аккаунт
export function unsavedFor(u: Unsaved | null, userId: string): Set<keyof Prefs> {
  return u && u.owner === userId ? new Set(u.fields) : new Set();
}

export function serializeUnsaved(owner: string, fields: ReadonlySet<keyof Prefs>): string | null {
  return fields.size ? JSON.stringify({ owner, fields: [...fields] }) : null;
}

// Выход убирает позиции и цвета, оставшиеся в браузере: следующий человек их не увидит и не отправит
export function clearOnLogout(p: Prefs): Prefs {
  return Object.keys(p.positions).length || Object.keys(p.nodeStyles).length ? { ...p, positions: {}, nodeStyles: {} } : p;
}

// Выход стирает запись о несохранённом: иначе при повторном входе очищенные выходом позиции ушли бы в аккаунт как сброс
export function clearUnsaved(storage: Pick<Storage, 'removeItem'>) {
  try {
    storage.removeItem(UNSAVED_KEY);
  } catch {}
}

// Повтор после неудачи: сеть и 5xx пробуем снова с растущей паузой; 401 ждёт нового входа; остальные 4xx не повторяем
export type FailureKind = 'retry' | 'keep' | 'drop';

export function failureKind(status: number): FailureKind {
  if (status === 0 || status >= 500 || status === 408 || status === 429) return 'retry';
  return status === 401 || status === 403 ? 'keep' : 'drop';
}

export function retryDelay(attempt: number): number {
  return Math.min(60000, 2000 * 2 ** Math.min(attempt, 20));
}

// Тело keepalive-запроса ограничено примерно 64 КБ; больше отправляем обычным fetch
export function fitsKeepalive(body: string): boolean {
  return body.length * 3 < 60000;
}

function readLocal(): Partial<Prefs> | null {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    // Старый ключ темы из прошлой версии
    if (!parsed.theme) parsed.theme = localStorage.getItem(LEGACY_THEME_KEY) ?? undefined;
    return parsed;
  } catch {
    return null;
  }
}

function writeLocal(p: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {}
}

// Тема и размытие на <html>: от них зависит весь CSS. Преломление включает GlassFilter
function applyToDocument(p: Prefs) {
  const el = document.documentElement;
  el.dataset.theme = p.theme;
  el.style.setProperty('--glass-blur', `${p.glassBlur}px`);
}

interface PreferencesState {
  prefs: Prefs;
  update: (partial: PrefsUpdate) => void;
  saveError: string | null;
}

const PreferencesContext = createContext<PreferencesState | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [saveError, setSaveError] = useState<string | null>(null);
  const prefsRef = useRef(prefs);
  const pending = useRef<Queue>(EMPTY_QUEUE);
  const dirty = useRef<Set<keyof Prefs>>(new Set());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const userId = useRef<string | null>(null);
  const merged = useRef<string | null>(null);
  const unsaved = useRef<{ owner: string | null; fields: Set<keyof Prefs> }>({ owner: null, fields: new Set() });
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attempt = useRef(0);

  // Список несохранённых полей в браузере: после перезагрузки их не затрёт аккаунт
  const syncUnsaved = useCallback(() => {
    const { owner, fields } = unsaved.current;
    try {
      const raw = owner ? serializeUnsaved(owner, fields) : null;
      if (raw) localStorage.setItem(UNSAVED_KEY, raw);
      else localStorage.removeItem(UNSAVED_KEY);
    } catch {}
  }, []);

  const markUnsaved = useCallback(
    (owner: string, keys: Iterable<keyof Prefs>) => {
      if (unsaved.current.owner !== owner) unsaved.current = { owner, fields: new Set() };
      for (const k of keys) unsaved.current.fields.add(k);
      syncUnsaved();
    },
    [syncUnsaved],
  );

  const clearRetry = useCallback(() => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
  }, []);

  const commit = useCallback((next: Prefs) => {
    prefsRef.current = next;
    setPrefs(next);
    writeLocal(next);
    applyToDocument(next);
  }, []);

  // Читаем браузер после монтирования: на сервере его нет, иначе разметка разойдётся
  useEffect(() => {
    commit(sanitize(readLocal()));
  }, [commit]);

  const flush = useCallback(async (keepalive = false) => {
    timer.current = null;
    const queue = pending.current;
    if (!canSend(queue, userId.current)) return;
    const owner = queue.owner;
    pending.current = EMPTY_QUEUE;
    const body = toRemotePatch(queue.patch);
    // Поля, отправленные успешно и не изменённые за время запроса, перестают быть «несохранёнными»
    const settle = () => {
      if (!owner || unsaved.current.owner !== owner) return;
      const cur = pending.current;
      for (const k of Object.keys(queue.patch) as (keyof Prefs)[]) {
        if (!(cur.owner === owner && k in cur.patch)) unsaved.current.fields.delete(k);
      }
      syncUnsaved();
    };
    try {
      await api.updatePreferences(body, keepalive && fitsKeepalive(JSON.stringify(body)));
      attempt.current = 0;
      settle();
      if (owner === userId.current) setSaveError(null);
    } catch (e) {
      const kind = failureKind(e instanceof ApiError ? e.status : 0);
      // Локальное значение остаётся; изменение вернётся в очередь, но только если аккаунт не сменился
      if (owner && owner === userId.current) {
        const cur = pending.current;
        pending.current = { owner, patch: { ...queue.patch, ...(cur.owner === owner ? cur.patch : {}) } };
        if (kind === 'drop') {
          // Сервер отверг данные: повторять бессмысленно
          pending.current = cur.owner === owner ? cur : EMPTY_QUEUE;
          settle();
        } else if (kind === 'retry') {
          clearRetry();
          retryTimer.current = setTimeout(() => void flush(), retryDelay(attempt.current++));
        }
        setSaveError(
          kind === 'retry'
            ? 'Не удалось сохранить в аккаунте. Настройки сохранены в этом браузере, повторим автоматически.'
            : 'Не удалось сохранить в аккаунте. Настройки сохранены в этом браузере.',
        );
      }
    }
  }, [syncUnsaved, clearRetry]);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DELAY);
  }, [flush]);

  const update = useCallback(
    (partial: PrefsUpdate) => {
      commit(sanitize({ ...prefsRef.current, ...partial }));
      if (tracksDirty(!!tokens.get(), merged.current)) for (const k of Object.keys(partial)) dirty.current.add(k as keyof Prefs);
      if (!userId.current) {
        // Токен есть, но аккаунт ещё не ответил (например, нет сети): запоминаем правку за прошлым владельцем браузера
        if (tokens.get()) {
          try {
            const owner = localStorage.getItem(OWNER_KEY);
            if (owner) markUnsaved(owner, Object.keys(partial) as (keyof Prefs)[]);
          } catch {}
        }
        return;
      }
      markUnsaved(userId.current, Object.keys(partial) as (keyof Prefs)[]);
      // Частые изменения (ползунок, перетаскивание) склеиваются в один запрос
      pending.current = queueChange(pending.current, userId.current, partial);
      schedule();
    },
    [commit, schedule, markUnsaved],
  );

  // Вход: настройки аккаунта важнее; выход: чужие позиции убираем
  useEffect(() => {
    if (loading) return;
    if (user) {
      // Любая смена пользователя, в том числе напрямую A -> B, выбрасывает чужую очередь
      if (userId.current !== user.id) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        clearRetry();
        attempt.current = 0;
        pending.current = EMPTY_QUEUE;
        setSaveError(null);
      }
      dirty.current = scopeDirty(dirty.current, userId.current, user.id);
      userId.current = user.id;
      if (merged.current === user.id) return;
      merged.current = user.id;
      let owner: string | null = null;
      try {
        owner = localStorage.getItem(OWNER_KEY);
      } catch {}
      const changed = !!owner && owner !== user.id;
      // Несохранённое с прошлого сеанса этого же человека считаем его правками при входе: аккаунт их не затрёт
      let stored: Unsaved | null = null;
      try {
        stored = parseUnsaved(localStorage.getItem(UNSAVED_KEY));
      } catch {}
      const mine = unsavedFor(stored, user.id);
      for (const k of mine) dirty.current.add(k);
      unsaved.current = { owner: user.id, fields: mine };
      const remote = user.preferences ?? null;
      const { next, send: missing } = planLogin(prefsRef.current, remote, changed, dirty.current);
      commit(next);
      try {
        localStorage.setItem(OWNER_KEY, user.id);
      } catch {}
      // Чего нет в аккаунте или что менял сам человек, отправляем; анонимные позиции и цвета не отправляем
      dirty.current = new Set();
      if (Object.keys(missing).length) {
        pending.current = queueChange(pending.current, user.id, missing);
        schedule();
      }
    } else {
      userId.current = null;
      merged.current = null;
      dirty.current = new Set();
      setSaveError(null);
      pending.current = EMPTY_QUEUE;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      clearRetry();
      attempt.current = 0;
      // Токен ещё есть (например, /me не ответил из-за сети): это не выход, позиции и владельца не трогаем
      if (tokens.get()) return;
      unsaved.current = { owner: null, fields: new Set() };
      clearUnsaved(localStorage);
      let owner: string | null = null;
      try {
        owner = localStorage.getItem(OWNER_KEY);
        localStorage.removeItem(OWNER_KEY);
      } catch {}
      if (owner) {
        const cleared = clearOnLogout(prefsRef.current);
        if (cleared !== prefsRef.current) commit(cleared);
      }
    }
  }, [user, loading, commit, schedule, clearRetry]);

  // Размонтирование: таймеры сохранения не должны пережить провайдер
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      clearRetry();
    },
    [clearRetry],
  );

  // Уходим со страницы: не теряем несохранённое, даже если таймер уже сработал и запрос не прошёл
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState !== 'hidden' || !canSend(pending.current, userId.current)) return;
      if (timer.current) clearTimeout(timer.current);
      clearRetry();
      void flush(true);
    };
    // Сеть вернулась: пробуем сразу, не дожидаясь паузы
    const onOnline = () => {
      if (!canSend(pending.current, userId.current)) return;
      clearRetry();
      attempt.current = 0;
      void flush();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('online', onOnline);
      clearRetry();
    };
  }, [flush, clearRetry]);

  return <PreferencesContext.Provider value={{ prefs, update, saveError }}>{children}</PreferencesContext.Provider>;
}

export function usePreferences() {
  const ctx = useContext(PreferencesContext);
  if (!ctx) throw new Error('usePreferences вне PreferencesProvider');
  return ctx;
}

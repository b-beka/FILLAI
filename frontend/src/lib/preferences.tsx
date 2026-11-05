'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, tokens, type RemotePrefs } from './api';
import { useAuth } from './auth';
import { POSITIONS_LIMIT } from './layout';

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
  graphMode: GraphMode;
  positions: Positions;
}
export type PrefsUpdate = Partial<Prefs>;

export const DEFAULT_PREFS: Prefs = { theme: 'silver', glassBlur: 20, graphMode: 'free', positions: {} };
export const BLUR_MIN = 0;
export const BLUR_MAX = 40;

const PREFS_KEY = 'fill-prefs';
const OWNER_KEY = 'fill-prefs-owner';
const LEGACY_THEME_KEY = 'fill-theme';
const SAVE_DELAY = 800;

const isTheme = (v: unknown): v is Theme => THEMES.some((t) => t.id === v);
const isMode = (v: unknown): v is GraphMode => v === 'free' || v === 'fixed';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function cleanBlur(v: unknown, fallback: number): number {
  return isNum(v) ? Math.min(BLUR_MAX, Math.max(BLUR_MIN, Math.round(v))) : fallback;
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
    graphMode: isMode(r.graphMode) ? r.graphMode : DEFAULT_PREFS.graphMode,
    positions: cleanPositions(r.positions),
  };
}

// Слияние после входа: значения из аккаунта важнее браузерных, но пустое или неполное
// удалённое не стирает локальное. userChanged — вошёл другой человек: чужие позиции не берём
export function mergePreferences(local: Partial<Prefs> | null, remote: RemotePrefs | null | undefined, userChanged: boolean): Prefs {
  const base = sanitize(local);
  if (userChanged) base.positions = {};
  const r = remote ?? {};
  return {
    theme: isTheme(r.theme) ? r.theme : base.theme,
    glassBlur: isNum(r.glass_blur) ? cleanBlur(r.glass_blur, base.glassBlur) : base.glassBlur,
    graphMode: isMode(r.graph_mode) ? r.graph_mode : base.graphMode,
    positions: r.positions && typeof r.positions === 'object' ? cleanPositions(r.positions) : base.positions,
  };
}

// Имена полей для PATCH; пустые позиции уходят как null (сброс)
export function toRemotePatch(p: PrefsUpdate): RemotePrefs {
  const out: RemotePrefs = {};
  if (p.theme !== undefined) out.theme = p.theme;
  if (p.glassBlur !== undefined) out.glass_blur = p.glassBlur;
  if (p.graphMode !== undefined) out.graph_mode = p.graphMode;
  if (p.positions !== undefined) out.positions = Object.keys(p.positions).length ? p.positions : null;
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
// Тема, размытие, режим: аккаунт важнее, свои значения уходят, только если в аккаунте пусто или человек их менял сам.
// Позиции из браузера в аккаунт не отправляются, кроме правок этого человека в момент входа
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
  if (dirty.has('graphMode') || remote?.graph_mode === undefined) send.graphMode = next.graphMode;
  if (dirty.has('positions')) send.positions = next.positions;
  return { next, send };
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

// Тема и размытие на <html>: от них зависит весь CSS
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
    try {
      await api.updatePreferences(body, keepalive && fitsKeepalive(JSON.stringify(body)));
      if (owner === userId.current) setSaveError(null);
    } catch {
      // Локальное значение остаётся; изменение вернётся в очередь и уйдёт со следующим сохранением,
      // но только если аккаунт не сменился
      if (owner && owner === userId.current) {
        const cur = pending.current;
        pending.current = { owner, patch: { ...queue.patch, ...(cur.owner === owner ? cur.patch : {}) } };
      }
      if (owner === userId.current) setSaveError('Не удалось сохранить в аккаунте. Настройки сохранены в этом браузере, попробуем снова при следующем изменении.');
    }
  }, []);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DELAY);
  }, [flush]);

  const update = useCallback(
    (partial: PrefsUpdate) => {
      commit(sanitize({ ...prefsRef.current, ...partial }));
      if (tracksDirty(!!tokens.get(), merged.current)) for (const k of Object.keys(partial)) dirty.current.add(k as keyof Prefs);
      if (!userId.current) return;
      // Частые изменения (ползунок, перетаскивание) склеиваются в один запрос
      pending.current = queueChange(pending.current, userId.current, partial);
      schedule();
    },
    [commit, schedule],
  );

  // Вход: настройки аккаунта важнее; выход: чужие позиции убираем
  useEffect(() => {
    if (loading) return;
    if (user) {
      // Любая смена пользователя, в том числе напрямую A -> B, выбрасывает чужую очередь
      if (userId.current !== user.id) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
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
      const remote = user.preferences ?? null;
      const { next, send: missing } = planLogin(prefsRef.current, remote, changed, dirty.current);
      commit(next);
      try {
        localStorage.setItem(OWNER_KEY, user.id);
      } catch {}
      // Чего нет в аккаунте или что менял сам человек, отправляем; анонимные позиции не отправляем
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
      let owner: string | null = null;
      try {
        owner = localStorage.getItem(OWNER_KEY);
        localStorage.removeItem(OWNER_KEY);
      } catch {}
      if (owner && Object.keys(prefsRef.current.positions).length) commit({ ...prefsRef.current, positions: {} });
    }
  }, [user, loading, commit, schedule]);

  // Уходим со страницы: не теряем несохранённое
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden' && timer.current) {
        clearTimeout(timer.current);
        void flush(true);
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [flush]);

  return <PreferencesContext.Provider value={{ prefs, update, saveError }}>{children}</PreferencesContext.Provider>;
}

export function usePreferences() {
  const ctx = useContext(PreferencesContext);
  if (!ctx) throw new Error('usePreferences вне PreferencesProvider');
  return ctx;
}

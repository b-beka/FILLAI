import { describe, expect, it } from 'vitest';
import { canSend, DEFAULT_PREFS, EMPTY_QUEUE, keepLocalChanges, mergePreferences, queueChange, toRemotePatch, type Prefs } from './preferences';

const local = (p: Partial<Prefs> = {}): Prefs => ({ ...DEFAULT_PREFS, ...p });

describe('mergePreferences', () => {
  it('удалённые значения важнее после входа', () => {
    const r = mergePreferences(local({ theme: 'dark', glassBlur: 5 }), { theme: 'light', glass_blur: 30, graph_mode: 'fixed' }, false);
    expect(r).toMatchObject({ theme: 'light', glassBlur: 30, graphMode: 'fixed' });
  });

  it('неверная тема из браузера заменяется на silver', () => {
    expect(mergePreferences({ theme: 'neon' as never }, null, false).theme).toBe('silver');
  });

  it('неверная тема из аккаунта не ломает локальную', () => {
    expect(mergePreferences(local({ theme: 'dark' }), { theme: 'neon' }, false).theme).toBe('dark');
  });

  it('glassBlur ограничивается 0-40', () => {
    expect(mergePreferences(local({ glassBlur: 99 }), null, false).glassBlur).toBe(40);
    expect(mergePreferences(local({ glassBlur: -3 }), null, false).glassBlur).toBe(0);
    expect(mergePreferences(local(), { glass_blur: 1000 }, false).glassBlur).toBe(40);
    expect(mergePreferences({ glassBlur: Number.NaN }, null, false).glassBlur).toBe(DEFAULT_PREFS.glassBlur);
  });

  it('смена пользователя очищает positions', () => {
    const positions = { a: { x: 1, y: 2 } };
    expect(mergePreferences(local({ positions }), null, true).positions).toEqual({});
    expect(mergePreferences(local({ positions }), { positions: { b: { x: 3, y: 4 } } }, true).positions).toEqual({ b: { x: 3, y: 4 } });
  });

  it('пустой remote не стирает локальные настройки того же пользователя', () => {
    const mine = local({ theme: 'glass', glassBlur: 12, graphMode: 'fixed', positions: { a: { x: 1, y: 2 } } });
    expect(mergePreferences(mine, {}, false)).toEqual(mine);
    expect(mergePreferences(mine, null, false)).toEqual(mine);
  });

  it('отбрасывает неверные позиции', () => {
    const r = mergePreferences(local(), { positions: { a: { x: 1, y: 2 }, b: { x: Number.NaN, y: 0 } } as never }, false);
    expect(r.positions).toEqual({ a: { x: 1, y: 2 } });
  });
});

describe('toRemotePatch', () => {
  it('переводит имена и сбрасывает пустые позиции в null', () => {
    expect(toRemotePatch({ glassBlur: 8, graphMode: 'free' })).toEqual({ glass_blur: 8, graph_mode: 'free' });
    expect(toRemotePatch({ positions: {} })).toEqual({ positions: null });
  });
});

describe('очередь сохранения', () => {
  it('патч A не уходит в аккаунт B', () => {
    const q = queueChange(EMPTY_QUEUE, 'a', { theme: 'dark' });
    expect(canSend(q, 'a')).toBe(true);
    expect(canSend(q, 'b')).toBe(false);
    expect(canSend(q, null)).toBe(false);
  });

  it('смена владельца начинает очередь заново', () => {
    const q = queueChange(queueChange(EMPTY_QUEUE, 'a', { theme: 'dark' }), 'b', { glassBlur: 5 });
    expect(q).toEqual({ owner: 'b', patch: { glassBlur: 5 } });
  });

  it('изменения одного владельца склеиваются', () => {
    const q = queueChange(queueChange(EMPTY_QUEUE, 'a', { theme: 'dark' }), 'a', { glassBlur: 5 });
    expect(q.patch).toEqual({ theme: 'dark', glassBlur: 5 });
  });
});

describe('keepLocalChanges', () => {
  it('локальные правки до ответа сервера важнее удалённых', () => {
    const merged = local({ theme: 'light', glassBlur: 30 });
    const mine = local({ theme: 'glass', glassBlur: 30 });
    expect(keepLocalChanges(merged, mine, new Set(['theme'] as const))).toMatchObject({ theme: 'glass', glassBlur: 30 });
  });
});

import { describe, expect, it } from 'vitest';
import { POSITIONS_LIMIT } from './layout';
import { canSend, clearUnsaved, failureKind, fitsKeepalive, parseUnsaved, retryDelay, serializeUnsaved, unsavedFor, planLogin, clearOnLogout, scopeDirty, tracksDirty, DEFAULT_PREFS, EMPTY_QUEUE, keepLocalChanges, mergePreferences, queueChange, sanitize, toRemotePatch, type Prefs } from './preferences';

const local = (p: Partial<Prefs> = {}): Prefs => ({ ...DEFAULT_PREFS, ...p });

describe('sanitize', () => {
  it('хранит не больше позиций, чем принимает бэкенд', () => {
    const positions = Object.fromEntries(Array.from({ length: POSITIONS_LIMIT + 1 }, (_, i) => [`c-${i}`, { x: i, y: i }]));
    expect(Object.keys(sanitize({ positions }).positions)).toHaveLength(POSITIONS_LIMIT);
  });
});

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

  it('glassRefraction ограничивается 0-100, по умолчанию 60', () => {
    expect(DEFAULT_PREFS.glassRefraction).toBe(60);
    expect(mergePreferences(local({ glassRefraction: 150 }), null, false).glassRefraction).toBe(100);
    expect(mergePreferences(local({ glassRefraction: -5 }), null, false).glassRefraction).toBe(0);
    expect(mergePreferences(local({ glassRefraction: 10 }), { glass_refraction: 35 }, false).glassRefraction).toBe(35);
    expect(mergePreferences(local({ glassRefraction: 10 }), { glass_refraction: 999 }, false).glassRefraction).toBe(100);
    expect(mergePreferences({ glassRefraction: Number.NaN }, null, false).glassRefraction).toBe(60);
    expect(mergePreferences(local({ glassRefraction: 10 }), {}, false).glassRefraction).toBe(10);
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
  it('переводит имена полей', () => {
    expect(toRemotePatch({ glassBlur: 8, graphMode: 'free' })).toEqual({ glass_blur: 8, graph_mode: 'free' });
    expect(toRemotePatch({ glassRefraction: 0 })).toEqual({ glass_refraction: 0 });
  });

  it('сброс позиций уходит как пустой объект, а не null', () => {
    expect(toRemotePatch({ positions: {} })).toEqual({ positions: {} });
    expect(toRemotePatch({ positions: { a: { x: 1, y: 2 } } })).toEqual({ positions: { a: { x: 1, y: 2 } } });
  });

  it('пустые позиции из аккаунта очищают локальные, а отсутствующий ключ их оставляет', () => {
    const mine = local({ positions: { a: { x: 1, y: 2 } } });
    expect(mergePreferences(mine, { positions: {} }, false).positions).toEqual({});
    expect(mergePreferences(mine, {}, false).positions).toEqual({ a: { x: 1, y: 2 } });
  });
});

describe('несохранённые поля', () => {
  it('хранятся с владельцем и читаются только им', () => {
    const raw = serializeUnsaved('a', new Set(['theme', 'positions'] as const));
    const u = parseUnsaved(raw);
    expect([...unsavedFor(u, 'a')].sort()).toEqual(['positions', 'theme']);
    expect(unsavedFor(u, 'b').size).toBe(0);
    expect(unsavedFor(null, 'a').size).toBe(0);
  });

  it('несохранённое преломление переживает перезагрузку', () => {
    expect([...unsavedFor(parseUnsaved(serializeUnsaved('a', new Set(['glassRefraction'] as const))), 'a')]).toEqual(['glassRefraction']);
  });

  it('пустое множество стирает запись, мусор игнорируется', () => {
    expect(serializeUnsaved('a', new Set())).toBeNull();
    expect(parseUnsaved(null)).toBeNull();
    expect(parseUnsaved('{oops')).toBeNull();
    expect(parseUnsaved('{"owner":1,"fields":["theme"]}')).toBeNull();
    expect([...unsavedFor(parseUnsaved('{"owner":"a","fields":["theme","evil",5]}'), 'a')]).toEqual(['theme']);
  });
});

describe('выход и несохранённое', () => {
  it('после выхода повторный вход не отправляет позиции', () => {
    const store = new Map<string, string>([['fill-prefs-unsaved', serializeUnsaved('a', new Set(['positions'] as const))!]]);
    clearUnsaved({ removeItem: (k) => void store.delete(k) });
    const dirty = unsavedFor(parseUnsaved(store.get('fill-prefs-unsaved') ?? null), 'a');
    const r = planLogin(local({ positions: {} }), { positions: { n: { x: 1, y: 1 } } }, false, dirty);
    expect(r.send).not.toHaveProperty('positions');
    expect(r.next.positions).toEqual({ n: { x: 1, y: 1 } });
  });
});

describe('повтор сохранения', () => {
  it('задержка растёт и ограничена', () => {
    expect(retryDelay(0)).toBeLessThan(retryDelay(1));
    expect(retryDelay(1)).toBeLessThan(retryDelay(2));
    expect(retryDelay(50)).toBe(retryDelay(20));
    expect(retryDelay(50)).toBeLessThanOrEqual(60000);
  });

  it('повторяем сеть и 5xx, на 4xx останавливаемся', () => {
    expect(failureKind(0)).toBe('retry');
    expect(failureKind(503)).toBe('retry');
    expect(failureKind(429)).toBe('retry');
    expect(failureKind(401)).toBe('keep');
    expect(failureKind(422)).toBe('drop');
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

describe('правки до первого слияния', () => {
  const d = (...k: (keyof Prefs)[]) => new Set<keyof Prefs>(k);

  it('смена пользователя выбрасывает правки, первый вход сохраняет', () => {
    expect(scopeDirty(d('theme'), 'a', 'b').size).toBe(0);
    expect([...scopeDirty(d('theme'), null, 'a')]).toEqual(['theme']);
    expect([...scopeDirty(d('theme'), 'a', 'a')]).toEqual(['theme']);
  });

  it('анонимные правки не отслеживаются', () => {
    expect(tracksDirty(false, null)).toBe(false);
    expect(tracksDirty(true, null)).toBe(true);
    expect(tracksDirty(true, 'a')).toBe(false);
  });

  it('анонимные позиции в аккаунт не уходят, пустые тоже', () => {
    const mine = local({ positions: { a: { x: 1, y: 2 } } });
    expect(planLogin(mine, {}, false, d()).send).not.toHaveProperty('positions');
    expect(planLogin(local(), { positions: { b: { x: 1, y: 1 } } }, false, d()).send).not.toHaveProperty('positions');
  });

  it('анонимная тема: аккаунт важнее, а при пустом аккаунте уходит своя', () => {
    const mine = local({ theme: 'glass' });
    const withRemote = planLogin(mine, { theme: 'light' }, false, d());
    expect(withRemote.next.theme).toBe('light');
    expect(withRemote.send).not.toHaveProperty('theme');
    expect(planLogin(mine, {}, false, d()).send.theme).toBe('glass');
  });

  it('преломление: аккаунт важнее, при пустом аккаунте или своей правке уходит своё', () => {
    const mine = local({ glassRefraction: 20 });
    const withRemote = planLogin(mine, { glass_refraction: 80 }, false, d());
    expect(withRemote.next.glassRefraction).toBe(80);
    expect(withRemote.send).not.toHaveProperty('glassRefraction');
    expect(planLogin(mine, {}, false, d()).send.glassRefraction).toBe(20);
    expect(planLogin(mine, { glass_refraction: 80 }, false, d('glassRefraction')).send.glassRefraction).toBe(20);
  });

  it('правка того же пользователя при входе сохраняется и отправляется', () => {
    const mine = local({ theme: 'glass', positions: {} });
    const r = planLogin(mine, { theme: 'light', positions: { a: { x: 1, y: 1 } } }, false, d('theme', 'positions'));
    expect(r.next.theme).toBe('glass');
    expect(r.send).toMatchObject({ theme: 'glass', positions: {} });
  });
});

describe('fitsKeepalive', () => {
  it('большое тело идёт обычным fetch', () => {
    expect(fitsKeepalive('{"a":1}')).toBe(true);
    expect(fitsKeepalive('x'.repeat(30000))).toBe(false);
  });
});

describe('nodeStyles', () => {
  const red = { type: 'solid' as const, color: '#ff0000' };
  const blue = { type: 'solid' as const, color: '#0000ff' };

  it('sanitize отбрасывает неверные цвета и держит предел', () => {
    expect(sanitize({ nodeStyles: { a: red, b: { type: 'solid', color: 'red' } as never } }).nodeStyles).toEqual({ a: red });
    const many = Object.fromEntries(Array.from({ length: 205 }, (_, i) => [`n${i}`, red]));
    expect(Object.keys(sanitize({ nodeStyles: many }).nodeStyles)).toHaveLength(200);
    expect(sanitize(null).nodeStyles).toEqual({});
  });

  it('аккаунт важнее, отсутствующий ключ оставляет локальные, пустой очищает', () => {
    const mine = local({ nodeStyles: { a: red } });
    expect(mergePreferences(mine, { node_styles: { b: blue } }, false).nodeStyles).toEqual({ b: blue });
    expect(mergePreferences(mine, {}, false).nodeStyles).toEqual({ a: red });
    expect(mergePreferences(mine, { node_styles: {} }, false).nodeStyles).toEqual({});
    expect(mergePreferences(mine, { node_styles: { b: { type: 'solid', color: 'zzz' } } as never }, false).nodeStyles).toEqual({});
  });

  it('смена пользователя очищает чужие цвета', () => {
    const mine = local({ nodeStyles: { a: red } });
    expect(mergePreferences(mine, null, true).nodeStyles).toEqual({});
    expect(mergePreferences(mine, { node_styles: { b: blue } }, true).nodeStyles).toEqual({ b: blue });
  });

  it('toRemotePatch: пустая карта уходит как {}', () => {
    expect(toRemotePatch({ nodeStyles: { a: red } })).toEqual({ node_styles: { a: red } });
    expect(toRemotePatch({ nodeStyles: {} })).toEqual({ node_styles: {} });
    expect(toRemotePatch({ theme: 'dark' })).not.toHaveProperty('node_styles');
  });

  it('анонимные цвета в аккаунт не уходят, правка при входе уходит', () => {
    const mine = local({ nodeStyles: { a: red } });
    expect(planLogin(mine, {}, false, new Set()).send).not.toHaveProperty('nodeStyles');
    expect(planLogin(mine, { node_styles: { b: blue } }, false, new Set()).send).not.toHaveProperty('nodeStyles');
    expect(planLogin(mine, { node_styles: { b: blue } }, false, new Set<keyof Prefs>(['nodeStyles'])).send).toMatchObject({ nodeStyles: { a: red } });
  });

  it('несохранённые цвета помнятся за владельцем, а после выхода стираются', () => {
    const raw = serializeUnsaved('a', new Set<keyof Prefs>(['nodeStyles']));
    expect([...unsavedFor(parseUnsaved(raw), 'a')]).toEqual(['nodeStyles']);
    expect(unsavedFor(parseUnsaved(raw), 'b').size).toBe(0);
    const store = new Map([['fill-prefs-unsaved', raw!]]);
    clearUnsaved({ removeItem: (k) => void store.delete(k) });
    expect(store.size).toBe(0);
  });

  it('выход очищает позиции и цвета', () => {
    const left = clearOnLogout(local({ positions: { a: { x: 1, y: 1 } }, nodeStyles: { a: red }, theme: 'dark' }));
    expect(left).toMatchObject({ positions: {}, nodeStyles: {}, theme: 'dark' });
    const same = local({ theme: 'dark' });
    expect(clearOnLogout(same)).toBe(same);
  });
});

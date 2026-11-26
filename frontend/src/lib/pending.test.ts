import { describe, expect, it } from 'vitest';
import {
  clearPending,
  decide,
  elapsedText,
  GIVE_UP_MS,
  RESUMED_GIVE_UP_MS,
  loadPending,
  POLL_MS,
  savePending,
  stageHint,
  titleBadge,
  type PendingRecord,
} from './pending';

function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

const rec: PendingRecord = { topic: 'логарифмы', level: 'beginner', startedAt: 1_000_000 };


describe('хранение незавершённой генерации', () => {
  it('сохраняет и читает по пользователю', () => {
    const s = memory();
    savePending(s, 'u1', rec);
    expect(loadPending(s, 'u1')).toEqual({ ...rec, knownIds: [] });
    expect(loadPending(s, 'u2')).toBeNull();
    clearPending(s, 'u1');
    expect(loadPending(s, 'u1')).toBeNull();
  });
  it('мусор и чужой формат дают null', () => {
    const s = memory();
    s.setItem('fillai.pending.u1', '{oops');
    expect(loadPending(s, 'u1')).toBeNull();
    s.setItem('fillai.pending.u1', JSON.stringify({ topic: 1 }));
    expect(loadPending(s, 'u1')).toBeNull();
    s.setItem('fillai.pending.u1', JSON.stringify({ topic: 'a', level: 'wizard', startedAt: 5 }));
    expect(loadPending(s, 'u1')).toBeNull();
  });
  it('сбой хранилища не бросает', () => {
    const fail = () => {
      throw new Error('x');
    };
    const broken = { getItem: fail, setItem: fail, removeItem: fail };
    expect(() => savePending(broken, 'u', rec)).not.toThrow();
    expect(loadPending(broken, 'u')).toBeNull();
    expect(() => clearPending(broken, 'u')).not.toThrow();
  });
});

describe('решение при опросе', () => {
  const at = (ms: number) => rec.startedAt + ms;
  const c = (id: string, created: string) => ({ id, created_at: created });
  it('ждёт, пока нового курса нет', () => {
    const old = c('a', new Date(rec.startedAt - 3_600_000).toISOString());
    expect(decide(rec, [old], at(60_000))).toEqual({ kind: 'waiting' });
  });
  it('находит курс, созданный после старта (время без пояса считается UTC)', () => {
    const iso = new Date(rec.startedAt + 120_000).toISOString().replace('Z', '');
    expect(decide(rec, [c('new', iso)], at(150_000))).toEqual({ kind: 'ready', id: 'new' });
  });
  it('берёт самый свежий из подходящих', () => {
    const a = c('a', new Date(rec.startedAt + 1000).toISOString());
    const b = c('b', new Date(rec.startedAt + 9000).toISOString());
    expect(decide(rec, [a, b], at(20_000))).toEqual({ kind: 'ready', id: 'b' });
  });
  it('после 10 минут без курса сдаётся', () => {
    expect(GIVE_UP_MS).toBe(600_000);
    expect(decide(rec, [], at(GIVE_UP_MS + 1))).toEqual({ kind: 'gaveup' });
    expect(decide(rec, [], at(GIVE_UP_MS - 1))).toEqual({ kind: 'waiting' });
  });
  it('готовый курс важнее срока', () => {
    const late = c('x', new Date(rec.startedAt + 5000).toISOString());
    expect(decide(rec, [late], at(GIVE_UP_MS + 5000))).toEqual({ kind: 'ready', id: 'x' });
  });
  it('курс, который уже был при старте, не принимается', () => {
    const r = { ...rec, knownIds: ['old'] };
    const old = c('old', new Date(rec.startedAt + 5000).toISOString());
    expect(decide(r, [old], at(20_000))).toEqual({ kind: 'waiting' });
    const fresh = c('fresh', new Date(rec.startedAt + 5000).toISOString());
    expect(decide(r, [old, fresh], at(20_000))).toEqual({ kind: 'ready', id: 'fresh' });
  });
  it('созданный раньше старта больше чем на 2 с не принимается', () => {
    const early = c('e', new Date(rec.startedAt - 3000).toISOString());
    expect(decide(rec, [early], at(20_000))).toEqual({ kind: 'waiting' });
    const near = c('n', new Date(rec.startedAt - 1500).toISOString());
    expect(decide(rec, [near], at(20_000))).toEqual({ kind: 'ready', id: 'n' });
  });
  it('после перезагрузки ждём не дольше шести минут', () => {
    expect(RESUMED_GIVE_UP_MS).toBe(360_000);
    expect(decide(rec, [], at(RESUMED_GIVE_UP_MS - 1), RESUMED_GIVE_UP_MS)).toEqual({ kind: 'waiting' });
    expect(decide(rec, [], at(RESUMED_GIVE_UP_MS + 1), RESUMED_GIVE_UP_MS)).toEqual({ kind: 'gaveup' });
    // без срока по умолчанию остаются десять минут
    expect(decide(rec, [], at(RESUMED_GIVE_UP_MS + 1))).toEqual({ kind: 'waiting' });
  });
  it('опрос раз в 15 секунд', () => expect(POLL_MS).toBe(15_000));
});

describe('подсказки', () => {
  it('таймер', () => {
    expect(elapsedText(0)).toBe('0:00');
    expect(elapsedText(65)).toBe('1:05');
    expect(elapsedText(3725)).toBe('62:05');
    expect(elapsedText(-4)).toBe('0:00');
  });
  it('этапы меняются со временем и остаются подсказкой', () => {
    const hints = [0, 60, 150, 240, 400].map(stageHint);
    expect(new Set(hints).size).toBe(hints.length);
    expect(hints[0]).toMatch(/структур/i);
    expect(hints[1]).toMatch(/урок/i);
    expect(hints[2]).toMatch(/видео|материал/i);
    expect(hints[4]).toMatch(/дольше обычного/i);
  });
  it('заголовок вкладки', () => {
    expect(titleBadge('FILL AI', 'pending')).toBe('Собираю курс… · FILL AI');
    expect(titleBadge('FILL AI', 'ready')).toBe('Курс готов · FILL AI');
    expect(titleBadge('Собираю курс… · FILL AI', 'ready')).toBe('Курс готов · FILL AI');
    expect(titleBadge('Курс готов · FILL AI', null)).toBe('FILL AI');
  });
});

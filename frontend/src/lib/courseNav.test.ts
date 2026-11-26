import { describe, expect, it } from 'vitest';
import { forgetLast, lessonsLabel, loadLast, nextStep, progressView, saveLast, type KeyValueStore } from './courseNav';

const memory = (): KeyValueStore & { data: Record<string, string> } => {
  const data: Record<string, string> = {};
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
};

describe('forgetLast', () => {
  it('стирает запись места курса и не трогает чужие', () => {
    const data: Record<string, string> = {};
    const store = { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v), removeItem: (k: string) => void delete data[k] };
    saveLast(store, 'a', 1, 'task');
    saveLast(store, 'b', 0, 'theory');
    forgetLast(store, 'a');
    expect(loadLast(store, 'a', 3)).toBeNull();
    expect(loadLast(store, 'b', 3)).toEqual({ m: 0, tab: 'theory' });
  });
});

describe('nextStep', () => {
  it('идёт по вкладкам: Теория, Видео, Задание, Тест', () => {
    expect(nextStep(3, 0, 'theory')).toEqual({ m: 0, tab: 'video', label: 'Видео' });
    expect(nextStep(3, 0, 'video')).toEqual({ m: 0, tab: 'task', label: 'Задание' });
    expect(nextStep(3, 1, 'task')).toEqual({ m: 1, tab: 'test', label: 'Тест' });
  });
  it('после теста открывает следующий модуль с теории', () => {
    expect(nextStep(3, 0, 'test')).toEqual({ m: 1, tab: 'theory', label: 'Следующий модуль', nextModule: true });
  });
  it('на последнем тесте шага нет', () => {
    expect(nextStep(3, 2, 'test')).toBeNull();
    expect(nextStep(1, 0, 'test')).toBeNull();
  });
  it('неизвестная вкладка считается теорией', () => {
    expect(nextStep(2, 0, 'zzz')?.tab).toBe('video');
  });
});

describe('память последнего места', () => {
  it('сохраняет и возвращает модуль и вкладку по курсу', () => {
    const s = memory();
    saveLast(s, 'c1', 2, 'task');
    expect(loadLast(s, 'c1', 3)).toEqual({ m: 2, tab: 'task' });
    expect(loadLast(s, 'c2', 3)).toBeNull();
  });
  it('отбрасывает модуль вне курса и чужую вкладку', () => {
    const s = memory();
    saveLast(s, 'c1', 5, 'task');
    expect(loadLast(s, 'c1', 3)).toBeNull();
    s.data['fillai:last:c1'] = JSON.stringify({ m: 1, tab: 'evil' });
    expect(loadLast(s, 'c1', 3)).toBeNull();
  });
  it('убирает запись неверной формы и не пишет мусор', () => {
    const data: Record<string, string> = { 'fillai:last:c1': JSON.stringify({ m: 9, tab: 'task' }) };
    const s: KeyValueStore = {
      getItem: (k) => data[k] ?? null,
      setItem: (k, v) => void (data[k] = v),
      removeItem: (k) => void delete data[k],
    };
    expect(loadLast(s, 'c1', 3)).toBeNull();
    expect(data['fillai:last:c1']).toBeUndefined();
    saveLast(s, 'c2', -1, 'task');
    saveLast(s, 'c2', 1, 'evil');
    expect(data['fillai:last:c2']).toBeUndefined();
  });
  it('не стирает запись, пока модули не загружены', () => {
    const data: Record<string, string> = { 'fillai:last:c1': JSON.stringify({ m: 2, tab: 'task' }) };
    const s: KeyValueStore = {
      getItem: (k) => data[k] ?? null,
      setItem: (k, v) => void (data[k] = v),
      removeItem: (k) => void delete data[k],
    };
    expect(loadLast(s, 'c1', 0)).toBeNull();
    expect(data['fillai:last:c1']).toBeDefined();
    expect(loadLast(s, 'c1', 3)).toEqual({ m: 2, tab: 'task' });
  });
  it('переживает испорченные данные и сбой хранилища', () => {
    const s = memory();
    s.data['fillai:last:c1'] = '{не json';
    expect(loadLast(s, 'c1', 3)).toBeNull();
    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error('x');
      },
      setItem: () => {
        throw new Error('x');
      },
    };
    expect(loadLast(broken, 'c1', 3)).toBeNull();
    expect(() => saveLast(broken, 'c1', 0, 'theory')).not.toThrow();
  });
});

describe('progressView', () => {
  it('считает пройденные из ответа сервера', () => {
    const v = progressView({ completed_lesson_ids: ['a', 'b', 'a'], total_lessons: 4 });
    expect(v.done.size).toBe(2);
    expect(v.percent).toBe(50);
    expect(v.label).toBe('2 из 4 уроков');
  });
  it('не падает без данных и без уроков', () => {
    expect(progressView(null).label).toBe('0 из 0 уроков');
    expect(progressView({ completed_lesson_ids: [], total_lessons: 0 }).percent).toBe(0);
  });
  it('не выходит за 100%', () => {
    expect(progressView({ completed_lesson_ids: ['a', 'b'], total_lessons: 1 }).percent).toBe(100);
  });
});

describe('lessonsLabel', () => {
  it('склоняет по последнему числу', () => {
    expect(lessonsLabel(0, 1)).toBe('0 из 1 урока');
    expect(lessonsLabel(1, 2)).toBe('1 из 2 уроков');
    expect(lessonsLabel(3, 21)).toBe('3 из 21 урока');
    expect(lessonsLabel(3, 11)).toBe('3 из 11 уроков');
  });
});

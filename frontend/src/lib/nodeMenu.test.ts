import { describe, expect, it } from 'vitest';
import type { Course } from './api';
import { buildTree } from './tree';
import { canPrune, confirmCopy, menuFor, nameMatches, pluralCourses, pruneStale } from './nodeMenu';

const cat = (id: string, label: string, parent?: { id: string; label: string }) => ({ id, label, icon: 'book', parent: parent ? { id: parent.id, label: parent.label, icon: 'book' } : null });
const course = (id: string, n: number, category: Course['category']): Course => ({
  id,
  title: `Курс ${id}`,
  created_by: 'u',
  created_at: `2026-01-0${n}T00:00:00Z`,
  views: 0,
  category,
});

const prog = { id: 'p', label: 'Программирование' };
const tree = buildTree([
  course('a', 1, cat('py', 'Python', prog)),
  course('b', 2, cat('py', 'Python', prog)),
  course('c', 3, cat('js', 'JavaScript', prog)), // подтема с одним курсом: узла st- нет
  course('d', 4, cat('p', 'Программирование')), // курс прямо на сфере
  course('e', 5, null), // без категории: сфера general
]);

describe('menuFor', () => {
  it('me и pending меню не имеют', () => {
    expect(menuFor('me', tree)).toBeNull();
    expect(menuFor('pending', tree)).toBeNull();
  });

  it('сфера отдаёт все свои курсы', () => {
    const m = menuFor('sp-p', tree)!;
    expect(m.kind).toBe('sphere');
    expect(m.label).toBe('Программирование');
    expect(m.categoryId).toBe('p');
    expect(m.courses.map((c) => c.id).sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('подтема отдаёт только свои курсы', () => {
    const m = menuFor('st-py', tree)!;
    expect(m.kind).toBe('subtopic');
    expect(m.categoryId).toBe('py');
    expect(m.courses.map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('подтемы с одним курсом нет узла: st- не находится, курс находится как курс', () => {
    expect(menuFor('st-js', tree)).toBeNull();
    const m = menuFor('c-c', tree)!;
    expect(m.kind).toBe('course');
    expect(m.categoryId).toBeNull();
    expect(m.courses.map((c) => c.id)).toEqual(['c']);
  });

  it('фальшивая сфера general не имеет id категории', () => {
    const m = menuFor('sp-general', tree)!;
    expect(m.kind).toBe('sphere');
    expect(m.categoryId).toBeNull();
    expect(m.courses.map((c) => c.id)).toEqual(['e']);
  });

  it('неизвестные узлы дают null', () => {
    expect(menuFor('c-zzz', tree)).toBeNull();
    expect(menuFor('sp-zzz', tree)).toBeNull();
    expect(menuFor('whatever', tree)).toBeNull();
  });
});

describe('nodeIds', () => {
  it('сфера уносит себя, вложенные подтемы и курсы', () => {
    expect(menuFor('sp-p', tree)!.nodeIds.sort()).toEqual(['c-a', 'c-b', 'c-c', 'c-d', 'sp-p', 'st-py']);
  });
  it('подтема и курс', () => {
    expect(menuFor('st-py', tree)!.nodeIds).toEqual(['st-py', 'c-a', 'c-b']);
    expect(menuFor('c-a', tree)!.nodeIds).toEqual(['c-a']);
  });
});

describe('полное дерево', () => {
  it('сфера считает все курсы, а не только видимые', () => {
    const all = Array.from({ length: 30 }, (_, i) => course(`x${i}`, 1 + (i % 9), cat('py', 'Python', prog)));
    const m = menuFor('sp-p', buildTree(all))!;
    expect(m.courses).toHaveLength(30);
    expect(confirmCopy(m).title).toBe('Удалить сферу и 30 курсов?');
  });
});

describe('pluralCourses', () => {
  it.each([
    [1, 'курс'], [2, 'курса'], [4, 'курса'], [5, 'курсов'], [11, 'курсов'], [12, 'курсов'], [14, 'курсов'],
    [21, 'курс'], [22, 'курса'], [25, 'курсов'], [101, 'курс'], [111, 'курсов'], [0, 'курсов'],
  ])('%i -> %s', (n, word) => {
    expect(pluralCourses(n)).toBe(`${n} ${word}`);
  });
});

describe('confirmCopy', () => {
  it('курс', () => {
    const m = menuFor('c-a', tree)!;
    expect(confirmCopy(m).title).toBe('Удалить курс?');
    expect(confirmCopy(m).button).toBe('Удалить');
  });
  it('подтема', () => {
    expect(confirmCopy(menuFor('st-py', tree)!).title).toBe('Удалить подтему и 2 курса?');
  });
  it('сфера', () => {
    const c = confirmCopy(menuFor('sp-p', tree)!);
    expect(c.title).toBe('Удалить сферу и 4 курса?');
    expect(c.button).toBe('Удалить сферу и 4 курса');
  });
  it('на сфере из 5 курсов', () => {
    const many = { ...menuFor('sp-p', tree)!, courses: Array(5).fill(tree[0].subtopics[0].courses[0]) };
    expect(confirmCopy(many).title).toBe('Удалить сферу и 5 курсов?');
  });
});

describe('nameMatches', () => {
  it('сравнивает без пробелов по краям и без учёта регистра', () => {
    expect(nameMatches('  программирование ', 'Программирование')).toBe(true);
    expect(nameMatches('Програм', 'Программирование')).toBe(false);
    expect(nameMatches('', '')).toBe(false);
    expect(nameMatches('Большая   сфера', 'большая сфера')).toBe(true);
  });
});

describe('canPrune', () => {
  const a = [{ id: 'a' }];
  it('чистим только после успешной перезагрузки вошедшего пользователя', () => {
    expect(canPrune({ signedIn: true, reloaded: true, before: 2, fresh: a })).toBe(true);
    expect(canPrune({ signedIn: true, reloaded: false, before: 2, fresh: a })).toBe(false);
    expect(canPrune({ signedIn: false, reloaded: true, before: 2, fresh: a })).toBe(false);
  });
  it('пустой список при известных курсах не повод стирать данные', () => {
    expect(canPrune({ signedIn: true, reloaded: true, before: 2, fresh: [] })).toBe(false);
    expect(canPrune({ signedIn: true, reloaded: true, before: 0, fresh: [] })).toBe(true);
  });
});

describe('pruneStale', () => {
  const solid = { type: 'solid' as const, color: '#112233' };
  const at = { x: 1, y: 2 };
  const all = [
    course('a', 1, cat('py', 'Python', prog)),
    course('b', 2, cat('py', 'Python', prog)),
    course('c', 3, cat('js', 'JavaScript', prog)),
  ];
  const keys = { me: at, 'sp-p': at, 'st-py': at, 'c-a': at, 'c-b': at, 'c-c': at, 'st-js': at, 'sp-gone': at, 'c-gone': at, 'st-gone': at, pending: at };

  it('ничего не меняет, пока все узлы на месте', () => {
    const r = pruneStale(all, { me: at, 'sp-p': at, 'st-py': at, 'c-a': at }, { 'sp-p': solid });
    expect(r.changed).toBe(false);
  });

  it('убирает сферу, подтему и курсы, которых больше нет, и оставляет me и pending', () => {
    const r = pruneStale(all, keys, { 'sp-gone': solid, 'st-gone': solid, 'c-gone': solid, 'sp-p': solid });
    expect(Object.keys(r.positions).sort()).toEqual(['c-a', 'c-b', 'c-c', 'me', 'pending', 'sp-p', 'st-py'].sort());
    expect(Object.keys(r.nodeStyles)).toEqual(['sp-p']);
    expect(r.changed).toBe(true);
  });

  it('последний курс сферы уносит позицию и цвет сферы', () => {
    const r = pruneStale([all[2]], keys, { 'sp-p': solid });
    expect(r.positions['sp-p']).toBeDefined(); // сфера Программирование ещё жива: в ней курс c
    const none = pruneStale([], { 'sp-p': at, 'c-c': at }, { 'sp-p': solid, 'c-c': solid });
    expect(none.positions).toEqual({});
    expect(none.nodeStyles).toEqual({});
  });

  it('подтема, в которой остался один курс, теряет узел st-', () => {
    const r = pruneStale([all[0], all[2]], keys, { 'st-py': solid });
    expect(r.positions['st-py']).toBeUndefined();
    expect(r.nodeStyles['st-py']).toBeUndefined();
    expect(r.positions['c-a']).toBeDefined();
  });
});

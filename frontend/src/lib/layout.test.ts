import { describe, expect, it } from 'vitest';
import type { Course } from './api';
import { edgePath, fitView, homePoints, isNested, POSITIONS_LIMIT, radialLayout, rememberPosition, shouldKeepFit } from './layout';
import type { Point } from './physics';
import type { SphereGroup, SubtopicGroup } from './tree';

const course = (id: string) => ({ id, title: id, created_by: 'u', created_at: '', views: 0 }) as Course;
const courses = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => course(`${prefix}${i}`));
const sub = (key: string, n: number): SubtopicGroup => ({ key, label: key, icon: 'book', courses: courses(`${key}-`, n) });
const sphere = (key: string, subtopics: SubtopicGroup[]): SphereGroup => ({ key, label: key, icon: 'book', subtopics });

// N сфер, в каждой kids курсов прямо под сферой (ключ подтемы совпадает с ключом сферы)
const ring = (n: number, kids = 0) => Array.from({ length: n }, (_, i) => sphere(`s${i}`, kids ? [sub(`s${i}`, kids)] : []));

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const angleOf = (p: Point) => Math.atan2(p.y, p.x);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function minDistance(positions: Map<string, Point>) {
  const list = Array.from(positions.values());
  let min = Infinity;
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) min = Math.min(min, dist(list[i], list[j]));
  return min;
}

// Подпись стоит под узлом: те же отступы, что в Graph.tsx. Сферы и подтемы: 180, курсы: до 260.
// Считаем здесь отдельно от раскладки, чтобы тест не повторял её ошибки
type Box = { id: string; l: number; r: number; t: number; b: number };
const SIZE = (id: string, courseSize: number) => (id === 'me' ? 100 : id.startsWith('st-') ? 64 : id.startsWith('c-') ? courseSize : 80);
const WIDTH = (id: string) => (id.startsWith('sp-') || id.startsWith('st-') || id === 'pending' ? 180 : 260);
const LABEL_H = 24;

function label(id: string, p: Point, courseSize: number): Box {
  const w = WIDTH(id);
  const top = p.y + SIZE(id, courseSize) / 2 + 10;
  return { id, l: p.x - w / 2, r: p.x + w / 2, t: top, b: top + LABEL_H };
}
function disc(id: string, p: Point, courseSize: number): Box {
  const h = SIZE(id, courseSize) / 2;
  return { id, l: p.x - h, r: p.x + h, t: p.y - h, b: p.y + h };
}
const hit = (a: Box, b: Box) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

// Все пары подпись × подпись и подпись × чужой узел
function labelCollisions(positions: Map<string, Point>, courseSize = 80) {
  const list = Array.from(positions);
  const out: string[] = [];
  list.forEach(([a, pa], i) => {
    const la = label(a, pa, courseSize);
    list.forEach(([b, pb], j) => {
      if (i === j) return;
      if (i < j && hit(la, label(b, pb, courseSize))) out.push(`${a} × ${b}`);
      if (hit(la, disc(b, pb, courseSize))) out.push(`подпись ${a} × узел ${b}`);
    });
  });
  return out;
}

describe('radialLayout: сферы', () => {
  it.each([1, 2, 4, 10, 12])('N = %i: все сферы на одном радиусе с равным углом', (n) => {
    const { positions } = radialLayout(ring(n));
    const pts = ring(n).map((s) => positions.get(`sp-${s.key}`)!);
    const r = Math.hypot(pts[0].x, pts[0].y);
    pts.forEach((p, i) => {
      expect(Math.hypot(p.x, p.y)).toBeCloseTo(r, 6);
      expect(Math.abs(wrap(angleOf(p) - (-Math.PI / 2 + (i * 2 * Math.PI) / n)))).toBeLessThan(1e-9);
    });
  });

  it.each([2, 3, 4, 5, 7, 10, 11, 12, 24])('N = %i: соседние сферы не ближе 190', (n) => {
    const { positions } = radialLayout(ring(n));
    const pts = ring(n).map((s) => positions.get(`sp-${s.key}`)!);
    pts.forEach((p, i) => expect(dist(p, pts[(i + 1) % n])).toBeGreaterThanOrEqual(190));
  });

  it('первая сфера сверху', () => {
    const p = radialLayout(ring(5)).positions.get('sp-s0')!;
    expect(p.x).toBeCloseTo(0, 6);
    expect(p.y).toBeLessThan(0);
  });

  it('малое дерево стоит на радиусе 240, а не собирается у центра', () => {
    expect(radialLayout(ring(1)).radius).toBeCloseTo(240, 6);
  });

  it('pending из extraSpheres становится вершиной многоугольника', () => {
    const { positions } = radialLayout(ring(3), ['pending']);
    const p = positions.get('pending')!;
    expect(p.x).toBeCloseTo(-240, 6);
    expect(p.y).toBeCloseTo(0, 6);
    expect(positions.has('sp-s0')).toBe(true);
  });

  it('пустое дерево даёт только me', () => {
    const { positions, radius } = radialLayout([]);
    expect(Array.from(positions.keys())).toEqual(['me']);
    expect(positions.get('me')).toEqual({ x: 0, y: 0 });
    expect(radius).toBe(0);
  });

  it('radius накрывает самый дальний узел', () => {
    const { positions, radius } = radialLayout(ring(4, 3));
    const far = Math.max(...Array.from(positions.values()).map((p) => Math.hypot(p.x, p.y)));
    expect(radius).toBeCloseTo(far, 6);
  });
});

describe('radialLayout: дети', () => {
  it('подтема с одним курсом не даёт узла st-, курс висит на сфере', () => {
    const tree = [sphere('a', [sub('x', 1), sub('y', 2)])];
    const { positions } = radialLayout(tree);
    expect(positions.has('st-x')).toBe(false);
    expect(positions.has('c-x-0')).toBe(true);
    expect(positions.has('st-y')).toBe(true);
    expect(isNested(tree[0], tree[0].subtopics[0])).toBe(false);
    expect(isNested(tree[0], tree[0].subtopics[1])).toBe(true);
  });

  it('курсы прямо под сферой не дают узла st-, даже если их несколько', () => {
    expect(radialLayout(ring(1, 3)).positions.has('st-s0')).toBe(false);
  });

  it('сфера сбоку: ребёнок уходит по лучу дальше, чтобы подписи не легли в одну строку', () => {
    const { positions } = radialLayout(ring(4, 1));
    const sp = positions.get('sp-s1')!;
    const c = positions.get('c-s1-0')!;
    expect(c.y).toBeCloseTo(sp.y, 6);
    expect(c.x - sp.x).toBeGreaterThanOrEqual(220);
  });

  it('единственный ребёнок стоит на луче сферы дальше на 170', () => {
    const { positions } = radialLayout(ring(4, 1));
    const sp = positions.get('sp-s0')!;
    const c = positions.get('c-s0-0')!;
    expect(dist(sp, c)).toBeCloseTo(170, 6);
    expect(angleOf(c)).toBeCloseTo(angleOf(sp), 6);
  });

  it('внуки дальше родителя на 150 или больше', () => {
    const { positions } = radialLayout([sphere('a', [sub('x', 2), sub('y', 2)])]);
    const st = Math.hypot(positions.get('st-x')!.x, positions.get('st-x')!.y);
    const c = positions.get('c-x-0')!;
    expect(Math.hypot(c.x, c.y)).toBeGreaterThanOrEqual(st + 150);
  });

  it.each([
    ['8 подтем по 2 курса', [sphere('a', Array.from({ length: 8 }, (_, i) => sub(`t${i}`, 2)))]],
    ['8 подтем по 6 курсов', [sphere('a', Array.from({ length: 8 }, (_, i) => sub(`t${i}`, 6)))]],
    ['подтема с 6 курсами', [sphere('a', [sub('t', 6)])]],
    ['6 курсов в разных подтемах рядом с 8-й', [sphere('a', [...Array.from({ length: 7 }, (_, i) => sub(`t${i}`, 1)), sub('z', 6)])]],
    ['4 сферы: 8 подтем и 6 курсов', ring(4).map((s) => ({ ...s, subtopics: Array.from({ length: 8 }, (_, i) => sub(`${s.key}t${i}`, 2)) }))],
    ['10 сфер, 2 подтемы по 6 курсов', ring(10).map((s) => ({ ...s, subtopics: [sub(`${s.key}a`, 6), sub(`${s.key}b`, 6)] }))],
  ])('%s: любые два узла не ближе 110', (_, tree) => {
    expect(minDistance(radialLayout(tree).positions)).toBeGreaterThanOrEqual(110);
  });

  it.each([2, 3, 4, 7, 10, 12])('N = %i: дети лежат в секторе своей сферы', (n) => {
    const tree = ring(n).map((s) => ({ ...s, subtopics: [sub(`${s.key}a`, 3), sub(`${s.key}b`, 1), sub(`${s.key}c`, 2)] }));
    const { positions } = radialLayout(tree);
    const half = Math.min(((2 * Math.PI) / n) * 0.85, 2.4) / 2;
    for (const s of tree) {
      const spAngle = angleOf(positions.get(`sp-${s.key}`)!);
      for (const st of s.subtopics) {
        for (const c of st.courses) expect(Math.abs(wrap(angleOf(positions.get(`c-${c.id}`)!) - spAngle))).toBeLessThanOrEqual(half + 1e-9);
      }
    }
  });
});

describe('radialLayout: подписи шириной до 260 не накладываются', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 17, 23])('N = %i, у каждой сферы один курс', (n) => {
    expect(labelCollisions(radialLayout(ring(n, 1)).positions)).toEqual([]);
  });

  it.each([1, 3, 4, 5, 7, 8, 9, 10, 11, 12])('N = %i, у каждой сферы два курса', (n) => {
    expect(labelCollisions(radialLayout(ring(n, 2)).positions)).toEqual([]);
  });

  it.each([1, 4, 7, 8, 10])('N = %i, у каждой сферы три курса', (n) => {
    expect(labelCollisions(radialLayout(ring(n, 3)).positions)).toEqual([]);
  });

  it('только сферы: N от 2 до 12', () => {
    for (let n = 2; n <= 12; n++) expect(labelCollisions(radialLayout(ring(n)).positions)).toEqual([]);
  });

  it('N = 10, неровное дерево: 1, 2 и 3 курса вперемешку', () => {
    const tree = ring(10).map((s, i) => ({ ...s, subtopics: [sub(s.key, (i % 3) + 1)] }));
    expect(labelCollisions(radialLayout(tree).positions)).toEqual([]);
  });

  it('N = 10, в каждой сфере две подтемы по два курса', () => {
    const tree = ring(10).map((s) => ({ ...s, subtopics: [sub(`${s.key}a`, 2), sub(`${s.key}b`, 2)] }));
    expect(labelCollisions(radialLayout(tree).positions, 64)).toEqual([]);
  });

  it('потолок сайта, 24 курса в одной сфере: подписи целы, граф влезает при k > 0.35', () => {
    const { positions, radius } = radialLayout([sphere('a', Array.from({ length: 8 }, (_, i) => sub(`t${i}`, 3)))]);
    expect(labelCollisions(positions, 64)).toEqual([]);
    expect(549 / (radius + 90)).toBeGreaterThan(0.35);
  });
});

describe('edgePath', () => {
  const nums = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

  it('начинается в родителе и кончается в ребёнке', () => {
    const [x0, y0, , , x1, y1] = nums(edgePath({ x: 100, y: 0 }, { x: 0, y: 300 }));
    expect([x0, y0, x1, y1]).toEqual([100, 0, 0, 300]);
  });

  it('контрольная точка на радиусе родителя, под углом ребёнка', () => {
    const [, , cx, cy] = nums(edgePath({ x: 100, y: 0 }, { x: 0, y: 300 }));
    expect(cx).toBeCloseTo(0, 6);
    expect(cy).toBeCloseTo(100, 6);
  });

  it('от центра связь прямая, без NaN', () => {
    const d = edgePath({ x: 0, y: 0 }, { x: 0, y: -240 });
    expect(d).not.toContain('NaN');
    expect(nums(d).slice(2, 4)).toEqual([0, 0]);
  });

  it('ребёнок ближе к центру, чем родитель: связь без петли', () => {
    const [, , cx] = nums(edgePath({ x: -135, y: 2 }, { x: 19, y: 2 }));
    expect(cx).toBeLessThanOrEqual(19);
    expect(cx).toBeGreaterThanOrEqual(-135);
  });
});

// Свободная область над строкой поиска: полоса строки лежит ниже me на 410..468
describe('fitView', () => {
  const BAR = { top: 410, bottom: 468 };
  const area = { left: -640, right: 640, top: -540, bottom: BAR.top - 16 };
  const homes = (tree: SphereGroup[]) => Array.from(radialLayout(tree).positions.values());

  it.each([4, 6, 8, 10, 12])('N = %i: ни один центр узла не попадает в полосу строки поиска', (n) => {
    const points = homes(ring(n, 3));
    const { k, x, y } = fitView(points, area);
    for (const p of points) {
      const sy = y + p.y * k;
      expect(sy).toBeLessThan(BAR.top);
      expect(sy).toBeGreaterThan(area.top);
      expect(Math.abs(x + p.x * k)).toBeLessThan(area.right);
    }
    expect(k).toBeLessThanOrEqual(1);
  });

  it('одна сфера крупнее, чем при вписывании радиуса вокруг центра', () => {
    const layout = radialLayout(ring(1, 12));
    const old = Math.min(1, 549 / (layout.radius + 90));
    const { k } = fitView(Array.from(layout.positions.values()), area);
    expect(k).toBeGreaterThan(old);
  });

  it('узкая видимая область (телефон) уменьшает масштаб', () => {
    const points = homes(ring(6, 2));
    const wide = fitView(points, area).k;
    const narrow = fitView(points, { ...area, left: -180, right: 180 }).k;
    expect(narrow).toBeLessThan(wide);
  });
});

describe('homePoints', () => {
  const auto = new Map<string, Point>([
    ['me', { x: 0, y: 0 }],
    ['sp-a', { x: 100, y: 200 }],
  ]);

  it('free: сохранённая позиция важнее расчётной', () => {
    const homes = homePoints(auto, { 'sp-a': { x: 7, y: 8 } }, 'free');
    expect(homes.get('sp-a')).toEqual({ x: 7, y: 8 });
  });

  it('free: без сохранённой позиции остаётся расчётная', () => {
    const homes = homePoints(auto, { 'sp-a': { x: 7, y: 8 } }, 'free');
    expect(homes.get('me')).toEqual({ x: 0, y: 0 });
  });

  it('free: центр тоже можно поставить в другое место', () => {
    expect(homePoints(auto, { me: { x: -50, y: 30 } }, 'free').get('me')).toEqual({ x: -50, y: 30 });
  });

  it('fixed: сохранённые позиции не действуют', () => {
    const homes = homePoints(auto, { 'sp-a': { x: 7, y: 8 }, me: { x: 1, y: 1 } }, 'fixed');
    expect(homes.get('sp-a')).toEqual({ x: 100, y: 200 });
    expect(homes.get('me')).toEqual({ x: 0, y: 0 });
  });

  it('узел, которого нет в графе, не появляется', () => {
    const homes = homePoints(auto, { 'c-gone': { x: 1, y: 2 } }, 'free');
    expect(homes.has('c-gone')).toBe(false);
    expect(homes.size).toBe(2);
  });

  it('NaN и бесконечность в позиции игнорируются', () => {
    expect(homePoints(auto, { 'sp-a': { x: Number.NaN, y: 8 } }, 'free').get('sp-a')).toEqual({ x: 100, y: 200 });
    expect(homePoints(auto, { 'sp-a': { x: 7, y: Number.POSITIVE_INFINITY } }, 'free').get('sp-a')).toEqual({ x: 100, y: 200 });
  });

  it('новый курс встаёт на расчётное место и не двигает сохранённые узлы', () => {
    const saved = { 'sp-s0': { x: 900, y: 900 } };
    const before = homePoints(radialLayout(ring(3)).positions, saved, 'free');
    const after = homePoints(radialLayout(ring(3), ['pending']).positions, saved, 'free');
    expect(before.get('sp-s0')).toEqual({ x: 900, y: 900 });
    expect(after.get('sp-s0')).toEqual({ x: 900, y: 900 });
    expect(after.get('pending')).toEqual(radialLayout(ring(3), ['pending']).positions.get('pending'));
  });

  it('вид вписывается по итоговым домам: дальний узел остаётся в рамке', () => {
    const homes = homePoints(auto, { 'sp-a': { x: 2000, y: 0 } }, 'free');
    const area = { left: -500, top: -500, right: 500, bottom: 500 };
    const view = fitView(Array.from(homes.values()), area);
    expect(view.x + 2000 * view.k).toBeLessThanOrEqual(area.right);
    expect(view.x).toBeGreaterThanOrEqual(area.left);
  });
});

describe('rememberPosition', () => {
  const full = () => Object.fromEntries(Array.from({ length: POSITIONS_LIMIT }, (_, i) => [`c-${i}`, { x: i, y: i }]));

  it('добавляет узел и не меняет исходную карту', () => {
    const before = { 'sp-a': { x: 1, y: 2 } };
    const after = rememberPosition(before, 'me', { x: 3, y: 4 });
    expect(after).toEqual({ 'sp-a': { x: 1, y: 2 }, me: { x: 3, y: 4 } });
    expect(before).toEqual({ 'sp-a': { x: 1, y: 2 } });
  });

  it('обновляет уже сохранённый узел', () => {
    expect(rememberPosition({ me: { x: 1, y: 1 } }, 'me', { x: 2, y: 2 })).toEqual({ me: { x: 2, y: 2 } });
  });

  it('на пределе вытесняет самый старый узел', () => {
    const after = rememberPosition(full(), 'c-new', { x: 9, y: 9 });
    expect(Object.keys(after)).toHaveLength(POSITIONS_LIMIT);
    expect(after['c-new']).toEqual({ x: 9, y: 9 });
    expect(after['c-0']).toBeUndefined();
    expect(after['c-1']).toBeDefined();
  });

  it('на пределе повторное перемещение никого не вытесняет, а узел становится самым свежим', () => {
    const moved = rememberPosition(full(), 'c-0', { x: 9, y: 9 });
    expect(Object.keys(moved)).toHaveLength(POSITIONS_LIMIT);
    expect(moved['c-1']).toBeDefined();
    const next = rememberPosition(moved, 'c-new', { x: 1, y: 1 });
    expect(next['c-0']).toEqual({ x: 9, y: 9 });
    expect(next['c-1']).toBeUndefined();
  });

  it('карта сверх предела урезается до него', () => {
    const over = { ...full(), 'c-extra': { x: 0, y: 0 } };
    expect(Object.keys(rememberPosition(over, 'me', { x: 1, y: 1 }))).toHaveLength(POSITIONS_LIMIT);
  });

  it('с известным списком узлов убирает позиции исчезнувших, но не сам узел', () => {
    const before = { 'c-gone': { x: 1, y: 1 }, 'sp-a': { x: 2, y: 2 } };
    expect(rememberPosition(before, 'me', { x: 3, y: 3 }, new Set(['me', 'sp-a']))).toEqual({ 'sp-a': { x: 2, y: 2 }, me: { x: 3, y: 3 } });
    expect(rememberPosition(before, 'me', { x: 3, y: 3 }, new Set(['sp-a']))).toEqual({ 'sp-a': { x: 2, y: 2 }, me: { x: 3, y: 3 } });
  });

  it('без списка узлов ничего не убирает: курсы могли ещё не загрузиться', () => {
    const before = { 'c-1': { x: 1, y: 1 } };
    expect(rememberPosition(before, 'me', { x: 3, y: 3 })).toEqual({ 'c-1': { x: 1, y: 1 }, me: { x: 3, y: 3 } });
  });

  it('очистка освобождает место: на пределе живой узел не вытесняется', () => {
    const live = new Set(Object.keys(full()).slice(1));
    const after = rememberPosition(full(), 'c-new', { x: 9, y: 9 }, live);
    expect(after['c-1']).toBeDefined();
    expect(after['c-0']).toBeUndefined();
    expect(Object.keys(after)).toHaveLength(POSITIONS_LIMIT);
  });

  it('pending не сохраняется', () => {
    const before = { me: { x: 1, y: 1 } };
    expect(rememberPosition(before, 'pending', { x: 5, y: 5 })).toBe(before);
  });

  it('нечисловая точка не сохраняется', () => {
    const before = { me: { x: 1, y: 1 } };
    expect(rememberPosition(before, 'sp-a', { x: Number.NaN, y: 5 })).toBe(before);
  });
});

describe('shouldKeepFit', () => {
  it('узел остался там, где его бросили: вид замирает', () => {
    expect(shouldKeepFit(true, true)).toBe(false);
  });

  it('узел вернётся домой: вид остаётся вписанным', () => {
    expect(shouldKeepFit(true, false)).toBe(true);
  });

  it('вид, который человек уже двигал, сам не вписывается', () => {
    expect(shouldKeepFit(false, false)).toBe(false);
    expect(shouldKeepFit(false, true)).toBe(false);
  });
});

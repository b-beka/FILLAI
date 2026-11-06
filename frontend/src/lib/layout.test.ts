import { describe, expect, it } from 'vitest';
import type { Course, Skill } from './api';
import {
  cameraFor,
  descendants,
  edgePath,
  fitView,
  homePoints,
  dragStarted,
  isNested,
  LEVEL_OUTER,
  levelScene,
  MIN_RING_CHORD,
  NODE_LOOK,
  POSITIONS_LIMIT,
  radialLayout,
  rememberPosition,
  rememberPositions,
  ringBands,
  ringOuter,
  ringPoints,
  ringRadius,
  shouldKeepFit,
} from './layout';
import { NODE_GAP, separate, SEPARATE_ITERATIONS, type Body, type Point } from './physics';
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

describe('ringRadius', () => {
  const outer = 400;

  it('границы: 0–24 дальнее, 75–100 ближнее', () => {
    expect([0, 24].map((p) => ringRadius(p, outer))).toEqual([400, 400]);
    expect([25, 49].map((p) => ringRadius(p, outer))).toEqual([300, 300]);
    expect([50, 74].map((p) => ringRadius(p, outer))).toEqual([200, 200]);
    expect([75, 100].map((p) => ringRadius(p, outer))).toEqual([100, 100]);
  });

  it('не растёт с процентом и даёт ровно четыре значения на равном шаге', () => {
    const radii = Array.from({ length: 101 }, (_, p) => ringRadius(p, outer));
    radii.slice(1).forEach((r, i) => expect(r).toBeLessThanOrEqual(radii[i]));
    expect(Array.from(new Set(radii))).toEqual([400, 300, 200, 100]);
  });

  it('значения за границами не выходят за кольца', () => {
    expect(ringRadius(-5, outer)).toBe(400);
    expect(ringRadius(130, outer)).toBe(100);
  });
});

describe('ringBands', () => {
  it('край полосы лежит посередине между окружностями, от дальней к ближней', () => {
    expect(ringBands(400)).toEqual([450, 350, 250, 150]);
  });
});

describe('ringPoints', () => {
  const center = { x: 30, y: -20 };
  const spread = (n: number, percent = 0) => Array.from({ length: n }, (_, i) => ({ id: `n${i}`, percent }));
  const radiusOf = (p: Point) => dist(p, center);

  it('элемент стоит на кольце своего процента', () => {
    const points = ringPoints([{ id: 'a', percent: 10 }, { id: 'b', percent: 60 }, { id: 'c', percent: 90 }], center, 0, 400);
    expect(radiusOf(points.get('a')!)).toBeCloseTo(400, 6);
    expect(radiusOf(points.get('b')!)).toBeCloseTo(200, 6);
    expect(radiusOf(points.get('c')!)).toBeCloseTo(100, 6);
  });

  it('свободное кольцо сохраняет луч сферы', () => {
    const angles = [-1.2, 0.3, 2.5];
    const items = angles.map((angle, i) => ({ id: `s${i}`, percent: 30, angle }));
    const points = ringPoints(items, center, 0, 400);
    angles.forEach((angle, i) => {
      const p = points.get(`s${i}`)!;
      expect(Math.abs(wrap(Math.atan2(p.y - center.y, p.x - center.x) - angle))).toBeLessThan(1e-9);
    });
  });

  it('без луча элементы расходятся равномерно от базового угла', () => {
    const points = ringPoints(spread(4), center, 0, 400);
    expect(points.get('n0')!.x).toBeCloseTo(430, 6);
    expect(points.get('n1')!.y).toBeCloseTo(380, 6);
  });

  it('12 элементов с одним лучом на одном кольце не совпадают', () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, percent: 10, angle: 1 }));
    const points = ringPoints(items, center, 0, 400);
    expect(new Set(Array.from(points.values()).map((p) => `${p.x.toFixed(3)}:${p.y.toFixed(3)}`)).size).toBe(12);
    expect(minDistance(points)).toBeGreaterThanOrEqual(MIN_RING_CHORD - 0.01);
  });

  it('тесное кольцо раздвигает только соседей, далёкий луч не страдает', () => {
    const items = [
      { id: 'a', percent: 10, angle: 1 },
      { id: 'b', percent: 10, angle: 1.05 },
      { id: 'far', percent: 10, angle: -2 },
    ];
    const points = ringPoints(items, center, 0, 400);
    expect(dist(points.get('a')!, points.get('b')!)).toBeGreaterThanOrEqual(MIN_RING_CHORD - 0.01);
    const far = points.get('far')!;
    expect(Math.atan2(far.y - center.y, far.x - center.x)).toBeCloseTo(-2, 6);
  });

  it.each([2, 3, 5, 8, 12, 24])('%i элементов на ближнем кольце: ringOuter даёт им место', (n) => {
    const items = Array.from({ length: n }, (_, i) => ({ id: `s${i}`, percent: 100, angle: i * 0.01 }));
    const outer = ringOuter(items.map((it) => it.percent), LEVEL_OUTER.sphere);
    expect(minDistance(ringPoints(items, center, 0, outer))).toBeGreaterThanOrEqual(MIN_RING_CHORD - 0.01);
  });

  it('один элемент и пустой список не падают', () => {
    expect(ringPoints(spread(1), center, -Math.PI / 2, 400).get('n0')!.y).toBeCloseTo(-420, 6);
    expect(ringPoints([], center, 0, 400).size).toBe(0);
  });
});

describe('ringOuter', () => {
  it('просторным кольцам хватает минимума', () => {
    expect(ringOuter([0, 30, 60, 90], 400)).toBe(400);
    expect(ringOuter([], 400)).toBe(400);
  });

  it('раздвигает кольца под самое тесное, дальнему нужно меньше ближнего', () => {
    const near = ringOuter(Array(10).fill(90), 400);
    const far = ringOuter(Array(10).fill(10), 400);
    expect(near).toBeGreaterThan(far);
    expect(far).toBe(400);
  });
});

describe('cameraFor', () => {
  const area = { left: -600, right: 800, top: -500, bottom: 300 };

  it('ставит центр в середину области', () => {
    const c = { x: 250, y: -130 };
    const { k, x, y } = cameraFor(c, area, 400);
    expect(x + c.x * k).toBeCloseTo(100, 6);
    expect(y + c.y * k).toBeCloseTo(-100, 6);
  });

  it('кольца целиком в области на любой ширине', () => {
    const narrow = { left: -150, right: 150, top: -300, bottom: 300 };
    const edge = ringBands(400)[0];
    for (const a of [area, narrow]) {
      const { k } = cameraFor({ x: 0, y: 0 }, a, 400);
      expect(edge * k * 2).toBeLessThanOrEqual(Math.min(a.right - a.left, a.bottom - a.top));
    }
  });

  it('приближает маленькую раскладку больше, чем большую, и не сверх предела', () => {
    const big = { left: -1500, right: 1500, top: -1500, bottom: 1500 };
    expect(cameraFor({ x: 0, y: 0 }, area, 300).k).toBeGreaterThan(cameraFor({ x: 0, y: 0 }, area, 600).k);
    expect(cameraFor({ x: 0, y: 0 }, big, 100).k).toBeLessThanOrEqual(2.5);
  });
});

describe('levelScene', () => {
  const skill = (id: string, percent: number, subtopics: [string, number][] = []): Skill => ({
    id,
    sphere: id,
    icon: null,
    percent,
    level: 'Уровень',
    subtopics: subtopics.map(([key, p]) => ({ id: key, label: key, icon: null, percent: p, level: 'Подуровень' })),
  });
  const tree = [sphere('a', [sub('x', 2), sub('y', 1)]), sphere('b', [sub('b', 3)])];
  const skills = { overall_percent: 40, skills: [skill('a', 30, [['x', 60], ['y', 0]]), skill('b', 50, [['b', 50]])] };
  const homes = radialLayout(tree).positions;
  const entry = (scene: NonNullable<ReturnType<typeof levelScene>>, id: string) => scene.entries.find((e) => e.id === id)!;

  it('уровни: центр me с общим процентом, сферы на своём луче и кольце', () => {
    const scene = levelScene(tree, skills, 'levels', homes)!;
    expect(scene.center).toBe('me');
    expect(scene.percent).toBe(40);
    expect(scene.entries.map((e) => e.id)).toEqual(['me', 'sp-a', 'sp-b']);
    const a = entry(scene, 'sp-a');
    expect(Math.hypot(a.x, a.y)).toBeCloseTo(ringRadius(30, scene.outer), 6);
    expect(angleOf(a)).toBeCloseTo(angleOf(homes.get('sp-a')!), 6);
    expect(a.sphere).toBe('a');
    expect(a.percent).toBe(30);
  });

  it('уровни считаются вокруг сохранённого места пользователя', () => {
    const moved = new Map(homes).set('me', { x: 100, y: 50 });
    const scene = levelScene(tree, skills, 'levels', moved)!;
    const a = entry(scene, 'sp-a');
    expect(entry(scene, 'me')).toMatchObject({ x: 100, y: 50 });
    expect(dist(a, { x: 100, y: 50 })).toBeCloseTo(ringRadius(30, scene.outer), 6);
  });

  it('сфера: центр на её доме, подтема с узлом и подтема с одним курсом переиспользуют узлы графа', () => {
    const scene = levelScene(tree, skills, { sphere: 'a' }, homes)!;
    const home = homes.get('sp-a')!;
    expect(scene.center).toBe('sp-a');
    expect(entry(scene, 'sp-a')).toMatchObject(home);
    expect(scene.entries.map((e) => e.id)).toEqual(['sp-a', 'st-x', 'c-y-0']);
    expect(entry(scene, 'c-y-0')).toMatchObject({ label: 'y', percent: 0, subtopic: 'y' });
    expect(dist(entry(scene, 'st-x'), home)).toBeCloseTo(ringRadius(60, scene.outer), 6);
  });

  it('несколько курсов прямо на сфере: один узел подтемы на первом курсе', () => {
    const scene = levelScene(tree, skills, { sphere: 'b' }, homes)!;
    expect(scene.entries.map((e) => e.id)).toEqual(['sp-b', 'c-b-0']);
  });

  it('сфера без данных в ответе считается нулевой, а не падает', () => {
    const scene = levelScene(tree, { overall_percent: 0, skills: [] }, { sphere: 'a' }, homes)!;
    expect(scene.percent).toBe(0);
    expect(entry(scene, 'st-x').percent).toBe(0);
    expect(levelScene(tree, { overall_percent: 0, skills: [] }, 'levels', homes)!.entries).toHaveLength(3);
  });

  it('сфера чужого курса, которого нет на графе, получает свои узлы', () => {
    const data = { overall_percent: 30, skills: [...skills.skills, skill('z', 80, [['q', 80]])] };
    const levels = levelScene(tree, data, 'levels', homes)!;
    expect(entry(levels, 'sp-z').percent).toBe(80);
    const scene = levelScene(tree, data, { sphere: 'z' }, homes)!;
    expect(entry(scene, 'sp-z')).toMatchObject({ x: entry(levels, 'sp-z').x, y: entry(levels, 'sp-z').y });
    expect(entry(scene, 'st-q').percent).toBe(80);
  });

  it('пустое дерево и неизвестная сфера', () => {
    const empty = new Map<string, Point>([['me', { x: 0, y: 0 }]]);
    expect(levelScene([], { overall_percent: 0, skills: [] }, 'levels', empty)!.entries.map((e) => e.id)).toEqual(['me']);
    expect(levelScene(tree, skills, { sphere: 'нет' }, homes)).toBeNull();
  });

  it('сфера с одной подтемой', () => {
    const one = [sphere('o', [sub('t', 1)])];
    const scene = levelScene(one, { overall_percent: 0, skills: [skill('o', 0, [['t', 0]])] }, { sphere: 'o' }, radialLayout(one).positions)!;
    expect(scene.entries).toHaveLength(2);
  });

  it('12 подтем на одном кольце: узлы не накладываются, кольца раздвигаются', () => {
    const many = [sphere('m', Array.from({ length: 12 }, (_, i) => sub(`t${i}`, 1)))];
    const data = { overall_percent: 100, skills: [skill('m', 100, many[0].subtopics.map((st): [string, number] => [st.key, 100]))] };
    const scene = levelScene(many, data, { sphere: 'm' }, radialLayout(many).positions)!;
    const points = new Map(scene.entries.map((e) => [e.id, { x: e.x, y: e.y }]));
    expect(minDistance(points)).toBeGreaterThanOrEqual(MIN_RING_CHORD - 0.01);
    expect(scene.outer).toBeGreaterThan(LEVEL_OUTER.sphere);
  });
});

describe('descendants', () => {
  const EDGES: [string, string][] = [
    ['me', 'sp-a'],
    ['me', 'sp-b'],
    ['sp-a', 'st-1'],
    ['sp-a', 'c-1'],
    ['st-1', 'c-2'],
    ['st-1', 'c-3'],
    ['sp-b', 'c-4'],
  ];

  it('возвращает всю ветвь до самых листьев', () => {
    expect(descendants('sp-a', EDGES).sort()).toEqual(['c-1', 'c-2', 'c-3', 'st-1']);
  });

  it('не включает сам узел, родителя и соседей', () => {
    const branch = descendants('st-1', EDGES);
    expect(branch.sort()).toEqual(['c-2', 'c-3']);
    ['st-1', 'sp-a', 'me', 'c-1', 'sp-b', 'c-4'].forEach((id) => expect(branch).not.toContain(id));
  });

  it('у листа и неизвестного узла ветви нет', () => {
    expect(descendants('c-4', EDGES)).toEqual([]);
    expect(descendants('ghost', EDGES)).toEqual([]);
  });

  it('устойчив к циклам и повторным рёбрам', () => {
    const cycle: [string, string][] = [
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'a'],
      ['b', 'c'],
      ['a', 'a'],
    ];
    expect(descendants('a', cycle).sort()).toEqual(['b', 'c']);
  });
});

describe('rememberPositions', () => {
  it('сохраняет всю ветвь одним обновлением и оставляет остальные позиции', () => {
    const after = rememberPositions({ me: { x: 1, y: 1 } }, { a: { x: 2, y: 2 }, b: { x: 3, y: 3 } });
    expect(after).toEqual({ me: { x: 1, y: 1 }, a: { x: 2, y: 2 }, b: { x: 3, y: 3 } });
  });

  it('pending и нечисловые точки не попадают, исчезнувшие узлы чистятся', () => {
    const after = rememberPositions({ gone: { x: 1, y: 1 } }, { pending: { x: 2, y: 2 }, a: { x: NaN, y: 0 }, b: { x: 3, y: 3 } }, new Set(['b']));
    expect(after).toEqual({ b: { x: 3, y: 3 } });
  });

  it('держит предел позиций: вытесняются самые старые', () => {
    const full = Object.fromEntries(Array.from({ length: POSITIONS_LIMIT }, (_, i) => [`c-${i}`, { x: i, y: i }]));
    const after = rememberPositions(full, { p: { x: 0, y: 0 }, q: { x: 1, y: 1 } });
    expect(Object.keys(after)).toHaveLength(POSITIONS_LIMIT);
    expect(after).toHaveProperty('q');
    expect(after).not.toHaveProperty('c-0');
    expect(after).not.toHaveProperty('c-1');
    expect(after).toHaveProperty('c-2');
  });

  it('ветвь больше предела остаётся целиком, старые вытесняются все', () => {
    const moved = Object.fromEntries(Array.from({ length: POSITIONS_LIMIT + 5 }, (_, i) => [`m-${i}`, { x: i, y: i }]));
    const after = rememberPositions({ old: { x: 0, y: 0 } }, moved);
    expect(after).toEqual(moved);
  });

  it('порядок: свежие в конце, узел ветви со старой позицией тоже переезжает в конец', () => {
    const after = rememberPositions({ a: { x: 0, y: 0 }, b: { x: 1, y: 1 } }, { a: { x: 5, y: 5 } });
    expect(Object.keys(after)).toEqual(['b', 'a']);
  });

  it('невалидная ветвь не меняет карту, но исчезнувшие всё равно чистятся', () => {
    const before = { keep: { x: 1, y: 1 }, gone: { x: 2, y: 2 } };
    expect(rememberPositions(before, { pending: { x: 3, y: 3 } }, new Set(['keep']))).toEqual({ keep: { x: 1, y: 1 } });
  });
});

describe('расчётная раскладка и твёрдые узлы', () => {
  it.each([1, 2, 5, 9, 14])('%i сфер: разведение не сдвигает дома', (n) => {
    const tree = ring(n, 3);
    const { positions } = radialLayout(tree);
    const sized = Array.from(positions, ([id, p]) => ({ id, ...p, size: id === 'me' ? 100 : NODE_LOOK.sphere.size }));
    const bodies = new Map<string, Body>(sized.map((s) => [s.id, { x: s.x, y: s.y, vx: 0, vy: 0 }]));
    separate(bodies, sized, new Set(), NODE_GAP, SEPARATE_ITERATIONS);
    sized.forEach((s) => expect(bodies.get(s.id)).toMatchObject({ x: s.x, y: s.y }));
  });
});

describe('кольца уровней и твёрдые узлы', () => {
  const skill = (id: string, percent: number, subtopics: number[] = []): Skill => ({
    id,
    sphere: id,
    icon: null,
    percent,
    level: 'Новичок',
    subtopics: subtopics.map((p, i) => ({ id: `${id}${i}`, label: `${id}${i}`, icon: null, percent: p, level: 'Новичок' })),
  });
  // Самый тяжёлый случай: на кольцах только узлы размером со сферу, центр не уступает, как в Graph.tsx
  const staysHome = (points: (Point & { id: string })[], center: string) => {
    const sized = points.map((p) => ({ ...p, size: p.id === 'me' ? 100 : NODE_LOOK.sphere.size }));
    const bodies = new Map<string, Body>(sized.map((s) => [s.id, { x: s.x, y: s.y, vx: 0, vy: 0 }]));
    separate(bodies, sized, new Set([center]), NODE_GAP, SEPARATE_ITERATIONS);
    sized.forEach((s) => expect(Math.hypot(bodies.get(s.id)!.x - s.x, bodies.get(s.id)!.y - s.y)).toBeLessThan(1e-6));
  };
  const PERCENTS = [
    [100, 60, 30, 0],
    [100, 60],
    [60, 30],
    [30, 0],
    [100, 100, 60, 60],
    [80, 55, 80, 55, 30],
  ];

  it('шаг колец сферы вмещает узел с зазором', () => {
    expect(LEVEL_OUTER.sphere / 4).toBeGreaterThanOrEqual(NODE_LOOK.sphere.size + NODE_GAP);
  });

  it('вид пользователя: соседи по кольцам на одном луче, дома на месте', () => {
    const percents = [100, 60, 30, 0];
    const tree = ring(percents.length);
    const homes = new Map<string, Point>([['me', { x: 0, y: 0 }]]);
    percents.forEach((_, i) => homes.set(`sp-s${i}`, { x: 100 * (i + 1), y: 0 }));
    const data = { overall_percent: 40, skills: percents.map((p, i) => skill(`s${i}`, p)) };
    const scene = levelScene(tree, data, 'levels', homes)!;
    expect(new Set(scene.entries.slice(1).map((e) => Math.round(Math.atan2(e.y, e.x) * 1e6)))).toEqual(new Set([0]));
    staysHome(scene.entries, scene.center);
  });

  it('вид сферы: соседи по кольцам на одном луче, дома на месте', () => {
    const items = [100, 60, 30, 0].map((percent, i) => ({ id: `c-${i}`, percent, angle: 1 }));
    const at = { x: 200, y: -100 };
    const points = ringPoints(items, at, 0, LEVEL_OUTER.sphere);
    staysHome([{ id: 'sp-a', ...at }, ...items.map((it) => ({ id: it.id, ...points.get(it.id)! }))], 'sp-a');
  });

  it.each(PERCENTS)('вид сферы с настоящей сценой, проценты %j', (...percents) => {
    for (let n = 2; n <= 12; n++) {
      const list = Array.from({ length: n }, (_, i) => percents[i % percents.length]);
      const tree = [sphere('a', list.map((_, i) => sub(`a${i}`, 1)))];
      const scene = levelScene(tree, { overall_percent: 40, skills: [skill('a', 50, list)] }, { sphere: 'a' }, radialLayout(tree).positions)!;
      staysHome(scene.entries, scene.center);
    }
  });
});

describe('homePoints: ветвь двигается вместе с родителем', () => {
  const auto = new Map<string, Point>([
    ['me', { x: 0, y: 0 }],
    ['sp-a', { x: 100, y: 0 }],
    ['st-x', { x: 200, y: 0 }],
    ['c-new', { x: 300, y: 0 }],
    ['c-direct', { x: 150, y: 50 }],
  ]);
  const parents = new Map([
    ['sp-a', 'me'],
    ['st-x', 'sp-a'],
    ['c-new', 'st-x'],
    ['c-direct', 'sp-a'],
  ]);

  it('новый узел в сдвинутой сфере встаёт со сдвигом сферы', () => {
    const homes = homePoints(auto, { 'sp-a': { x: 100, y: 500 } }, 'free', parents);
    expect(homes.get('c-direct')).toEqual({ x: 150, y: 550 });
  });

  it('глубокая цепочка st- -> c- сдвигается целиком', () => {
    const homes = homePoints(auto, { 'sp-a': { x: 110, y: 20 } }, 'free', parents);
    expect(homes.get('st-x')).toEqual({ x: 210, y: 20 });
    expect(homes.get('c-new')).toEqual({ x: 310, y: 20 });
  });

  it('сохранённая позиция ребёнка важнее сдвига родителя', () => {
    const homes = homePoints(auto, { 'sp-a': { x: 0, y: 0 }, 'st-x': { x: 5, y: 5 } }, 'free', parents);
    expect(homes.get('st-x')).toEqual({ x: 5, y: 5 });
    expect(homes.get('c-new')).toEqual({ x: 105, y: 5 });
  });

  it('сдвинутый me не двигает ветви', () => {
    const homes = homePoints(auto, { me: { x: -50, y: 30 } }, 'free', parents);
    expect(homes.get('sp-a')).toEqual({ x: 100, y: 0 });
    expect(homes.get('c-new')).toEqual({ x: 300, y: 0 });
  });

  it('фиксированный режим расчётные точки не меняет', () => {
    const homes = homePoints(auto, { 'sp-a': { x: 100, y: 500 } }, 'fixed', parents);
    expect(homes.get('c-direct')).toEqual({ x: 150, y: 50 });
  });

  it('цикл в родителях не зацикливает', () => {
    const loop = new Map([['sp-a', 'st-x'], ['st-x', 'sp-a']]);
    expect(() => homePoints(auto, {}, 'free', loop)).not.toThrow();
  });
});

describe('dragStarted', () => {
  it('пока долгое нажатие живо, дрожь пальца не тащит узел', () => {
    expect(dragStarted(3, true, 5)).toBe(false);
    expect(dragStarted(30, true, 5)).toBe(false);
  });
  it('без долгого нажатия порог обычный', () => {
    expect(dragStarted(3, false, 5)).toBe(false);
    expect(dragStarted(6, false, 5)).toBe(true);
  });
});

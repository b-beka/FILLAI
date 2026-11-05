import type { Point } from './physics';
import type { GraphMode, Positions } from './preferences';
import type { SphereGroup, SubtopicGroup } from './tree';

// Сферы стоят в вершинах невидимого правильного многоугольника, дети расходятся наружу корнями
const MIN_RING = 240;
const MIN_CHORD = 190; // расстояние между соседними сферами
const SECTOR_FILL = 0.85; // доля своего угла, которую занимает сфера: остаток — просвет между ветвями
const SECTOR_MAX = 2.4;
const CHILD_GAP = 170;
const GRAND_GAP = 150;
const MIN_ARC = 120; // дуга между соседями в веере: меньше — радиус веера растёт
const MIN_NODE_GAP = 110;
const PUSH = 20; // шаг, с которым узел отодвигается наружу, пока не найдёт свободное место

// Размер узла и предельная ширина подписи: page.tsx рисует по ним, раскладка считает по ним столкновения
export const NODE_LOOK = {
  sphere: { size: 80, label: 180 },
  subtopic: { size: 64, label: 180 },
  course: { size: 80, label: 260 },
  nestedCourse: { size: 64, label: 260 },
} as const;
type Look = { size: number; label: number };

// Подпись стоит под узлом, см. Graph.tsx
const LABEL_OFFSET = 10;
const LABEL_HEIGHT = 24;

type Box = { l: number; r: number; t: number; b: number };
type Placed = { at: Point; node: Box; label: Box };

const overlap = (a: Box, b: Box) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

function footprint(at: Point, { size, label }: Look): Placed {
  const half = size / 2;
  const top = at.y + half + LABEL_OFFSET;
  return {
    at,
    node: { l: at.x - half, r: at.x + half, t: at.y - half, b: at.y + half },
    label: { l: at.x - label / 2, r: at.x + label / 2, t: top, b: top + LABEL_HEIGHT },
  };
}

const conflict = (a: Placed, b: Placed) =>
  Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y) < MIN_NODE_GAP || overlap(a.label, b.label) || overlap(a.label, b.node) || overlap(b.label, a.node);

// Подтема получает свой узел, только если в ней несколько курсов; иначе она сливается с курсом
export function isNested(sphere: SphereGroup, subtopic: SubtopicGroup) {
  return subtopic.courses.length > 1 && subtopic.key !== sphere.key;
}

// Радиус правильного n-угольника со стороной chord
function polygonRadius(n: number, chord: number) {
  return n < 2 ? 0 : Math.ceil(chord / (2 * Math.sin(Math.PI / n)));
}

// Веер внутри угла width вокруг center: доля каждого узла пропорциональна его весу
function fan(center: number, width: number, weights: number[], base: number) {
  const unit = width / weights.reduce((sum, w) => sum + w, 0);
  let cursor = center - width / 2;
  const angles = weights.map((w) => {
    const angle = cursor + (w * unit) / 2;
    cursor += w * unit;
    return angle;
  });
  const gap = Math.min(...angles.slice(1).map((a, i) => a - angles[i]), Infinity);
  return { r: Math.max(base, MIN_ARC / gap), slots: angles.map((angle, i) => ({ angle, share: weights[i] * unit })) };
}

export function radialLayout(tree: SphereGroup[], extraSpheres: string[] = []) {
  const at = (angle: number, r: number): Point => ({ x: Math.cos(angle) * r, y: Math.sin(angle) * r });
  const positions = new Map<string, Point>([['me', { x: 0, y: 0 }]]);
  const placed: Placed[] = [footprint({ x: 0, y: 0 }, { size: 100, label: 260 })];

  const put = (id: string, p: Point, look: Look) => {
    positions.set(id, p);
    placed.push(footprint(p, look));
  };
  // Угол задан веером и не меняется. Подписи горизонтальны, столкнуться могут где угодно на кольце,
  // поэтому узел уходит по своему лучу наружу, пока вокруг него не станет свободно
  const settle = (id: string, angle: number, from: number, look: Look) => {
    let r = from;
    while (placed.some((other) => conflict(other, footprint(at(angle, r), look)))) r += PUSH;
    put(id, at(angle, r), look);
    return r;
  };

  const n = tree.length + extraSpheres.length;
  const slice = (2 * Math.PI) / n;
  const sector = Math.min(slice * SECTOR_FILL, SECTOR_MAX);
  const ring = Math.max(MIN_RING, polygonRadius(n, MIN_CHORD));
  const angleOf = (i: number) => -Math.PI / 2 + i * slice;

  // Сначала многоугольник целиком, затем дети, затем внуки: внешние уровни уступают внутренним
  tree.forEach((sp, i) => put(`sp-${sp.key}`, at(angleOf(i), ring), NODE_LOOK.sphere));
  extraSpheres.forEach((id, i) => put(id, at(angleOf(tree.length + i), ring), NODE_LOOK.sphere));

  const nested: { st: SubtopicGroup; angle: number; share: number; r: number }[] = [];
  tree.forEach((sp, si) => {
    const kids = sp.subtopics.flatMap<{ id: string; weight: number; st: SubtopicGroup | null }>((st) =>
      isNested(sp, st)
        ? [{ id: `st-${st.key}`, weight: st.courses.length, st }]
        : st.courses.map((c) => ({ id: `c-${c.id}`, weight: 1, st: null })),
    );
    if (!kids.length) return;
    const { r, slots } = fan(angleOf(si), sector, kids.map((k) => k.weight), ring + CHILD_GAP);
    kids.forEach(({ id, st }, i) => {
      const { angle, share } = slots[i];
      const settled = settle(id, angle, r, st ? NODE_LOOK.subtopic : NODE_LOOK.course);
      if (st) nested.push({ st, angle, share, r: settled });
    });
  });

  for (const { st, angle, share, r: parent } of nested) {
    const { r, slots } = fan(angle, share, st.courses.map(() => 1), parent + GRAND_GAP);
    st.courses.forEach((c, i) => settle(`c-${c.id}`, slots[i].angle, r, NODE_LOOK.nestedCourse));
  }

  const radius = Math.max(...Array.from(positions.values()).map((p) => Math.hypot(p.x, p.y)));
  return { positions, radius };
}

const isPoint = (p: Point | undefined): p is Point => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

// Домашние точки графа. Свободный режим: сохранённая позиция важнее расчётной.
// Фиксированный: только расчётные, ручная расстановка лежит нетронутой и вернётся при выключении.
// Берём только узлы из раскладки, поэтому позиции удалённых курсов просто не действуют
export function homePoints(auto: Map<string, Point>, positions: Positions, mode: GraphMode) {
  const homes = new Map(auto);
  if (mode !== 'free') return homes;
  auto.forEach((_, id) => {
    const saved = positions[id];
    if (isPoint(saved)) homes.set(id, { x: saved.x, y: saved.y });
  });
  return homes;
}

// Столько же принимает бэкенд (schemas.py), больше запрос отклоняется целиком
export const POSITIONS_LIMIT = 200;

// Новая карта позиций после отпускания узла. Порядок ключей — от старых к свежим, поэтому
// перемещённый узел встаёт в конец, а на пределе вытесняется тот, кого не трогали дольше всех.
// pending — временный узел генерации, у него нет постоянного места.
// live — узлы графа: позиции исчезнувших убираются. Передавать только когда список курсов загружен,
// иначе медленная загрузка сотрёт расстановку
export function rememberPosition(positions: Positions, id: string, p: Point, live?: ReadonlySet<string>): Positions {
  if (id === 'pending' || !isPoint(p)) return positions;
  const kept = Object.entries(positions).filter(([key]) => key !== id && (!live || live.has(key)));
  return Object.fromEntries([...kept.slice(Math.max(0, kept.length - POSITIONS_LIMIT + 1)), [id, { x: p.x, y: p.y }]]);
}

// Брошенный узел остался на месте: вид замирает, иначе весь граф уехал бы из-под руки.
// Вписывание вернётся только по кнопке «Вернуть вид»
export const shouldKeepFit = (fitted: boolean, nodeStays: boolean) => fitted && !nodeStays;

// Связь-корень: выходит из родителя вдоль его окружности и уходит наружу к ребёнку.
// Контрольная точка — на радиусе родителя под углом ребёнка. Ребёнок ближе к центру,
// чем родитель (перетащили или граф не радиальный), — связь прямая, без петли
export function edgePath(parent: Point, child: Point) {
  const pr = Math.hypot(parent.x, parent.y);
  const cr = Math.hypot(child.x, child.y);
  const k = cr > pr ? pr / cr : 1;
  return `M${parent.x} ${parent.y}Q${child.x * k} ${child.y * k} ${child.x} ${child.y}`;
}

// Вписывание графа в свободную область (над строкой поиска и в пределах видимой части экрана).
// Все числа в px макета относительно центра пользователя. Поля — запас под размер узла и подпись
export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
const FIT_MARGIN = { x: 70, top: 50, bottom: 80 };
const FIT_MIN_K = 0.2;

export function fitView(points: Point[], area: Area, margin = FIT_MARGIN, minK = FIT_MIN_K) {
  if (!points.length) return { k: 1, x: 0, y: 0 };
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const l = Math.min(...xs) - margin.x;
  const r = Math.max(...xs) + margin.x;
  const t = Math.min(...ys) - margin.top;
  const b = Math.max(...ys) + margin.bottom;
  const k = Math.max(minK, Math.min(1, (area.right - area.left) / (r - l), (area.bottom - area.top) / (b - t)));
  // Рамка графа по центру свободной области
  return {
    k,
    x: (area.left + area.right) / 2 - ((l + r) / 2) * k,
    y: (area.top + area.bottom) / 2 - ((t + b) / 2) * k,
  };
}

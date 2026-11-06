import type { Skill, Skills } from './api';
import { NODE_GAP, type Point } from './physics';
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
export function homePoints(auto: Map<string, Point>, positions: Positions, mode: GraphMode, parents: ReadonlyMap<string, string> = new Map()) {
  const homes = new Map(auto);
  if (mode !== 'free') return homes;
  const done = new Map<string, Point>();
  // Узел без своей позиции едет вместе с родителем: расчётная точка плюс сдвиг родителя от его расчётной.
  // me ветвь не двигает: сдвиг считается только от сфер и ниже. Родители обходятся сверху вниз, цикл обрывается
  const resolve = (id: string, seen: Set<string>): Point => {
    const cached = done.get(id);
    if (cached) return cached;
    const base = auto.get(id)!;
    const saved = positions[id];
    let result = base;
    if (isPoint(saved)) {
      result = { x: saved.x, y: saved.y };
    } else {
      const parent = parents.get(id);
      if (parent && parent !== 'me' && auto.has(parent) && !seen.has(parent)) {
        const moved = resolve(parent, new Set(seen).add(id));
        const was = auto.get(parent)!;
        result = { x: base.x + moved.x - was.x, y: base.y + moved.y - was.y };
      }
    }
    done.set(id, result);
    return result;
  };
  auto.forEach((_, id) => homes.set(id, resolve(id, new Set([id]))));
  return homes;
}

// Тащат узел или нет. Пока долгое нажатие живо (палец в пределах допуска), дрожь не считается перетаскиванием:
// допуск долгого нажатия в px экрана больше порога в единицах сцены, иначе на телефоне меню не успевало открыться
export const dragStarted = (stageDistance: number, longPressAlive: boolean, threshold: number) => !longPressAlive && stageDistance > threshold;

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

// То же для нескольких узлов разом: ветвь сохраняется одним обновлением и целиком, вытесняются только старые
export function rememberPositions(positions: Positions, moved: Positions, live?: ReadonlySet<string>): Positions {
  const fresh = Object.entries(moved).filter(([id, p]) => id !== 'pending' && isPoint(p));
  const ids = new Set(fresh.map(([id]) => id));
  const kept = Object.entries(positions).filter(([key]) => !ids.has(key) && (!live || live.has(key)));
  const room = Math.max(0, POSITIONS_LIMIT - fresh.length);
  return Object.fromEntries([...kept.slice(Math.max(0, kept.length - room)), ...fresh.map(([id, p]): [string, Point] => [id, { x: p.x, y: p.y }])]);
}

// Вся ветвь узла по направленным рёбрам от центра, без него самого. Уже посещённые не обходятся: циклы безопасны
export function descendants(id: string, edges: readonly (readonly [string, string])[]) {
  const seen = new Set([id]);
  const queue = [id];
  for (let i = 0; i < queue.length; i++) {
    for (const [from, to] of edges) {
      if (from !== queue[i] || seen.has(to)) continue;
      seen.add(to);
      queue.push(to);
    }
  }
  return queue.slice(1);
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
export type View = { k: number; x: number; y: number };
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

// Кольца уровней. Одно правило на двух масштабах: вокруг пользователя сферы, вокруг сферы подтемы.
// outer — радиус дальнего кольца, кольца на равном шаге; 0–24 дальнее, 75–100 ближнее
const RINGS = 4;
// Шаг не меньше центрального узла с подписью и вмещает узел с зазором: соседние кольца на одном луче не налагаются,
// и separate не сдвигает узлы с их колец. У пользователя шаг 120: центр 100 и сфера 80 требуют 118
export const LEVEL_OUTER = { user: 480, sphere: RINGS * (NODE_LOOK.sphere.size + NODE_GAP) } as const;
export const LEVEL_LABEL = 190; // предел ширины подписи на кольце: длинное имя сферы с процентом
export const MIN_RING_CHORD = LEVEL_LABEL; // соседи на кольце стоят не ближе ширины подписи
const CAMERA_MAX_K = 2.5;
const CAMERA_MARGIN = 20;
const TAU = 2 * Math.PI;

// Номер кольца от дальнего: 0..3
const ringIndex = (percent: number) => Math.max(0, Math.min(RINGS - 1, Math.floor(percent / 25)));
const ringStep = (outer: number) => outer / RINGS;

export const ringRadius = (percent: number, outer: number) => ringStep(outer) * (RINGS - ringIndex(percent));

// Радиусы цветных дисков от дальнего: край идёт между окружностями, узел стоит посередине своей полосы
export const ringBands = (outer: number) => Array.from({ length: RINGS }, (_, i) => ringStep(outer) * (RINGS - i + 0.5));

// Наименьший радиус дальнего кольца, при котором на самом тесном кольце соседи не наложатся
export function ringOuter(percents: number[], min: number) {
  const counts = new Array<number>(RINGS).fill(0);
  percents.forEach((p) => counts[ringIndex(p)]++);
  const needed = counts.map((n, i) => (n < 2 ? 0 : (MIN_RING_CHORD / (2 * Math.sin(Math.PI / n))) * (RINGS / (RINGS - i))));
  return Math.max(min, ...needed);
}

// Раздвигает углы по кругу не меньше чем на gap, сдвигая только тех, кому тесно. Порядок по кругу сохраняется
function spreadAngles(angles: number[], gap: number) {
  const n = angles.length;
  if (n < 2) return angles;
  const order = angles.map((_, i) => i).sort((a, b) => angles[a] - angles[b] || a - b);
  const a = order.map((i) => angles[i]);
  const even = () => {
    const shift = a.reduce((sum, angle, i) => sum + angle - (i * TAU) / n, 0) / n;
    return a.map((_, i) => shift + (i * TAU) / n);
  };
  const gapAt = (i: number) => (i === n - 1 ? a[0] + TAU - a[i] : a[i + 1] - a[i]);
  let settled: number[] | null = gap * n >= TAU ? even() : null;
  for (let sweep = 0; sweep < 500 && !settled; sweep++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      const short = gap - gapAt(i);
      if (short <= 1e-6) continue;
      a[i] -= short / 2;
      a[(i + 1) % n] += short / 2;
      moved = true;
    }
    if (!moved) settled = a;
  }
  // Не сошлось за отведённые проходы: кольцо почти полное, ровный круг надёжнее
  const result = settled ?? even();
  const out = new Array<number>(n);
  order.forEach((index, i) => (out[index] = result[i]));
  return out;
}

export interface RingItem {
  id: string;
  percent: number;
  angle?: number; // луч элемента; без него элемент встаёт равномерно от base
}

// Точки на кольцах: каждый на кольце своего процента и по возможности на своём луче
export function ringPoints(items: RingItem[], center: Point, base: number, outer: number) {
  const points = new Map<string, Point>();
  const wanted = items.map((item, i) => item.angle ?? base + (i * TAU) / items.length);
  for (let ring = 0; ring < RINGS; ring++) {
    const onRing = items.flatMap((item, i) => (ringIndex(item.percent) === ring ? [i] : []));
    if (!onRing.length) continue;
    const r = ringRadius(items[onRing[0]].percent, outer);
    const angles = spreadAngles(onRing.map((i) => wanted[i]), 2 * Math.asin(Math.min(1, MIN_RING_CHORD / (2 * r))));
    onRing.forEach((i, j) => points.set(items[i].id, { x: center.x + Math.cos(angles[j]) * r, y: center.y + Math.sin(angles[j]) * r }));
  }
  return points;
}

// Камера уровней: центр посреди области, кольца целиком в ней. Может приблизить сильнее, чем вписывание графа
export function cameraFor(center: Point, area: Area, outer: number = LEVEL_OUTER.sphere): View {
  const extent = ringBands(outer)[0] + CAMERA_MARGIN;
  const k = Math.min(CAMERA_MAX_K, (area.right - area.left) / (2 * extent), (area.bottom - area.top) / (2 * extent));
  return { k, x: (area.left + area.right) / 2 - center.x * k, y: (area.top + area.bottom) / 2 - center.y * k };
}

export type LevelView = 'levels' | { sphere: string };

export interface LevelEntry extends Point {
  id: string;
  label: string;
  icon: string;
  percent: number;
  level: string | null; // null: сервер об этом узле не знает или у центра нет своего названия
  sphere?: string; // ключ сферы на кольце
  subtopic?: string; // ключ подтемы на кольце
}

export interface LevelScene {
  center: string; // id узла в центре, он же первый в entries
  outer: number;
  percent: number;
  level: string | null;
  label: string | null; // название сферы в центре; у пользователя null, имя знает page.tsx
  entries: LevelEntry[];
}

const rayFrom = (center: Point, p: Point | undefined) =>
  p && (p.x !== center.x || p.y !== center.y) ? Math.atan2(p.y - center.y, p.x - center.x) : undefined;

// Что показать на кольцах. Узлы те же, что в графе: подтема с узлом — это st-, подтема без узла — её первый курс,
// поэтому переход только меняет дома, и всё плывёт. homes — обычные дома графа, позиции здесь только читаются.
// Сфера или подтема курса, которого нет на графе (запись на чужой курс), получает узел с id того же вида
export function levelScene(tree: SphereGroup[], skills: Skills, view: LevelView, homes: Map<string, Point>): LevelScene | null {
  const me = homes.get('me') ?? { x: 0, y: 0 };
  const known = new Map<string, Skill>(skills.skills.map((s) => [s.id, s]));
  const onGraph = new Set(tree.map((sp) => sp.key));
  const spheres = [
    ...tree.map((sp) => ({ key: sp.key, label: sp.label, icon: sp.icon })),
    ...skills.skills.filter((s) => !onGraph.has(s.id)).map((s) => ({ key: s.id, label: s.sphere, icon: s.icon ?? 'book' })),
  ];
  const sphereItems = spheres.map((sp) => ({ id: `sp-${sp.key}`, percent: known.get(sp.key)?.percent ?? 0, angle: rayFrom(me, homes.get(`sp-${sp.key}`)) }));
  const userOuter = ringOuter(sphereItems.map((it) => it.percent), LEVEL_OUTER.user);
  const userPoints = ringPoints(sphereItems, me, -Math.PI / 2, userOuter);

  if (view === 'levels') {
    const entries = spheres.map((sp, i): LevelEntry => ({
      id: sphereItems[i].id,
      ...userPoints.get(sphereItems[i].id)!,
      label: sp.label,
      icon: sp.icon,
      percent: sphereItems[i].percent,
      level: known.get(sp.key)?.level ?? null,
      sphere: sp.key,
    }));
    const percent = skills.overall_percent;
    return { center: 'me', outer: userOuter, percent, level: null, label: null, entries: [{ id: 'me', ...me, label: '', icon: '', percent, level: null }, ...entries] };
  }

  const sphere = spheres.find((sp) => sp.key === view.sphere);
  if (!sphere) return null;
  const id = `sp-${sphere.key}`;
  const at = homes.get(id) ?? userPoints.get(id)!;
  const skill = known.get(sphere.key);
  const group = tree.find((sp) => sp.key === sphere.key);
  const subs = group?.subtopics ?? [];
  const listed = new Set(subs.map((st) => st.key));
  const data = new Map((skill?.subtopics ?? []).map((st) => [st.id, st]));
  const items = [
    ...subs.map((st) => ({ id: group && isNested(group, st) ? `st-${st.key}` : `c-${st.courses[0].id}`, key: st.key, label: st.label, icon: st.icon })),
    ...(skill?.subtopics ?? []).filter((st) => !listed.has(st.id)).map((st) => ({ id: `st-${st.id}`, key: st.id, label: st.label, icon: st.icon ?? 'book' })),
  ];
  const percents = items.map((st) => data.get(st.key)?.percent ?? 0);
  const outer = ringOuter(percents, LEVEL_OUTER.sphere);
  // Подтемы расходятся равномерно: в графе они сбиты в веер и по своим лучам легли бы в одну сторону.
  // Отсчёт от луча сферы, чтобы первая подтема ушла наружу
  const points = ringPoints(items.map((st, i) => ({ id: st.id, percent: percents[i] })), at, rayFrom(me, at) ?? -Math.PI / 2, outer);
  const entries = items.map((st, i): LevelEntry => ({
    id: st.id,
    ...points.get(st.id)!,
    label: st.label,
    icon: st.icon,
    percent: percents[i],
    level: data.get(st.key)?.level ?? null,
    subtopic: st.key,
  }));
  const percent = skill?.percent ?? 0;
  const level = skill?.level ?? null;
  return { center: id, outer, percent, level, label: sphere.label, entries: [{ id, ...at, label: sphere.label, icon: sphere.icon, percent, level }, ...entries] };
}

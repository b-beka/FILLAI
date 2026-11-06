export type Point = { x: number; y: number };
export type Body = Point & { vx: number; vy: number };

// Каждый узел тянется к своей домашней точке (её считает radialLayout), поэтому граф всегда
// открыт и не кучкуется. Пружина к дому не зависит от alpha: отпущенный узел вернётся и в остывшей симуляции
const HOME = 0.06;
const DAMPING = 0.78;
// Отталкивание только вблизи: дальше REPEL_RANGE узлы друг друга не чувствуют, а в домашних точках
// соседи стоят дальше, поэтому раскладка не расползается
const REPEL_RANGE = 100;
const REPEL = 6;
// Слабая пружина связи: родитель слегка тянет детей, длина покоя — как между домашними точками
const EDGE = 0.03;

// Твёрдые узлы: зазор между краями и число проходов за кадр. Проходы кончаются раньше, когда наложений нет,
// поэтому в покое разведение почти ничего не стоит
export const NODE_GAP = 28;
export const SEPARATE_ITERATIONS = 40;
// Меньше этого наложения нет: иначе ошибка округления будила бы проход на каждом кадре
const SLOP = 1e-3;
const CLAMP_TRIES = 8; // ветвь, зажатая вокруг me, останавливается раньше, чем начнёт дёргаться
const GOLDEN_ANGLE = 2.399963;

type Sized = { id: string; size: number };

const touching = (a: { size: number }, b: { size: number }, gap: number) => (a.size + b.size) / 2 + gap;

export function stepPhysics(
  bodies: Map<string, Body>,
  nodes: readonly (Point & { id: string })[],
  edges: readonly (readonly [string, string])[],
  alpha: number,
  pinned: string | ReadonlySet<string> | null,
) {
  const homes = new Map(nodes.map((n) => [n.id, n]));
  const held = (id: string) => (typeof pinned === 'string' ? id === pinned : !!pinned?.has(id));

  for (let i = 0; i < nodes.length; i++) {
    const bi = bodies.get(nodes[i].id);
    if (!bi) continue;
    for (let j = i + 1; j < nodes.length; j++) {
      const bj = bodies.get(nodes[j].id);
      if (!bj) continue;
      let dx = bj.x - bi.x;
      let dy = bj.y - bi.y;
      // Узлы в одной точке: толкаем в случайную сторону, иначе сила без направления
      if (dx * dx + dy * dy < 1) {
        const angle = Math.random() * 2 * Math.PI;
        dx = Math.cos(angle);
        dy = Math.sin(angle);
      }
      const d = Math.hypot(dx, dy);
      if (d >= REPEL_RANGE) continue;
      const f = (REPEL * (1 - d / REPEL_RANGE) * alpha) / d;
      bi.vx -= dx * f;
      bi.vy -= dy * f;
      bj.vx += dx * f;
      bj.vy += dy * f;
    }
  }

  for (const [ia, ib] of edges) {
    const ha = homes.get(ia);
    const hb = homes.get(ib);
    const ba = bodies.get(ia);
    const bb = bodies.get(ib);
    if (!ha || !hb || !ba || !bb) continue;
    const dx = bb.x - ba.x;
    const dy = bb.y - ba.y;
    const d = Math.hypot(dx, dy) || 1;
    const f = ((d - Math.hypot(hb.x - ha.x, hb.y - ha.y)) * EDGE * alpha) / d;
    ba.vx += dx * f;
    ba.vy += dy * f;
    bb.vx -= dx * f;
    bb.vy -= dy * f;
  }

  for (const n of nodes) {
    const b = bodies.get(n.id);
    if (!b) continue;
    if (held(n.id)) {
      b.vx = b.vy = 0;
      continue;
    }
    b.vx = (b.vx + (n.x - b.x) * HOME) * DAMPING;
    b.vy = (b.vy + (n.y - b.y) * HOME) * DAMPING;
    b.x += b.vx;
    b.y += b.vy;
  }
}

// Разовый толчок от точки: скорость спадает к краю range. stepPhysics погасит её сам,
// домашняя пружина вернёт узлы на место
export function kickAway(bodies: Map<string, Body>, at: Point, range: number, strength: number, skipId?: string) {
  bodies.forEach((b, id) => {
    if (id === skipId) return;
    const dx = b.x - at.x;
    const dy = b.y - at.y;
    const d = Math.hypot(dx, dy);
    if (d === 0 || d >= range) return;
    const f = (strength * (1 - d / range)) / d;
    b.vx += dx * f;
    b.vy += dy * f;
  });
}

// Позиционный проход поверх пружин: разводит пары до касания с зазором. Вызывается после шага физики, поэтому
// на экран наложение не попадает. Сдвигает тела, а домашние точки не трогает. me и закреплённые стоят, сдвигается
// второй из пары. Без случайности: при reduced motion дома разводятся заново на каждом кадре
export function separate(bodies: Map<string, Body>, nodes: readonly Sized[], pinnedIds: ReadonlySet<string>, gap: number, iterations: number) {
  const solid = nodes.flatMap((n) => {
    const body = bodies.get(n.id);
    return body ? [{ body, size: n.size, me: n.id === 'me', fixed: n.id === 'me' || pinnedIds.has(n.id), x: body.x, y: body.y }] : [];
  });
  // Неподвижные в конце, me последним: свободный узел последней проверяет пару с ними. Зажатый между рукой и me
  // уступает зазор руке, а не me
  const rank = (s: (typeof solid)[number]) => (s.me ? 2 : s.fixed ? 1 : 0);
  solid.sort((a, b) => rank(a) - rank(b));

  for (let pass = 0; pass < iterations; pass++) {
    let moved = false;
    for (let i = 0; i < solid.length; i++) {
      const a = solid[i];
      for (let j = i + 1; j < solid.length; j++) {
        const b = solid[j];
        if (a.fixed && b.fixed) continue;
        const need = touching(a, b, gap);
        let dx = b.body.x - a.body.x;
        let dy = b.body.y - a.body.y;
        const square = dx * dx + dy * dy;
        if (square >= (need - SLOP) * (need - SLOP)) continue;
        const d = Math.sqrt(square);
        // В одной точке направления нет: берём своё у каждой пары, и узлы расходятся веером
        const angle = (i + 1) * (j + 1) * GOLDEN_ANGLE;
        dx = d < SLOP ? Math.cos(angle) : dx / d;
        dy = d < SLOP ? Math.sin(angle) : dy / d;
        const push = need - d;
        const shareA = a.fixed ? 0 : b.fixed ? 1 : 0.5;
        const shareB = 1 - shareA;
        a.body.x -= dx * push * shareA;
        a.body.y -= dy * push * shareA;
        b.body.x += dx * push * shareB;
        b.body.y += dy * push * shareB;
        moved = true;
      }
    }
    if (!moved) break;
  }

  // Разведение гасит скорость, с которой узел лез в препятствие: иначе пружина к дому копила бы её и узел дрожал.
  // Считаем по итоговому сдвигу, а не по парам, поэтому в тесной куче скорость не передаётся от соседа к соседу.
  // Вбок узел скользит свободно, а разведение скорости не добавляет: никого не отбрасывает
  for (const { body, x, y } of solid) {
    const px = body.x - x;
    const py = body.y - y;
    const push = Math.hypot(px, py);
    if (!push) continue;
    const against = -(body.vx * px + body.vy * py) / push;
    if (against <= 0) continue;
    const cancel = Math.min(against, push) / push;
    body.vx += px * cancel;
    body.vy += py * cancel;
  }
}

// Сдвигает перетаскиваемые узлы как одно целое на delta. Они закреплены, и separate не развёл бы их с me,
// поэтому смещение поправляется здесь: ветвь упирается в me и скользит вдоль него. Если выхода нет, ветвь стоит
export function moveHeld(bodies: Map<string, Body>, nodes: readonly Sized[], ids: readonly string[], delta: Point, gap: number) {
  const sizes = new Map(nodes.map((n) => [n.id, n.size]));
  const held = ids.flatMap((id) => {
    const body = bodies.get(id);
    const size = sizes.get(id);
    return body && size !== undefined ? [{ body, size }] : [];
  });
  const meSize = sizes.get('me');
  const me = ids.includes('me') ? undefined : bodies.get('me');
  let { x: dx, y: dy } = delta;

  if (me && meSize !== undefined) {
    let clear = false;
    for (let attempt = 0; attempt < CLAMP_TRIES && !clear; attempt++) {
      clear = true;
      for (const { body, size } of held) {
        const need = touching({ size }, { size: meSize }, gap);
        const ox = body.x + dx - me.x;
        const oy = body.y + dy - me.y;
        const d = Math.hypot(ox, oy);
        if (d >= need - SLOP) continue;
        clear = false;
        // Цель точно в центре me: выходим в ту сторону, откуда узел пришёл
        const back = d < SLOP ? Math.hypot(body.x - me.x, body.y - me.y) || 1 : d;
        dx += ((d < SLOP ? body.x - me.x : ox) / back) * (need - d);
        dy += ((d < SLOP ? body.y - me.y : oy) / back) * (need - d);
      }
    }
    if (!clear) dx = dy = 0;
  }

  for (const { body } of held) {
    body.x += dx;
    body.y += dy;
    body.vx = body.vy = 0;
  }
}

// Кого сохранить вместе с брошенной ветвью: узлы, чей дом теперь занят, и цепочку за ними. Им некуда вернуться,
// и пружина вечно прижимала бы их к препятствию. Остальные спокойно вернутся домой. me никто не вытесняет
export function pushedBy(bodies: Map<string, Body>, nodes: readonly (Point & Sized)[], held: ReadonlySet<string>, gap: number) {
  const occupied = nodes.flatMap((n) => {
    const body = bodies.get(n.id);
    return body && held.has(n.id) ? [{ x: body.x, y: body.y, size: n.size }] : [];
  });
  const free = nodes.filter((n) => n.id !== 'me' && !held.has(n.id) && bodies.has(n.id));
  const pushed: string[] = [];
  for (let grew = true; grew; ) {
    grew = false;
    for (const n of free) {
      if (pushed.includes(n.id)) continue;
      if (!occupied.some((o) => Math.hypot(n.x - o.x, n.y - o.y) < touching(n, o, gap) - SLOP)) continue;
      const body = bodies.get(n.id)!;
      pushed.push(n.id);
      occupied.push({ x: body.x, y: body.y, size: n.size });
      grew = true;
    }
  }
  return pushed;
}

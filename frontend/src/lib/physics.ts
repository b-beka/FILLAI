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

export function stepPhysics(
  bodies: Map<string, Body>,
  nodes: readonly (Point & { id: string })[],
  edges: readonly (readonly [string, string])[],
  alpha: number,
  pinnedId: string | null,
) {
  const homes = new Map(nodes.map((n) => [n.id, n]));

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
    if (n.id === pinnedId) {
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

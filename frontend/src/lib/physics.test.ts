import { describe, expect, it } from 'vitest';
import { kickAway, stepPhysics, type Body } from './physics';

type Home = { id: string; x: number; y: number };

const bodiesAt = (nodes: Home[]) => new Map<string, Body>(nodes.map((n) => [n.id, { x: n.x, y: n.y, vx: 0, vy: 0 }]));
const run = (bodies: Map<string, Body>, nodes: Home[], edges: [string, string][], steps: number, pinnedId: string | null = null, alpha = 1) => {
  for (let i = 0; i < steps; i++) stepPhysics(bodies, nodes, edges, alpha, pinnedId);
};
const offHome = (bodies: Map<string, Body>, n: Home) => Math.hypot(bodies.get(n.id)!.x - n.x, bodies.get(n.id)!.y - n.y);

const NODES: Home[] = [
  { id: 'me', x: 0, y: 0 },
  { id: 'a', x: 0, y: -240 },
  { id: 'b', x: 240, y: 0 },
  { id: 'c', x: 0, y: -410 },
  { id: 'd', x: 120, y: -380 },
];
const EDGES: [string, string][] = [
  ['me', 'a'],
  ['me', 'b'],
  ['a', 'c'],
  ['a', 'd'],
];

describe('stepPhysics', () => {
  it('через 400 шагов узлы в пределах 5 от дома, даже из другой точки', () => {
    const bodies = bodiesAt(NODES.map((n) => ({ ...n, x: n.x * 0.3 + 40, y: n.y * 0.3 - 25 })));
    run(bodies, NODES, EDGES, 400);
    NODES.forEach((n) => expect(offHome(bodies, n)).toBeLessThan(5));
  });

  it('узел дома так и стоит: раскладка не расползается', () => {
    const bodies = bodiesAt(NODES);
    run(bodies, NODES, EDGES, 400);
    NODES.forEach((n) => expect(offHome(bodies, n)).toBeLessThan(0.01));
  });

  it('узел из pinnedId не двигается', () => {
    const bodies = bodiesAt(NODES);
    bodies.get('a')!.x = 300;
    bodies.get('a')!.y = 300;
    run(bodies, NODES, EDGES, 200, 'a');
    expect(bodies.get('a')).toMatchObject({ x: 300, y: 300 });
  });

  it('отпущенный узел возвращается домой, даже когда alpha уже мала', () => {
    const bodies = bodiesAt(NODES);
    bodies.get('c')!.x += 200;
    run(bodies, NODES, EDGES, 120, null, 0.01);
    expect(offHome(bodies, NODES[3])).toBeLessThan(5);
  });

  it('новая домашняя точка: узел плывёт, а не прыгает', () => {
    const bodies = bodiesAt(NODES);
    const moved = NODES.map((n) => (n.id === 'b' ? { ...n, x: 400 } : n));
    stepPhysics(bodies, moved, EDGES, 0.6, null);
    expect(bodies.get('b')!.x).toBeLessThan(260);
    run(bodies, moved, EDGES, 200);
    expect(offHome(bodies, moved[2])).toBeLessThan(5);
  });

  it('перетаскивание родителя слегка тянет детей, но не отрывает их от дома', () => {
    const bodies = bodiesAt(NODES);
    bodies.get('a')!.x = 150;
    run(bodies, NODES, EDGES, 300, 'a', 0.3);
    const pulled = offHome(bodies, NODES[3]);
    expect(pulled).toBeGreaterThan(2);
    expect(pulled).toBeLessThan(60);
  });

  it('два узла с одним домом расходятся и не дают NaN', () => {
    const same: Home[] = [
      { id: 'x', x: 50, y: 50 },
      { id: 'y', x: 50, y: 50 },
    ];
    const bodies = bodiesAt(same);
    run(bodies, same, [], 200);
    const x = bodies.get('x')!;
    const y = bodies.get('y')!;
    [x.x, x.y, y.x, y.y].forEach((v) => expect(Number.isFinite(v)).toBe(true));
    expect(Math.hypot(x.x - y.x, x.y - y.y)).toBeGreaterThan(20);
  });

  it('отталкивание короткое: далёкие узлы не чувствуют друг друга', () => {
    const far: Home[] = [
      { id: 'x', x: 0, y: 0 },
      { id: 'y', x: 110, y: 0 },
    ];
    const bodies = bodiesAt(far);
    run(bodies, far, [], 50);
    expect(bodies.get('x')!.x).toBe(0);
    expect(bodies.get('y')!.x).toBe(110);
  });

  it('связь с неизвестным узлом и узел без тела не ломают шаг', () => {
    const bodies = bodiesAt(NODES.slice(1));
    expect(() => stepPhysics(bodies, NODES, [['ghost', 'a'], ...EDGES], 1, null)).not.toThrow();
  });
});

describe('kickAway', () => {
  it('толкает соседей от точки, ближних сильнее, дальних не трогает', () => {
    const bodies = new Map<string, Body>([
      ['near', { x: 100, y: 0, vx: 0, vy: 0 }],
      ['mid', { x: 0, y: -200, vx: 0, vy: 0 }],
      ['far', { x: 900, y: 0, vx: 0, vy: 0 }],
    ]);
    kickAway(bodies, { x: 0, y: 0 }, 300, 5);
    const near = bodies.get('near')!;
    const mid = bodies.get('mid')!;
    expect(near.vx).toBeGreaterThan(0);
    expect(near.vy).toBeCloseTo(0);
    expect(mid.vy).toBeLessThan(0);
    expect(near.vx).toBeGreaterThan(-mid.vy);
    expect(near.vx).toBeLessThanOrEqual(5);
    expect(bodies.get('far')).toEqual({ x: 900, y: 0, vx: 0, vy: 0 });
  });

  it('не трогает исключённый узел и тело в самой точке', () => {
    const bodies = new Map<string, Body>([
      ['self', { x: 0, y: 0, vx: 0, vy: 0 }],
      ['same', { x: 0, y: 0, vx: 0, vy: 0 }],
    ]);
    kickAway(bodies, { x: 0, y: 0 }, 300, 5, 'self');
    expect(bodies.get('self')).toEqual({ x: 0, y: 0, vx: 0, vy: 0 });
    expect(bodies.get('same')).toEqual({ x: 0, y: 0, vx: 0, vy: 0 });
  });
});

describe('перетаскивание в свободном режиме', () => {
  it('сосед лишь слегка тянется за узлом, а после отпускания возвращается; узел остаётся на новом доме', () => {
    const bodies = bodiesAt(NODES);
    const dragged = bodies.get('a')!;
    Object.assign(dragged, { x: 300, y: -500 });
    run(bodies, NODES, EDGES, 120, 'a', 0.3);
    const child = NODES.find((n) => n.id === 'c')!;
    expect(offHome(bodies, child)).toBeGreaterThan(0.5);
    expect(offHome(bodies, child)).toBeLessThan(60);

    // Отпускание: дом узла переезжает в точку, где его бросили
    const dropped = NODES.map((n) => (n.id === 'a' ? { ...n, x: 300, y: -500 } : n));
    run(bodies, dropped, EDGES, 400);
    expect(offHome(bodies, dropped.find((n) => n.id === 'a')!)).toBeLessThan(1);
    dropped.forEach((n) => expect(offHome(bodies, n)).toBeLessThan(5));
  });
});

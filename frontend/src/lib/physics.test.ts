import { describe, expect, it } from 'vitest';
import { kickAway, moveHeld, NODE_GAP, pushedBy, separate, SEPARATE_ITERATIONS, stepPhysics, type Body } from './physics';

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

type Solid = Home & { size: number };

// Свой генератор: случайная расстановка повторяется от запуска к запуску
const random = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const SIZES = [64, 80, 100];
const pile = (seed: number, spread: number, count = 40): Solid[] => {
  const next = random(seed);
  return Array.from({ length: count }, (_, i) => ({
    id: i === 0 ? 'me' : `n${i}`,
    x: i === 0 ? 0 : (next() - 0.5) * spread,
    y: i === 0 ? 0 : (next() - 0.5) * spread,
    size: i === 0 ? 100 : SIZES[Math.floor(next() * SIZES.length)],
  }));
};
const clearance = (bodies: Map<string, Body>, a: Solid, b: Solid) => {
  const p = bodies.get(a.id)!;
  const q = bodies.get(b.id)!;
  return Math.hypot(p.x - q.x, p.y - q.y) - (a.size + b.size) / 2;
};
const worstGap = (bodies: Map<string, Body>, nodes: Solid[]) => {
  let worst = Infinity;
  nodes.forEach((a, i) => nodes.slice(i + 1).forEach((b) => (worst = Math.min(worst, clearance(bodies, a, b)))));
  return worst;
};
// Кадр как в Graph.tsx: шаг физики, затем разведение
const frames = (bodies: Map<string, Body>, nodes: Solid[], edges: [string, string][], steps: number, held = new Set<string>(), alpha = 1) => {
  for (let i = 0; i < steps; i++) {
    stepPhysics(bodies, nodes, edges, alpha, held);
    separate(bodies, nodes, held, NODE_GAP, SEPARATE_ITERATIONS);
  }
};
const fastest = (bodies: Map<string, Body>) => Math.max(...Array.from(bodies.values()).map((b) => Math.hypot(b.vx, b.vy)));

describe('separate', () => {
  it('зазор по условию задачи: 28', () => {
    expect(NODE_GAP).toBe(28);
  });

  it.each([1, 2, 3, 4, 5])('40 случайных узлов разных размеров: все пары разведены до зазора, seed %i', (seed) => {
    const nodes = pile(seed, 500);
    const bodies = bodiesAt(nodes);
    for (let frame = 0; frame < 3; frame++) separate(bodies, nodes, new Set(), NODE_GAP, SEPARATE_ITERATIONS);
    expect(worstGap(bodies, nodes)).toBeGreaterThan(NODE_GAP - 0.5);
  });

  it('me не сдвигается, даже если его не закрепили', () => {
    const nodes = pile(7, 300);
    const bodies = bodiesAt(nodes);
    separate(bodies, nodes, new Set(), NODE_GAP, SEPARATE_ITERATIONS);
    expect(bodies.get('me')).toMatchObject({ x: 0, y: 0 });
  });

  it('закреплённый узел не сдвигается, а сосед уходит целиком', () => {
    const nodes: Solid[] = [
      { id: 'a', x: 0, y: 0, size: 80 },
      { id: 'b', x: 50, y: 0, size: 80 },
    ];
    const bodies = bodiesAt(nodes);
    separate(bodies, nodes, new Set(['a']), NODE_GAP, 1);
    expect(bodies.get('a')).toMatchObject({ x: 0, y: 0 });
    expect(bodies.get('b')!.x).toBeCloseTo(108);
  });

  it('узел, зажатый между закреплённым и me, держит зазор именно с me', () => {
    const nodes: Solid[] = [
      { id: 'hand', x: 200, y: 0, size: 80 },
      { id: 'me', x: 0, y: 0, size: 100 },
      { id: 'a', x: 100, y: 0, size: 80 },
    ];
    const bodies = bodiesAt(nodes);
    separate(bodies, nodes, new Set(['hand']), NODE_GAP, SEPARATE_ITERATIONS);
    expect(Math.hypot(bodies.get('a')!.x, bodies.get('a')!.y)).toBeGreaterThanOrEqual(118 - 0.01);
  });

  it('свободная пара делит разведение поровну', () => {
    const nodes: Solid[] = [
      { id: 'a', x: 0, y: 0, size: 80 },
      { id: 'b', x: 100, y: 0, size: 80 },
    ];
    const bodies = bodiesAt(nodes);
    separate(bodies, nodes, new Set(), NODE_GAP, 1);
    expect(bodies.get('a')!.x).toBeCloseTo(-4);
    expect(bodies.get('b')!.x).toBeCloseTo(104);
  });

  it('два узла в одной точке расходятся, без NaN и одинаково при повторе', () => {
    const same: Solid[] = [
      { id: 'x', x: 50, y: 50, size: 80 },
      { id: 'y', x: 50, y: 50, size: 64 },
    ];
    const once = () => {
      const bodies = bodiesAt(same);
      separate(bodies, same, new Set(), NODE_GAP, 1);
      return bodies;
    };
    const bodies = once();
    [bodies.get('x')!, bodies.get('y')!].forEach((b) => [b.x, b.y].forEach((v) => expect(Number.isFinite(v)).toBe(true)));
    expect(clearance(bodies, same[0], same[1])).toBeCloseTo(NODE_GAP);
    expect(once().get('x')).toEqual(bodies.get('x'));
  });

  it('узлы без наложения не трогает ни на волос', () => {
    const nodes: Solid[] = [
      { id: 'me', x: 0, y: 0, size: 100 },
      { id: 'a', x: 118, y: 0, size: 80 },
      { id: 'b', x: 226, y: 0, size: 80 },
    ];
    const bodies = bodiesAt(nodes);
    separate(bodies, nodes, new Set(), NODE_GAP, SEPARATE_ITERATIONS);
    nodes.forEach((n) => expect(bodies.get(n.id)).toEqual({ x: n.x, y: n.y, vx: 0, vy: 0 }));
  });

  it('узел без тела и неизвестные закреплённые не ломают проход', () => {
    const nodes: Solid[] = [
      { id: 'ghost', x: 0, y: 0, size: 80 },
      { id: 'a', x: 10, y: 0, size: 80 },
    ];
    const bodies = bodiesAt(nodes.slice(1));
    expect(() => separate(bodies, nodes, new Set(['nobody']), NODE_GAP, 2)).not.toThrow();
  });

  it('гасит только сближение: вбок узел скользит свободно', () => {
    const nodes: Solid[] = [
      { id: 'me', x: 0, y: 0, size: 100 },
      { id: 'a', x: 100, y: 0, size: 80 },
    ];
    const bodies = bodiesAt(nodes);
    Object.assign(bodies.get('a')!, { vx: -7, vy: 3 });
    separate(bodies, nodes, new Set(), NODE_GAP, 1);
    expect(bodies.get('a')!.vx).toBeCloseTo(0);
    expect(bodies.get('a')!.vy).toBe(3);
  });
});

describe('покой с разведением', () => {
  it.each([11, 12, 13])('300 шагов с налагающимися домами: покой без дрожи и без NaN, seed %i', (seed) => {
    const nodes = pile(seed, 260);
    const edges: [string, string][] = nodes.slice(1).map((n) => ['me', n.id]);
    const bodies = bodiesAt(nodes);
    frames(bodies, nodes, edges, 300);
    const before = new Map(Array.from(bodies, ([id, b]) => [id, { x: b.x, y: b.y }]));
    frames(bodies, nodes, edges, 1);
    bodies.forEach((b, id) => {
      [b.x, b.y, b.vx, b.vy].forEach((v) => expect(Number.isFinite(v)).toBe(true));
      expect(Math.hypot(b.x - before.get(id)!.x, b.y - before.get(id)!.y)).toBeLessThan(0.05);
    });
    expect(fastest(bodies)).toBeLessThan(0.05);
    expect(worstGap(bodies, nodes)).toBeGreaterThan(NODE_GAP - 0.5);
  });

  it('как в графе: alpha остывает, к засыпанию всё стоит', () => {
    const nodes = pile(21, 260);
    const edges: [string, string][] = nodes.slice(1).map((n) => ['me', n.id]);
    const bodies = bodiesAt(nodes);
    for (let alpha = 1; alpha > 0.002; alpha *= 0.985) frames(bodies, nodes, edges, 1, new Set(), alpha);
    expect(fastest(bodies)).toBeLessThan(0.05);
    expect(worstGap(bodies, nodes)).toBeGreaterThan(NODE_GAP - 0.5);
  });

  it('дома внутри me: узлы стоят вплотную к нему, дом не меняется, скорость гаснет', () => {
    const nodes: Solid[] = [
      { id: 'me', x: 0, y: 0, size: 100 },
      { id: 'a', x: 30, y: 10, size: 80 },
    ];
    const bodies = bodiesAt(nodes);
    frames(bodies, nodes, [['me', 'a']], 300);
    expect(clearance(bodies, nodes[0], nodes[1])).toBeCloseTo(NODE_GAP, 1);
    expect(fastest(bodies)).toBeLessThan(0.05);
    expect(nodes[1]).toMatchObject({ x: 30, y: 10 });
  });

  it('кольца с запасом: дома остаются точными', () => {
    const nodes: Solid[] = [
      { id: 'me', x: 0, y: 0, size: 100 },
      ...Array.from({ length: 8 }, (_, i) => ({ id: `r${i}`, x: Math.cos(i * 0.785) * 240, y: Math.sin(i * 0.785) * 240, size: 80 })),
    ];
    const bodies = bodiesAt(nodes);
    frames(bodies, nodes, [], 50);
    nodes.forEach((n) => expect(offHome(bodies, n)).toBeLessThan(1e-9));
  });
});

describe('moveHeld', () => {
  const BRANCH: Solid[] = [
    { id: 'me', x: 0, y: 0, size: 100 },
    { id: 'sp', x: 300, y: 0, size: 80 },
    { id: 'kid', x: 470, y: 0, size: 80 },
    { id: 'near', x: 300, y: 200, size: 80 },
  ];

  it('ветвь едет на то же смещение, скорости обнулены, остальные на месте', () => {
    const bodies = bodiesAt(BRANCH);
    bodies.get('kid')!.vx = 4;
    moveHeld(bodies, BRANCH, ['sp', 'kid'], { x: 40, y: -30 }, NODE_GAP);
    expect(bodies.get('sp')).toEqual({ x: 340, y: -30, vx: 0, vy: 0 });
    expect(bodies.get('kid')).toEqual({ x: 510, y: -30, vx: 0, vy: 0 });
    expect(bodies.get('near')).toMatchObject({ x: 300, y: 200 });
  });

  it('узел не проваливается в me: встаёт на расстоянии касания', () => {
    const bodies = bodiesAt(BRANCH);
    moveHeld(bodies, BRANCH, ['sp'], { x: -290, y: 0 }, NODE_GAP);
    expect(bodies.get('sp')!.x).toBeCloseTo(118);
    expect(bodies.get('sp')!.y).toBeCloseTo(0);
  });

  it('упёршийся в me узел скользит вдоль него, а не залипает', () => {
    const bodies = bodiesAt(BRANCH);
    moveHeld(bodies, BRANCH, ['sp'], { x: -300, y: 0 }, NODE_GAP);
    const { y } = bodies.get('sp')!;
    moveHeld(bodies, BRANCH, ['sp'], { x: -40, y: 60 }, NODE_GAP);
    const sp = bodies.get('sp')!;
    expect(sp.y).toBeGreaterThan(y + 30);
    expect(Math.hypot(sp.x, sp.y)).toBeCloseTo(118);
  });

  it('потомок тоже не заходит в me, и ветвь не рвётся', () => {
    const bodies = bodiesAt(BRANCH);
    moveHeld(bodies, BRANCH, ['sp', 'kid'], { x: -420, y: 0 }, NODE_GAP);
    const sp = bodies.get('sp')!;
    const kid = bodies.get('kid')!;
    expect(Math.min(Math.hypot(sp.x, sp.y), Math.hypot(kid.x, kid.y))).toBeGreaterThanOrEqual(118 - 0.01);
    expect(Math.hypot(kid.x - sp.x, kid.y - sp.y)).toBeCloseTo(170);
  });

  it('сам me двигается без ограничений и один', () => {
    const bodies = bodiesAt(BRANCH);
    moveHeld(bodies, BRANCH, ['me'], { x: 280, y: 0 }, NODE_GAP);
    expect(bodies.get('me')).toMatchObject({ x: 280, y: 0 });
    expect(bodies.get('sp')).toMatchObject({ x: 300, y: 0 });
  });

  it('me в узкой щели ветви: ветвь стоит, а не прыгает сквозь него', () => {
    const tight: Solid[] = [
      { id: 'me', x: 0, y: 0, size: 100 },
      { id: 'l', x: -118, y: 0, size: 80 },
      { id: 'r', x: 118, y: 0, size: 80 },
    ];
    const bodies = bodiesAt(tight);
    moveHeld(bodies, tight, ['l', 'r'], { x: 50, y: 0 }, NODE_GAP);
    expect(bodies.get('l')!.x).toBeCloseTo(-118);
    expect(bodies.get('r')!.x).toBeCloseTo(118);
  });
});

describe('pushedBy', () => {
  const POINTS: Solid[] = [
    { id: 'me', x: 0, y: 0, size: 100 },
    { id: 'held', x: 300, y: 0, size: 80 },
    { id: 'first', x: 500, y: 0, size: 80 },
    { id: 'chain', x: 600, y: 0, size: 80 },
    { id: 'free', x: 300, y: 300, size: 80 },
  ];

  it('видит узлы, чей дом занят брошенной ветвью, и цепочку за ними', () => {
    const bodies = bodiesAt(POINTS);
    Object.assign(bodies.get('held')!, { x: 480, y: 0 });
    Object.assign(bodies.get('first')!, { x: 590, y: 0 });
    Object.assign(bodies.get('chain')!, { x: 700, y: 0 });
    expect(pushedBy(bodies, POINTS, new Set(['held']), NODE_GAP).sort()).toEqual(['chain', 'first']);
  });

  it('узел, чей дом свободен, не сохраняется: вернётся домой', () => {
    const bodies = bodiesAt(POINTS);
    bodies.get('free')!.x += 40;
    expect(pushedBy(bodies, POINTS, new Set(['held']), NODE_GAP)).toEqual([]);
  });

  it('me не считается вытесненным', () => {
    const bodies = bodiesAt(POINTS);
    Object.assign(bodies.get('held')!, { x: 50, y: 0 });
    expect(pushedBy(bodies, POINTS, new Set(['held']), NODE_GAP)).toEqual([]);
  });
});

describe('бросок ветви на соседа', () => {
  const SCENE: Solid[] = [
    { id: 'me', x: 0, y: 0, size: 100 },
    { id: 'sp', x: 0, y: -240, size: 80 },
    { id: 'kid', x: 0, y: -410, size: 80 },
    { id: 'other', x: 240, y: 0, size: 80 },
    { id: 'far', x: -300, y: 300, size: 80 },
  ];
  const LINKS: [string, string][] = [
    ['me', 'sp'],
    ['sp', 'kid'],
    ['me', 'other'],
    ['me', 'far'],
  ];

  it('вытесненный узел остаётся, где его подвинули, всё стоит и не налагается', () => {
    const bodies = bodiesAt(SCENE);
    const held = new Set(['sp', 'kid']);
    for (let i = 0; i < 40; i++) {
      moveHeld(bodies, SCENE, ['sp', 'kid'], { x: 6, y: 6 }, NODE_GAP);
      frames(bodies, SCENE, LINKS, 1, held, 0.3);
    }
    expect(worstGap(bodies, SCENE)).toBeGreaterThan(NODE_GAP - 0.5);

    // Отпускание как в Graph.tsx: новые дома — ветвь и вытесненные
    const pushed = pushedBy(bodies, SCENE, held, NODE_GAP);
    expect(pushed).toEqual(['other']);
    const saved = new Set([...Array.from(held), ...pushed]);
    pushed.forEach((id) => Object.assign(bodies.get(id)!, { vx: 0, vy: 0 }));
    const homes = SCENE.map((n) => (saved.has(n.id) ? { ...n, x: bodies.get(n.id)!.x, y: bodies.get(n.id)!.y } : n));
    const dropped = homes.map((n) => ({ ...bodies.get(n.id)! }));
    frames(bodies, homes, LINKS, 400);
    homes.forEach((n, i) => {
      if (saved.has(n.id)) expect(Math.hypot(bodies.get(n.id)!.x - dropped[i].x, bodies.get(n.id)!.y - dropped[i].y)).toBeLessThan(1);
    });
    expect(worstGap(bodies, homes)).toBeGreaterThan(NODE_GAP - 0.5);
    expect(fastest(bodies)).toBeLessThan(0.05);
  });

  it('без сохранения (режим fixed) всё возвращается домой', () => {
    const bodies = bodiesAt(SCENE);
    const held = new Set(['sp', 'kid']);
    for (let i = 0; i < 40; i++) {
      moveHeld(bodies, SCENE, ['sp', 'kid'], { x: 6, y: 6 }, NODE_GAP);
      frames(bodies, SCENE, LINKS, 1, held, 0.3);
    }
    frames(bodies, SCENE, LINKS, 400);
    SCENE.forEach((n) => expect(offHome(bodies, n)).toBeLessThan(5));
  });
});

import { describe, expect, it } from 'vitest';
import { bezierPoint, controlPoint, easeLaunch, springEasing, springOut } from './flightPath';

const P0 = { x: 10, y: 400 };
const P1 = { x: 300, y: 40 };
const samples = (n: number) => Array.from({ length: n + 1 }, (_, i) => i / n);

describe('bezierPoint', () => {
  it('начинается и заканчивается в концах кривой', () => {
    const c = { x: 50, y: 20 };
    expect(bezierPoint(P0, c, P1, 0)).toEqual(P0);
    expect(bezierPoint(P0, c, P1, 1)).toEqual(P1);
  });

  it('в середине лежит между хордой и контрольной точкой', () => {
    const p = bezierPoint({ x: 0, y: 0 }, { x: 50, y: 100 }, { x: 100, y: 0 }, 0.5);
    expect(p).toEqual({ x: 50, y: 50 });
  });
});

describe('controlPoint', () => {
  it('смещён от прямой пропорционально длине пути', () => {
    const c = controlPoint({ x: 0, y: 0 }, { x: 100, y: 0 }, 0.3);
    expect(c.x).toBeCloseTo(50);
    expect(Math.abs(c.y)).toBeCloseTo(30);
  });

  it('знак bend выбирает сторону дуги', () => {
    const up = controlPoint(P0, P1, 0.3);
    const down = controlPoint(P0, P1, -0.3);
    const mid = { x: (P0.x + P1.x) / 2, y: (P0.y + P1.y) / 2 };
    expect(up.x - mid.x).toBeCloseTo(mid.x - down.x);
    expect(up.y - mid.y).toBeCloseTo(mid.y - down.y);
  });

  it('при нулевом bend лежит на середине прямой', () => {
    expect(controlPoint({ x: 0, y: 0 }, { x: 10, y: 20 }, 0)).toEqual({ x: 5, y: 10 });
  });
});

describe('easeLaunch', () => {
  it('идёт от 0 до 1', () => {
    expect(easeLaunch(0)).toBe(0);
    expect(easeLaunch(1)).toBe(1);
  });

  it('монотонна', () => {
    const ys = samples(400).map(easeLaunch);
    for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeGreaterThanOrEqual(ys[i - 1]);
  });

  it('разгоняется раньше, чем тормозит: к середине времени пройдено больше половины', () => {
    expect(easeLaunch(0.5)).toBeGreaterThan(0.6);
  });

  it('стартует и садится без рывка', () => {
    expect(easeLaunch(0.01)).toBeLessThan(0.01);
    expect(1 - easeLaunch(0.99)).toBeLessThan(0.01);
  });

  it('за пределами отрезка держит концы', () => {
    expect(easeLaunch(-1)).toBe(0);
    expect(easeLaunch(2)).toBe(1);
  });
});

describe('springOut', () => {
  it('идёт от 0 и садится в 1', () => {
    expect(springOut(0)).toBe(0);
    expect(springOut(1)).toBeCloseTo(1, 2);
  });

  it('перелетает выше 1, но не больше 1.2', () => {
    const peak = Math.max(...samples(1000).map(springOut));
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(1.2);
  });

  it('за пределами отрезка держит концы', () => {
    expect(springOut(-1)).toBe(0);
    expect(springOut(2)).toBe(1);
  });
});

describe('springEasing', () => {
  it('описывает springOut функцией linear() для CSS', () => {
    const css = springEasing(10);
    expect(css.startsWith('linear(0, ')).toBe(true);
    expect(css.endsWith(', 1)')).toBe(true);
    expect(css.split(',')).toHaveLength(11);
    expect(Number(css.slice(7, -1).split(',')[3])).toBeCloseTo(springOut(0.3), 2);
  });
});

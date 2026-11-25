import { describe, expect, it } from 'vitest';
import {
  bevelWidth,
  buildMap,
  chromaScales,
  displacementAt,
  displacementScale,
  encode,
  filterKey,
  nextQuality,
  parseRadius,
  QUALITY,
  supportsRefraction,
} from './glass';

const W = 400;
const H = 200;
const R = 30;

describe('displacementAt', () => {
  it('центр панели без смещения', () => {
    expect(displacementAt(W / 2, H / 2, W, H, R)).toEqual({ x: 0, y: 0 });
    // Глубже ширины фаски тоже плоско
    const b = bevelWidth(W, H);
    const p = displacementAt(b + 5, H / 2, W, H, R);
    expect(Math.hypot(p.x, p.y)).toBe(0);
  });

  it('у края смещение максимальное и направлено внутрь', () => {
    const left = displacementAt(0, H / 2, W, H, R);
    expect(left.x).toBeCloseTo(1, 5);
    expect(left.y).toBeCloseTo(0, 5);
    const right = displacementAt(W, H / 2, W, H, R);
    expect(right.x).toBeCloseTo(-1, 5);
    const top = displacementAt(W / 2, 0, W, H, R);
    expect(top.y).toBeCloseTo(1, 5);
    const bottom = displacementAt(W / 2, H, W, H, R);
    expect(bottom.y).toBeCloseTo(-1, 5);
  });

  it('к краю смещение растёт монотонно', () => {
    let prev = -1;
    for (let x = W / 2; x >= 0; x -= 4) {
      const m = Math.hypot(displacementAt(x, H / 2, W, H, R).x, 0);
      expect(m).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = m;
    }
  });

  it('в скруглённом углу смещение смотрит по диагонали к центру', () => {
    const p = displacementAt(2, 2, W, H, R);
    expect(p.x).toBeGreaterThan(0);
    expect(p.y).toBeGreaterThan(0);
    expect(p.x).toBeCloseTo(p.y, 5);
  });

  it('значения всегда в [-1, 1], в том числе без скругления и для крошечных панелей', () => {
    for (const [w, h, r] of [[W, H, R], [300, 900, 0], [10, 6, 100], [1, 1, 0]] as const) {
      for (let i = 0; i <= 20; i++) {
        for (let j = 0; j <= 20; j++) {
          const p = displacementAt((i / 20) * w, (j / 20) * h, w, h, r);
          expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
          expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(1 + 1e-9);
        }
      }
    }
  });
});

describe('encode', () => {
  it('ноль даёт середину канала, крайние значения: 0 и 255', () => {
    expect(encode(0)).toBe(128);
    expect(encode(1)).toBe(255);
    expect(encode(-1)).toBe(0);
    expect(encode(5)).toBe(255);
    expect(encode(-5)).toBe(0);
    expect(encode(Number.NaN)).toBe(128);
  });
});

describe('buildMap', () => {
  it('карта уменьшена в res раз, центр нейтральный, края насыщенные', () => {
    const m = buildMap(W, H, R, 4);
    expect(m.width).toBe(100);
    expect(m.height).toBe(50);
    expect(m.data).toHaveLength(100 * 50 * 4);
    const at = (i: number, j: number) => m.data.subarray((j * m.width + i) * 4, (j * m.width + i) * 4 + 4);
    const c = at(50, 25);
    expect(Math.abs(c[0] - 128)).toBeLessThanOrEqual(1);
    expect(Math.abs(c[1] - 128)).toBeLessThanOrEqual(1);
    expect(c[2]).toBe(128);
    expect(c[3]).toBe(255);
    expect(at(0, 25)[0]).toBeGreaterThan(240);
    expect(at(99, 25)[0]).toBeLessThan(15);
    for (let k = 0; k < m.data.length; k++) {
      expect(m.data[k]).toBeGreaterThanOrEqual(0);
      expect(m.data[k]).toBeLessThanOrEqual(255);
    }
  });

  it('пустой размер не ломается', () => {
    const m = buildMap(0, 0, 0, 2);
    expect(m.width).toBe(1);
    expect(m.height).toBe(1);
  });

  it('огромная панель ограничена по числу точек карты', () => {
    const m = buildMap(4000, 3000, 20, 1);
    expect(m.width * m.height).toBeLessThanOrEqual(160_000);
  });
});

describe('displacementScale', () => {
  it('0 выключает, сила растёт с настройкой и не больше трёх фасок', () => {
    expect(displacementScale(0, 40, 0)).toBe(0);
    expect(displacementScale(30, 40, 0)).toBeLessThan(displacementScale(60, 40, 0));
    expect(displacementScale(100, 10, 0)).toBeLessThanOrEqual(30);
    // Сила 60 на обычной панели заметна: сдвиг у края не меньше 30 пикселей
    expect(displacementScale(60, 40, 0) / 2).toBeGreaterThanOrEqual(30);
    expect(displacementScale(150, 1000, 0)).toBe(displacementScale(100, 1000, 0));
    expect(displacementScale(-5, 40, 0)).toBe(0);
  });

  it('облегчённое качество слабее', () => {
    expect(displacementScale(60, 40, 2)).toBeLessThan(displacementScale(60, 40, 0));
  });
});

describe('качество', () => {
  it('тормозит: снижаем ступень, но не ниже последней', () => {
    expect(nextQuality(0, 30)).toBe(1);
    expect(nextQuality(1, 30)).toBe(2);
    expect(nextQuality(2, 30)).toBe(2);
    expect(nextQuality(0, 16.7)).toBe(0);
  });

  it('только полное качество делит каналы для аберрации', () => {
    expect(QUALITY[0].chroma).toBe(true);
    expect(QUALITY[1].chroma).toBe(false);
    expect(QUALITY[2].res).toBeGreaterThan(QUALITY[0].res);
  });

  it('каналы смещаются немного по-разному', () => {
    const [r, g, b] = chromaScales(40);
    expect(r).toBe(40);
    expect(g).toBeLessThan(r);
    expect(b).toBeLessThan(g);
    expect(b).toBeGreaterThan(30);
  });

  it('ключ различает размер, радиус и качество; сила меняется на месте и в ключ не входит', () => {
    const k = filterKey(100, 50, 10, 0);
    expect(filterKey(100.2, 50, 10, 0)).toBe(k);
    expect(filterKey(101, 50, 10, 0)).not.toBe(k);
    expect(filterKey(100, 50, 12, 0)).not.toBe(k);
    expect(filterKey(100, 50, 10, 1)).not.toBe(k);
    expect(k).toMatch(/^[a-z0-9-]+$/);
  });
});

describe('supportsRefraction', () => {
  it('только Chromium: Chrome и Edge да, Firefox и Safari нет', () => {
    expect(supportsRefraction({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' })).toBe(true);
    expect(supportsRefraction({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0' })).toBe(true);
    expect(supportsRefraction({ userAgent: 'x', userAgentData: { brands: [{ brand: 'Chromium', version: '131' }] } })).toBe(true);
    expect(supportsRefraction({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; rv:133.0) Gecko/20100101 Firefox/133.0' })).toBe(false);
    expect(supportsRefraction({ userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' })).toBe(false);
    // Chrome на iOS работает на WebKit
    expect(supportsRefraction({ userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 CriOS/131.0 Mobile/15E148 Safari/604.1' })).toBe(false);
  });
});

describe('parseRadius', () => {
  it('пиксели, проценты и мусор', () => {
    expect(parseRadius('16px', 100, 50)).toBe(16);
    expect(parseRadius('50%', 100, 50)).toBe(25);
    expect(parseRadius('0px', 100, 50)).toBe(0);
    expect(parseRadius('', 100, 50)).toBe(0);
  });
});

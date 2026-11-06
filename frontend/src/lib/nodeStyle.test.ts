import { describe, expect, it } from 'vitest';
import { cleanStyles, contrast, edgeColor, hexToHsv, hsvToHex, inkFor, isHex, parentMap, pushRecent, readableInk, resolveStyle, sameStyle, styleToCss, type NodeStyle } from './nodeStyle';

const solid = (color: string): NodeStyle => ({ type: 'solid', color });
const grad = (from: string, to: string, angle = 90): NodeStyle => ({ type: 'gradient', from, to, angle });

describe('isHex', () => {
  it('принимает только #rrggbb', () => {
    expect(isHex('#a1B2c3')).toBe(true);
    expect(isHex('#abc')).toBe(false);
    expect(isHex('a1b2c3')).toBe(false);
    expect(isHex('#a1b2c3;x')).toBe(false);
    expect(isHex('red')).toBe(false);
    expect(isHex(5)).toBe(false);
    expect(isHex(null)).toBe(false);
  });
});

describe('hsvToHex и hexToHsv', () => {
  it('основные цвета', () => {
    expect(hsvToHex(0, 1, 1)).toBe('#ff0000');
    expect(hsvToHex(120, 1, 1)).toBe('#00ff00');
    expect(hsvToHex(240, 1, 1)).toBe('#0000ff');
    expect(hsvToHex(0, 0, 1)).toBe('#ffffff');
    expect(hsvToHex(200, 0.5, 0)).toBe('#000000');
  });

  it('значения за границами обрезаются', () => {
    expect(hsvToHex(360, 2, 2)).toBe('#ff0000');
    expect(hsvToHex(-120, 1, 1)).toBe('#0000ff');
    expect(hsvToHex(Number.NaN, 1, 1)).toBe('#ff0000');
  });

  it('обратное преобразование', () => {
    expect(hexToHsv('#ff0000')).toEqual({ h: 0, s: 1, v: 1 });
    expect(hexToHsv('#00ff00')).toEqual({ h: 120, s: 1, v: 1 });
    expect(hexToHsv('#000000')).toEqual({ h: 0, s: 0, v: 0 });
    expect(hexToHsv('#ffffff')).toEqual({ h: 0, s: 0, v: 1 });
  });

  it('круг туда и обратно держит цвет', () => {
    for (const hex of ['#8a8a8a', '#123456', '#fedcba', '#6c8ebf', '#010203']) {
      const { h, s, v } = hexToHsv(hex);
      expect(hsvToHex(h, s, v)).toBe(hex);
    }
  });

  it('неверная строка даёт чёрный', () => {
    expect(hexToHsv('nope')).toEqual({ h: 0, s: 0, v: 0 });
  });
});

describe('contrast', () => {
  it('чёрное на белом 21:1, одинаковые цвета 1:1', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#777777')).toBeCloseTo(1, 5);
  });
});

describe('readableInk', () => {
  it('контраст не ниже 4.5:1 на чёрном, белом и сером', () => {
    for (const bg of ['#000000', '#ffffff', '#777777', '#808080', '#767676', '#8a8a8a', '#595959', '#bdbdbd']) {
      expect(contrast(readableInk(bg), bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('любой цвет сетки получает читаемую иконку', () => {
    for (let r = 0; r < 256; r += 51) {
      for (let g = 0; g < 256; g += 51) {
        for (let b = 0; b < 256; b += 51) {
          const bg = `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
          expect(contrast(readableInk(bg), bg)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('светлому фону чёрное, тёмному белое', () => {
    expect(readableInk('#ffffff')).toBe('#000000');
    expect(readableInk('#000000')).toBe('#ffffff');
  });
});

describe('inkFor', () => {
  it('для градиента считает по худшему из двух цветов', () => {
    const a = '#101010';
    const b = '#2040a0';
    const ink = inkFor(grad(a, b));
    expect(Math.min(contrast(ink, a), contrast(ink, b))).toBeGreaterThanOrEqual(4.5);
  });

  it('при несовместимых цветах выбирает один из двух крайних', () => {
    expect(['#000000', '#ffffff']).toContain(inkFor(grad('#000000', '#ffffff')));
  });
});

describe('styleToCss', () => {
  it('сплошной цвет', () => {
    expect(styleToCss(solid('#112233'))).toEqual({ background: '#112233', color: '#ffffff' });
  });

  it('градиент', () => {
    const css = styleToCss(grad('#112233', '#445566', 45))!;
    expect(css.background).toBe('linear-gradient(45deg, #112233, #445566)');
    expect(isHex(css.color)).toBe(true);
  });

  it('неверный цвет отбрасывается и в CSS не попадает', () => {
    expect(styleToCss({ type: 'solid', color: 'red; background: url(x)' } as never)).toBeNull();
    expect(styleToCss({ type: 'gradient', from: '#112233', to: 'url(x)', angle: 10 } as never)).toBeNull();
    expect(styleToCss({ type: 'gradient', from: '#112233', to: '#445566', angle: Number.NaN })).toBeNull();
    expect(styleToCss({ type: 'other' } as never)).toBeNull();
    expect(styleToCss(null)).toBeNull();
  });
});

describe('resolveStyle', () => {
  const parents = parentMap([
    ['me', 'sp-a'],
    ['sp-a', 'st-b'],
    ['st-b', 'c-1'],
    ['sp-a', 'c-2'],
  ]);

  it('узел без цвета берёт цвет сферы', () => {
    const styles = { 'sp-a': solid('#112233') };
    expect(resolveStyle('c-1', styles, parents)).toEqual(solid('#112233'));
    expect(resolveStyle('st-b', styles, parents)).toEqual(solid('#112233'));
  });

  it('свой цвет важнее и идёт дальше ветви', () => {
    const styles = { 'sp-a': solid('#112233'), 'st-b': grad('#000000', '#ffffff') };
    expect(resolveStyle('c-1', styles, parents)).toEqual(grad('#000000', '#ffffff'));
    expect(resolveStyle('c-2', styles, parents)).toEqual(solid('#112233'));
  });

  it('цвет me ветвь не получает', () => {
    expect(resolveStyle('sp-a', { me: solid('#112233') }, parents)).toBeNull();
    expect(resolveStyle('c-1', { me: solid('#112233') }, parents)).toBeNull();
  });

  it('неверный свой цвет пропускается, берётся предок', () => {
    const styles = { 'sp-a': solid('#112233'), 'c-1': { type: 'solid', color: 'zzz' } as never };
    expect(resolveStyle('c-1', styles, parents)).toEqual(solid('#112233'));
  });

  it('цикл в родителях не зависает', () => {
    const loop = new Map([
      ['a', 'b'],
      ['b', 'a'],
    ]);
    expect(resolveStyle('a', {}, loop)).toBeNull();
  });
});

describe('edgeColor', () => {
  it('цвет узла с прозрачностью', () => {
    expect(edgeColor(solid('#ff8000'), 0.5)).toBe('rgba(255, 128, 0, 0.5)');
    expect(edgeColor(null)).toBeUndefined();
  });

  it('градиент даёт среднее двух цветов', () => {
    expect(edgeColor(grad('#000000', '#ffffff'), 1)).toBe('rgba(128, 128, 128, 1)');
  });
});

describe('cleanStyles и sameStyle', () => {
  it('оставляет только верные записи и не больше предела', () => {
    const raw = { a: solid('#112233'), b: { type: 'solid', color: 'bad' }, c: grad('#112233', '#445566', 400), d: grad('#112233', '#445566', 90) };
    expect(Object.keys(cleanStyles(raw))).toEqual(['a', 'd']);
    const many = Object.fromEntries(Array.from({ length: 205 }, (_, i) => [`n${i}`, solid('#112233')]));
    expect(Object.keys(cleanStyles(many))).toHaveLength(200);
    expect(cleanStyles(null)).toEqual({});
    expect(cleanStyles({ ['x'.repeat(129)]: solid('#112233') })).toEqual({});
  });

  it('цвета приводятся к нижнему регистру', () => {
    expect(cleanStyles({ a: solid('#AABBCC') }).a).toEqual(solid('#aabbcc'));
  });

  it('сравнение стилей', () => {
    expect(sameStyle(solid('#112233'), solid('#112233'))).toBe(true);
    expect(sameStyle(solid('#112233'), solid('#112234'))).toBe(false);
    expect(sameStyle(null, null)).toBe(true);
    expect(sameStyle(null, solid('#112233'))).toBe(false);
    expect(sameStyle(grad('#000000', '#ffffff', 10), grad('#000000', '#ffffff', 11))).toBe(false);
  });
});

describe('pushRecent', () => {
  it('новый цвет первым, повтор поднимается, размер ограничен', () => {
    expect(pushRecent(['#111111', '#222222'], '#222222', 3)).toEqual(['#222222', '#111111']);
    expect(pushRecent(['#111111', '#222222', '#333333'], '#444444', 3)).toEqual(['#444444', '#111111', '#222222']);
    expect(pushRecent(['#111111'], 'bad', 3)).toEqual(['#111111']);
  });
});

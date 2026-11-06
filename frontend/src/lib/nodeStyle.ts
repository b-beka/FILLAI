// Цвет и градиент узлов графа: чистые функции без React. Хранятся в настройках аккаунта (node_styles)

export type NodeStyle =
  | { type: 'solid'; color: string }
  | { type: 'gradient'; from: string; to: string; angle: number };
export type NodeStyles = Record<string, NodeStyle>;

// Сколько стилей принимает бэкенд и какой длины может быть ключ
export const NODE_STYLES_LIMIT = 200;
const KEY_MAX = 128;

const INK_LIGHT = '#ffffff';
const INK_DARK = '#000000';

// Строго #rrggbb: произвольная строка попала бы в CSS
export function isHex(s: unknown): s is string {
  return typeof s === 'string' && /^#[0-9a-fA-F]{6}$/.test(s);
}

function toRgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

const byte = (n: number) => Math.min(255, Math.max(0, Math.round(n))).toString(16).padStart(2, '0');

export function hsvToHex(h: number, s: number, v: number): string {
  const hue = Number.isFinite(h) ? ((h % 360) + 360) % 360 : 0;
  const sat = Number.isFinite(s) ? Math.min(1, Math.max(0, s)) : 0;
  const val = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
  const f = (n: number) => {
    const k = (n + hue / 60) % 6;
    return val - val * sat * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return `#${byte(f(5) * 255)}${byte(f(3) * 255)}${byte(f(1) * 255)}`;
}

// Оттенок 0-360, насыщенность и яркость 0-1. Неверная строка даёт чёрный
export function hexToHsv(hex: string): { h: number; s: number; v: number } {
  if (!isHex(hex)) return { h: 0, s: 0, v: 0 };
  const [r, g, b] = toRgb(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((c) => {
    const x = c / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Контраст по WCAG: от 1 до 21
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Чёрный или белый, что контрастнее: для любого цвета не ниже 4.58:1
export function readableInk(bg: string): string {
  return contrast(INK_DARK, bg) >= contrast(INK_LIGHT, bg) ? INK_DARK : INK_LIGHT;
}

function stops(style: NodeStyle): string[] {
  return style.type === 'solid' ? [style.color] : [style.from, style.to];
}

// Худший контраст значка с цветами стиля (у градиента берём худший из двух)
export function inkContrast(style: NodeStyle, ink: string): number {
  return Math.min(...stops(style).map((c) => contrast(ink, c)));
}

// Цвет значка и текста: тот из двух, у кого худший контраст по стилю лучше
export function inkFor(style: NodeStyle): string {
  return inkContrast(style, INK_DARK) >= inkContrast(style, INK_LIGHT) ? INK_DARK : INK_LIGHT;
}

// Приводит что угодно к допустимому стилю или null; цвета в нижнем регистре
export function cleanStyle(raw: unknown): NodeStyle | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (s.type === 'solid' && isHex(s.color)) return { type: 'solid', color: s.color.toLowerCase() };
  if (s.type === 'gradient' && isHex(s.from) && isHex(s.to) && typeof s.angle === 'number' && Number.isFinite(s.angle) && s.angle >= 0 && s.angle <= 360) {
    return { type: 'gradient', from: s.from.toLowerCase(), to: s.to.toLowerCase(), angle: s.angle };
  }
  return null;
}

// Не больше NODE_STYLES_LIMIT узлов, ключи не длиннее 128 (как проверяет бэкенд)
export function cleanStyles(raw: unknown): NodeStyles {
  const out: NodeStyles = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= NODE_STYLES_LIMIT) break;
    if (id.length > KEY_MAX || id === '__proto__') continue;
    const style = cleanStyle(v);
    if (style) out[id] = style;
  }
  return out;
}

export function sameStyle(a: NodeStyle | null | undefined, b: NodeStyle | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  if (a.type === 'solid') return b.type === 'solid' && a.color === b.color;
  return b.type === 'gradient' && a.from === b.from && a.to === b.to && a.angle === b.angle;
}

// Готовый CSS узла: фон и цвет значка. Неверный стиль в CSS не попадает
export function styleToCss(style: NodeStyle | null | undefined): { background: string; color: string } | null {
  const s = cleanStyle(style);
  if (!s) return null;
  const background = s.type === 'solid' ? s.color : `linear-gradient(${Math.round(s.angle * 100) / 100}deg, ${s.from}, ${s.to})`;
  return { background, color: inkFor(s) };
}

// Узел → его родитель по рёбрам [родитель, потомок]
export function parentMap(edges: readonly (readonly [string, string])[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const [parent, child] of edges) if (!out.has(child)) out.set(child, parent);
  return out;
}

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

// Свой цвет узла или цвет ближайшего предка. Цвет me ветвь не получает
export function resolveStyle(id: string, styles: NodeStyles, parents: ReadonlyMap<string, string>): NodeStyle | null {
  const seen = new Set<string>();
  let cur: string | undefined = id;
  while (cur !== undefined && cur !== 'me' && !seen.has(cur)) {
    seen.add(cur);
    const own = has(styles, cur) ? cleanStyle(styles[cur]) : null;
    if (own) return own;
    cur = parents.get(cur);
  }
  return null;
}

// Цвет связи: цвет узла (у градиента среднее двух) с прозрачностью
export function edgeColor(style: NodeStyle | null | undefined, alpha = 0.6): string | undefined {
  const s = cleanStyle(style);
  if (!s) return undefined;
  const [r, g, b] = s.type === 'solid' ? toRgb(s.color) : toRgb(s.from).map((c, i) => (c + toRgb(s.to)[i]) / 2);
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`;
}

// Недавние цвета сессии: новый первым, повтор поднимается
export function pushRecent(list: readonly string[], hex: string, max = 8): string[] {
  if (!isHex(hex)) return [...list];
  const h = hex.toLowerCase();
  return [h, ...list.filter((c) => c !== h)].slice(0, max);
}

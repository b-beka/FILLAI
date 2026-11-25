// Преломление стекла: карта смещения для feDisplacementMap.
// Панель ведёт себя как толстое выпуклое стекло: у краёв фон загибается сильнее всего, в центре плоско.
// Здесь только чистые функции, DOM и canvas живут в GlassFilter

export type Quality = 0 | 1 | 2;

// Ступени качества: res — во сколько раз карта меньше панели, chroma — три прохода R/G/B для аберрации
export const QUALITY: Record<Quality, { res: number; chroma: boolean; strength: number }> = {
  0: { res: 2, chroma: true, strength: 1 },
  1: { res: 4, chroma: false, strength: 1 },
  2: { res: 6, chroma: false, strength: 0.5 },
};

// Средний кадр дольше этого (меньше ~45 к/с) при перетаскивании: снижаем ступень
export const SLOW_FRAME_MS = 22;

// Не больше стольких точек в одной карте: огромная панель не съест память и время
const MAX_MAP_PIXELS = 160_000;
// Самое сильное смещение (scale фильтра) при силе 100; реальный сдвиг пикселя вдвое меньше
const MAX_SCALE = 110;

// Ширина «фаски»: полоса у края, где стекло изогнуто. Глубже неё стекло плоское
export function bevelWidth(w: number, h: number): number {
  return Math.max(0.5, Math.min(Math.min(w, h) / 2, 40));
}

// Расстояние со знаком до скруглённого прямоугольника (отрицательное внутри) и направление наружу.
// px, py отсчитываются от центра, a, b — половины сторон
function roundedRect(px: number, py: number, a: number, b: number, r: number) {
  const qx = Math.abs(px) - a + r;
  const qy = Math.abs(py) - b + r;
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  const outer = Math.hypot(ox, oy);
  const dist = outer + Math.min(Math.max(qx, qy), 0) - r;
  let nx = 0;
  let ny = 0;
  if (outer > 0) {
    nx = ox / outer;
    ny = oy / outer;
  } else if (qx > qy) nx = 1;
  else ny = 1;
  return { dist, nx: nx * Math.sign(px), ny: ny * Math.sign(py) };
}

// Смещение в точке (x, y) панели w×h с радиусом r: вектор длиной 0..1, направлен внутрь.
// Фон у края берётся ближе к центру, как в выпуклой линзе: выборка не уходит за панель
export function displacementAt(x: number, y: number, w: number, h: number, r: number): { x: number; y: number } {
  const a = w / 2;
  const b = h / 2;
  const half = Math.min(a, b);
  const bevel = bevelWidth(w, h);
  const radius = Math.min(Math.max(r, 0), half);
  const px = x - a;
  const py = y - b;
  const depth = -roundedRect(px, py, a, b, radius).dist;
  const t = Math.min(1, Math.max(0, 1 - depth / bevel));
  // Профиль поверхности: в центре полого, к краю круче
  const f = t * t;
  if (f === 0) return { x: 0, y: 0 };
  // Направление берём у скругления не меньше фаски: на углах без радиуса нет шва
  const n = roundedRect(px, py, a, b, Math.min(Math.max(radius, bevel), half));
  return { x: -n.nx * f || 0, y: -n.ny * f || 0 };
}

// -1..1 в байт канала: 128 — без смещения
export function encode(v: number): number {
  if (!Number.isFinite(v)) return 128;
  return Math.min(255, Math.max(0, Math.round(127.5 + v * 127.5)));
}

// RGBA-карта: R — смещение по x, G — по y. Строится в res раз меньше панели, фильтр растягивает её
export function buildMap(w: number, h: number, r: number, res: number): { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> } {
  let step = Math.max(1, res);
  if ((w / step) * (h / step) > MAX_MAP_PIXELS) step = Math.sqrt((w * h) / MAX_MAP_PIXELS);
  const width = Math.max(1, Math.floor(w / step));
  const height = Math.max(1, Math.floor(h / step));
  const data = new Uint8ClampedArray(width * height * 4);
  const sx = w / width;
  const sy = h / height;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const d = displacementAt((i + 0.5) * sx, (j + 0.5) * sy, w, h, r);
      const k = (j * width + i) * 4;
      data[k] = encode(d.x);
      data[k + 1] = encode(d.y);
      data[k + 2] = 128;
      data[k + 3] = 255;
    }
  }
  return { width, height, data };
}

// scale для feDisplacementMap: сила 0..100. Не больше трёх фасок: сдвиг у края до полутора фасок,
// фасок не больше половины короткой стороны, поэтому выборка остаётся внутри панели
export function displacementScale(strength: number, bevel: number, quality: Quality): number {
  const s = Math.min(100, Math.max(0, Number.isFinite(strength) ? strength : 0));
  if (s === 0) return 0;
  return Math.min((s / 100) * MAX_SCALE, 3 * bevel) * QUALITY[quality].strength;
}

// Красный загибается сильнее синего: лёгкая радуга у краёв, где смещение велико
export function chromaScales(scale: number): [number, number, number] {
  return [scale, scale * 0.95, scale * 0.9];
}

export function nextQuality(q: Quality, avgFrameMs: number): Quality {
  return avgFrameMs > SLOW_FRAME_MS && q < 2 ? ((q + 1) as Quality) : q;
}

// Один фильтр на сочетание размера, радиуса и качества; сила меняет scale у готового фильтра
export function filterKey(w: number, h: number, r: number, q: Quality): string {
  return `glass-${Math.round(w)}x${Math.round(h)}-r${Math.round(r)}-q${q}`;
}

interface NavLike {
  userAgent: string;
  userAgentData?: { brands?: { brand: string; version?: string }[] };
}

// Радиус из getComputedStyle: пиксели или проценты от меньшей стороны
export function parseRadius(value: string, w: number, h: number): number {
  const n = parseFloat(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return value.trim().endsWith('%') ? (n / 100) * Math.min(w, h) : n;
}

// backdrop-filter: url() по-настоящему рисует только Chromium; Safari и Firefox строку принимают, но не применяют
export function supportsRefraction(nav: NavLike): boolean {
  if (nav.userAgentData?.brands?.some((b) => b.brand === 'Chromium')) return true;
  return /Chrome\/\d+/.test(nav.userAgent) && !/\bCriOS\//.test(nav.userAgent);
}

// Проверка в браузере: Chromium и CSS принимает url() в backdrop-filter
export function browserRefracts(): boolean {
  if (typeof window === 'undefined' || typeof CSS === 'undefined' || !CSS.supports) return false;
  return supportsRefraction(navigator as NavLike) && CSS.supports('backdrop-filter', 'url(#a)');
}

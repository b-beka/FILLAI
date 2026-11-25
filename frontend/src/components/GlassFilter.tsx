'use client';

import { useEffect, useRef } from 'react';
import { usePreferences } from '@/lib/preferences';
import {
  bevelWidth,
  browserRefracts,
  buildMap,
  chromaScales,
  displacementScale,
  filterKey,
  nextQuality,
  parseRadius,
  QUALITY,
  type Quality,
} from '@/lib/glass';

// Настоящее стекло: SVG-фильтр со смещением фона под каждый размер панели.
// Подключается через --glass-refract в backdrop-filter, только в Chromium; иначе остаётся размытие

const SVG_NS = 'http://www.w3.org/2000/svg';
const SELECTOR = '.panel, .sidebar, .search-field';
// Пока размер меняется (анимация ширины), карту не пересобираем: ждём паузы
const RESIZE_SETTLE_MS = 160;
const SCAN_DELAY_MS = 120;
const MAX_FILTERS = 32;
const MAX_MAPS = 48;
// Запас области фильтра за правым и нижним краем, пикселей
const PAD = 512;
// Пауза между кадрами длиннее этой — вкладка была скрыта или окно свёрнуто: замер не считаем
const MAX_FRAME_GAP_MS = 250;
// Для оценки скорости нужен хотя бы такой кусок перетаскивания
const MIN_SAMPLE_FRAMES = 30;

// Карты (data URL) живут между включениями: размер панели не меняется от силы и темы
const mapCache = new Map<string, string>();
// Сниженное качество держится до перезагрузки страницы
let sessionQuality: Quality = 0;

function mapUrl(w: number, h: number, r: number, res: number): string {
  const key = `${w}x${h}r${r}s${res}`;
  const hit = mapCache.get(key);
  if (hit) {
    mapCache.delete(key);
    mapCache.set(key, hit);
    return hit;
  }
  const m = buildMap(w, h, r, res);
  const canvas = document.createElement('canvas');
  canvas.width = m.width;
  canvas.height = m.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.putImageData(new ImageData(m.data, m.width, m.height), 0, 0);
  const url = canvas.toDataURL('image/png');
  mapCache.set(key, url);
  if (mapCache.size > MAX_MAPS) mapCache.delete(mapCache.keys().next().value as string);
  return url;
}

function node<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent: Element) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  parent.appendChild(el);
  return el;
}

// Канал из смещённой копии: остальные обнулены, альфа сохраняется
const CHANNEL = [
  '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0',
  '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0',
  '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0',
];

interface Filter {
  el: SVGFilterElement;
  maps: SVGFEDisplacementMapElement[];
  bevel: number;
}

function createFilter(defs: Element, key: string, w: number, h: number, r: number, q: Quality): Filter | null {
  const url = mapUrl(w, h, r, QUALITY[q].res);
  if (!url) return null;
  const el = node('filter', {
    id: key,
    // Область с запасом: пока размер анимируется (ширина сайдбара), старый фильтр не обрезает фон
    x: 0,
    y: 0,
    width: w + Math.max(w, PAD),
    height: h + Math.max(h, PAD),
    filterUnits: 'userSpaceOnUse',
    primitiveUnits: 'userSpaceOnUse',
    // Карта читается как есть, без перевода в линейное пространство: 128 остаётся «без смещения»
    'color-interpolation-filters': 'sRGB',
  }, defs);
  // За пределами карты нейтральный серый (128): там фон проходит без смещения, а не уезжает до упора
  node('feFlood', { 'flood-color': 'rgb(128,128,128)', result: 'neutral' }, el);
  node('feImage', { href: url, x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'img' }, el);
  node('feComposite', { in: 'img', in2: 'neutral', operator: 'over', result: 'map' }, el);
  const maps: SVGFEDisplacementMapElement[] = [];
  const shift = (result: string) =>
    maps[maps.push(node('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: 0, xChannelSelector: 'R', yChannelSelector: 'G', result }, el)) - 1];
  if (QUALITY[q].chroma) {
    // Три прохода с чуть разной силой: каналы расходятся у краёв, как в настоящей линзе
    ['dr', 'dg', 'db'].forEach((name, i) => {
      shift(name);
      node('feColorMatrix', { in: name, type: 'matrix', values: CHANNEL[i], result: `c${i}` }, el);
    });
    node('feBlend', { in: 'c0', in2: 'c1', mode: 'screen', result: 'c01' }, el);
    node('feBlend', { in: 'c01', in2: 'c2', mode: 'screen' }, el);
  } else shift('out');
  return { el: el as SVGFilterElement, maps, bevel: bevelWidth(w, h) };
}

function setStrength(f: Filter, strength: number, q: Quality) {
  const scale = displacementScale(strength, f.bevel, q);
  const scales = f.maps.length === 3 ? chromaScales(scale) : [scale];
  f.maps.forEach((m, i) => m.setAttribute('scale', scales[i].toFixed(2)));
}

// Следит за стеклянными элементами, держит по фильтру на размер и снижает качество, если кадры долгие
function startRefraction(initialStrength: number) {
  const root = document.documentElement;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
  const defs = node('defs', {}, svg);
  document.body.appendChild(svg);

  let strength = initialStrength;
  let quality = sessionQuality;
  const filters = new Map<string, Filter>();
  const owners = new Map<HTMLElement, string | null>();
  const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();

  const markRoot = () => root.setAttribute('data-refract', String(quality));

  // Фильтры, которыми никто не пользуется, убираем, когда их слишком много
  const prune = () => {
    if (filters.size <= MAX_FILTERS) return;
    const used = new Set(owners.values());
    for (const [k, f] of filters) {
      if (filters.size <= MAX_FILTERS) break;
      if (!used.has(k)) {
        f.el.remove();
        filters.delete(k);
      }
    }
  };

  const apply = (el: HTMLElement) => {
    const w = Math.round(el.offsetWidth);
    const h = Math.round(el.offsetHeight);
    if (w < 4 || h < 4) {
      el.style.removeProperty('--glass-refract');
      owners.set(el, null);
      return;
    }
    // rounded-full даёт 9999px: режем до половины стороны, чтобы одинаковые панели делили фильтр
    const r = Math.round(Math.min(parseRadius(getComputedStyle(el).borderTopLeftRadius, w, h), Math.min(w, h) / 2));
    const key = filterKey(w, h, r, quality);
    if (owners.get(el) === key) return;
    let f = filters.get(key);
    if (!f) {
      const made = createFilter(defs, key, w, h, r, quality);
      if (!made) return;
      f = made;
      setStrength(f, strength, quality);
      filters.set(key, f);
    }
    // Ссылку ставим только после того, как фильтр уже в документе
    el.style.setProperty('--glass-refract', `url(#${key})`);
    owners.set(el, key);
    prune();
  };

  const schedule = (el: HTMLElement) => {
    // Первый раз сразу, при изменении размера ждём, пока он устоится
    if (!owners.get(el)) return apply(el);
    clearTimeout(timers.get(el));
    timers.set(el, setTimeout(() => {
      timers.delete(el);
      if (el.isConnected) apply(el);
    }, RESIZE_SETTLE_MS));
  };

  const ro = new ResizeObserver((entries) => {
    for (const e of entries) schedule(e.target as HTMLElement);
  });

  const forget = (el: HTMLElement) => {
    ro.unobserve(el);
    clearTimeout(timers.get(el));
    timers.delete(el);
    owners.delete(el);
    el.style.removeProperty('--glass-refract');
  };

  const scan = () => {
    const found = new Set(document.querySelectorAll<HTMLElement>(SELECTOR));
    for (const el of owners.keys()) if (!found.has(el) || !el.isConnected) forget(el);
    for (const el of found) {
      if (owners.has(el)) continue;
      owners.set(el, null);
      ro.observe(el);
    }
    prune();
  };

  let scanTimer: ReturnType<typeof setTimeout> | null = null;
  const mo = new MutationObserver(() => {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan();
    }, SCAN_DELAY_MS);
  });
  mo.observe(document.body, { childList: true, subtree: true });

  const setQuality = (q: Quality) => {
    if (q === quality) return;
    quality = sessionQuality = q;
    markRoot();
    for (const el of owners.keys()) {
      owners.set(el, null);
      apply(el);
    }
    for (const [k, f] of filters) {
      if (k.endsWith(`-q${q}`)) continue;
      f.el.remove();
      filters.delete(k);
    }
  };

  // Замер кадров только пока нажата кнопка (перетаскивание графа, панели), а не постоянно
  let raf = 0;
  let last = 0;
  let frames: number[] = [];
  let spoiled = false;
  const tick = (t: number) => {
    if (document.hidden || (last && t - last > MAX_FRAME_GAP_MS)) spoiled = true;
    else if (last) frames.push(t - last);
    last = t;
    raf = requestAnimationFrame(tick);
  };
  const onDown = () => {
    if (raf || quality === 2) return;
    frames = [];
    spoiled = false;
    last = 0;
    raf = requestAnimationFrame(tick);
  };
  const onUp = () => {
    if (!raf) return;
    cancelAnimationFrame(raf);
    raf = 0;
    // Первые кадры после нажатия бывают длинными из-за обработки клика: их не считаем
    const sample = frames.slice(3);
    // Вкладка уходила в фон: кадры не про стекло, качество не трогаем
    if (spoiled || sample.length < MIN_SAMPLE_FRAMES) return;
    const avg = sample.reduce((a, b) => a + b, 0) / sample.length;
    setQuality(nextQuality(quality, avg));
  };
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onUp, true);

  markRoot();
  scan();

  return {
    setStrength(s: number) {
      strength = s;
      for (const f of filters.values()) setStrength(f, s, quality);
    },
    stop() {
      mo.disconnect();
      ro.disconnect();
      if (scanTimer) clearTimeout(scanTimer);
      for (const t of timers.values()) clearTimeout(t);
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      for (const el of owners.keys()) el.style.removeProperty('--glass-refract');
      root.removeAttribute('data-refract');
      svg.remove();
    },
  };
}

export default function GlassFilter() {
  const { prefs } = usePreferences();
  const active = prefs.theme === 'glass' && prefs.glassRefraction > 0;
  const engine = useRef<ReturnType<typeof startRefraction> | null>(null);
  const strength = useRef(prefs.glassRefraction);
  strength.current = prefs.glassRefraction;

  // Включение и выключение: тема «Стекло», сила больше нуля и браузер умеет url() в backdrop-filter
  useEffect(() => {
    if (!active || !browserRefracts()) return;
    engine.current = startRefraction(strength.current);
    return () => {
      engine.current?.stop();
      engine.current = null;
    };
  }, [active]);

  // Ползунок меняет только scale у готовых фильтров: карты не пересобираются
  useEffect(() => {
    engine.current?.setStrength(prefs.glassRefraction);
  }, [prefs.glassRefraction]);

  return null;
}

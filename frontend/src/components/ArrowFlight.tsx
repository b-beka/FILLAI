'use client';

import { useLayoutEffect, useRef } from 'react';
import { Icon } from './Icons';
import { bezierPoint, controlPoint, easeLaunch } from '@/lib/flightPath';
import { STAGE } from '@/lib/units';
import type { Point } from './Graph';

// Один жест на одной оси времени, мс: заряд, полёт, посадка
const CHARGE = 160;
const FLIGHT = 520;
const LANDING = 320;
const TOUCH = CHARGE + FLIGHT;
const TOTAL = TOUCH + LANDING;

const BEND = 0.32; // изгиб дуги, доля длины пути
const PULL = 0.24; // замах назад, доля размера стрелки
const STRETCH = 0.55; // растяжение вдоль скорости на пике
const TRAIL_LIFE = 300;
const TRAIL_RADIUS = 0.2; // доля размера стрелки
const RETRACT = 210; // за сколько шлейф втягивается в точку касания
const RING_LIFE = 250;
const RING_GAP = 60;

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const turn = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

// Цвета берём из темы при старте. --node — градиент: нужен его тёмный конец
function palette() {
  const css = getComputedStyle(document.documentElement);
  const stops = css.getPropertyValue('--node').match(/#[0-9a-f]{3,8}|rgba?\([^)]*\)/gi);
  return { core: css.getPropertyValue('--edge').trim() || '#fff', halo: stops?.[stops.length - 1] ?? '#808080' };
}

// Стрелка-семя: откатывается назад, летит по дуге к узлу и садится в него.
// Рендерится внутри LivingGraph (children), поэтому `to` — координаты сцены от pos().
// Цель читается каждый кадр: граф в полёте живёт. Нет цели или она за экраном — сразу onLand и onDone.
export default function ArrowFlight({
  from,
  to,
  onDone,
  onLand,
  size = 80,
}: {
  from: DOMRect;
  to: () => Point | undefined;
  onDone: () => void;
  onLand?: () => void; // касание: в этот момент появляется узел
  size?: number; // размер узла-цели в px макета
}) {
  const box = useRef<HTMLDivElement>(null);
  const trail = useRef<HTMLCanvasElement>(null);
  // children() вызывается каждый кадр, пропсы приходят новыми функциями: держим последние в ref,
  // чтобы единственный эффект не перезапускался
  const latest = useRef({ to, onDone, onLand });
  latest.current = { to, onDone, onLand };
  const start = useRef({ from, size });
  // Переживают двойной запуск эффекта в StrictMode
  const landed = useRef(false);
  const finished = useRef(false);

  // layout-эффект: первый кадр стрелки должен лечь до отрисовки, настоящая уже скрыта
  useLayoutEffect(() => {
    const land = () => {
      if (landed.current) return;
      landed.current = true;
      latest.current.onLand?.();
    };
    const finish = () => {
      if (finished.current) return;
      land();
      finished.current = true;
      latest.current.onDone();
    };
    if (finished.current) return;

    const el = box.current;
    const canvas = trail.current;
    const parent = el?.parentElement;
    const ctx = canvas?.getContext('2d');
    if (!el || !canvas || !parent || !ctx || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      finish();
      return;
    }

    // Смещение — от прямоугольника родителя: сцена масштабируется вместе с --u.
    // Читаем один раз, в кадре разметку не трогаем
    const { from: f, size: s } = start.current;
    const rect = parent.getBoundingClientRect();
    const scale = rect.width / STAGE.w;
    const local = (): Point | undefined => {
      const t = latest.current.to();
      return t && { x: (STAGE.ox + t.x) * scale, y: (STAGE.oy + t.y) * scale };
    };
    // Цель за пределами видимой сцены (зум или сдвиг): не летим вслепую
    const margin = 40;
    const onStage = (p: Point) => p.x > -margin && p.y > -margin && p.x < rect.width + margin && p.y < rect.height + margin;

    const first = local();
    if (!first || !onStage(first)) {
      finish();
      return;
    }

    const w = f.width;
    const h = f.height;
    const seed = { x: f.left + w / 2 - rect.left, y: f.top + h / 2 - rect.top };
    const nodeRadius = (s * scale) / 2;

    // Дуга всегда выгибается вверх, как у брошенного предмета
    const bend = first.x >= seed.x ? BEND : -BEND;
    const aim = controlPoint(seed, first, bend);
    const launch = Math.atan2(aim.y - seed.y, aim.x - seed.x);
    const back = { x: -Math.cos(launch) * w * PULL, y: -Math.sin(launch) * w * PULL };
    // Полёт начинается из точки замаха, поэтому заряд и полёт стыкуются без скачка
    const release = { x: seed.x + back.x, y: seed.y + back.y };

    // Строка может стоять ниже сцены (узкое окно, телефон): холст накрывает и её
    const pad = w * 2;
    const left = Math.min(0, seed.x - pad);
    const top = Math.min(0, seed.y - pad);
    const width = Math.max(rect.width, seed.x + pad) - left;
    const height = Math.max(rect.height, seed.y + pad) - top;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.style.left = `${left}px`;
    canvas.style.top = `${top}px`;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, -left * dpr, -top * dpr);

    const { core, halo } = palette();
    const dotRadius = w * TRAIL_RADIUS;
    const gap = dotRadius * 0.7;
    const dots: { x: number; y: number; born: number }[] = [];
    let spot = first;
    let angle = 0;
    let lastT = 0;
    let lastDot: Point | null = null;
    let raf = 0;
    const t0 = performance.now();

    // Быстрая стрелка проходит за кадр больше шага шлейфа: добираем точки по отрезку
    const shed = (p: Point, t: number) => {
      const prev = lastDot ?? p;
      const n = Math.floor(Math.hypot(p.x - prev.x, p.y - prev.y) / gap);
      for (let i = 1; i <= n; i++) {
        const k = i / n;
        dots.push({ x: lerp(prev.x, p.x, k), y: lerp(prev.y, p.y, k), born: lerp(lastT, t, k) });
      }
      if (n > 0 || !lastDot) lastDot = p;
    };

    const drawTrail = (t: number) => {
      const frozen = Math.min(t, TOUCH); // с касания шлейф не гаснет, а втягивается
      const pull = clamp01((t - TOUCH) / RETRACT);
      const suck = pull * pull;
      while (dots.length && frozen - dots[0].born >= TRAIL_LIFE) dots.shift();
      // Сперва тёмная подложка, поверх ядро: одно из двух читается на любом холсте
      for (const [color, grow, strength] of [
        [halo, 1.5, 0.8],
        [core, 1, 0.9],
      ] as const) {
        ctx.fillStyle = color;
        for (const d of dots) {
          const fade = 1 - (frozen - d.born) / TRAIL_LIFE;
          const r = dotRadius * grow * Math.pow(fade, 0.8) * (1 - suck * 0.7);
          ctx.globalAlpha = strength * fade * fade * (1 - pull * pull * pull);
          ctx.beginPath();
          ctx.arc(lerp(d.x, spot.x, suck), lerp(d.y, spot.y, suck), r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    const drawRings = (t: number) => {
      for (let i = 0; i < 2; i++) {
        const k = (t - TOUCH - i * RING_GAP) / RING_LIFE;
        if (k <= 0 || k >= 1) continue;
        const radius = nodeRadius * (0.6 + easeOut(k) * (1.5 + i * 0.7));
        const thin = (1 - k) * w * 0.09 + 0.5;
        ctx.globalAlpha = Math.pow(1 - k, 1.6) * 0.8;
        ctx.beginPath();
        ctx.arc(spot.x, spot.y, radius, 0, Math.PI * 2);
        ctx.strokeStyle = halo;
        ctx.lineWidth = thin * 2.4;
        ctx.stroke();
        ctx.strokeStyle = core;
        ctx.lineWidth = thin;
        ctx.stroke();
      }
    };

    const frame = () => {
      const t = Math.max(0, performance.now() - t0);
      const dt = Math.max(1, t - lastT);
      const target = local();
      if (!landed.current && (!target || !onStage(target))) {
        finish();
        return;
      }
      if (target) spot = target;
      if (t >= TOUCH) land();

      // Заряд нарастает до отпускания и спадает в начале полёта
      const flight = clamp01((t - CHARGE) / FLIGHT);
      const charge = t < CHARGE ? easeOut(t / CHARGE) : Math.pow(1 - clamp01(flight / 0.16), 2);
      const curve = controlPoint(release, spot, bend);
      const eased = easeLaunch(flight);
      const p = t < CHARGE ? { x: seed.x + back.x * charge, y: seed.y + back.y * charge } : bezierPoint(release, curve, spot, eased);

      let heading = angle;
      if (t < CHARGE) heading = launch;
      else if (flight < 1) {
        const dx = (1 - eased) * (curve.x - release.x) + eased * (spot.x - curve.x);
        const dy = (1 - eased) * (curve.y - release.y) + eased * (spot.y - curve.y);
        heading = Math.atan2(dy, dx);
      }
      // Поворот сглажен постоянной времени: заряд доворачивает стрелку, и она не дёргается на редких кадрах
      angle += turn(angle, heading) * (1 - Math.exp(-dt / 45));

      // Скорость считаем по самой кривой: она гладкая, без шума от длины кадра
      const speed = clamp01((easeLaunch(flight + 0.01) - easeLaunch(flight - 0.01)) / 0.02 / 1.6);
      const long = (1 + STRETCH * speed) * (1 - 0.3 * charge);
      const wide = (1 / Math.sqrt(1 + STRETCH * speed)) * (1 + 0.2 * charge);
      // Перед касанием семя сжимается, а после него уходит в узел
      const sink = clamp01((flight - 0.72) / 0.28);
      const gone = clamp01((t - TOUCH) / 90);
      const k = (1 - 0.5 * sink * sink) * (1 - gone);
      el.style.transform = `translate(${p.x - w / 2}px, ${p.y - h / 2}px) rotate(${angle}rad) scale(${long * k}, ${wide * k})`;
      el.style.opacity = String(1 - gone);

      if (t >= CHARGE && flight < 1) shed(p, t);
      ctx.clearRect(left, top, width, height);
      drawTrail(t);
      drawRings(t);
      ctx.globalAlpha = 1;

      lastT = t;
      if (t >= TOTAL) {
        finish();
        return;
      }
      raf = requestAnimationFrame(frame);
    };

    el.style.visibility = 'visible';
    frame();
    // Размонтирование (в том числе двойной запуск эффекта в dev) не считается завершением
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <>
      <canvas ref={trail} aria-hidden className="pointer-events-none absolute" style={{ zIndex: 19 }} />
      <div
        ref={box}
        aria-hidden
        className="pointer-events-none absolute left-0 top-0 flex items-center justify-center rounded-full bg-field-ink text-field"
        style={{
          width: from.width,
          height: from.height,
          visibility: 'hidden',
          willChange: 'transform, opacity',
          zIndex: 20,
        }}
      >
        <Icon name="chevron" size={Math.round(from.width * 0.55)} strokeWidth={1.6} />
      </div>
    </>
  );
}

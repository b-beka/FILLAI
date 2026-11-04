import type { Point } from './physics';

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

// Квадратичная кривая Безье
export function bezierPoint(p0: Point, c: Point, p1: Point, t: number): Point {
  const m = 1 - t;
  return {
    x: m * m * p0.x + 2 * m * t * c.x + t * t * p1.x,
    y: m * m * p0.y + 2 * m * t * c.y + t * t * p1.y,
  };
}

// Контрольная точка дуги: середина пути, сдвинутая поперёк на долю bend от его длины.
// Знак bend выбирает сторону
export function controlPoint(p0: Point, p1: Point, bend: number): Point {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  return { x: p0.x + dx / 2 + dy * bend, y: p0.y + dy / 2 - dx * bend };
}

// Бросок: резкий разгон и торможение без долгого подползания к цели, скорость на концах нулевая.
// Степень сдвигает пик скорости в первую треть
export function easeLaunch(t: number): number {
  const s = Math.pow(clamp01(t), 0.65);
  return s * s * (3 - 2 * s);
}

// Затухающая пружина: перелёт примерно 1.15, к t = 1 успокаивается в единице
export function springOut(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return 1 - Math.exp(-6 * t) * Math.cos(8.9 * t);
}

// Та же пружина как функция времени для CSS. Анимация узла и возврат стрелки идут в CSS,
// поэтому кривая одна, а не две похожие
export function springEasing(steps = 32): string {
  const stops = Array.from({ length: steps + 1 }, (_, i) => Math.round(springOut(i / steps) * 1000) / 1000);
  return `linear(${stops.join(', ')})`;
}

export const SPRING = springEasing();

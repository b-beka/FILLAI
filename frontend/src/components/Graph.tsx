'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Icon } from './Icons';
import { edgePath, fitView, shouldKeepFit, type Area } from '@/lib/layout';
import { SPRING } from '@/lib/flightPath';
import { kickAway, stepPhysics, type Body, type Point } from '@/lib/physics';
import { STAGE, u } from '@/lib/units';

export type { Point };

export interface GraphNode {
  id: string;
  x: number; // домашняя точка относительно центра пользователя, px макета; может меняться между рендерами
  y: number;
  size: number;
  content: ReactNode;
  label?: string;
  labelWidth?: number; // предел ширины подписи, по умолчанию 260
  showLabel?: boolean;
  onClick?: () => void;
  active?: boolean;
  pulse?: boolean;
  delay?: number;
  hidden?: boolean; // участвует в раскладке, но невидим и не ловит указатель
  pop?: boolean; // появляется с пружинным перелётом, а его связь прорастает от родителя
}

type View = { k: number; x: number; y: number };

// Сцена 1353×1117 в единицах макета, центрируется в холсте
export function Stage({ children }: { children: ReactNode }) {
  return (
    // Без transform: иначе position: fixed у мобильной панели перестанет работать
    <div
      className="stage pointer-events-none absolute"
      style={{ left: `calc(50% - ${u(STAGE.w / 2)})`, top: `calc(50% - ${u(STAGE.h / 2)})`, width: u(STAGE.w), height: u(STAGE.h) }}
    >
      {children}
    </div>
  );
}

// Граф в духе Obsidian: каждый узел живёт в своей домашней точке (силы — в physics.ts), всё можно таскать,
// холст двигается мышью, колесо — зум. Симуляция «остывает» и снова оживает при перетаскивании.
const ALPHA_MIN = 0.002;
const ALPHA_DECAY = 0.985;
const DRAG_THRESHOLD = 5;
const ZOOM = { min: 0.35, max: 2.5 };
// Вид вписывает рамку домашних точек в видимую область над строкой поиска
const FIT_EASE = 0.08;
const FIT_BAR_GAP = 16; // зазор между графом и строкой поиска, px макета
// Отдача при посадке узла: докуда достаёт, мировые px, и начальная скорость соседа вплотную
const RECOIL = { range: 340, strength: 12 };

export function LivingGraph({
  nodes,
  edges,
  radius = 0,
  avoid,
  underlay,
  onNodeMoved,
  children,
}: {
  nodes: GraphNode[];
  edges: [string, string][];
  // Радиус радиальной раскладки: вид вписывает его в сцену, связи рисуются корнями. Без него связи прямые
  radius?: number;
  // CSS-селектор элемента поверх графа (строка поиска): граф вписывается выше него
  avoid?: string;
  // Под графом в мировых координатах (кольца прогресса), получает живые позиции
  underlay?: (pos: (id: string) => Point | undefined) => ReactNode;
  // Узел перетащили и отпустили. Хозяин графа делает эту точку новым домом, и узел остаётся на месте.
  // Без обработчика отпущенный узел возвращается домой
  onNodeMoved?: (id: string, p: Point) => void;
  // Поверх связей в координатах сцены (панель курса), получает позиции на экране и толчок соседей от узла
  children?: (pos: (id: string) => Point | undefined, recoil: (id: string) => void) => ReactNode;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const bodies = useRef(new Map<string, Body>());
  const alpha = useRef(1);
  const view = useRef<View>({ k: 1, x: 0, y: 0 });
  const fitted = useRef(true); // вид сам вписывается: человек не менял зум и сдвиг и не расставлял узлы
  const drag = useRef<{ id: string; start: Point; moved: boolean } | null>(null);
  const pan = useRef<{ start: Point; from: View } | null>(null);
  const suppressClick = useRef<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [, setFrame] = useState(0);
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const avoidRef = useRef(avoid);
  const onNodeMovedRef = useRef(onNodeMoved);
  // Новая домашняя точка будит симуляцию: узел плывёт на место, а не прыгает
  if (nodes !== nodesRef.current) {
    const homes = new Map(nodesRef.current.map((n) => [n.id, n]));
    for (const n of nodes) {
      const home = homes.get(n.id);
      if (home && (home.x !== n.x || home.y !== n.y)) alpha.current = Math.max(alpha.current, 0.6);
    }
  }
  nodesRef.current = nodes;
  edgesRef.current = edges;
  avoidRef.current = avoid;
  onNodeMovedRef.current = onNodeMoved;

  // Новые узлы появляются на подсказанной позиции и «будят» симуляцию
  for (const n of nodes) {
    if (!bodies.current.has(n.id)) {
      bodies.current.set(n.id, { x: n.x, y: n.y, vx: 0, vy: 0 });
      alpha.current = Math.max(alpha.current, 0.6);
    }
  }
  // Исчезнувшие узлы (например, pending после генерации) убираем: иначе второй курс
  // за сессию встанет на старое тело, и симуляция не проснётся
  if (bodies.current.size > nodes.length) {
    const live = new Set(nodes.map((n) => n.id));
    for (const id of Array.from(bodies.current.keys())) if (!live.has(id)) bodies.current.delete(id);
  }

  // Указатель → координаты сцены (центр пользователя = 0,0, без учёта зума)
  const toStage = useCallback((clientX: number, clientY: number): Point | null => {
    const rect = layer.current?.getBoundingClientRect();
    if (!rect || !rect.width) return null;
    const scale = rect.width / STAGE.w;
    return { x: (clientX - rect.left) / scale - STAGE.ox, y: (clientY - rect.top) / scale - STAGE.oy };
  }, []);
  const toWorld = (p: Point): Point => ({ x: (p.x - view.current.x) / view.current.k, y: (p.y - view.current.y) / view.current.k });

  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;

    const onMove = (e: PointerEvent) => {
      const p = toStage(e.clientX, e.clientY);
      if (!p) return;
      const d = drag.current;
      if (d) {
        if (Math.hypot(p.x - d.start.x, p.y - d.start.y) > DRAG_THRESHOLD) d.moved = true;
        const b = bodies.current.get(d.id);
        if (b && d.moved) {
          const w = toWorld(p);
          b.x = w.x;
          b.y = w.y;
          b.vx = b.vy = 0;
          alpha.current = Math.max(alpha.current, 0.3);
        }
      } else if (pan.current) {
        const { start, from } = pan.current;
        // Клик по фону с дрожью руки — ещё не сдвиг, вид остаётся вписанным
        if (fitted.current && Math.hypot(p.x - start.x, p.y - start.y) <= DRAG_THRESHOLD) return;
        fitted.current = false;
        view.current = { k: from.k, x: from.x + p.x - start.x, y: from.y + p.y - start.y };
      }
    };
    const onUp = () => {
      const dropped = drag.current?.moved ? drag.current.id : null;
      drag.current = null;
      pan.current = null;
      layer.current?.classList.remove('cursor-grabbing');
      if (!dropped) return;
      suppressClick.current = dropped;
      const stays = !!onNodeMovedRef.current;
      fitted.current = shouldKeepFit(fitted.current, stays);
      const b = bodies.current.get(dropped);
      // Только при отпускании: дом меняется один раз, а не на каждое движение
      if (b) onNodeMovedRef.current?.(dropped, { x: b.x, y: b.y });
    };
    // Видимая часть сцены в px макета относительно центра пользователя: холст обрезает сцену,
    // а строка поиска закрывает низ
    const visibleArea = (): Area | null => {
      const rect = layer.current?.getBoundingClientRect();
      if (!rect || !rect.width) return null;
      const clip = layer.current?.closest('main')?.getBoundingClientRect();
      const scale = rect.width / STAGE.w;
      const left = Math.max(rect.left, clip?.left ?? 0);
      const right = Math.min(rect.right, clip?.right ?? window.innerWidth);
      const top = Math.max(rect.top, clip?.top ?? 0);
      let bottom = Math.min(rect.bottom, clip?.bottom ?? window.innerHeight);
      const bar = avoidRef.current ? document.querySelector(avoidRef.current)?.getBoundingClientRect() : null;
      if (bar && bar.top < bottom) bottom = Math.max(top, bar.top - FIT_BAR_GAP * scale);
      return {
        left: (left - rect.left) / scale - STAGE.ox,
        right: (right - rect.left) / scale - STAGE.ox,
        top: (top - rect.top) / scale - STAGE.oy,
        bottom: (bottom - rect.top) / scale - STAGE.oy,
      };
    };

    const onWheel = (e: WheelEvent) => {
      // Колесо над панелью прокручивает её список, а не масштабирует граф
      if ((e.target as Element | null)?.closest?.('.training-panel')) return;
      e.preventDefault();
      const p = toStage(e.clientX, e.clientY);
      if (!p) return;
      const v = view.current;
      const k = Math.min(ZOOM.max, Math.max(ZOOM.min, v.k * Math.exp(-e.deltaY * 0.0015)));
      fitted.current = false;
      // Зум вокруг курсора
      view.current = { k, x: p.x - ((p.x - v.x) / v.k) * k, y: p.y - ((p.y - v.y) / v.k) * k };
    };

    const tick = () => {
      const a = alpha.current;
      const list = nodesRef.current;
      const pinned = drag.current?.moved ? drag.current.id : null;
      if (still) {
        // Без анимации: узлы сразу дома, таскать можно, но отпущенный узел встаёт на место без полёта
        for (const n of list) {
          const b = bodies.current.get(n.id);
          if (b && n.id !== pinned) Object.assign(b, { x: n.x, y: n.y, vx: 0, vy: 0 });
        }
      } else if (a > ALPHA_MIN) {
        stepPhysics(bodies.current, list, edgesRef.current, a, pinned);
        alpha.current = drag.current ? Math.max(a, 0.3) : a * ALPHA_DECAY;
      }
      // Пока узел в руке, вид стоит: иначе точка под курсором уезжала бы от него
      if (fitted.current && !drag.current?.moved) {
        const ease = still ? 1 : FIT_EASE;
        const area = visibleArea();
        if (area) {
          // Рамка по домашним точкам, а не по телам: вид не дёргается вместе с симуляцией,
          // а «Вернуть вид» покажет и узел, брошенный далеко
          const target = fitView(nodesRef.current.map((n) => ({ x: n.x, y: n.y })), area);
          const { k, x, y } = view.current;
          view.current = { k: k + (target.k - k) * ease, x: x + (target.x - x) * ease, y: y + (target.y - y) * ease };
        }
      }
      setFrame((f) => (f + 1) % 1e6);
      raf = requestAnimationFrame(tick);
    };

    const el = layer.current;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    el?.addEventListener('wheel', onWheel, { passive: false });
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      el?.removeEventListener('wheel', onWheel);
    };
  }, [toStage]);

  const v = view.current;
  const world = (id: string) => bodies.current.get(id);
  const screen = (id: string) => {
    const b = bodies.current.get(id);
    return b ? { x: v.x + b.x * v.k, y: v.y + b.y * v.k } : undefined;
  };
  const recoil = (id: string) => {
    const b = bodies.current.get(id);
    if (!b) return;
    kickAway(bodies.current, b, RECOIL.range, RECOIL.strength, id);
    alpha.current = Math.max(alpha.current, 0.3); // остывшая симуляция иначе не заметит толчка
  };

  // Соседи узла под курсором — подсвечиваем, остальное приглушаем (как в Obsidian)
  const neighbours = new Set<string>();
  if (hover) {
    neighbours.add(hover);
    for (const [a, b] of edges) {
      if (a === hover) neighbours.add(b);
      if (b === hover) neighbours.add(a);
    }
  }
  const hiddenIds = new Set(nodes.filter((n) => n.hidden).map((n) => n.id));
  const popIds = new Set(nodes.filter((n) => n.pop).map((n) => n.id));
  const dim = (id: string) => hover !== null && !neighbours.has(id);

  const startDrag = (id: string) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const p = toStage(e.clientX, e.clientY);
    if (p) drag.current = { id, start: p, moved: false };
  };
  const startPan = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const p = toStage(e.clientX, e.clientY);
    if (!p) return;
    pan.current = { start: p, from: { ...view.current } };
    layer.current?.classList.add('cursor-grabbing');
  };
  const zoomBy = (factor: number) => {
    const k = Math.min(ZOOM.max, Math.max(ZOOM.min, v.k * factor));
    fitted.current = false;
    view.current = { k, x: (v.x / v.k) * k, y: (v.y / v.k) * k };
  };
  const reset = () => {
    fitted.current = true;
  };
  const click = (n: GraphNode) => () => {
    if (suppressClick.current === n.id) {
      suppressClick.current = null;
      return;
    }
    n.onClick?.();
  };

  return (
    <div ref={layer} onPointerDown={startPan} onDoubleClick={reset} className="pointer-events-auto absolute inset-0 cursor-grab select-none">
      {/* touch-none только здесь, на узлах и кнопках: на панелях касание прокручивает список */}
      <div
        className="absolute inset-0 touch-none"
        style={{
          transform: `translate(${u(v.x)}, ${u(v.y)}) scale(${v.k})`,
          transformOrigin: `${u(STAGE.ox)} ${u(STAGE.oy)}`,
        }}
      >
        {underlay?.(world)}
        <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox={`${-STAGE.ox} ${-STAGE.oy} ${STAGE.w} ${STAGE.h}`} aria-hidden>
          {edges.map(([a, b]) => {
            const p = world(a);
            const q = world(b);
            if (!p || !q || hiddenIds.has(a) || hiddenIds.has(b)) return null;
            const faded = hover !== null && !(neighbours.has(a) && neighbours.has(b));
            const grow = popIds.has(a) || popIds.has(b);
            return (
              <path
                key={`${a}-${b}`}
                d={radius > 0 ? edgePath(p, q) : `M${p.x} ${p.y}L${q.x} ${q.y}`}
                fill="none"
                stroke="var(--edge)"
                strokeWidth={6}
                strokeLinecap="round"
                pathLength={grow ? 1 : undefined}
                strokeDasharray={grow ? 1 : undefined}
                className={grow ? 'edge-grow' : undefined}
                opacity={faded ? 0.25 : 1}
                style={{ transition: 'opacity 150ms' }}
              />
            );
          })}
        </svg>
      </div>

      {children?.(screen, recoil)}

      <div
        className="absolute inset-0"
        style={{ transform: `translate(${u(v.x)}, ${u(v.y)}) scale(${v.k})`, transformOrigin: `${u(STAGE.ox)} ${u(STAGE.oy)}`, pointerEvents: 'none' }}
      >
        {nodes.map((n) => {
          const b = world(n.id)!;
          const Tag = n.onClick ? 'button' : 'div';
          const dragging = drag.current?.id === n.id && drag.current.moved;
          return (
            <Tag
              key={n.id}
              onClick={click(n)}
              onPointerDown={startDrag(n.id)}
              onPointerEnter={() => setHover(n.id)}
              onPointerLeave={() => setHover((h) => (h === n.id ? null : h))}
              aria-label={n.label}
              title={n.label}
              className={`node node-in group pointer-events-auto absolute touch-none flex items-center justify-center rounded-full ${
                dragging ? 'cursor-grabbing' : n.onClick ? 'cursor-pointer' : 'cursor-grab'
              } focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white ${
                n.active ? 'ring-[3px] ring-white/80' : ''
              } ${n.pulse ? 'pulse-soft' : ''} ${n.pop ? 'node-pop' : ''}`}
              style={{
                left: u(STAGE.ox + b.x),
                top: u(STAGE.oy + b.y),
                width: u(n.size),
                height: u(n.size),
                transform: `translate(-50%, -50%) scale(${dragging ? 1.08 : 1})`,
                opacity: dim(n.id) ? 0.35 : 1,
                visibility: n.hidden ? 'hidden' : undefined,
                transition: 'transform 150ms ease-out, opacity 150ms',
                animationDelay: n.delay ? `${n.delay}ms` : undefined,
                ...(n.pop ? ({ '--spring': SPRING } as CSSProperties) : null),
              }}
            >
              {n.content}
              {n.label && (
                <span
                  className={`pointer-events-none absolute left-1/2 top-full -translate-x-1/2 whitespace-nowrap font-light text-ink/80 transition-opacity ${
                    n.showLabel || dragging || hover === n.id ? 'opacity-100' : 'opacity-0 group-focus-visible:opacity-100'
                  }`}
                  style={{ marginTop: u(10), fontSize: u(16), maxWidth: u(n.labelWidth ?? 260), overflow: 'hidden', textOverflow: 'ellipsis' }}
                >
                  {n.label}
                </span>
              )}
            </Tag>
          );
        })}
      </div>

      {/* Управление видом */}
      <div className="absolute flex touch-none flex-col" style={{ right: u(28), top: u(28), gap: u(10) }} onPointerDown={(e) => e.stopPropagation()}>
        {[
          { icon: 'plus' as const, label: 'Приблизить', onClick: () => zoomBy(1.25) },
          { icon: 'minus' as const, label: 'Отдалить', onClick: () => zoomBy(0.8) },
          { icon: 'target' as const, label: 'Вернуть вид (двойной клик по фону)', onClick: reset },
        ].map((c) => (
          <button
            key={c.label}
            onClick={c.onClick}
            title={c.label}
            aria-label={c.label}
            className="node flex items-center justify-center rounded-full transition hover:brightness-110"
            style={{ width: u(44), height: u(44) }}
          >
            <Icon name={c.icon} size={u(20)} strokeWidth={1.6} />
          </button>
        ))}
      </div>
    </div>
  );
}

// Кольца уровня владения навыком — кадр «MacBook Pro 16 - 1»: Ø691 / Ø523 / внутренний диск растёт с прогрессом
export function ProgressRings({ percent, center = { x: 0, y: 0 }, caption = true }: { percent: number; center?: Point; caption?: boolean }) {
  const inner = 200 + (Math.max(0, Math.min(100, percent)) / 100) * 300;
  const ring = (d: number, color: string) => (
    <div
      className="absolute rounded-full transition-[width,height] duration-700"
      style={{ left: u(STAGE.ox + center.x - d / 2), top: u(STAGE.oy + center.y - d / 2), width: u(d), height: u(d), background: color }}
    />
  );
  return (
    <div className="pointer-events-none absolute inset-0">
      {ring(691, 'var(--ring-1)')}
      {ring(523, 'var(--ring-2)')}
      {ring(inner, 'var(--ring-3)')}
      {caption && (
        <p
          className="absolute -translate-x-1/2 whitespace-nowrap font-light text-ink/80"
          style={{ left: u(STAGE.ox + center.x), top: u(STAGE.oy + center.y + 360), fontSize: u(18) }}
        >
          Уровень владения: {percent}%
        </p>
      )}
    </div>
  );
}

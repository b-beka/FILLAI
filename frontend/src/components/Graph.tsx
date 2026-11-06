'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Icon } from './Icons';
import { cameraFor, descendants, dragStarted, edgePath, fitView, ringBands, shouldKeepFit, type Area, type LevelView, type View } from '@/lib/layout';
import { SPRING } from '@/lib/flightPath';
import { kickAway, moveHeld, NODE_GAP, pushedBy, separate, SEPARATE_ITERATIONS, stepPhysics, type Body, type Point } from '@/lib/physics';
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
  // Правый клик, долгое нажатие или клавиша меню: точка в координатах окна, откуда открыть меню узла
  onContext?: (at: Point) => void;
  active?: boolean;
  pulse?: boolean;
  delay?: number;
  hidden?: boolean; // участвует в раскладке, но невидим и не ловит указатель
  pop?: boolean; // появляется с пружинным перелётом, а его связь прорастает от родителя
  faded?: boolean; // плавно гаснет: не ловит указатель, не участвует в симуляции и стоит, где был
  note?: string; // дополнение к подписи, не обрезается вместе с ней (процент на кольце)
  hint?: string; // подсказка при наведении и имя для экранного диктора, по умолчанию label
  from?: Point; // откуда вылетает новый узел, по умолчанию сразу дома
  // Цвет узла: фон (цвет или градиент) и цвет значка с достаточным контрастом. Тень .node остаётся
  style?: { background: string; color: string };
  tint?: string; // цвет связи, которая ведёт к узлу (цвет ветви с прозрачностью); без него связь обычная
}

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
// Долгое нажатие на касании открывает меню, как правый клик; сдвиг пальца дальше LONG_PRESS_SLOP его отменяет
const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP = 8;
const ZOOM = { min: 0.35, max: 2.5 };
// Вид вписывает рамку домашних точек в видимую область над строкой поиска
const FIT_EASE = 0.08;
const FIT_BAR_GAP = 16; // зазор между графом и строкой поиска, px макета
// Отдача при посадке узла: докуда достаёт, мировые px, и начальная скорость соседа вплотную
const RECOIL = { range: 340, strength: 12 };
const VIEW_CLOSE = 0.5; // вид вернулся к сохранённому, px макета
const FADE_MS = 220; // узлы и связи гаснут в уровнях и приглушаются при наведении

type Level = { center: Point; outer: number };

export function LivingGraph({
  nodes,
  edges,
  radius = 0,
  avoid,
  underlay,
  onNodesMoved,
  view: mode = 'graph',
  ringOuter = 0,
  onExitView,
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
  // Узел перетащили и отпустили. moved: он, его ветвь и узлы, которым ветвь заняла дом, уже после разведения.
  // Хозяин графа делает эти точки новыми домами, и всё остаётся на месте. Без обработчика ветвь возвращается домой
  onNodesMoved?: (moved: Record<string, Point>) => void;
  // Режим уровней: центр колец — me или сфера, камера наезжает на него, узлы не таскаются.
  // Дома на кольцах задаёт хозяин графа через x, y узлов, сохранённый вид возвращается при выходе
  view?: 'graph' | LevelView;
  ringOuter?: number; // радиус дальнего кольца
  onExitView?: () => void; // клик по фону в режиме уровней
  // Поверх связей в координатах сцены (панель курса), получает позиции на экране и толчок соседей от узла
  children?: (pos: (id: string) => Point | undefined, recoil: (id: string) => void) => ReactNode;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const bodies = useRef(new Map<string, Body>());
  const alpha = useRef(1);
  const unresolved = useRef(true); // узлы могли наложиться: остывшая симуляция сделает один проход разведения
  const view = useRef<View>({ k: 1, x: 0, y: 0 });
  const fitted = useRef(true); // вид сам вписывается: человек не менял зум и сдвиг и не расставлял узлы
  // grab: от указателя до центра узла, узел не прыгает к курсору. held: узел со всей ветвью, едут как одно целое
  const drag = useRef<{ id: string; start: Point; moved: boolean; grab: Point; held: string[] } | null>(null);
  const pan = useRef<{ start: Point; from: View } | null>(null);
  const suppressClick = useRef<string | null>(null);
  const longPress = useRef<{ id: string; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const savedView = useRef<View | null>(null); // вид до входа в уровни: вернётся при выходе, fitted они не трогают
  const backgroundDown = useRef(false);
  const rings = useRef<Level>({ center: { x: 0, y: 0 }, outer: 1 }); // последние кольца: при выходе они гаснут на месте
  const ringsShown = useRef(false);
  const [hover, setHover] = useState<string | null>(null);
  const [, setFrame] = useState(0);
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const avoidRef = useRef(avoid);
  const onNodesMovedRef = useRef(onNodesMoved);
  // Новая домашняя точка будит симуляцию: узел плывёт на место, а не прыгает
  if (nodes !== nodesRef.current) {
    const homes = new Map(nodesRef.current.map((n) => [n.id, n]));
    for (const n of nodes) {
      const home = homes.get(n.id);
      if (!home) continue;
      const moved = home.x !== n.x || home.y !== n.y;
      if (moved) alpha.current = Math.max(alpha.current, 0.6);
      if (moved || home.size !== n.size || !home.faded !== !n.faded) unresolved.current = true;
    }
  }
  nodesRef.current = nodes;
  edgesRef.current = edges;
  avoidRef.current = avoid;
  onNodesMovedRef.current = onNodesMoved;

  // Центр колец — дом узла, а не живое тело: кольца и камера не дрожат вместе с симуляцией
  const centerId = mode === 'graph' ? null : mode === 'levels' ? 'me' : `sp-${mode.sphere}`;
  const centerNode = centerId ? nodes.find((n) => n.id === centerId) : undefined;
  const level: Level | null = centerNode ? { center: { x: centerNode.x, y: centerNode.y }, outer: ringOuter } : null;
  const levelRef = useRef(level);
  levelRef.current = level;
  const centerRef = useRef(centerId); // центр колец не уступает соседям: кольца стоят вокруг него
  centerRef.current = level ? centerId : null;
  if (level) rings.current = level;
  // Кольца переезжают только между масштабами: при появлении они сразу на месте
  const ringsMove = ringsShown.current && !!level;
  ringsShown.current = !!level;

  // Новые узлы появляются на подсказанной позиции и «будят» симуляцию
  for (const n of nodes) {
    if (!bodies.current.has(n.id)) {
      const at = n.from ?? n;
      bodies.current.set(n.id, { x: at.x, y: at.y, vx: 0, vy: 0 });
      alpha.current = Math.max(alpha.current, 0.6);
      unresolved.current = true;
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

    const cancelLongPress = () => {
      if (longPress.current) clearTimeout(longPress.current.timer);
      longPress.current = null;
    };
    const onMove = (e: PointerEvent) => {
      const lp = longPress.current;
      if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > LONG_PRESS_SLOP) cancelLongPress();
      const p = toStage(e.clientX, e.clientY);
      if (!p) return;
      const d = drag.current;
      if (d) {
        if (dragStarted(Math.hypot(p.x - d.start.x, p.y - d.start.y), !!longPress.current, DRAG_THRESHOLD)) d.moved = true;
        const b = bodies.current.get(d.id);
        if (b && d.moved) {
          const w = toWorld(p);
          const solid = nodesRef.current.filter((n) => !n.faded);
          moveHeld(bodies.current, solid, d.held, { x: w.x + d.grab.x - b.x, y: w.y + d.grab.y - b.y }, NODE_GAP);
          alpha.current = Math.max(alpha.current, 0.3);
        }
      } else if (pan.current) {
        const { start, from } = pan.current;
        // Клик по фону с дрожью руки — ещё не сдвиг, вид остаётся вписанным
        if (fitted.current && Math.hypot(p.x - start.x, p.y - start.y) <= DRAG_THRESHOLD) return;
        fitted.current = false;
        savedView.current = null; // человек сам ведёт вид: возврат больше не нужен
        view.current = { k: from.k, x: from.x + p.x - start.x, y: from.y + p.y - start.y };
      }
    };
    const onUp = () => {
      cancelLongPress();
      const dropped = drag.current?.moved ? drag.current : null;
      drag.current = null;
      pan.current = null;
      layer.current?.classList.remove('cursor-grabbing');
      if (!dropped) return;
      suppressClick.current = dropped.id;
      // Кольца открылись, пока узел был в руке: на них дома другие, такие точки сохранять нельзя
      const save = levelRef.current ? undefined : onNodesMovedRef.current;
      fitted.current = shouldKeepFit(fitted.current, !!save);
      if (!save) return;
      // Только при отпускании: дома меняются один раз, а не на каждое движение. Вытесненным домом становится точка,
      // куда их подвинули: иначе пружина вечно прижимала бы их к занявшей дом ветви
      const solid = nodesRef.current.filter((n) => !n.faded);
      const held = new Set(dropped.held);
      separate(bodies.current, solid, held, NODE_GAP, SEPARATE_ITERATIONS);
      const moved: Record<string, Point> = {};
      for (const id of [...dropped.held, ...pushedBy(bodies.current, solid, held, NODE_GAP)]) {
        const b = bodies.current.get(id);
        if (!b) continue;
        b.vx = b.vy = 0;
        moved[id] = { x: b.x, y: b.y };
      }
      save(moved);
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
    // Для уровней ещё и ниже подписи режима, у неё свой размер на телефоне
    const levelArea = (): Area | null => {
      const area = visibleArea();
      const rect = layer.current?.getBoundingClientRect();
      const bar = document.querySelector('.level-bar')?.getBoundingClientRect();
      if (!area || !rect || !bar) return area;
      const scale = rect.width / STAGE.w;
      return { ...area, top: Math.max(area.top, (bar.bottom - rect.top) / scale - STAGE.oy + FIT_BAR_GAP) };
    };

    const onWheel = (e: WheelEvent) => {
      // Колесо над панелью прокручивает её список, а не масштабирует граф
      if ((e.target as Element | null)?.closest?.('.training-panel')) return;
      e.preventDefault();
      if (levelRef.current) return; // в уровнях вид ведёт камера
      const p = toStage(e.clientX, e.clientY);
      if (!p) return;
      const v = view.current;
      const k = Math.min(ZOOM.max, Math.max(ZOOM.min, v.k * Math.exp(-e.deltaY * 0.0015)));
      fitted.current = false;
      savedView.current = null;
      // Зум вокруг курсора
      view.current = { k, x: p.x - ((p.x - v.x) / v.k) * k, y: p.y - ((p.y - v.y) / v.k) * k };
    };

    const tick = () => {
      const a = alpha.current;
      // Погасшие не толкают видимых, а при выходе плывут домой оттуда, где стояли
      const list = nodesRef.current.filter((n) => !n.faded);
      const held = new Set(drag.current?.moved ? drag.current.held : []);
      if (still) {
        // Без анимации: узлы сразу дома, таскать можно, но отпущенный узел встаёт на место без полёта
        for (const n of list) {
          const b = bodies.current.get(n.id);
          if (b && !held.has(n.id)) Object.assign(b, { x: n.x, y: n.y, vx: 0, vy: 0 });
        }
      } else if (a > ALPHA_MIN) {
        stepPhysics(bodies.current, list, edgesRef.current, a, held);
        alpha.current = drag.current ? Math.max(a, 0.3) : a * ALPHA_DECAY;
      }
      // Спит вместе с симуляцией: тела стоят, и наложиться им неоткуда, пока их снова не разбудят
      if (still || a > ALPHA_MIN || unresolved.current) {
        // me слегка тянут связи, и узел в руке, стоящий на месте, он мог бы наехать: separate такую пару пропускает
        if (held.size) moveHeld(bodies.current, list, Array.from(held), { x: 0, y: 0 }, NODE_GAP);
        if (centerRef.current) held.add(centerRef.current);
        separate(bodies.current, list, held, NODE_GAP, SEPARATE_ITERATIONS);
        unresolved.current = false;
      }
      const lv = levelRef.current;
      if (lv && !savedView.current) savedView.current = { ...view.current };
      // Вид, вписанный до уровней, просто вписывается снова: граф мог измениться
      if (!lv && fitted.current) savedView.current = null;
      const ease = still ? 1 : FIT_EASE;
      let target: View | null = null;
      if (lv) {
        const area = levelArea();
        if (area) target = cameraFor(lv.center, area, lv.outer);
      } else if (savedView.current) {
        target = savedView.current;
      } else if (fitted.current && !drag.current?.moved) {
        // Пока узел в руке, вид стоит: иначе точка под курсором уезжала бы от него
        const area = visibleArea();
        // Рамка по домашним точкам, а не по телам: вид не дёргается вместе с симуляцией,
        // а «Вернуть вид» покажет и узел, брошенный далеко
        if (area) target = fitView(nodesRef.current.map((n) => ({ x: n.x, y: n.y })), area);
      }
      if (target) {
        const { k, x, y } = view.current;
        view.current = { k: k + (target.k - k) * ease, x: x + (target.x - x) * ease, y: y + (target.y - y) * ease };
        const home = savedView.current;
        if (!lv && home && Math.abs(home.k - view.current.k) < 1e-3 && Math.hypot(home.x - view.current.x, home.y - view.current.y) < VIEW_CLOSE) {
          view.current = home;
          savedView.current = null;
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
      cancelLongPress();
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

  // Соседи узла под курсором — подсвечиваем, остальное приглушаем (как в Obsidian). На кольцах всё и так на виду
  // Узел под курсором мог исчезнуть (удаление с клавиатуры): такая подсветка приглушила бы весь граф
  const lit = level || !hover || !nodes.some((n) => n.id === hover) ? null : hover;
  const neighbours = new Set<string>();
  if (lit) {
    neighbours.add(lit);
    for (const [a, b] of edges) {
      if (a === lit) neighbours.add(b);
      if (b === lit) neighbours.add(a);
    }
  }
  const tints = new Map(nodes.map((n) => [n.id, n.tint]));
  const hiddenIds = new Set(nodes.filter((n) => n.hidden).map((n) => n.id));
  const fadedIds = new Set(nodes.filter((n) => n.faded).map((n) => n.id));
  const popIds = new Set(nodes.filter((n) => n.pop).map((n) => n.id));
  const dim = (id: string) => lit !== null && !neighbours.has(id);

  const startDrag = (id: string) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    // На касании после перетаскивания click не приходит, и метка остаётся: новый жест её сбрасывает
    suppressClick.current = null;
    e.stopPropagation();
    if (level) return;
    const p = toStage(e.clientX, e.clientY);
    const b = bodies.current.get(id);
    if (!p || !b) return;
    if (e.pointerType === 'touch' && nodesRef.current.find((n) => n.id === id)?.onContext) {
      if (longPress.current) clearTimeout(longPress.current.timer);
      const at = { x: e.clientX, y: e.clientY };
      const timer = setTimeout(() => {
        longPress.current = null;
        // Уже потащили — это перетаскивание, а не долгое нажатие
        if (drag.current?.moved) return;
        drag.current = null;
        suppressClick.current = id; // отпускание после меню не должно нажимать узел
        focusNode(id);
        nodesRef.current.find((n) => n.id === id)?.onContext?.(at);
      }, LONG_PRESS_MS);
      longPress.current = { id, ...at, timer };
    }
    const w = toWorld(p);
    // Пользователь двигает только себя: сферы вокруг него не его ветвь
    const held = id === 'me' ? [id] : [id, ...descendants(id, edges)];
    drag.current = { id, start: p, moved: false, grab: { x: b.x - w.x, y: b.y - w.y }, held };
  };
  const startPan = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    suppressClick.current = null;
    if (level) {
      backgroundDown.current = true;
      return;
    }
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
    if (!level) fitted.current = true;
  };
  const clickBackground = () => {
    if (backgroundDown.current && level) onExitView?.();
    backgroundDown.current = false;
  };
  // Правая кнопка и клавиша меню: браузерное меню не нужно, своё открываем у курсора или у центра узла
  // Фокус на узле перед меню: Esc вернёт его сюда
  const focusNode = (id: string) => layer.current?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  const openContext = (n: GraphNode, el: HTMLElement, at: Point | null) => {
    if (!n.onContext || n.faded || level) return;
    el.focus({ preventScroll: true });
    const r = el.getBoundingClientRect();
    n.onContext(at ?? { x: r.left + r.width / 2, y: r.top + r.height / 2 });
  };
  // Правый клик посреди левого перетаскивания: отпускаем узел, а не оставляем его в руке под меню
  const endDrag = () => {
    if (drag.current) window.dispatchEvent(new PointerEvent('pointerup'));
  };
  const contextMenu = (n: GraphNode) => (e: React.MouseEvent<HTMLElement>) => {
    if (!n.onContext || n.faded || level) return;
    e.preventDefault();
    e.stopPropagation();
    endDrag();
    // От клавиши координат курсора нет: pointerType пустой или клик в (0, 0)
    const type = (e.nativeEvent as PointerEvent).pointerType;
    const fromKeyboard = type === '' || (e.clientX === 0 && e.clientY === 0);
    openContext(n, e.currentTarget, fromKeyboard ? null : { x: e.clientX, y: e.clientY });
  };
  const nodeKey = (n: GraphNode) => (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
    if (!n.onContext) return;
    e.preventDefault();
    endDrag();
    openContext(n, e.currentTarget, null);
  };
  const click = (n: GraphNode) => () => {
    if (suppressClick.current === n.id) {
      suppressClick.current = null;
      return;
    }
    n.onClick?.();
  };

  return (
    <div
      ref={layer}
      onPointerDown={startPan}
      onClick={clickBackground}
      onDoubleClick={reset}
      className={`pointer-events-auto absolute inset-0 select-none ${level ? 'cursor-default' : 'cursor-grab'}`}
    >
      {/* touch-none только здесь, на узлах и кнопках: на панелях касание прокручивает список */}
      <div
        className="absolute inset-0 touch-none"
        style={{
          transform: `translate(${u(v.x)}, ${u(v.y)}) scale(${v.k})`,
          transformOrigin: `${u(STAGE.ox)} ${u(STAGE.oy)}`,
        }}
      >
        <LevelRings {...rings.current} shown={!!level} moving={ringsMove} />
        {underlay?.(world)}
        <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox={`${-STAGE.ox} ${-STAGE.oy} ${STAGE.w} ${STAGE.h}`} aria-hidden>
          {edges.map(([a, b]) => {
            const p = world(a);
            const q = world(b);
            if (!p || !q || hiddenIds.has(a) || hiddenIds.has(b)) return null;
            const faded = lit !== null && !(neighbours.has(a) && neighbours.has(b));
            const gone = fadedIds.has(a) || fadedIds.has(b);
            const grow = popIds.has(a) || popIds.has(b);
            return (
              <path
                key={`${a}-${b}`}
                d={radius > 0 && !level ? edgePath(p, q) : `M${p.x} ${p.y}L${q.x} ${q.y}`}
                fill="none"
                stroke={tints.get(b) ?? 'var(--edge)'}
                strokeWidth={6}
                strokeLinecap="round"
                pathLength={grow ? 1 : undefined}
                strokeDasharray={grow ? 1 : undefined}
                className={`graph-fade ${grow ? 'edge-grow' : ''}`}
                opacity={gone ? 0 : faded ? 0.25 : 1}
                style={{ transition: `opacity ${FADE_MS}ms` }}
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
          const dragging = drag.current?.id === n.id && drag.current.moved;
          return (
            // Всегда кнопка: подтема становится нажимаемой на кольцах, и смена тега пересоздала бы узел посреди полёта
            <button
              key={n.id}
              data-node-id={n.id}
              type="button"
              onClick={click(n)}
              onPointerDown={startDrag(n.id)}
              onContextMenu={contextMenu(n)}
              onKeyDown={nodeKey(n)}
              onPointerEnter={() => setHover(n.id)}
              onPointerLeave={() => setHover((h) => (h === n.id ? null : h))}
              aria-label={n.hint ?? n.label}
              aria-hidden={n.faded || undefined}
              aria-disabled={(!n.onClick && !n.onContext) || undefined}
              tabIndex={(n.onClick || n.onContext) && !n.faded ? undefined : -1}
              title={n.hint ?? n.label}
              className={`node node-in graph-fade group pointer-events-auto absolute touch-none flex items-center justify-center rounded-full ${
                dragging ? 'cursor-grabbing' : n.onClick ? 'cursor-pointer' : level ? 'cursor-default' : 'cursor-grab'
              } focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white ${
                n.active ? 'ring-[3px] ring-white/80' : ''
              } ${n.pulse && !n.faded ? 'pulse-soft' : ''} ${n.pop && !n.faded ? 'node-pop' : ''}`}
              style={{
                left: u(STAGE.ox + b.x),
                top: u(STAGE.oy + b.y),
                width: u(n.size),
                height: u(n.size),
                transform: `translate(-50%, -50%) scale(${dragging ? 1.08 : 1})`,
                opacity: n.faded ? 0 : dim(n.id) ? 0.35 : 1,
                visibility: n.hidden ? 'hidden' : undefined,
                pointerEvents: n.faded ? 'none' : undefined,
                transition: `transform 150ms ease-out, opacity ${FADE_MS}ms`,
                animationDelay: n.delay ? `${n.delay}ms` : undefined,
                ...(n.pop ? ({ '--spring': SPRING } as CSSProperties) : null),
                ...n.style,
                ...(n.style ? ({ '--own-ink': n.style.color } as CSSProperties) : null),
              }}
            >
              {n.content}
              {n.label && (
                <span
                  className={`pointer-events-none absolute left-1/2 top-full -translate-x-1/2 whitespace-nowrap font-light transition-opacity ${
                    n.showLabel || dragging || hover === n.id ? 'opacity-100' : 'opacity-0 group-focus-visible:opacity-100'
                  } ${n.note ? 'flex text-ink' : 'text-ink/80'}`}
                  style={{ marginTop: u(10), fontSize: u(16), maxWidth: u(n.labelWidth ?? 260), overflow: 'hidden', textOverflow: 'ellipsis', gap: n.note ? u(6) : undefined }}
                >
                  {n.note ? (
                    <>
                      <span className="min-w-0 truncate">{n.label}</span>
                      <span className="shrink-0">{n.note}</span>
                    </>
                  ) : (
                    n.label
                  )}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Управление видом: в уровнях вид ведёт камера */}
      <div
        className="absolute flex touch-none flex-col"
        style={{ right: u(28), top: u(28), gap: u(10), display: level ? 'none' : undefined }}
        onPointerDown={(e) => e.stopPropagation()}
      >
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

// Четыре диска стопкой под узлами: к центру светлее. Смонтированы всегда, чтобы плавно появляться и гаснуть.
// Диски посчитаны для одного радиуса, другой радиус даёт transform: так кольца едут и масштабируются без перерисовки
const RING_BASE = 400;

function LevelRings({ center, outer, shown, moving }: Level & { shown: boolean; moving: boolean }) {
  return (
    <div
      aria-hidden
      className={`pointer-events-none absolute ${moving ? 'level-rings-move' : 'level-rings'}`}
      style={{
        left: u(STAGE.ox),
        top: u(STAGE.oy),
        opacity: shown ? 1 : 0,
        transform: `translate(${u(center.x)}, ${u(center.y)}) scale(${outer / RING_BASE})`,
      }}
    >
      {ringBands(RING_BASE).map((r, i) => (
        <div key={r} className="absolute rounded-full" style={{ left: u(-r), top: u(-r), width: u(2 * r), height: u(2 * r), background: `var(--level-${i + 1})` }} />
      ))}
    </div>
  );
}

// Прогресс выбранного курса — кадр «MacBook Pro 16 - 1»: Ø691 / Ø523 / внутренний диск растёт с прогрессом
export function ProgressRings({ percent, center = { x: 0, y: 0 } }: { percent: number; center?: Point }) {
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
      <p
        className="absolute -translate-x-1/2 whitespace-nowrap font-light text-ink/80"
        style={{ left: u(STAGE.ox + center.x), top: u(STAGE.oy + center.y + 360), fontSize: u(18) }}
      >
        Уровень владения: {percent}%
      </p>
    </div>
  );
}

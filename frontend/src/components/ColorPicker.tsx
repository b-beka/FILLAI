'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icons';
import { hexToHsv, hsvToHex, inkContrast, inkFor, isHex, pushRecent, sameStyle, styleToCss, type NodeStyle } from '@/lib/nodeStyle';

type Hsv = { h: number; s: number; v: number };
type Mode = 'solid' | 'gradient';
interface State {
  mode: Mode;
  solid: Hsv;
  stops: [Hsv, Hsv];
  angle: number;
  active: 0 | 1; // какой из двух цветов градиента правится
}

const EDGE = 8; // зазор до края окна, px
const WIDTH = 276;
const FALLBACK = '#8a8a8a';
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Образцы под серебристый вид приложения: холодные и тёплые приглушённые тона
const SWATCHES: { hex: string; name: string }[] = [
  { hex: '#c9ced6', name: 'Серебро' },
  { hex: '#8a8f98', name: 'Сталь' },
  { hex: '#4a4f58', name: 'Графит' },
  { hex: '#1f2329', name: 'Оникс' },
  { hex: '#e8e2d6', name: 'Жемчуг' },
  { hex: '#6c8ebf', name: 'Сланцевый синий' },
  { hex: '#7aa89a', name: 'Шалфей' },
  { hex: '#c49a6c', name: 'Бронза' },
  { hex: '#b5736f', name: 'Глина' },
  { hex: '#8e7cc3', name: 'Лаванда' },
];

// Недавние цвета живут, пока открыта страница
let sessionRecent: string[] = [];

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const pct = (n: number) => Math.round(n * 100);

function partner(from: Hsv): Hsv {
  // Второй цвет градиента по умолчанию: другой оттенок той же яркости, чтобы переход был виден и у серого, а значок читался на обоих концах
  return { h: (from.h + 40) % 360, s: Math.max(from.s, 0.35), v: from.v };
}

function initial(base: NodeStyle): State {
  if (base.type === 'gradient') return { mode: 'gradient', solid: hexToHsv(base.from), stops: [hexToHsv(base.from), hexToHsv(base.to)], angle: base.angle, active: 0 };
  const solid = hexToHsv(base.color);
  return { mode: 'solid', solid, stops: [solid, partner(solid)], angle: 135, active: 0 };
}

function styleOf(st: State): NodeStyle {
  if (st.mode === 'solid') return { type: 'solid', color: hsvToHex(st.solid.h, st.solid.s, st.solid.v) };
  const [a, b] = st.stops;
  return { type: 'gradient', from: hsvToHex(a.h, a.s, a.v), to: hsvToHex(b.h, b.s, b.v), angle: st.angle };
}

const current = (st: State): Hsv => (st.mode === 'solid' ? st.solid : st.stops[st.active]);
const hexOf = (st: State) => {
  const c = current(st);
  return hsvToHex(c.h, c.s, c.v);
};

function withCurrent(st: State, c: Hsv): State {
  if (st.mode === 'solid') return { ...st, solid: c };
  const stops: [Hsv, Hsv] = st.active === 0 ? [c, st.stops[1]] : [st.stops[0], c];
  return { ...st, stops };
}

// Панель цвета в духе Figma: в body, у меню узла. Живой предпросмотр без сохранения (onPreview),
// сохранение при отпускании указателя и при закрытии (onCommit), Esc возвращает прежнее значение
export default function ColorPicker({
  at,
  label,
  start,
  inherited,
  returnFocus,
  onPreview,
  onCommit,
  onClose,
}: {
  at: { x: number; y: number };
  label: string;
  start: NodeStyle | null; // свой цвет узла сейчас
  inherited: NodeStyle | null; // цвет предка, если у узла своего нет
  returnFocus?: Element | null;
  onPreview: (style: NodeStyle | undefined) => void; // undefined: убрать предпросмотр
  onCommit: (style: NodeStyle | null) => void; // null: убрать свой цвет
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const square = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Значение при открытии: Esc возвращает его, даже если страница уже получила сохранённое из этого окна
  const [original] = useState(start);
  const base = original ?? inherited ?? { type: 'solid' as const, color: FALLBACK };
  const [st, setSt] = useState<State>(() => initial(base));
  const stRef = useRef(st);
  const [hex, setHex] = useState(() => hexOf(st));
  const [recent, setRecent] = useState(sessionRecent);
  const [hasOwn, setHasOwn] = useState(!!original);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  const touched = useRef(false);
  const committed = useRef<NodeStyle | null>(original);
  const done = useRef(false);

  const style = styleOf(st);
  const css = styleToCss(style);
  const ink = inkFor(style);
  // У градиента из далёких по яркости цветов значок не бывает читаемым на обоих концах: предупреждаем
  const weakInk = inkContrast(style, ink) < 4.5;

  const save = () => {
    if (!touched.current || done.current) return;
    const s = styleOf(stRef.current);
    if (sameStyle(s, committed.current)) return;
    committed.current = s;
    setHasOwn(true);
    onCommit(s);
    for (const c of s.type === 'solid' ? [s.color] : [s.from, s.to]) sessionRecent = pushRecent(sessionRecent, c);
    setRecent(sessionRecent);
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  const change = (patch: Partial<State> | ((s: State) => State), commit = false) => {
    const next = typeof patch === 'function' ? patch(stRef.current) : { ...stRef.current, ...patch };
    stRef.current = next;
    touched.current = true;
    setSt(next);
    setHex(hexOf(next));
    onPreview(styleOf(next));
    if (commit) save();
  };
  // Выбор правимого цвета градиента ничего не меняет в стиле: ни предпросмотра, ни сохранения
  const pickStop = (i: 0 | 1) => {
    const next = { ...stRef.current, active: i };
    stRef.current = next;
    setSt(next);
    setHex(hexOf(next));
  };
  const setColour = (c: Hsv, commit = false) => change((s) => withCurrent(s, c), commit);

  const finish = (how: 'save' | 'cancel') => {
    if (done.current) return;
    if (how === 'save') save();
    else if (!sameStyle(committed.current, original)) onCommit(original); // Esc: возвращаем и то, что успели сохранить
    done.current = true;
    onPreview(undefined);
    onClose();
    const el = returnFocus as HTMLElement | null | undefined;
    if (el?.isConnected) el.focus?.();
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  const reset = () => {
    if (done.current) return;
    done.current = true;
    if (committed.current || original) onCommit(null);
    onPreview(undefined);
    onClose();
    const el = returnFocus as HTMLElement | null | undefined;
    if (el?.isConnected) el.focus?.();
  };

  // Прижимаем к экрану после замера
  const place = () => {
    const el = box.current;
    if (!el) return;
    setPos({
      left: Math.max(EDGE, Math.min(at.x, window.innerWidth - el.offsetWidth - EDGE)),
      top: Math.max(EDGE, Math.min(at.y, window.innerHeight - el.offsetHeight - EDGE)),
    });
  };
  useLayoutEffect(place, [at.x, at.y]);
  // Панель растёт (градиент, вторая строка образцов): после роста снова прижимаем к краю экрана
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => place());
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at.x, at.y]);

  useEffect(() => {
    box.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    // Любое отпускание указателя сохраняет изменённое: ползунок, квадрат, образец
    const up = () => saveRef.current();
    // Клик вне панели закрывает с сохранением
    const down = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) finishRef.current('save');
    };
    const resize = () => place();
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('resize', resize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Закрытие другим путём (узел исчез, страница ушла): предпросмотр не должен остаться на графе
  useEffect(
    () => () => {
      if (!done.current) {
        saveRef.current();
        onPreview(undefined);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish('cancel');
    } else if (e.key === 'Tab') {
      // Фокус ходит по кругу внутри панели
      const els = Array.from(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
      if (!els.length) return;
      const i = els.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (i <= 0 ? els.length - 1 : i - 1) : i === els.length - 1 ? 0 : i + 1;
      e.preventDefault();
      els[next].focus();
    }
  };
  // Клавиатурные изменения сохраняем, когда клавишу отпустили; поле hex сохраняется по Enter и уходу
  const onKeyUp = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLInputElement;
    if (t.tagName === 'INPUT' && t.type !== 'range') return;
    if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key.startsWith('Page')) save();
  };

  // Квадрат насыщенности (по горизонтали) и яркости (по вертикали)
  const fromPointer = (e: React.PointerEvent) => {
    const r = square.current?.getBoundingClientRect();
    if (!r || !r.width || !r.height) return;
    const c = current(stRef.current);
    setColour({ h: c.h, s: clamp01((e.clientX - r.left) / r.width), v: 1 - clamp01((e.clientY - r.top) / r.height) });
  };
  const onSquareKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.01;
    const c = current(stRef.current);
    const moves: Record<string, Partial<Hsv>> = {
      ArrowLeft: { s: clamp01(c.s - step) },
      ArrowRight: { s: clamp01(c.s + step) },
      ArrowUp: { v: clamp01(c.v + step) },
      ArrowDown: { v: clamp01(c.v - step) },
    };
    const m = moves[e.key];
    if (!m) return;
    e.preventDefault();
    setColour({ ...c, ...m });
  };

  const cur = current(st);
  const submitHex = () => {
    const v = hex.trim();
    if (/^#?[0-9a-f]{6}$/i.test(v)) {
      const full = (v.startsWith('#') ? v : `#${v}`).toLowerCase();
      // Тот же цвет: перевод через HSV мог бы сдвинуть значение на единицу и сохранить «новый» цвет. Дописываем только набранное
      if (full === hexOf(stRef.current).toLowerCase()) {
        setHex(full);
        saveRef.current();
        return;
      }
      setColour(hexToHsv(full), true);
    } else setHex(hexOf(stRef.current)); // неверное значение: возвращаем прежнее
  };
  const typeHex = (value: string) => {
    setHex(value);
    const v = value.trim();
    // Верный цвет виден на узле сразу, сохранение по Enter или при уходе из поля
    if (/^#?[0-9a-f]{6}$/i.test(v)) {
      const c = hexToHsv(v.startsWith('#') ? v : `#${v}`);
      const next = withCurrent(stRef.current, c);
      stRef.current = next;
      touched.current = true;
      setSt(next);
      onPreview(styleOf(next));
    }
  };

  const switchMode = (mode: Mode) => {
    if (mode === st.mode) return;
    change((s) => {
      if (mode === 'gradient') return { ...s, mode, stops: [s.solid, s.stops[1]], active: 0 };
      return { ...s, mode, solid: s.stops[s.active] };
    }, true);
  };

  if (typeof document === 'undefined') return null;
  const seg = (m: Mode, text: string) => (
    <button
      type="button"
      aria-pressed={st.mode === m}
      onClick={() => switchMode(m)}
      className={`cp-seg ${st.mode === m ? 'on' : ''}`}
    >
      {text}
    </button>
  );

  return createPortal(
    <div
      ref={box}
      role="dialog"
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onContextMenu={(e) => e.preventDefault()}
      className="color-picker"
      style={{ left: pos.left, top: pos.top, width: WIDTH }}
    >
      <div className="cp-row" style={{ justifyContent: 'space-between' }}>
        <p id={titleId} className="cp-title">
          Цвет: {label}
        </p>
        <button type="button" aria-label="Закрыть" title="Закрыть" className="cp-icon" onClick={() => finish('save')}>
          <Icon name="close" size={16} />
        </button>
      </div>

      <div className="cp-seg-group" role="group" aria-label="Тип заливки">
        {seg('solid', 'Цвет')}
        {seg('gradient', 'Градиент')}
      </div>

      {st.mode === 'gradient' && (
        <div className="cp-row" style={{ gap: 10 }}>
          {([0, 1] as const).map((i) => {
            const c = st.stops[i];
            const h = hsvToHex(c.h, c.s, c.v);
            return (
              <button
                key={i}
                type="button"
                aria-pressed={st.active === i}
                aria-label={i === 0 ? `Начальный цвет градиента ${h}` : `Конечный цвет градиента ${h}`}
                title={i === 0 ? 'Начальный цвет' : 'Конечный цвет'}
                className={`cp-chip ${st.active === i ? 'on' : ''}`}
                style={{ background: h }}
                onClick={() => pickStop(i)}
              />
            );
          })}
          <div className="cp-ring" style={{ background: css?.background }} aria-hidden>
            <Icon name="palette" size={18} style={{ color: css?.color }} />
          </div>
        </div>
      )}

      <div
        ref={square}
        role="slider"
        tabIndex={0}
        aria-label="Насыщенность и яркость"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct(cur.s)}
        aria-valuetext={`Насыщенность ${pct(cur.s)}%, яркость ${pct(cur.v)}%`}
        className="cp-square"
        style={{ backgroundColor: hsvToHex(cur.h, 1, 1) }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          e.currentTarget.focus();
          fromPointer(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture?.(e.pointerId)) fromPointer(e);
        }}
        onKeyDown={onSquareKey}
      >
        <span className="cp-thumb" style={{ left: `${cur.s * 100}%`, top: `${(1 - cur.v) * 100}%`, background: hex }} />
      </div>

      <input
        type="range"
        min={0}
        max={360}
        step={1}
        value={Math.round(cur.h)}
        aria-label="Оттенок"
        aria-valuetext={`${Math.round(cur.h)} градусов`}
        className="cp-range cp-hue"
        onChange={(e) => setColour({ ...cur, h: Number(e.target.value) })}
      />

      {st.mode === 'gradient' && (
        <label className="cp-row" style={{ gap: 10 }}>
          <span className="cp-small" style={{ minWidth: 64 }}>
            Угол {Math.round(st.angle)}°
          </span>
          <input
            type="range"
            min={0}
            max={360}
            step={1}
            value={Math.round(st.angle)}
            aria-label="Угол градиента"
            aria-valuetext={`${Math.round(st.angle)} градусов`}
            className="cp-range"
            onChange={(e) => change({ angle: Number(e.target.value) })}
          />
        </label>
      )}

      <div className="cp-row" style={{ gap: 10 }}>
        <span className="cp-dot" style={{ background: hex }} aria-hidden />
        <input
          value={hex}
          maxLength={7}
          spellCheck={false}
          autoComplete="off"
          aria-label="Цвет в формате hex"
          className="cp-hex"
          onChange={(e) => typeHex(e.target.value)}
          onBlur={submitHex}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submitHex();
            }
          }}
        />
      </div>

      {weakInk && st.mode === 'gradient' && (
        <p role="status" className="cp-small">
          Значок плохо виден на этом градиенте: выберите цвета ближе по яркости.
        </p>
      )}

      <div role="group" aria-label="Образцы" className="cp-swatches">
        {SWATCHES.map((s) => (
          <button
            key={s.hex}
            type="button"
            aria-label={`${s.name} ${s.hex}`}
            title={s.name}
            className="cp-swatch"
            style={{ background: s.hex }}
            onClick={() => setColour(hexToHsv(s.hex), true)}
          />
        ))}
      </div>

      {recent.length > 0 && (
        <div>
          <p className="cp-small" style={{ marginBottom: 6 }}>
            Недавние
          </p>
          <div role="group" aria-label="Недавние цвета" className="cp-swatches">
            {recent.map((c) => (
              <button key={c} type="button" aria-label={`Недавний цвет ${c}`} title={c} className="cp-swatch" style={{ background: isHex(c) ? c : undefined }} onClick={() => setColour(hexToHsv(c), true)} />
            ))}
          </div>
        </div>
      )}

      <button type="button" className="cp-reset" disabled={!hasOwn} onClick={reset}>
        Сбросить
      </button>
    </div>,
    document.body,
  );
}

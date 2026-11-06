'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './Icons';

export interface MenuItem {
  id: string;
  icon: IconName;
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

const EDGE = 8; // зазор до края окна, px

// Меню узла в координатах окна, в body: вне transform-слоёв графа. Не выходит за край экрана
export default function NodeMenu({ at, items, label, onClose }: { at: { x: number; y: number }; items: MenuItem[]; label: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  // Узел, с которого открыли меню (захват до того, как фокус уйдёт на пункт): туда вернётся фокус
  const [opener] = useState<Element | null>(() => (typeof document === 'undefined' ? null : document.activeElement));
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: at.x, top: at.y });
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  // Прижимаем к экрану после замера: меню у края открывается внутрь
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    setPos({
      left: Math.max(EDGE, Math.min(at.x, window.innerWidth - w - EDGE)),
      top: Math.max(EDGE, Math.min(at.y, window.innerHeight - h - EDGE)),
    });
    el.querySelector<HTMLElement>('[role=menuitem]')?.focus();
  }, [at.x, at.y, mounted]);

  const close = (restore: boolean) => {
    onClose();
    if (restore) (opener as HTMLElement | null)?.focus?.();
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  // Клик вне, прокрутка, смена размера и уход со вкладки закрывают меню
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) closeRef.current(false);
    };
    const away = () => closeRef.current(false);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('resize', away);
    window.addEventListener('blur', away);
    window.addEventListener('wheel', away, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('resize', away);
      window.removeEventListener('blur', away);
      window.removeEventListener('wheel', away);
    };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const els = Array.from(box.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? []);
    const i = els.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => {
      e.preventDefault();
      els[(n + els.length) % els.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(els.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      close(true);
    }
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={box}
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      className="node-menu"
      style={{ left: pos.left, top: pos.top, minWidth: 200, padding: 6, borderRadius: 14, fontSize: 15 }}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => {
            // Действие само решает, куда уйдёт фокус (окно удаления ловит его); меню закрывается без возврата
            onClose();
            item.onSelect();
          }}
          className={`menu-item ${item.danger ? 'danger' : ''}`}
          style={{ gap: 10, padding: '10px 12px', minHeight: 40 }}
        >
          <Icon name={item.icon} size={18} strokeWidth={1.5} />
          {item.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}

'use client';

import { cleanTitle } from '@/lib/titles';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { confirmCopy, nameMatches, type NodeMenuTarget } from '@/lib/nodeMenu';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';
const LIST_LIMIT = 8; // сколько курсов сферы показать списком, остальные свернуть в «и ещё N»

// Окно подтверждения удаления. Сфера требует ввести её название. Сбой оставляет окно открытым с повтором.
// В body, вне графа; фокус ловится внутри, при закрытии возвращается туда, где был
export default function ConfirmDelete({ target, returnFocus, onCancel, onConfirm }: { target: NodeMenuTarget; returnFocus?: Element | null; onCancel: () => void; onConfirm: () => Promise<void> }) {
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  const sending = useRef(false); // двойной Enter или клик не должен отправить удаление дважды
  const sphere = target.kind === 'sphere';
  const copy = confirmCopy(target);
  const ready = !sphere || nameMatches(typed, target.label);

  useEffect(() => {
    alive.current = true;
    // Меню уже закрылось и унесло фокус, поэтому возвращаем на узел, с которого его открыли
    opener.current = returnFocus ?? document.activeElement;
    // Для сферы начинаем с поля ввода; для остальных с «Отмены», чтобы случайный Enter ничего не удалил
    (sphere ? input.current : box.current?.querySelector<HTMLElement>('[data-cancel]'))?.focus();
    return () => {
      alive.current = false;
      (opener.current as HTMLElement | null)?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // После сбоя фокус на «Повторить»: он потерялся вместе с отключёнными кнопками
  useEffect(() => {
    if (error) retry.current?.focus();
  }, [error]);

  const confirm = async () => {
    if (busy || !ready || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (e) {
      if (!alive.current) return;
      setError(e instanceof Error && e.message ? e.message : 'Не удалось удалить. Попробуйте ещё раз.');
      setBusy(false);
    } finally {
      sending.current = false;
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (!busy) onCancel();
      return;
    }
    if (e.key !== 'Tab') return;
    // Фокус замкнут в окне
    const els = Array.from(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    if (!els.length) return;
    const first = els[0];
    const last = els[els.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !box.current?.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !box.current?.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  };

  if (typeof document === 'undefined') return null;
  const shown = target.courses.slice(0, LIST_LIMIT);
  return createPortal(
    <div
      className="confirm-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => e.preventDefault()}
        className="confirm-dialog"
        style={{ width: 'min(440px, calc(100vw - 32px))', maxHeight: 'calc(100vh - 32px)', overflowY: 'auto', borderRadius: 18, padding: 22, fontSize: 15 }}
      >
        <h2 id={titleId} style={{ fontSize: 19, fontWeight: 500 }}>
          {copy.title}
        </h2>
        <p style={{ marginTop: 6, opacity: 0.8, overflowWrap: 'anywhere' }}>«{target.label}»</p>
        {sphere && (
          <>
            {shown.length > 0 && (
              <ul style={{ marginTop: 12, paddingLeft: 18, listStyle: 'disc', opacity: 0.85 }}>
                {shown.map((c) => (
                  <li key={c.id} style={{ overflowWrap: 'anywhere' }}>
                    {cleanTitle(c.title)}
                  </li>
                ))}
                {target.courses.length > shown.length && <li style={{ listStyle: 'none', marginLeft: -18 }}>и ещё {target.courses.length - shown.length}</li>}
              </ul>
            )}
          </>
        )}
        <p style={{ marginTop: 12 }}>Это нельзя отменить. Курс исчезнет и у тех, кто на него записан.</p>

        {sphere && (
          <label style={{ display: 'block', marginTop: 14 }}>
            <span style={{ display: 'block', marginBottom: 6, opacity: 0.85 }}>Введите название сферы, чтобы подтвердить</span>
            <input
              ref={input}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  confirm();
                }
              }}
              disabled={busy}
              autoComplete="off"
              spellCheck={false}
              className="w-full confirm-input"
              style={{ padding: '10px 12px', borderRadius: 10, border: '1px solid rgb(var(--line))', background: 'transparent', color: 'inherit' }}
            />
          </label>
        )}

        {error && (
          <p role="alert" className="danger-text" style={{ marginTop: 12 }}>
            {error}
          </p>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 10, marginTop: 18 }}>
          <button
            type="button"
            data-cancel
            onClick={onCancel}
            disabled={busy}
            style={{ minHeight: 40, padding: '0 16px', borderRadius: 10, border: '1px solid rgb(var(--line))' }}
          >
            Отмена
          </button>
          <button ref={retry} type="button" onClick={confirm} disabled={!ready || busy} className="danger-btn" style={{ minHeight: 40, padding: '0 16px', borderRadius: 10 }}>
            {busy ? 'Удаляю…' : error ? 'Повторить' : copy.button}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

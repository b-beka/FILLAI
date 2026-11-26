'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from './Icons';
import { elapsedText, stageHint } from '@/lib/pending';
import { u } from '@/lib/units';

// Мелкие плашки над строкой «Изучить». На телефоне размеры не падают ниже читаемых
const FONT = `max(14px, ${u(16)})`;
const TAP = `max(36px, ${u(44)})`;

export function Banner({ role = 'status', children, action, onClose }: { role?: 'status' | 'alert'; children: ReactNode; action?: ReactNode; onClose?: () => void }) {
  return (
    <div
      role={role}
      className="panel notice absolute left-1/2 flex -translate-x-1/2 items-center text-panel-ink"
      style={{ bottom: u(180), zIndex: 17, gap: u(14), borderRadius: u(20), padding: `${u(12)} ${u(18)}`, fontSize: FONT, width: 'max-content', maxWidth: `min(${u(676)}, calc(100% - 24px))` }}
    >
      <div className="min-w-0">{children}</div>
      {action}
      {onClose && (
        <button onClick={onClose} aria-label="Закрыть" className="shrink-0 hover:opacity-70" style={{ minWidth: TAP, minHeight: TAP }}>
          <Icon name="close" size={u(18)} />
        </button>
      )}
    </div>
  );
}

export function BannerButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="shrink-0 rounded-full bg-panel-ink font-medium text-panel-on transition hover:opacity-90"
      style={{ minHeight: TAP, padding: `0 ${u(18)}` }}
    >
      {children}
    </button>
  );
}

// Идёт сборка: обычное время, таймер и подсказка по этапу. Этап угадан по времени, сервер его не сообщает
export function GenerationStatus({ topic, startedAt, resumed, onAbandon }: { topic: string; startedAt: number; resumed?: boolean; onAbandon?: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const seconds = Math.max(0, (now - startedAt) / 1000);
  return (
    <Banner action={resumed && onAbandon ? <BannerButton onClick={onAbandon}>Не ждать</BannerButton> : undefined}>
      <p className="truncate font-medium">{topic}</p>
      <p className="font-light">
        Обычно 3–5 минут · <span aria-hidden>{elapsedText(seconds)}</span>
      </p>
      <p className="font-light opacity-80">{resumed ? 'Курс собирается на сервере. ' : ''}{stageHint(seconds)}</p>
    </Banner>
  );
}

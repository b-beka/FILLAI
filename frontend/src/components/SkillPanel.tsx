'use client';

import { useEffect, useState } from 'react';
import { Icon } from './Icons';
import { TopicIcon } from '@/lib/topicIcons';
import type { Skill } from '@/lib/api';
import { STAGE, u } from '@/lib/units';

// Панель рядом с центром, в стиле TrainingPanel: уровень навыков по сферам
const W = 320;
const H = 370;

export default function SkillPanel({
  anchor,
  name,
  skills,
  overall,
  loading,
  error,
  onClose,
}: {
  anchor: { x: number; y: number };
  name: string;
  skills: Skill[];
  overall: number | null; // null, пока навыки не загружены
  loading: boolean;
  error: string | null;
  onClose: () => void;
}) {
  // Справа от центра; если не помещается — слева; не выходим за сцену
  // Сторону выбираем один раз при открытии: узел «вы» покачивается около нуля, и панель не должна прыгать
  const [right] = useState(() => anchor.x >= 0);
  const margin = 20;
  let left = right ? anchor.x + 93 : anchor.x - 93 - W;
  left = Math.min(Math.max(left, -STAGE.ox + margin), STAGE.w - STAGE.ox - W - margin);
  const top = Math.min(Math.max(anchor.y - H / 2, -STAGE.oy + margin), STAGE.h - STAGE.oy - H - 140);
  const edgeX = right ? left : left + W;

  // Полоски вырастают из нуля: первый кадр рисуем пустым, затем включаем масштаб
  const [filled, setFilled] = useState(false);
  useEffect(() => {
    setFilled(false);
    const id = requestAnimationFrame(() => setFilled(true));
    return () => cancelAnimationFrame(id);
  }, [skills]);

  return (
    <>
      <svg className="training-link absolute inset-0 h-full w-full" viewBox={`${-STAGE.ox} ${-STAGE.oy} ${STAGE.w} ${STAGE.h}`} aria-hidden>
        <line x1={anchor.x} y1={anchor.y} x2={edgeX} y2={anchor.y} stroke="var(--edge)" strokeWidth={6} strokeLinecap="round" />
      </svg>
      <section
        className="training-panel panel node-in pointer-events-auto absolute flex flex-col text-white"
        style={{
          left: u(STAGE.ox + left + W / 2),
          top: u(STAGE.oy + top + H / 2),
          width: u(W),
          height: u(H),
          transform: 'translate(-50%, -50%)',
          borderRadius: u(30),
          padding: `${u(28)} ${u(24)} ${u(20)}`,
        }}
        aria-label="Навыки"
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <button onClick={onClose} aria-label="Закрыть" className="absolute hover:opacity-70" style={{ top: u(14), right: u(18) }}>
          <Icon name="close" size={u(18)} />
        </button>
        <h2 className="truncate text-center font-light" style={{ fontSize: u(20) }} title={name}>
          Навыки: {name}
        </h2>
        {overall !== null && !loading && !error && (
          <p className="text-center font-light text-white/70" style={{ fontSize: u(14), marginTop: u(4) }}>
            Общий уровень: {overall}%
          </p>
        )}

        <div className="scroll-thin flex flex-1 flex-col overflow-y-auto" style={{ gap: u(16), marginTop: u(16) }}>
          {loading && (
            <p role="status" className="my-auto text-center font-light text-white/70" style={{ fontSize: u(16) }}>
              Считаю навыки…
            </p>
          )}
          {!loading && error && (
            <p role="alert" className="my-auto text-center font-light" style={{ fontSize: u(16) }}>
              {error}
            </p>
          )}
          {!loading && !error && skills.length === 0 && (
            <p className="my-auto text-center font-light text-white/80" style={{ fontSize: u(16) }}>
              Создайте первый курс, и здесь появятся навыки
            </p>
          )}
          {!loading &&
            !error &&
            skills.map((s) => (
              <div key={s.sphere} className="flex items-center" style={{ gap: u(14) }}>
                <span className="node flex shrink-0 items-center justify-center rounded-full" style={{ width: u(44), height: u(44) }}>
                  <TopicIcon name={s.icon} size={u(22)} strokeWidth={1.4} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between" style={{ gap: u(8), fontSize: u(16) }}>
                    <span className="truncate font-light" title={s.sphere}>
                      {s.sphere}
                    </span>
                    <span className="shrink-0 font-light text-white/70" style={{ fontSize: u(13) }}>
                      {s.level}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`${s.sphere}: ${s.level}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={s.percent}
                    className="overflow-hidden rounded-full bg-white/20"
                    style={{ height: u(6), marginTop: u(6) }}
                  >
                    <div className="skill-bar h-full w-full rounded-full bg-white" style={{ transform: `scaleX(${filled ? s.percent / 100 : 0})` }} />
                  </div>
                </div>
              </div>
            ))}
        </div>
      </section>
    </>
  );
}

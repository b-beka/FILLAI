'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Icon } from './Icons';
import type { Level } from '@/lib/api';
import { LEVELS } from '@/lib/course';
import { SPRING } from '@/lib/flightPath';
import { ACCEPT, attachHint, MAX_CHARS, truncateFile } from '@/lib/attachments';
import { u } from '@/lib/units';

// Слой «поиск»: 676×58, лупа 31 слева, справа «+» и кнопка «>» (внутри строки, на самом краю)
export default function SearchBar({
  value,
  onChange,
  onSubmit,
  disabled,
  launched,
}: {
  value: string;
  onChange: (v: string) => void;
  // from — прямоугольник стрелки на экране: откуда стартует полёт в граф
  onSubmit: (topic: string, level: Level, files: { name: string; content: string }[], from: DOMRect | null) => void;
  disabled?: boolean;
  launched?: boolean; // стрелка улетела в граф: на месте её нет, вернётся пружиной
}) {
  const [menu, setMenu] = useState(false);
  const [level, setLevel] = useState<Level>('beginner');
  const [files, setFiles] = useState<{ name: string; content: string; cut: boolean }[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const arrow = useRef<HTMLButtonElement>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const topic = value.trim();
    if (!topic || disabled) return;
    onSubmit(topic, level, files.map(({ name, content }) => ({ name, content })), arrow.current?.getBoundingClientRect() ?? null);
    setFiles([]);
    setMenu(false);
  };

  const addFiles = async (list: FileList | null) => {
    if (!list) return;
    const read = await Promise.all(
      Array.from(list).map(async (f) => ({ name: f.name, ...truncateFile(await f.text()) })),
    );
    setFiles((prev) => [...prev, ...read]);
  };

  return (
    <form
      onSubmit={submit}
      className="search pointer-events-auto absolute left-1/2 flex -translate-x-1/2 items-center"
      // Кнопка внутри строки, поэтому сама строка стоит по центру холста без отступов
      // Открытое меню уровня — поверх подсказок над строкой
      style={{ bottom: u(100), zIndex: menu ? 18 : 16 }}
    >
      <div className="relative">
        {menu && (
          <div
            className="panel absolute bottom-full right-0 text-panel-ink"
            style={{ marginBottom: u(14), width: u(320), borderRadius: u(24), padding: u(20), fontSize: u(16) }}
          >
            <p className="font-light text-panel-ink/80" style={{ marginBottom: u(10) }}>
              Уровень
            </p>
            <div className="flex flex-wrap" style={{ gap: u(8), marginBottom: u(18) }}>
              {LEVELS.map((l) => (
                <button
                  type="button"
                  key={l.id}
                  onClick={() => setLevel(l.id)}
                  className={`rounded-full border transition ${level === l.id ? 'border-panel-ink bg-panel-ink text-panel-on' : 'border-panel-ink/50 hover:border-panel-ink'}`}
                  style={{ padding: `${u(6)} ${u(14)}` }}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => fileInput.current?.click()} className="flex items-center font-light hover:text-panel-ink" style={{ gap: u(10) }}>
              <Icon name="clip" size={u(20)} /> Прикрепить материалы {attachHint()}
            </button>
            {files.length > 0 && (
              <ul className="font-light text-panel-ink/80" style={{ marginTop: u(10), fontSize: u(14) }}>
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className={f.cut ? '' : 'truncate'}>
                    {f.name}
                    {f.cut && <span role="status"> — обрезан до {MAX_CHARS.toLocaleString('ru-RU')} знаков, остальное не учтётся</span>}
                  </li>
                ))}
              </ul>
            )}
            <input ref={fileInput} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => addFiles(e.target.files)} />
          </div>
        )}

        <label className={`search-field relative flex items-center rounded-full bg-field text-field-ink ${launched ? 'charged' : ''}`} style={{ width: `max(${u(676)}, min(340px, calc(100vw - 32px)))`, height: `max(40px, ${u(58)})`, paddingLeft: u(19), paddingRight: u(7) }}>
          <Icon name="search" size={u(31)} strokeWidth={2} className="shrink-0" />
          <input
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="Например: логарифмы для ЕНТ"
            aria-label="Что хотите изучить?"
            className="min-w-0 flex-1 bg-transparent font-normal outline-none placeholder:text-field-ink/60"
            style={{ marginLeft: u(19), fontSize: u(20) }}
            disabled={disabled}
          />
          <button
            type="button"
            onClick={() => setMenu((m) => !m)}
            aria-label={`Уровень: ${LEVELS.find((l) => l.id === level)?.label}. Изменить уровень и материалы`}
            aria-expanded={menu}
            className="level-chip shrink-0 rounded-full border border-field-ink/40 font-light transition hover:border-field-ink"
            // На телефоне подпись не мельче 12px и кнопка не ниже 28px, чтобы читалась и попадала под палец
            style={{ marginRight: u(10), padding: `max(4px, ${u(4)}) max(10px, ${u(12)})`, fontSize: `max(12px, ${u(15)})`, minHeight: 28 }}
          >
            {LEVELS.find((l) => l.id === level)?.label}
            {files.length > 0 && ` · файлов: ${files.length}`}
          </button>
          <button
            type="button"
            onClick={() => setMenu((m) => !m)}
            aria-label="Уровень и материалы"
            aria-expanded={menu}
            className={`shrink-0 transition hover:opacity-70 ${menu ? 'rotate-45' : ''}`}
            style={{ marginRight: u(10) }}
          >
            <Icon name="plus" size={u(26)} strokeWidth={1.4} />
          </button>
          <button
            ref={arrow}
            type="submit"
            disabled={disabled || !value.trim()}
            aria-label="Создать курс"
            className="flex shrink-0 items-center justify-center rounded-full bg-field-ink text-field transition hover:brightness-95 disabled:opacity-50"
            // Инлайн, а не классом: иначе перебьёт disabled:opacity-50. Кнопка остаётся на месте и в порядке фокуса
            style={{
              width: u(44),
              height: u(44),
              opacity: launched ? 0 : undefined,
              transform: launched ? 'scale(0.3)' : undefined,
              transition: launched ? 'none' : `transform 420ms ${SPRING}, opacity 140ms, filter 150ms`,
            }}
          >
            <Icon name="chevron" size={u(24)} strokeWidth={1.6} />
          </button>
        </label>
      </div>
    </form>
  );
}

'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import PageFrame, { ghostButton } from '@/components/PageFrame';
import { useAuth } from '@/lib/auth';
import { BLUR_MAX, BLUR_MIN, REFRACTION_MAX, REFRACTION_MIN, THEMES, usePreferences, type GraphMode } from '@/lib/preferences';
import { browserRefracts } from '@/lib/glass';

const MODES: { id: GraphMode; label: string; hint: string }[] = [
  { id: 'free', label: 'Свободный', hint: 'Узлы остаются там, куда вы их поставили.' },
  { id: 'fixed', label: 'Фиксированный', hint: 'Узлы стремятся отдалиться друг от друга и занимают расчётные места. Ручная расстановка сохраняется.' },
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mb-10">
      <h2 id={id} className="mb-2 text-lg font-normal text-ink">
        {title}
      </h2>
      <div className="border-t border-line">{children}</div>
    </section>
  );
}

// Стандартная строка: подпись слева, элемент управления справа; на телефоне друг под другом
function Row({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-b border-line py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
      <div className="min-w-0 sm:max-w-sm">
        <label htmlFor={htmlFor} className="block text-base font-normal text-ink">
          {label}
        </label>
        {hint && <p className="mt-1 text-sm font-light text-ink/75">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export default function SettingsPage() {
  const { user, loading, logout } = useAuth();
  const { prefs, update, saveError } = usePreferences();
  const [cleared, setCleared] = useState(false);
  // Поддержку узнаём только в браузере: на сервере разметка должна совпасть
  const [refracts, setRefracts] = useState<boolean | null>(null);
  useEffect(() => setRefracts(browserRefracts()), []);
  const hasPositions = Object.keys(prefs.positions).length > 0;

  return (
    <PageFrame title="Настройки">
      {saveError && (
        <p role="status" className="mb-6 rounded-xl border border-line px-4 py-3 text-sm font-light text-ink">
          {saveError}
        </p>
      )}

      <Section id="s-look" title="Внешний вид">
        <Row label="Тема" hint="Применяется сразу и запоминается в этом браузере.">
          <div role="radiogroup" aria-label="Тема" className="flex flex-wrap gap-2">
            {THEMES.map((t) => (
              <label key={t.id} className="relative cursor-pointer">
                <input
                  type="radio"
                  name="theme"
                  value={t.id}
                  checked={prefs.theme === t.id}
                  onChange={() => update({ theme: t.id })}
                  className="peer sr-only"
                />
                <span className="flex items-center gap-2 rounded-full px-3 py-2 text-sm font-light text-ink ring-1 ring-line transition peer-checked:ring-2 peer-checked:ring-ink peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink">
                  <span className="h-5 w-5 shrink-0 rounded-full ring-1 ring-ink/40" style={{ background: t.swatch }} aria-hidden />
                  {t.label}
                </span>
              </label>
            ))}
          </div>
        </Row>
        {prefs.theme === 'glass' && (
          <Row label="Размытие стекла" hint="Чем больше, тем мягче фон за панелями." htmlFor="glass-blur">
            <div className="flex items-center gap-3">
              <input
                id="glass-blur"
                type="range"
                min={BLUR_MIN}
                max={BLUR_MAX}
                step={1}
                value={prefs.glassBlur}
                onChange={(e) => update({ glassBlur: Number(e.target.value) })}
                aria-valuetext={`${prefs.glassBlur} пикселей`}
                className="w-48 accent-[rgb(var(--ink))]"
              />
              <output htmlFor="glass-blur" className="w-10 text-right text-sm font-light tabular-nums text-ink">
                {prefs.glassBlur}
              </output>
            </div>
          </Row>
        )}
        {prefs.theme === 'glass' && (
          <Row
            label="Преломление"
            hint={
              refracts === null
                ? 'Насколько края стекла изгибают фон.'
                : refracts
                  ? 'Насколько края стекла изгибают фон. Заметнее при небольшом размытии. 0 выключает.'
                  : 'Насколько края стекла изгибают фон. В этом браузере работает только размытие: преломление есть в Chrome и Edge.'
            }
            htmlFor="glass-refraction"
          >
            <div className="flex items-center gap-3">
              <input
                id="glass-refraction"
                type="range"
                min={REFRACTION_MIN}
                max={REFRACTION_MAX}
                step={1}
                value={prefs.glassRefraction}
                onChange={(e) => update({ glassRefraction: Number(e.target.value) })}
                aria-valuetext={prefs.glassRefraction === 0 ? 'выключено' : `${prefs.glassRefraction} из 100`}
                className="w-48 accent-[rgb(var(--ink))]"
              />
              <output htmlFor="glass-refraction" className="w-10 text-right text-sm font-light tabular-nums text-ink">
                {prefs.glassRefraction}
              </output>
            </div>
          </Row>
        )}
      </Section>

      <Section id="s-graph" title="Граф">
        <Row label="Режим графа">
          <div role="radiogroup" aria-label="Режим графа" className="flex flex-col gap-2 sm:max-w-xs">
            {MODES.map((m) => (
              <label key={m.id} className="relative cursor-pointer">
                <input
                  type="radio"
                  name="graph-mode"
                  value={m.id}
                  checked={prefs.graphMode === m.id}
                  onChange={() => update({ graphMode: m.id })}
                  className="peer sr-only"
                />
                <span className="block rounded-xl px-4 py-3 ring-1 ring-line transition peer-checked:ring-2 peer-checked:ring-ink peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink">
                  <span className="block text-sm font-normal text-ink">{m.label}</span>
                  <span className="mt-0.5 block text-sm font-light text-ink/75">{m.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </Row>
        <Row label="Расстановка" hint="Сбрасывает все ручные позиции узлов, граф снова расставится сам.">
          <button
            type="button"
            className={ghostButton}
            disabled={!hasPositions}
            onClick={() => {
              update({ positions: {} });
              setCleared(true);
            }}
          >
            Вернуть граф к авторасстановке
          </button>
          <p role="status" className="mt-2 text-sm font-light text-ink/75">
            {cleared && !hasPositions ? 'Позиции сброшены.' : ''}
          </p>
        </Row>
      </Section>

      <Section id="s-account" title="Аккаунт">
        {loading ? (
          <p className="py-4 text-sm font-light text-ink/75">Загрузка…</p>
        ) : user ? (
          <>
            <Row label="Имя">
              <span className="text-base font-light text-ink">{user.full_name || '—'}</span>
            </Row>
            <Row label="Логин" hint="Настройки сохраняются в аккаунте и доступны с других устройств.">
              <span className="text-base font-light text-ink">{user.username}</span>
            </Row>
            <Row label="Выйти из аккаунта">
              <button type="button" className={ghostButton} onClick={logout}>
                Выйти
              </button>
            </Row>
          </>
        ) : (
          <Row label="Вы не вошли" hint="Внешний вид сохраняется только в этом браузере. Войдите, чтобы он был везде.">
            <Link href="/login" className={ghostButton}>
              Войти
            </Link>
          </Row>
        )}
      </Section>
    </PageFrame>
  );
}

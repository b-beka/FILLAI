'use client';

import { Suspense, useCallback, useState, type ReactNode } from 'react';
import Sidebar from './Sidebar';
import GlassFilter from './GlassFilter';
import { Icon } from './Icons';
import { AuthProvider } from '@/lib/auth';
import { CoursesProvider } from '@/lib/courses';
import { PreferencesProvider } from '@/lib/preferences';

export default function Shell({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const close = useCallback(() => setMenu(false), []);

  return (
    <AuthProvider>
      <PreferencesProvider>
      {/* Фильтр преломления для темы «Стекло» */}
      <GlassFilter />
      <CoursesProvider>
        <div className="flex h-dvh overflow-hidden">
          <Suspense>
            <Sidebar open={menu} onClose={close} />
          </Suspense>
          {/* Луч живёт только на главной (слой в page.tsx), здесь спокойный фон темы */}
          <main className="bg-flat relative min-w-0 flex-1 overflow-hidden">
            <button
              onClick={() => setMenu(true)}
              className="absolute left-4 top-4 z-20 rounded-full bg-side/80 p-2 text-ink md:hidden"
              aria-label="Открыть меню"
            >
              <Icon name="panel" size={22} />
            </button>
            {children}
          </main>
        </div>
      </CoursesProvider>
      </PreferencesProvider>
    </AuthProvider>
  );
}

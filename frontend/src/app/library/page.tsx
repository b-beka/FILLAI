'use client';

import { cleanTitle } from '@/lib/titles';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { usePreferences } from '@/lib/preferences';
import { forgetLast } from '@/lib/courseNav';
import PageFrame, { Card, Empty, button } from '@/components/PageFrame';
import { Icon } from '@/components/Icons';
import ConfirmDelete from '@/components/ConfirmDelete';
import { api, ApiError, type Course } from '@/lib/api';
import { canPrune, pruneStale, type NodeMenuTarget } from '@/lib/nodeMenu';
import { useAuth } from '@/lib/auth';
import { useCourses } from '@/lib/courses';
import { LEVELS } from '@/lib/course';

// «Тут хранится вся история и курсы, с которыми пользователь взаимодействовал» — презентация
export default function LibraryPage() {
  const { user, loading: authLoading } = useAuth();
  const { courses, loading, reload } = useCourses();
  const { prefs, update } = usePreferences();
  const prefsRef = useRef(prefs); // свежие настройки на момент чистки, а не на момент рендера
  prefsRef.current = prefs;
  const coursesRef = useRef(courses);
  coursesRef.current = courses;

  // Окно подтверждения того же вида, что и на графе: сбой остаётся в окне с «Повторить»
  const [deleting, setDeleting] = useState<NodeMenuTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const opener = useRef<Element | null>(null);

  const ask = (c: Course) => {
    opener.current = document.activeElement;
    setNotice(null);
    setDeleting({ kind: 'course', label: cleanTitle(c.title), categoryId: null, courses: [c], nodeIds: [`c-${c.id}`] });
  };

  const confirmDelete = async (c: Course) => {
    try {
      await api.deleteCourse(c.id);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e;
    }
    // Удаление уже прошло: сбой обновления окну не показываем (повтор дал бы 404)
    const before = coursesRef.current.length;
    let fresh: Course[] | null = null;
    try {
      fresh = await reload();
    } catch {
      setNotice('Курс удалён, но список не обновился. Обновите страницу.');
    }
    // Позиции и цвета удалённого курса убираем только после успешной перезагрузки
    if (fresh && canPrune({ signedIn: !!user, reloaded: true, before, fresh })) {
      const pruned = pruneStale(fresh, prefsRef.current.positions, prefsRef.current.nodeStyles);
      if (pruned.changed) update({ positions: pruned.positions, nodeStyles: pruned.nodeStyles });
    }
    try {
      forgetLast(window.localStorage, c.id);
    } catch {}
    setDeleting(null);
  };

  return (
    <PageFrame title="Библиотека">
      {notice && (
        <p role="alert" className="mb-4 rounded-2xl bg-black/20 px-4 py-3 text-sm font-light text-ink ring-1 ring-white/10">
          {notice}
        </p>
      )}
      {!authLoading && !user ? (
        <Empty>
          <Link href="/login" className="underline">
            Войдите
          </Link>
          , чтобы видеть свои курсы
        </Empty>
      ) : loading && !courses.length ? (
        <Empty>Загружаю…</Empty>
      ) : !courses.length ? (
        <div className="py-12 text-center">
          <p className="mb-5 font-light text-ink/70">Пока пусто. Задайте первую тему в строке «Изучить».</p>
          <Link href="/" className={button}>
            Изучить тему
          </Link>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {courses.map((c) => {
            const lessons = (c.modules ?? []).reduce((n, m) => n + m.lessons.length, 0);
            return (
              <Card key={c.id} className="flex flex-col">
                <Link href={`/course/${c.id}`} className="mb-2 text-lg hover:underline">
                  {cleanTitle(c.title)}
                </Link>
                {c.description && <p className="mb-4 line-clamp-2 text-sm font-light text-ink/70">{c.description}</p>}
                <div className="mt-auto flex items-center justify-between gap-3 text-xs font-light text-ink/60">
                  <span>
                    {[LEVELS.find((l) => l.id === c.level)?.label, `${c.modules?.length ?? 0} мод.`, `${lessons} ур.`, new Date(c.created_at).toLocaleDateString('ru-RU')]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <span className="flex gap-3">
                    <Link href={`/?course=${c.id}`} className="hover:text-ink" title="Показать на графе" aria-label="Показать на графе">
                      <Icon name="map" size={18} />
                    </Link>
                    <button onClick={() => ask(c)} className="hover:text-ink" title="Удалить" aria-label={`Удалить курс «${cleanTitle(c.title)}»`}>
                      <Icon name="trash" size={18} />
                    </button>
                  </span>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {deleting && <ConfirmDelete target={deleting} returnFocus={opener.current} onCancel={() => setDeleting(null)} onConfirm={() => confirmDelete(deleting.courses[0])} />}
    </PageFrame>
  );
}

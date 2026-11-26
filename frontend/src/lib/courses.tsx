'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type Course, type Level } from './api';
import { useAuth } from './auth';
import { clearPending, decide, loadPending, POLL_MS, RESUMED_GIVE_UP_MS, savePending, titleBadge, type PendingRecord } from './pending';

interface Pending {
  topic: string;
  level: Level;
  startedAt: number;
  knownIds?: string[];
  error?: string;
  resumed?: boolean; // найдено после перезагрузки: запроса в этой вкладке уже нет
}

type Files = { name: string; content: string }[];

interface CoursesState {
  courses: Course[];
  loading: boolean;
  loaded: boolean; // список получен с сервера; пустой courses без этого флага ничего не значит
  pending: Pending | null;
  ready: string | null; // id курса, который дособрался, пока страницу перезагружали
  reload: () => Promise<Course[]>; // свежий список, чтобы не ждать перерисовки
  generate: (topic: string, level: Level, files?: Files) => Promise<string | null>;
  retry: () => Promise<string | null>; // та же тема и уровень после сбоя
  dismissError: () => void;
  dismissReady: () => void;
  abandon: () => void; // «Не ждать»: забыть незавершённую сборку после перезагрузки и освободить строку
}

const CoursesContext = createContext<CoursesState | null>(null);

const store = () => (typeof window === 'undefined' ? null : window.localStorage);

export function CoursesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ? String(user.id) : null;
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [ready, setReady] = useState<string | null>(null);
  const inflight = useRef(false); // запрос идёт в этой вкладке: опрашивать не нужно
  const lastFiles = useRef<Files>([]);
  const coursesRef = useRef<Course[]>([]);
  coursesRef.current = courses;
  const ownerRef = useRef(userId); // чей сейчас аккаунт: ответ прошлого аккаунта состояние не трогает
  const prevUser = useRef<string | null>(null);
  const stopPoll = useRef<(() => void) | null>(null); // останавливает опрос списка после перезагрузки

  const reload = useCallback(async () => {
    setLoaded(false);
    if (!user) {
      setCourses([]);
      return [];
    }
    setLoading(true);
    try {
      const list = await api.myCourses();
      setCourses(list);
      setLoaded(true);
      return list;
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    reload().catch(() => undefined);
  }, [reload]);

  // Смена или выход из аккаунта: плашка, таймер и отметка вкладки чужого аккаунта не остаются
  useEffect(() => {
    const prev = prevUser.current;
    if (prev && !userId) {
      const s = store();
      if (s) clearPending(s, prev);
    }
    prevUser.current = userId;
    ownerRef.current = userId;
    inflight.current = false;
    setPending(null);
    setReady(null);
  }, [userId]);

  const forget = useCallback(() => {
    const s = store();
    if (s && userId) clearPending(s, userId);
  }, [userId]);

  const generate = useCallback(
    async (topic: string, level: Level, files: Files = []) => {
      const owner = userId;
      const rec: PendingRecord = { topic, level, startedAt: Date.now(), knownIds: coursesRef.current.map((c) => c.id) };
      lastFiles.current = files;
      setReady(null);
      setPending(rec);
      inflight.current = true;
      const s = store();
      if (s && userId) savePending(s, userId, rec);
      try {
        const res = await api.generate(topic, level, files);
        if (!res.success || !res.course) throw new Error(res.error || 'Не удалось собрать курс. Попробуйте ещё раз.');
        forget();
        if (ownerRef.current !== owner) return null;
        await reload();
        setPending(null);
        return res.course.id;
      } catch (e) {
        forget();
        if (ownerRef.current !== owner) return null;
        setPending({ ...rec, error: e instanceof Error ? e.message : 'Не удалось собрать курс. Попробуйте ещё раз.' });
        return null;
      } finally {
        inflight.current = false;
      }
    },
    [reload, userId, forget],
  );

  const retry = useCallback(async () => {
    if (!pending) return null;
    // Сервер мог дособрать курс, пока человек смотрел на ошибку: сначала смотрим список, чтобы не собрать дубль
    try {
      const list = await api.myCourses();
      const d = decide(pending, list, Date.now());
      if (d.kind === 'ready') {
        setCourses(list);
        setLoaded(true);
        forget();
        setPending(null);
        setReady(d.id);
        return null;
      }
    } catch {
      // список недоступен: собираем заново
    }
    return generate(pending.topic, pending.level, lastFiles.current);
  }, [pending, generate, forget]);

  // Страницу перезагрузили, пока курс собирался: показываем ожидание и спрашиваем список, пока курс не появится
  useEffect(() => {
    const s = store();
    if (!s || !userId || inflight.current) return;
    const rec = loadPending(s, userId);
    if (!rec) return;
    setPending({ ...rec, resumed: true });
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (!alive || inflight.current) return;
      try {
        const list = await api.myCourses();
        if (!alive) return;
        const d = decide(rec, list, Date.now(), RESUMED_GIVE_UP_MS);
        if (d.kind === 'ready') {
          setCourses(list);
          setLoaded(true);
          clearPending(s, userId);
          setPending(null);
          setReady(d.id);
          return;
        }
        if (d.kind === 'gaveup') {
          clearPending(s, userId);
          setPending({ ...rec, resumed: true, error: 'Похоже, не получилось.' });
          return;
        }
      } catch {
        // сеть мигнула: попробуем в следующий раз
      }
      if (alive) timer = setTimeout(tick, POLL_MS);
    };
    const stop = () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
    stopPoll.current = stop;
    tick();
    return () => {
      stop();
      if (stopPoll.current === stop) stopPoll.current = null;
    };
  }, [userId]);

  // Отметка в заголовке вкладки, пока курс собирается или дособрался
  const badge = pending && !pending.error ? 'pending' : ready ? 'ready' : null;
  useEffect(() => {
    if (!badge) return;
    const base = document.title;
    document.title = titleBadge(base, badge);
    return () => {
      document.title = titleBadge(document.title, null);
    };
  }, [badge]);

  const dismissError = useCallback(() => setPending(null), []);
  const dismissReady = useCallback(() => setReady(null), []);
  const abandon = useCallback(() => {
    stopPoll.current?.();
    forget();
    setPending((p) => (p?.resumed ? null : p));
  }, [forget]);

  return (
    <CoursesContext.Provider value={{ courses, loading, loaded, pending, ready, reload, generate, retry, dismissError, dismissReady, abandon }}>
      {children}
    </CoursesContext.Provider>
  );
}

export function useCourses() {
  const ctx = useContext(CoursesContext);
  if (!ctx) throw new Error('useCourses вне CoursesProvider');
  return ctx;
}

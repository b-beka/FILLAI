'use client';

import { cleanTitle } from '@/lib/titles';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import PageFrame, { Card, Empty, button, ghostButton } from '@/components/PageFrame';
import { Icon, type IconName } from '@/components/Icons';
import { api, ApiError, type Course, type GradeResult, type Lesson, type Module, type TestQuestion } from '@/lib/api';
import { parseLesson, youtubeId } from '@/lib/course';
import { waitHint } from '@/lib/testWait';
import { loadModuleTest, LOGIN_FOR_TEST } from '@/lib/moduleTest';
import { useAuth } from '@/lib/auth';
import { canToggleVisibility, SHARE_NOTE, visibilityHint } from '@/lib/visibility';
import { loadLast, nextStep, normalizeTab, progressView, saveLast } from '@/lib/courseNav';

const TABS: { id: string; label: string; icon: IconName }[] = [
  { id: 'theory', label: 'Теория', icon: 'theory' },
  { id: 'video', label: 'Видео', icon: 'video' },
  { id: 'practice', label: 'Практика', icon: 'task' },
];

function CourseView() {
  const id = useParams<{ id: string }>()?.id ?? '';
  const params = useSearchParams();
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id;
  const [course, setCourse] = useState<Course | null>(null);
  const [error, setError] = useState('');
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [visibilityError, setVisibilityError] = useState('');
  // Прогресс с сервера: пройденные уроки и общее число
  const [serverProgress, setServerProgress] = useState<{ completed_lesson_ids: string[]; total_lessons: number } | null>(null);
  const [notice, setNotice] = useState<'login' | 'private' | 'failed' | ''>('');
  // Вкладки, которые уже открывали: они остаются смонтированными и скрытыми, чтобы не терять ответы и тест
  const [visited, setVisited] = useState<Set<string>>(new Set());

  const rawTab = params?.get('tab') ?? '';
  // Старые ссылки ?tab=task и ?tab=test открывают Практику на нужной главе
  const { tab, chapter } = normalizeTab(rawTab);
  const moduleIdx = Number(params?.get('m') || 0);
  const hasPosition = !!(params?.has('m') || params?.has('tab'));

  useEffect(() => {
    api
      .course(id)
      .then(setCourse)
      .catch((e) => setError(e.message));
  }, [id]);

  const modules = useMemo(() => (course?.modules ?? []).slice().sort((a, b) => a.order - b.order), [course]);
  const mod = modules[moduleIdx] ?? modules[0];
  const here = `/course/${id}?m=${moduleIdx}&tab=${tab}`;

  // Ссылка без места (например «Поделиться») открывает там, где остановились
  useEffect(() => {
    if (!course || hasPosition || !modules.length) return;
    const last = loadLast(localStorage, id, modules.length);
    if (last) router.replace(`/course/${id}?m=${last.m}&tab=${last.chapter ?? last.tab}`, { scroll: false });
  }, [course, hasPosition, modules.length, id, router]);

  // Запоминаем место только после того, как оно явно выбрано
  useEffect(() => {
    if (course && hasPosition && modules.length) saveLast(localStorage, id, Math.min(moduleIdx, modules.length - 1), tab);
  }, [course, hasPosition, modules.length, id, moduleIdx, tab]);

  // Ссылка на главу Практики (?tab=task / ?tab=test): прокручиваем к ней после показа панели
  const modId = mod?.id;
  useEffect(() => {
    if (!chapter || !modId) return;
    const frame = requestAnimationFrame(() => {
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      document.getElementById(`practice-${chapter}-${modId}`)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [chapter, modId]);

  useEffect(() => {
    if (mod) setVisited((v) => (v.has(`${mod.id}:${tab}`) ? v : new Set(v).add(`${mod.id}:${tab}`)));
  }, [mod, tab]);

  // Прогресс: 401 — нужен вход; 404 — ещё не записан, записываем (публичный курс или свой)
  useEffect(() => {
    if (!course || authLoading) return;
    if (!userId) {
      setNotice('login');
      return;
    }
    let alive = true;
    const total = modules.reduce((n, m) => n + m.lessons.length, 0);
    // Не записан: прогресс ноль, запись — при первой отметке урока (403 обрабатывается там)
    const load = async () => {
      try {
        const p = await api.progress(course.id);
        if (alive) setServerProgress({ completed_lesson_ids: p.completed_lesson_ids ?? [], total_lessons: p.total_lessons });
      } catch (e) {
        if (!alive) return;
        if (e instanceof ApiError && e.status === 401) return setNotice('login');
        if (e instanceof ApiError && e.status === 404) setServerProgress({ completed_lesson_ids: [], total_lessons: total });
      }
    };
    load();
    return () => {
      alive = false;
    };
  }, [course, userId, authLoading, modules]);

  // Автор включает и выключает показ курса в Сообществе
  const toggleVisibility = async () => {
    if (!course || savingVisibility) return;
    setSavingVisibility(true);
    setVisibilityError('');
    try {
      const updated = await api.setCoursePublic(course.id, !course.is_public);
      setCourse((c) => (c ? { ...c, is_public: updated.is_public } : c));
    } catch (e) {
      setVisibilityError(e instanceof ApiError ? e.message : 'Не удалось изменить видимость');
    } finally {
      setSavingVisibility(false);
    }
  };

  const go = (next: { m?: number; tab?: string }) =>
    router.replace(`/course/${id}?m=${next.m ?? moduleIdx}&tab=${next.tab ?? tab}`, { scroll: false });

  // Отметка урока: 401 — просим войти, 403 — записываем в курс и повторяем один раз
  const completeLesson = async (lesson: Lesson) => {
    if (!user) {
      setNotice('login');
      return;
    }
    try {
      try {
        await api.completeLesson(lesson.id);
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 403) throw e;
        await api.enroll(id);
        await api.completeLesson(lesson.id);
      }
      setServerProgress((p) => ({
        completed_lesson_ids: [...new Set([...(p?.completed_lesson_ids ?? []), lesson.id])],
        total_lessons: p?.total_lessons ?? modules.reduce((n, m) => n + m.lessons.length, 0),
      }));
      setNotice('');
    } catch (e) {
      setNotice(e instanceof ApiError ? (e.status === 401 ? 'login' : e.status === 403 ? 'private' : 'failed') : 'failed');
    }
  };

  if (error) return <PageFrame title="Курс">{<Empty>{error === 'Course not found' ? 'Курс не найден или закрыт автором' : error}</Empty>}</PageFrame>;
  if (!course) return <PageFrame title="Курс">{<Empty>Загружаю курс…</Empty>}</PageFrame>;

  const progress = progressView(serverProgress);
  const step = mod ? nextStep(modules.length, modules.indexOf(mod), tab) : null;

  return (
    <PageFrame
      title={cleanTitle(course.title)}
      aside={
        <Link href={`/?course=${course.id}`} className={ghostButton}>
          <Icon name="back" size={16} /> К графу
        </Link>
      }
    >
      {course.description && <p className="-mt-4 mb-4 font-light text-ink/75">{course.description}</p>}

      {canToggleVisibility(course.created_by, userId) && (
        <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            type="button"
            role="switch"
            aria-checked={!!course.is_public}
            disabled={savingVisibility}
            onClick={toggleVisibility}
            className={`${course.is_public ? button : ghostButton}`}
          >
            <Icon name="community" size={18} /> Показывать в Сообществе
          </button>
          <p className="text-sm font-light text-ink/80" role="status">
            {visibilityError || visibilityHint(!!course.is_public)}. {SHARE_NOTE}.
          </p>
        </div>
      )}

      {serverProgress && progress.total > 0 && (
        <div className="mb-5">
          <p className="mb-1.5 text-sm font-light text-ink/80">{progress.label}</p>
          <div
            role="progressbar"
            aria-label="Пройдено уроков"
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.done.size}
            aria-valuetext={progress.label}
            className="progress-track h-2 overflow-hidden rounded-full"
          >
            <div
              className="progress-fill h-full origin-left rounded-full transition-transform motion-reduce:transition-none"
              style={{ transform: `scaleX(${progress.percent / 100})` }}
            />
          </div>
        </div>
      )}

      {notice === 'login' && (
        <p role="status" className="mb-5 rounded-2xl bg-black/25 px-4 py-3 text-sm ring-1 ring-white/15">
          Войдите, чтобы сохранять прогресс.{' '}
          <Link href={`/login?next=${encodeURIComponent(here)}`} className="underline">
            Войти
          </Link>
        </p>
      )}
      {notice === 'private' && (
        <p role="alert" className="mb-5 rounded-2xl bg-black/25 px-4 py-3 text-sm ring-1 ring-white/15">
          Прогресс не сохраняется: курс закрыт автором, и записаться в него нельзя. Читать и проходить задания можно.
        </p>
      )}

      {notice === 'failed' && (
        <p role="alert" className="mb-5 rounded-2xl bg-black/25 px-4 py-3 text-sm ring-1 ring-white/15">
          Не удалось сохранить, попробуйте ещё раз.
        </p>
      )}

      {modules.length > 1 && (
        <div className="mb-5 flex flex-wrap gap-2">
          {modules.map((m, i) => (
            <button
              key={m.id}
              onClick={() => go({ m: i })}
              className={`rounded-full px-4 py-1.5 text-sm transition ${
                m.id === mod?.id ? 'bg-field text-field-ink' : 'font-light text-ink ring-1 ring-white/25 hover:ring-white/60'
              }`}
            >
              {i + 1}. {cleanTitle(m.title)}
            </button>
          ))}
        </div>
      )}

      <div role="tablist" className="mb-6 flex gap-1 rounded-full bg-black/20 p-1 ring-1 ring-white/10">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            id={`tab-${t.id}`}
            aria-controls={tab === t.id ? `panel-${t.id}` : undefined}
            aria-selected={tab === t.id}
            aria-label={t.label}
            onClick={() => go({ tab: t.id })}
            className={`flex flex-1 flex-col items-center justify-center gap-0.5 rounded-full py-2 text-sm transition sm:flex-row sm:gap-2 sm:py-2.5 ${
              tab === t.id ? 'bg-white/90 text-[#202020]' : 'font-light text-ink'
            }`}
          >
            <Icon name={t.icon} size={18} />
            <span className="text-[11px] leading-none sm:text-sm">{t.label}</span>
          </button>
        ))}
      </div>

      {!mod ? (
        <Empty>В курсе пока нет модулей</Empty>
      ) : (
        <>
          {modules.map((m) =>
            TABS.map((t) => {
              const active = m.id === mod.id && t.id === tab;
              if (!active && !visited.has(`${m.id}:${t.id}`)) return null;
              // Видео не держим в фоне: иначе ролик играет скрытым. Остальные вкладки живут скрытыми
              if (!active && t.id === 'video') return null;
              return (
                <div
                  key={`${m.id}:${t.id}`}
                  hidden={!active}
                  role="tabpanel"
                  id={active ? `panel-${t.id}` : undefined}
                  aria-labelledby={active ? `tab-${t.id}` : undefined}
                >
                  {t.id === 'video' ? (
                    <Videos lessons={m.lessons} />
                  ) : t.id === 'practice' ? (
                    <Practice course={course} module={m} here={here} />
                  ) : (
                    <Theory lessons={m.lessons} done={progress.done} onComplete={completeLesson} />
                  )}
                </div>
              );
            }),
          )}
          {step && (
            <div className="mt-6 flex justify-end">
              <button
                onClick={() => {
                  go({ m: step.m, tab: step.tab });
                  window.scrollTo({ top: 0 });
                }}
                className={button}
              >
                Следующий шаг: {step.nextModule ? cleanTitle(modules[step.m]?.title) || step.label : step.label}
              </button>
            </div>
          )}
        </>
      )}
    </PageFrame>
  );
}

function Theory({ lessons, done, onComplete }: { lessons: Lesson[]; done: Set<string>; onComplete: (lesson: Lesson) => void }) {
  if (!lessons.length) return <Empty>В модуле нет уроков</Empty>;

  return (
    <div className="space-y-5">
      {lessons.map((lesson, i) => {
        const { text } = parseLesson(lesson);
        return (
          <Card key={lesson.id}>
            <div className="mb-3 flex items-baseline justify-between gap-4">
              <h2 className="text-xl font-normal">
                {i + 1}. {cleanTitle(lesson.title)}
              </h2>
              {lesson.duration_minutes ? <span className="shrink-0 text-sm font-light text-ink/60">{lesson.duration_minutes} мин</span> : null}
            </div>
            <div className="prose-fill">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{text || '_Конспект пока пуст_'}</ReactMarkdown>
            </div>
            <div className="mt-5">
              <button onClick={() => onComplete(lesson)} disabled={done.has(lesson.id)} className={done.has(lesson.id) ? ghostButton : button}>
                <Icon name="task" size={18} /> {done.has(lesson.id) ? 'Пройдено' : 'Отметить как пройдено'}
              </button>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function Videos({ lessons }: { lessons: Lesson[] }) {
  const videos = lessons.flatMap((l) => parseLesson(l).videos.map((v) => ({ ...v, lesson: cleanTitle(l.title) })));
  if (!videos.length) return <Empty>Для этого модуля видео не подобраны</Empty>;
  return (
    <div className="grid gap-5 md:grid-cols-2">
      {videos.map((v, i) => {
        const vid = youtubeId(v.url);
        return (
          <Card key={`${v.url}-${i}`} className="!p-3">
            {vid ? (
              <iframe
                className="aspect-video w-full rounded-2xl"
                src={`https://www.youtube-nocookie.com/embed/${vid}`}
                title={v.title}
                allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                loading="lazy"
              />
            ) : (
              <a href={v.url} target="_blank" rel="noreferrer" className="block rounded-2xl bg-black/30 p-6 underline">
                Открыть видео
              </a>
            )}
            <p className="mt-3 px-2 text-sm">{v.title}</p>
            <p className="px-2 pb-1 text-xs font-light text-ink/60">{[v.channel, v.lesson].filter(Boolean).join(' · ')}</p>
          </Card>
        );
      })}
    </div>
  );
}

// Практика: две главы на одной странице, сначала «Задание», потом «Тест».
// Id с номером модуля: панели соседних модулей живут скрытыми и не должны дублировать id
function Practice({ course, module, here }: { course: Course; module: Module; here: string }) {
  const chapterClass = 'mb-3 scroll-mt-24 text-xl font-normal';
  return (
    <div className="space-y-8">
      <section aria-labelledby={`practice-task-${module.id}`}>
        <h2 id={`practice-task-${module.id}`} className={chapterClass}>
          Задание
        </h2>
        <Tasks course={course} lessons={module.lessons} />
      </section>
      <section aria-labelledby={`practice-test-${module.id}`}>
        <h2 id={`practice-test-${module.id}`} className={chapterClass}>
          Тест
        </h2>
        <ModuleTest course={course} module={module} here={here} />
      </section>
    </div>
  );
}

function Tasks({ course, lessons }: { course: Course; lessons: Lesson[] }) {
  const tasks = lessons.flatMap((l) => parseLesson(l).exercises.map((e) => ({ ...e, lesson: cleanTitle(l.title) })));
  if (!tasks.length) return <Empty>В этом модуле нет заданий</Empty>;
  return (
    <div className="space-y-5">
      {tasks.map((t, i) => (
        <Task key={`${t.title}-${i}`} course={course} task={t} />
      ))}
    </div>
  );
}

function Task({ course, task }: { course: Course; task: { title: string; description: string; solution_hint?: string; lesson: string } }) {
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<GradeResult | null>(null);
  const [error, setError] = useState('');
  const [hint, setHint] = useState(false);

  const check = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await api.grade({
        course_title: course.title,
        lesson_title: task.lesson,
        exercise_title: task.title,
        exercise_description: task.description,
        user_answer: answer,
      });
      if (!res.success || !res.result) throw new Error(res.error || 'Не удалось проверить ответ');
      setResult(res.result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <h3 className="mb-2 text-lg">{task.title}</h3>
      <p className="mb-4 whitespace-pre-line font-light text-ink/80">{task.description}</p>
      <textarea
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
        rows={4}
        placeholder="Ваш ответ"
        className="w-full resize-y rounded-2xl bg-black/25 p-4 font-light text-ink outline-none ring-1 ring-white/15 placeholder:text-ink/40 focus:ring-white/50"
      />
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={check} disabled={busy || answer.trim().length < 3} className={button}>
          {busy ? 'Проверяю…' : 'Проверить'}
        </button>
        {task.solution_hint && (
          <button onClick={() => setHint((h) => !h)} className={ghostButton}>
            Подсказка
          </button>
        )}
      </div>
      {hint && <p className="mt-3 font-light text-ink/75">{task.solution_hint}</p>}
      {error && <p className="mt-3 text-sm text-red-300">{error}</p>}
      {result && (
        <div className="mt-4 rounded-2xl bg-black/25 p-4">
          <p className="mb-2">
            <span className="text-2xl">{result.score}%</span> <span className="font-light text-ink/75">· {result.verdict}</span>
          </p>
          <p className="font-light text-ink/85">{result.ai_feedback}</p>
          {result.improvements.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-sm font-light text-ink/75">
              {result.improvements.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

function ModuleTest({ course, module, here }: { course: Course; module: Module; here: string }) {
  const { user, loading: authLoading } = useAuth();
  const [questions, setQuestions] = useState<TestQuestion[] | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const [needLogin, setNeedLogin] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // Бегущее время, пока тест собирается
  useEffect(() => {
    if (!busy) return;
    setSeconds(0);
    const id = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [busy]);

  // Уходим со страницы — запрос больше не нужен
  useEffect(() => () => abortRef.current?.abort(), []);

  const load = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setError('');
    setNeedLogin(false);
    if (!user) {
      if (!authLoading) setNeedLogin(true);
      return;
    }
    setBusy(true);
    try {
      const res = await loadModuleTest({
        test: () => api.moduleTest(module.id, controller.signal),
        enroll: () => api.enroll(course.id),
      });
      if (controller.signal.aborted) return;
      if (res.kind === 'ok') {
        setQuestions(res.tests);
        setAnswers({});
      } else if (res.kind === 'login') {
        setNeedLogin(true);
      } else {
        setError(res.message);
      }
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof Error ? e.message : 'Не удалось собрать тест');
    } finally {
      // Отменённый запрос не должен гасить состояние нового
      if (abortRef.current === controller) setBusy(false);
    }
  };

  const cancel = () => {
    abortRef.current?.abort();
    setBusy(false);
  };

  if (!questions)
    return (
      <Card className="text-center">
        <p className="mb-4 font-light text-ink/80">Короткий тест по модулю «{cleanTitle(module.title)}» для самопроверки.</p>
        {busy ? (
          <div role="status" aria-live="polite" className="flex flex-col items-center gap-3">
            <span className="flex items-center gap-3">
              <span
                aria-hidden
                className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white motion-reduce:animate-none"
              />
              Собираю вопросы… {seconds} с
            </span>
            <span className="text-sm font-light text-ink/70">{waitHint(seconds)}</span>
            <span className="text-xs font-light text-ink/60">Можно отменить — вопросы всё равно сохранятся</span>
            <button onClick={cancel} className={ghostButton}>
              Отменить
            </button>
          </div>
        ) : (
          <>
            {needLogin ? (
              <p role="status" className="text-sm">
                {LOGIN_FOR_TEST}.{' '}
                <Link href={`/login?next=${encodeURIComponent(here)}`} className="underline">
                  Войти
                </Link>
              </p>
            ) : (
              <button onClick={load} className={button}>
                {error ? 'Повторить' : 'Начать тест'}
              </button>
            )}
            {error && (
              <p role="alert" className="mt-3 text-sm text-red-300">
                {error}
              </p>
            )}
          </>
        )}
      </Card>
    );

  const answered = Object.keys(answers).length;
  const correct = questions.filter((q, i) => answers[i] === q.correct).length;

  return (
    <div className="space-y-5">
      {questions.map((q, qi) => {
        const picked = answers[qi];
        return (
          <Card key={qi}>
            <p className="mb-4">
              {qi + 1}. {q.question}
            </p>
            <div className="grid gap-2">
              {q.options.map((opt, oi) => {
                const state = picked === undefined ? '' : oi === q.correct ? 'bg-white/85 text-[#202020]' : oi === picked ? 'bg-black/40 line-through opacity-70' : 'opacity-60';
                return (
                  <button
                    key={oi}
                    disabled={picked !== undefined}
                    onClick={() => setAnswers((a) => ({ ...a, [qi]: oi }))}
                    className={`rounded-2xl px-4 py-3 text-left font-light ring-1 ring-white/15 transition enabled:hover:ring-white/50 ${state}`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
            {picked !== undefined && <p className="mt-3 text-sm font-light text-ink/75">{q.explanation}</p>}
          </Card>
        );
      })}
      {answered === questions.length && (
        <Card className="flex flex-wrap items-center justify-between gap-3">
          <p>
            Результат: {correct} из {questions.length}
          </p>
          <button onClick={() => setAnswers({})} className={ghostButton}>
            Пройти заново
          </button>
        </Card>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <CourseView />
    </Suspense>
  );
}

'use client';

import { Suspense, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { LivingGraph, ProgressRings, Stage, type GraphNode, type Point } from '@/components/Graph';
import { Icon, UserSolid } from '@/components/Icons';
import ArrowFlight from '@/components/ArrowFlight';
import SearchBar from '@/components/SearchBar';
import SkillPanel from '@/components/SkillPanel';
import TrainingPanel from '@/components/TrainingPanel';
import { api, type Level, type Skill, type Skills } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCourses } from '@/lib/courses';
import { iconFor } from '@/lib/course';
import { TopicIcon } from '@/lib/topicIcons';
import { homePoints, isNested, NODE_LOOK, radialLayout, rememberPosition } from '@/lib/layout';
import { usePreferences } from '@/lib/preferences';
import { buildTree } from '@/lib/tree';
import { u } from '@/lib/units';

const MAX_COURSES = 24;
const ARROW_RETURN = 200; // мс после посадки
const NO_SKILLS: Skill[] = []; // стабильная ссылка: новый [] каждый кадр сбрасывал бы состояние панели

// Иконка узла дерева; размер глифа — доля от размера узла
function topicIcon(name: string, size: number) {
  return <TopicIcon name={name} size={u(Math.round(size * 0.4))} strokeWidth={1.3} />;
}

function Home() {
  const router = useRouter();
  const params = useSearchParams();
  const { user } = useAuth();
  const { courses, loaded, pending, generate, dismissError } = useCourses();
  const { prefs, update } = usePreferences();
  // Свежая карта позиций: два быстрых отпускания не должны затереть друг друга
  const positions = useRef(prefs.positions);
  positions.current = prefs.positions;
  const [topic, setTopic] = useState('');
  const [showProgress, setShowProgress] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [showSkills, setShowSkills] = useState(false);
  const [skills, setSkills] = useState<Skills | null>(null);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [aiReady, setAiReady] = useState(true);
  // Прямоугольник стрелки, пока она летит в граф; узел pending скрыт до касания
  const [flight, setFlight] = useState<DOMRect | null>(null);
  const [landed, setLanded] = useState(false);
  const [arrowBack, setArrowBack] = useState(false);
  const submitting = useRef(false);

  // Нет ключа AI — сразу говорим, куда его вписать, а не после неудачной генерации
  useEffect(() => {
    api.health().then((h) => setAiReady(h.ai_ready !== false)).catch(() => {});
  }, []);

  const selectedId = params?.get('course');
  const visible = useMemo(() => courses.slice(0, MAX_COURSES), [courses]);
  const selected = visible.find((c) => c.id === selectedId) ?? null;
  const tree = useMemo(() => buildTree(visible), [visible]);
  const hasPending = !!pending;
  const layout = useMemo(() => radialLayout(tree, hasPending ? ['pending'] : []), [tree, hasPending]);
  const homes = useMemo(() => homePoints(layout.positions, prefs.positions, prefs.graphMode), [layout, prefs.positions, prefs.graphMode]);

  // Тема, введённая до входа в аккаунт (см. /login?topic=)
  useEffect(() => {
    const t = params?.get('topic');
    if (t) setTopic(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setShowProgress(false);
    setProgress(null);
  }, [selectedId]);

  useEffect(() => {
    if (!showProgress || !selected) return;
    api
      .progress(selected.id)
      .then((p) => setProgress(p.progress_percent))
      .catch(() => setProgress(0));
  }, [showProgress, selected]);

  // Выбор курса закрывает панель навыков
  useEffect(() => {
    if (selectedId) setShowSkills(false);
  }, [selectedId]);

  // Данные грузим при каждом открытии панели: уроки могли быть пройдены с прошлого раза
  useEffect(() => {
    if (!showSkills) return;
    let alive = true;
    setSkills(null);
    setSkillsError(null);
    api
      .skills()
      .then((s) => alive && setSkills(s))
      .catch((e) => alive && setSkillsError(e instanceof Error ? e.message : 'Не удалось загрузить навыки'));
    return () => {
      alive = false;
    };
  }, [showSkills]);

  const select = (id: string | null) => router.replace(id ? `/?course=${id}` : '/', { scroll: false });

  // Клик по центру: открыть или закрыть навыки и снять выбор курса (перетаскивание клик не вызывает)
  const toggleSkills = () => {
    if (!user) {
      router.push('/login');
      return;
    }
    setShowSkills((v) => !v);
    if (selectedId) select(null);
  };

  // Страховка: полёт не может зависнуть и держать узел скрытым дольше 2000 мс
  useEffect(() => {
    if (!flight) {
      setLanded(false);
      setArrowBack(false);
      return;
    }
    const t = setTimeout(() => setFlight(null), 2000);
    return () => clearTimeout(t);
  }, [flight]);

  // Стрелка возвращается в строку уже после того, как узел принял удар
  useEffect(() => {
    if (!landed) return;
    const t = setTimeout(() => setArrowBack(true), ARROW_RETURN);
    return () => clearTimeout(t);
  }, [landed]);

  // Генерация кончилась (узла больше нет) — лететь некуда
  useEffect(() => {
    if (!pending) setFlight(null);
  }, [pending]);

  const onSubmit = async (t: string, level: Level, files: { name: string; content: string }[], from: DOMRect | null) => {
    if (!user) {
      router.push(`/login?topic=${encodeURIComponent(t)}`);
      return;
    }
    if (submitting.current) return; // двойной клик — один полёт и один запрос
    submitting.current = true;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Ставим полёт в том же такте, что и generate (он выставляет pending): узел не мигнёт
    if (from && !still) setFlight(from);
    setTopic('');
    try {
      const id = await generate(t, level, files);
      if (id) select(id);
    } finally {
      submitting.current = false;
    }
  };

  // Узлы графа: вы → сферы → подтемы → курсы. Подтема с одним курсом узла не получает.
  // x, y — домашние точки: сохранённая позиция или расчётная из radialLayout
  const home = (id: string) => homes.get(id) ?? { x: 0, y: 0 };
  const nodes: GraphNode[] = [
    { id: 'me', ...home('me'), size: 100, content: <UserSolid size={u(46)} />, label: user ? user.full_name || user.username : 'Вы', showLabel: true, active: showSkills, onClick: toggleSkills },
  ];
  const edges: [string, string][] = [];

  // Свободный режим: отпущенный узел остаётся на месте. В фиксированном обработчика нет, узел возвращается
  // Пока курсы не загружены, пустой граф не значит, что узлы исчезли: чистим только по полному списку
  const keepPosition = (id: string, p: Point) => {
    positions.current = rememberPosition(positions.current, id, p, loaded ? new Set(nodes.map((n) => n.id)) : undefined);
    update({ positions: positions.current });
  };

  tree.forEach((sp, si) => {
    const spId = `sp-${sp.key}`;
    const { size, label: labelWidth } = NODE_LOOK.sphere;
    nodes.push({ id: spId, ...home(spId), size, content: topicIcon(sp.icon, size), label: sp.label, labelWidth, showLabel: true, delay: 40 * si });
    edges.push(['me', spId]);

    sp.subtopics.forEach((st, ti) => {
      const nested = isNested(sp, st);
      const stId = `st-${st.key}`;
      if (nested) {
        const { size, label: labelWidth } = NODE_LOOK.subtopic;
        nodes.push({ id: stId, ...home(stId), size, content: topicIcon(st.icon, size), label: st.label, labelWidth, showLabel: true, delay: 40 * si + 30 * ti });
        edges.push([spId, stId]);
      }
      const parentId = nested ? stId : spId;

      st.courses.forEach((c, ci) => {
        const id = `c-${c.id}`;
        const { size, label: labelWidth } = nested ? NODE_LOOK.nestedCourse : NODE_LOOK.course;
        const isSelected = selected?.id === c.id;
        nodes.push({
          id,
          ...home(id),
          size,
          content: topicIcon(st.icon, size),
          label: c.title,
          labelWidth,
          showLabel: true,
          active: isSelected,
          onClick: () => select(isSelected ? null : c.id),
          delay: 40 * si + 30 * ti + 20 * ci,
        });
        edges.push([parentId, id]);
      });
    });
  });

  if (pending) {
    nodes.push({
      id: 'pending',
      ...home('pending'),
      size: NODE_LOOK.sphere.size,
      content: <Icon name={iconFor(pending.topic)} size={u(31)} strokeWidth={1.3} />,
      label: pending.error ? 'Ошибка' : 'Собираю курс…',
      labelWidth: NODE_LOOK.sphere.label,
      showLabel: true,
      pulse: !pending.error,
      hidden: !!flight && !landed,
      pop: !!flight && landed,
    });
    edges.push(['me', 'pending']);
  }

  // Луч и параллакс фона за курсором (идея из прототипа living-graph-ui): только на главной
  const canvas = useRef<HTMLDivElement>(null);
  const parallax = (e: PointerEvent<HTMLElement>) => {
    const el = canvas.current;
    if (!el || e.pointerType !== 'mouse') return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--px', `${((e.clientX - r.left) / r.width - 0.5) * 6}%`);
    el.style.setProperty('--py', `${((e.clientY - r.top) / r.height - 0.5) * 6}%`);
  };

  const open = (tab: string) => selected && router.push(`/course/${selected.id}?m=0&tab=${tab}`);

  const share = async () => {
    if (!selected) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/course/${selected.id}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  return (
    <div ref={canvas} onPointerMove={parallax} className="bg-canvas absolute inset-0">
      <Stage>
        <LivingGraph
          nodes={nodes}
          edges={edges}
          radius={layout.radius}
          avoid=".search"
          onNodeMoved={prefs.graphMode === 'free' ? keepPosition : undefined}
          underlay={(pos) =>
            showSkills ? (
              // Кольца и подпись только когда навыки загружены, иначе мелькнёт ложные 0%. Подпись дублирует панель
              skills && <ProgressRings percent={skills.overall_percent} center={pos('me')} caption={false} />
            ) : (
              selected && showProgress && <ProgressRings percent={progress ?? 0} center={pos('me')} />
            )
          }
        >
          {(pos, recoil) => {
            const anchor = selected && pos(`c-${selected.id}`);
            return (
              <>
                {flight && (
                  <ArrowFlight
                    from={flight}
                    to={() => pos('pending')}
                    size={NODE_LOOK.sphere.size}
                    onLand={() => {
                      setLanded(true);
                      recoil('pending');
                    }}
                    onDone={() => setFlight(null)}
                  />
                )}
                {showSkills && (
                  <SkillPanel
                    anchor={pos('me') ?? { x: 0, y: 0 }}
                    name={user ? user.full_name || user.username : 'Вы'}
                    skills={skills?.skills ?? NO_SKILLS}
                    overall={skills ? skills.overall_percent : null}
                    loading={!skills && !skillsError}
                    error={skillsError}
                    onClose={() => setShowSkills(false)}
                  />
                )}
                {selected && anchor && (
                <TrainingPanel
                  key={selected.id}
                  anchor={anchor}
                  from={anchor}
                  title={selected.title}
                  subtitle={(selected.modules ?? []).slice().sort((a, b) => a.order - b.order)[0]?.title}
                  items={[
                    { icon: 'theory', label: 'Теория', onClick: () => open('theory') },
                    { icon: 'video', label: 'Видео', onClick: () => open('video') },
                    { icon: 'task', label: 'Задание', onClick: () => open('task') },
                  ]}
                  actions={[
                    { icon: 'test', label: 'Тест по модулю', onClick: () => open('test') },
                    { icon: 'trending', label: 'Прогресс', onClick: () => setShowProgress((v) => !v), active: showProgress },
                    { icon: 'link', label: copied ? 'Ссылка скопирована' : 'Поделиться ссылкой', onClick: share, active: copied },
                  ]}
                />
                )}
              </>
            );
          }}
        </LivingGraph>
      </Stage>

      {!aiReady && !pending?.error && (
        <div
          role="status"
          className="panel absolute left-1/2 -translate-x-1/2 text-white"
          style={{ bottom: u(180), borderRadius: u(20), padding: `${u(12)} ${u(18)}`, fontSize: u(15), maxWidth: u(676) }}
        >
          <p>Генерация курсов выключена: не задан ключ AI.</p>
          <p className="font-light opacity-80">
            Впишите его в <code>FillAI-official\backend\.env</code> в строку <code>OPENAI_API_KEY=</code> и перезапустите бэкенд.
          </p>
        </div>
      )}

      {pending?.error && (
        <div
          role="alert"
          className="panel absolute left-1/2 flex -translate-x-1/2 items-center text-white"
          style={{ bottom: u(180), gap: u(14), borderRadius: u(20), padding: `${u(12)} ${u(18)}`, fontSize: u(16), maxWidth: u(676) }}
        >
          <span className="font-light">{pending.error}</span>
          <button onClick={dismissError} aria-label="Закрыть" className="shrink-0 hover:opacity-70">
            <Icon name="close" size={u(18)} />
          </button>
        </div>
      )}

      <SearchBar value={topic} onChange={setTopic} onSubmit={onSubmit} disabled={!!pending && !pending.error} launched={!!flight && !arrowBack} />
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Home />
    </Suspense>
  );
}

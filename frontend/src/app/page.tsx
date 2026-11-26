'use client';

import { cleanTitle } from '@/lib/titles';
import { Suspense, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { LivingGraph, ProgressRings, Stage, type GraphNode, type Point } from '@/components/Graph';
import { Icon, UserSolid } from '@/components/Icons';
import ArrowFlight from '@/components/ArrowFlight';
import SearchBar from '@/components/SearchBar';
import TrainingPanel from '@/components/TrainingPanel';
import NodeMenu, { type MenuItem } from '@/components/NodeMenu';
import ConfirmDelete from '@/components/ConfirmDelete';
import ColorPicker from '@/components/ColorPicker';
import { Banner, BannerButton, GenerationStatus } from '@/components/HomeNotices';
import { api, ApiError, type Course, type Level, type Skills } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCourses } from '@/lib/courses';
import { iconFor } from '@/lib/course';
import { TopicIcon } from '@/lib/topicIcons';
import { homePoints, isNested, LEVEL_LABEL, levelScene, NODE_LOOK, radialLayout, rememberPositions, type LevelEntry } from '@/lib/layout';
import { usePreferences } from '@/lib/preferences';
import { buildTree, type SphereGroup } from '@/lib/tree';
import { canPrune, menuFor, pruneStale, type NodeMenuTarget } from '@/lib/nodeMenu';
import { edgeColor, parentMap, resolveStyle, sameStyle, styleToCss, type NodeStyle } from '@/lib/nodeStyle';
import { u } from '@/lib/units';
import { loadLast } from '@/lib/courseNav';
import { SHARE_NOTE } from '@/lib/visibility';

const MAX_COURSES = 24;
const ARROW_RETURN = 200; // мс после посадки
const HIGHLIGHT_MS = 3000; // столько подсвечена подтема после выхода из сферы
const EMPTY_LEVELS = 'Создайте первый курс, и здесь появятся уровни';

// Режим графа. Сфера помнит, откуда открыта: «Назад» ведёт туда же
type Levels = 'graph' | 'levels' | { sphere: string; from: 'graph' | 'levels' };

// Иконка узла дерева; размер глифа — доля от размера узла
function topicIcon(name: string, size: number) {
  return <TopicIcon name={name} size={u(Math.round(size * 0.4))} strokeWidth={1.3} />;
}

// Свой сохранённый цвет узла или null
const cleanOwn = (s: NodeStyle | undefined): NodeStyle | null => (s && styleToCss(s) ? s : null);

function Home() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, loading: authLoading } = useAuth();
  const { courses, loaded, pending, ready, generate, retry, dismissError, dismissReady, reload, abandon } = useCourses();
  const { prefs, update } = usePreferences();
  // Свежая карта позиций: два быстрых отпускания не должны затереть друг друга
  const positions = useRef(prefs.positions);
  positions.current = prefs.positions;
  // То же для цветов: два быстрых сохранения подряд не затрут друг друга
  const styles = useRef(prefs.nodeStyles);
  styles.current = prefs.nodeStyles;
  const [topic, setTopic] = useState('');
  const [showProgress, setShowProgress] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [levels, setLevels] = useState<Levels>('graph');
  const [skills, setSkills] = useState<Skills | null>(null);
  const [skillsFailed, setSkillsFailed] = useState(false);
  const [skillsTry, setSkillsTry] = useState(0);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [aiReady, setAiReady] = useState(true);
  // Прямоугольник стрелки, пока она летит в граф; узел pending скрыт до касания
  const [flight, setFlight] = useState<DOMRect | null>(null);
  const [landed, setLanded] = useState(false);
  const [arrowBack, setArrowBack] = useState(false);
  const submitting = useRef(false);
  // Меню узла (точка в координатах окна) и окно подтверждения удаления
  const [menu, setMenu] = useState<{ target: NodeMenuTarget; at: Point } | null>(null);
  const [deleting, setDeleting] = useState<NodeMenuTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Без входа: короткая плашка с кнопкой вместо мгновенного ухода на страницу входа. topic и next уйдут в адрес входа
  const [loginAsk, setLoginAsk] = useState<{ topic?: string; next?: string } | null>(null);
  // После входа с ?topic=: подсказка нажать стрелку
  const [topicHint, setTopicHint] = useState(false);
  // Панель цвета и живой предпросмотр: пока человек двигает ползунок, граф красится, а настройки не пишутся
  const [picker, setPicker] = useState<{ target: NodeMenuTarget; at: Point } | null>(null);
  const [preview, setPreview] = useState<{ id: string; style: NodeStyle | null } | null>(null);
  const menuOpener = useRef<Element | null>(null); // узел, с которого открыто меню: туда вернётся фокус после окна

  // Нет ключа AI — предупреждаем сразу, а не после неудачной генерации (где лежит ключ, написано в README и логе сервера)
  useEffect(() => {
    api.health().then((h) => setAiReady(h.ai_ready !== false)).catch(() => {});
  }, []);

  const selectedId = params?.get('course');
  const visible = useMemo(() => courses.slice(0, MAX_COURSES), [courses]);
  const selected = visible.find((c) => c.id === selectedId) ?? null;
  const tree = useMemo(() => buildTree(visible, courses), [visible, courses]);
  // Удаление затрагивает все курсы сферы, а не только 24 видимых: окно считает по полному списку
  const fullTree = useMemo(() => buildTree(courses), [courses]);
  const coursesRef = useRef(courses);
  coursesRef.current = courses;
  const hasPending = !!pending;
  const layout = useMemo(() => radialLayout(tree, hasPending ? ['pending'] : []), [tree, hasPending]);
  // Родители узлов по дереву: новый узел в сдвинутой ветви встаёт со сдвигом своего родителя
  const treeParents = useMemo(() => {
    const m = new Map<string, string>();
    tree.forEach((sp) => {
      m.set(`sp-${sp.key}`, 'me');
      sp.subtopics.forEach((st) => {
        const nested = isNested(sp, st);
        if (nested) m.set(`st-${st.key}`, `sp-${sp.key}`);
        st.courses.forEach((c) => m.set(`c-${c.id}`, nested ? `st-${st.key}` : `sp-${sp.key}`));
      });
    });
    if (hasPending) m.set('pending', 'me');
    return m;
  }, [tree, hasPending]);
  const homes = useMemo(() => homePoints(layout.positions, prefs.positions, prefs.graphMode, treeParents), [layout, prefs.positions, prefs.graphMode, treeParents]);
  // Цвета с предпросмотром поверх сохранённых
  const liveStyles = useMemo(() => {
    if (!preview) return prefs.nodeStyles;
    const next = { ...prefs.nodeStyles };
    if (preview.style) next[preview.id] = preview.style;
    else delete next[preview.id];
    return next;
  }, [prefs.nodeStyles, preview]);
  const levelsOpen = levels !== 'graph';
  // До ответа сервера граф стоит как был: кольца с ложными нулями хуже короткого ожидания
  const scene = useMemo(() => (levels !== 'graph' && skills ? levelScene(tree, skills, levels, homes) : null), [levels, skills, tree, homes]);

  // Удаление: курс, подтема или сфера. Сфера без настоящей категории («Общее») удаляется курс за курсом.
  // Окно остаётся с «Удаляю…», пока список не перезагружен: потом чистим позиции и цвета исчезнувших узлов и закрываем.
  // Сбой удаления пробрасывается окну
  const deleteOne = async (id: string) => {
    try {
      await api.deleteCourse(id);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e;
    }
  };
  const performDelete = async (t: NodeMenuTarget) => {
    try {
      if (t.kind === 'course' || t.categoryId === null) {
        // После частичного сбоя часть курсов уже удалена: повтор берёт только оставшиеся, а 404 считает удалением
        const left = new Set(coursesRef.current.map((c) => c.id));
        for (const c of t.courses.filter((c) => left.has(c.id))) await deleteOne(c.id);
      } else {
        await api.deleteCategory(t.categoryId);
        // Курсы без категории лежат в настоящей «Общее» и под категорию не попадают: удаляем по одному
        for (const c of t.courses.filter((c) => !c.category)) await deleteOne(c.id);
      }
    } catch (e) {
      // Часть курсов могла удалиться до сбоя: список должен это показать
      if (t.courses.length > 1) reload().catch(() => {});
      throw e;
    }
    // Удаление уже прошло: сбой перезагрузки окну не показываем (повтор дал бы 404), но человеку говорим
    let fresh: Course[];
    let reloaded = true;
    const before = coursesRef.current.length;
    try {
      fresh = await reload();
      setNotice(null);
    } catch {
      reloaded = false;
      const gone = new Set(t.courses.map((c) => c.id));
      fresh = coursesRef.current.filter((c) => !gone.has(c.id));
      setNotice('Удалено, но список не обновился. Обновите страницу.');
    }
    const pruned = canPrune({ signedIn: !!user, reloaded, before, fresh }) ? pruneStale(fresh, positions.current, styles.current) : null;
    if (pruned?.changed) {
      positions.current = pruned.positions;
      styles.current = pruned.nodeStyles;
      update({ positions: pruned.positions, nodeStyles: pruned.nodeStyles });
    }
    if (selectedId && t.courses.some((c) => c.id === selectedId)) select(null);
    setDeleting(null);
    // Узла, с которого открывали меню, больше нет: фокус на строку поиска, но не на телефоне (поднимет клавиатуру)
    if (!window.matchMedia('(pointer: coarse)').matches) document.querySelector<HTMLElement>('.search input')?.focus();
  };

  // Тема, введённая до входа в аккаунт (см. /login?topic=)
  useEffect(() => {
    const t = params?.get('topic');
    if (t) {
      setTopic(t);
      setTopicHint(true);
      // Строка в фокусе, но не на телефоне: там это поднимет клавиатуру
      if (!window.matchMedia('(pointer: coarse)').matches) requestAnimationFrame(() => document.querySelector<HTMLElement>('.search input')?.focus());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Вернулись со страницы входа через «Мои уровни»: открываем уровни
  const wantLevels = useRef(params?.get('levels') === '1');
  useEffect(() => {
    if (!wantLevels.current || !user) return;
    wantLevels.current = false;
    setLevels('levels');
    router.replace('/', { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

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

  // Выбор курса возвращает обычный граф
  useEffect(() => {
    if (selectedId) setLevels('graph');
  }, [selectedId]);

  // Данные грузим при каждом входе: уроки могли быть пройдены с прошлого раза. Между кольцами пользователя и сферы не перезапрашиваем
  useEffect(() => {
    if (!levelsOpen) return;
    let alive = true;
    api
      .skills()
      .then((s) => alive && setSkills(s))
      .catch(() => alive && setSkillsFailed(true));
    return () => {
      alive = false;
      setSkills(null);
      setSkillsFailed(false);
    };
  }, [levelsOpen, skillsTry]);

  // Сфера исчезла, пока на неё смотрели: её кольцам больше не на чем стоять
  useEffect(() => {
    if (skills && levelsOpen && !scene) setLevels('graph');
  }, [skills, levelsOpen, scene]);

  const backFromLevels = () => setLevels((v) => (typeof v === 'object' ? v.from : 'graph'));

  useEffect(() => {
    if (!levelsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') backFromLevels();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [levelsOpen]);

  useEffect(() => {
    if (!highlight) return;
    const t = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(t);
  }, [highlight]);

  const select = (id: string | null) => router.replace(id ? `/?course=${id}` : '/', { scroll: false });

  // Вход в уровни снимает выбор курса (перетаскивание клик не вызывает)
  const enterLevels = (next: (v: Levels) => Levels) => {
    if (!user) {
      if (authLoading) setNotice('Секунду…');
      else setLoginAsk({ next: '/?levels=1' });
      return;
    }
    setLevels(next);
    setHighlight(null);
    if (selectedId) select(null);
  };
  const toggleLevels = () => enterLevels((v) => (v === 'levels' ? 'graph' : 'levels'));
  const openSphere = (key: string) => enterLevels((v) => ({ sphere: key, from: v === 'levels' ? 'levels' : 'graph' }));

  // Подтема с одним курсом открывает курс. С несколькими выходим в граф и подсвечиваем её: курсы видны только там
  const openSubtopic = (sphere: SphereGroup, subtopicKey: string) => {
    const subtopic = sphere.subtopics.find((st) => st.key === subtopicKey);
    if (!subtopic) return;
    if (subtopic.courses.length === 1) {
      select(subtopic.courses[0].id);
      return;
    }
    setLevels('graph');
    setHighlight(isNested(sphere, subtopic) ? `st-${subtopic.key}` : `sp-${sphere.key}`);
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
      if (authLoading) setNotice('Секунду…');
      else setLoginAsk({ topic: t });
      return;
    }
    setLoginAsk(null);
    setTopicHint(false);
    if (submitting.current) return; // двойной клик — один полёт и один запрос
    submitting.current = true;
    setLevels('graph'); // стрелке нужен обычный граф: узел pending на кольцах не показан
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

  // «Повторить»: та же тема и уровень
  const onRetry = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setLevels('graph');
    try {
      const id = await retry();
      if (id) select(id);
    } finally {
      submitting.current = false;
    }
  };

  const goLogin = () => {
    if (!loginAsk) return;
    router.push(loginAsk.topic ? `/login?topic=${encodeURIComponent(loginAsk.topic)}` : `/login?next=${encodeURIComponent(loginAsk.next ?? '/')}`);
  };

  // Узлы графа: вы → сферы → подтемы → курсы. Подтема с одним курсом узла не получает.
  // x, y — домашние точки: сохранённая позиция или расчётная из radialLayout
  const home = (id: string) => homes.get(id) ?? { x: 0, y: 0 };
  // Правый клик, долгое нажатие и клавиша меню. В режимах уровней меню нет; у me и pending его нет совсем
  const contextOf = (id: string) => {
    if (levelsOpen) return undefined;
    const target = menuFor(id, fullTree);
    return target
      ? (at: Point) => {
          menuOpener.current = document.activeElement; // граф сфокусировал узел до вызова
          setMenu({ target, at });
        }
      : undefined;
  };
  const nodes: GraphNode[] = [
    { id: 'me', ...home('me'), size: 100, content: <UserSolid size={u(46)} />, label: user ? user.full_name || user.username : 'Вы', showLabel: true, onClick: toggleLevels },
  ];
  const edges: [string, string][] = [];

  // Свободный режим: отпущенная ветвь и вытесненные ею узлы остаются на месте, всё одним обновлением.
  // В фиксированном обработчика нет, ветвь возвращается.
  // Пока курсы не загружены, пустой граф не значит, что узлы исчезли: чистим только по полному списку
  const keepPositions = (moved: Record<string, Point>) => {
    positions.current = rememberPositions(positions.current, moved, loaded ? new Set(nodes.map((n) => n.id)) : undefined);
    update({ positions: positions.current });
  };

  tree.forEach((sp, si) => {
    const spId = `sp-${sp.key}`;
    const { size, label: labelWidth } = NODE_LOOK.sphere;
    nodes.push({ id: spId, ...home(spId), size, content: topicIcon(sp.icon, size), label: sp.label, labelWidth, showLabel: true, delay: 40 * si, active: highlight === spId, onClick: () => openSphere(sp.key), onContext: contextOf(spId) });
    edges.push(['me', spId]);

    sp.subtopics.forEach((st, ti) => {
      const nested = isNested(sp, st);
      const stId = `st-${st.key}`;
      if (nested) {
        const { size, label: labelWidth } = NODE_LOOK.subtopic;
        nodes.push({ id: stId, ...home(stId), size, content: topicIcon(st.icon, size), label: st.label, labelWidth, showLabel: true, delay: 40 * si + 30 * ti, active: highlight === stId, onContext: contextOf(stId) });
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
          label: cleanTitle(c.title),
          labelWidth,
          showLabel: true,
          active: isSelected,
          onClick: () => select(isSelected ? null : c.id),
          onContext: contextOf(id),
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

  // На кольцах те же узлы с другими домами и подписями: тела остаются, и переход только меняет цель.
  // Сохранённые позиции здесь не трогаем: перетаскивания в этих режимах нет
  const hintOf = (e: LevelEntry) => `${e.label}: ${e.percent}%${e.level ? `, ${e.level}` : ''}`;
  const onRing = (e: LevelEntry, sphere: SphereGroup | undefined): Partial<GraphNode> => ({
    x: e.x,
    y: e.y,
    label: e.label,
    note: `${e.percent}%`,
    hint: hintOf(e),
    labelWidth: LEVEL_LABEL,
    showLabel: true,
    active: false,
    onClick: e.sphere ? () => openSphere(e.sphere!) : sphere?.subtopics.some((st) => st.key === e.subtopic) ? () => openSubtopic(sphere, e.subtopic!) : undefined,
  });
  const inCenter = (e: LevelEntry): Partial<GraphNode> => ({
    x: e.x,
    y: e.y,
    content: (
      <span className="font-light" style={{ color: 'var(--own-ink, rgb(var(--ink)))', fontSize: u(24) }}>
        {e.percent}%
      </span>
    ),
    hint: e.label ? hintOf(e) : `Общий уровень: ${e.percent}%`,
    active: true,
    onClick: backFromLevels,
  });
  const sceneSphere = typeof levels === 'object' ? tree.find((sp) => sp.key === levels.sphere) : undefined;
  const sceneEntries = new Map((scene?.entries ?? []).map((e) => [e.id, e]));
  const entryLook = (e: LevelEntry) => (e.id === scene?.center ? inCenter(e) : onRing(e, sceneSphere));
  const shownNodes: GraphNode[] = !scene
    ? nodes
    : nodes.map((n) => {
        const e = sceneEntries.get(n.id);
        return e ? { ...n, ...entryLook(e) } : { ...n, faded: true, active: false };
      });
  const shownEdges = edges.slice();
  // Сфера или подтема чужого курса есть только на кольцах: вылетает из центра
  if (scene) {
    const known = new Set(nodes.map((n) => n.id));
    const center = scene.entries[0];
    for (const e of scene.entries) {
      if (known.has(e.id)) continue;
      const { size } = e.subtopic ? NODE_LOOK.subtopic : NODE_LOOK.sphere;
      shownNodes.push({ id: e.id, size, content: topicIcon(e.icon, size), label: e.label, showLabel: true, from: { x: center.x, y: center.y }, x: e.x, y: e.y, ...entryLook(e) });
      if (e !== center) shownEdges.push([center.id, e.id]);
    }
  }

  // Цвет ветвью: узел без своего цвета берёт цвет ближайшего предка (родители по рёбрам дерева), me цвет не передаёт.
  // Связь к узлу берёт его цвет с прозрачностью. Узлы колец видны с теми же цветами
  const parents = parentMap(edges);
  const coloured = shownNodes.map((n) => {
    const style = resolveStyle(n.id, liveStyles, parents);
    const css = styleToCss(style);
    return css ? { ...n, style: css, tint: edgeColor(style) } : n;
  });

  const commitStyle = (id: string, style: NodeStyle | null) => {
    if (sameStyle(styles.current[id] ?? null, style)) return;
    const next = { ...styles.current };
    if (style) next[id] = style;
    else delete next[id];
    styles.current = next;
    update({ nodeStyles: next });
  };

  // Луч и параллакс фона за курсором (идея из прототипа living-graph-ui): только на главной
  const canvas = useRef<HTMLDivElement>(null);
  const parallax = (e: PointerEvent<HTMLElement>) => {
    const el = canvas.current;
    if (!el || e.pointerType !== 'mouse') return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--px', `${((e.clientX - r.left) / r.width - 0.5) * 6}%`);
    el.style.setProperty('--py', `${((e.clientY - r.top) / r.height - 0.5) * 6}%`);
  };

  // Последний открытый модуль курса (если он ещё есть в курсе)
  const lastModule = (course: Course) => {
    try {
      return loadLast(localStorage, course.id, course.modules?.length ?? 0)?.m ?? 0;
    } catch {
      return 0;
    }
  };
  const open = (tab: string) => selected && router.push(`/course/${selected.id}?m=${lastModule(selected)}&tab=${tab}`);

  const share = async () => {
    if (!selected) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/course/${selected.id}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  // Пункты меню узла; у me и pending меню нет
  const menuItems = (t: NodeMenuTarget): MenuItem[] => [
    ...(t.kind === 'course' ? [{ id: 'open', icon: 'book' as const, label: 'Открыть', onSelect: () => router.push(`/course/${t.courses[0].id}`) }] : []),
    { id: 'color', icon: 'palette', label: 'Цвет', onSelect: () => setPicker({ target: t, at: menu?.at ?? { x: 0, y: 0 } }) },
    { id: 'delete', icon: 'trash', label: t.kind === 'sphere' ? 'Удалить сферу…' : 'Удалить', danger: true, onSelect: () => setDeleting(t) },
  ];

  const levelCaption = skillsFailed
    ? 'Не удалось загрузить уровни'
    : !scene
      ? 'Считаю уровни…'
      : scene.label
        ? `${scene.label}: ${scene.percent}%${scene.level ? `, ${scene.level}` : ''}`
        : scene.entries.length === 1
          ? EMPTY_LEVELS
          : `Общий уровень: ${scene.percent}%`;

  return (
    <div ref={canvas} onPointerMove={parallax} className="bg-canvas absolute inset-0">
      <Stage>
        <LivingGraph
          nodes={coloured}
          edges={shownEdges}
          radius={layout.radius}
          avoid=".search"
          view={scene && levels !== 'graph' ? levels : 'graph'}
          ringOuter={scene?.outer}
          onExitView={backFromLevels}
          onNodesMoved={prefs.graphMode === 'free' ? keepPositions : undefined}
          underlay={(pos) => selected && showProgress && <ProgressRings percent={progress ?? 0} center={pos('me')} />}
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
                {selected && anchor && (
                <TrainingPanel
                  key={selected.id}
                  anchor={anchor}
                  from={anchor}
                  title={cleanTitle(selected.title)}
                  subtitle={cleanTitle((selected.modules ?? []).slice().sort((a, b) => a.order - b.order)[lastModule(selected)]?.title)}
                  items={[
                    { icon: 'theory', label: 'Теория', onClick: () => open('theory') },
                    { icon: 'video', label: 'Видео', onClick: () => open('video') },
                    { icon: 'task', label: 'Задание', onClick: () => open('task') },
                    { icon: 'test', label: 'Тест', onClick: () => open('test') },
                  ]}
                  actions={[
                    { icon: 'trending', label: 'Прогресс', onClick: () => setShowProgress((v) => !v), active: showProgress },
                    { icon: 'link', label: copied ? 'Ссылка скопирована' : `Поделиться ссылкой. ${SHARE_NOTE}`, caption: copied ? 'Скопировано' : 'Поделиться', onClick: share, active: copied },
                  ]}
                />
                )}
              </>
            );
          }}
        </LivingGraph>
      </Stage>

      {!levelsOpen && (
        <button
          onClick={toggleLevels}
          className="node absolute flex items-center rounded-full transition hover:brightness-110"
          style={{ right: `calc(${u(28 + 44 + 12)})`, top: u(28), height: `max(36px, ${u(44)})`, gap: u(8), padding: `0 ${u(18)}`, fontSize: `max(14px, ${u(16)})` }}
        >
          <Icon name="trending" size={u(20)} strokeWidth={1.6} />
          Мои уровни
        </button>
      )}

      {levelsOpen && (
        <div
          role="status"
          className="level-bar panel absolute left-1/2 z-10 flex w-max -translate-x-1/2 items-center text-ink"
          style={{ top: u(28), gap: u(16), borderRadius: u(24), padding: `${u(6)} ${u(20)} ${u(6)} ${u(8)}`, fontSize: u(17), maxWidth: 'calc(100% - 120px)' }}
        >
          <button onClick={backFromLevels} className="flex shrink-0 items-center rounded-full hover:opacity-70" style={{ gap: u(8), height: u(44), padding: `0 ${u(10)}` }}>
            <Icon name="back" size={u(18)} />
            Назад
          </button>
          <span className="min-w-0 font-light">{levelCaption}</span>
          {skillsFailed && (
            <button onClick={() => setSkillsTry((n) => n + 1)} className="shrink-0 rounded-full hover:opacity-70" style={{ height: u(44), padding: `0 ${u(10)}` }}>
              Повторить
            </button>
          )}
        </div>
      )}

      {menu && (
        <NodeMenu
          at={menu.at}
          label={menu.target.label}
          items={menuItems(menu.target)}
          onClose={() => setMenu(null)}
        />
      )}
      {picker && (
        <ColorPicker
          key={picker.target.nodeIds[0]}
          at={picker.at}
          label={picker.target.label}
          start={cleanOwn(styles.current[picker.target.nodeIds[0]])}
          inherited={resolveStyle(parents.get(picker.target.nodeIds[0]) ?? 'me', styles.current, parents)}
          returnFocus={menuOpener.current}
          onPreview={(style) => setPreview(style === undefined ? null : { id: picker.target.nodeIds[0], style })}
          onCommit={(style) => commitStyle(picker.target.nodeIds[0], style)}
          onClose={() => {
            setPicker(null);
            setPreview(null);
          }}
        />
      )}
      {deleting && (() => {
        // Цель сверяется с актуальным деревом: курс, появившийся или пропавший за время диалога, виден в списке и счёте
        const live = menuFor(deleting.nodeIds[0], fullTree) ?? deleting;
        return <ConfirmDelete target={live} returnFocus={menuOpener.current} onCancel={() => setDeleting(null)} onConfirm={() => performDelete(live)} />;
      })()}
      {notice ? (
        <Banner onClose={() => setNotice(null)}>
          <span className="font-light">{notice}</span>
        </Banner>
      ) : pending?.error ? (
        <Banner role="alert" onClose={dismissError} action={<BannerButton onClick={onRetry}>{pending.resumed ? 'Попробовать снова' : 'Повторить'}</BannerButton>}>
          <span className="font-light">{pending.resumed ? 'Похоже, не получилось. Файлы нужно прикрепить заново.' : pending.error}</span>
        </Banner>
      ) : pending ? (
        <GenerationStatus topic={pending.topic} startedAt={pending.startedAt} resumed={pending.resumed} onAbandon={abandon} />
      ) : ready ? (
        <Banner
          onClose={dismissReady}
          action={
            <BannerButton
              onClick={() => {
                select(ready);
                dismissReady();
              }}
            >
              Курс готов — открыть
            </BannerButton>
          }
        >
          <span className="font-light">{cleanTitle(courses.find((c) => c.id === ready)?.title ?? '') || 'Новый курс'}</span>
        </Banner>
      ) : loginAsk ? (
        <Banner onClose={() => setLoginAsk(null)} action={<BannerButton onClick={goLogin}>Войти</BannerButton>}>
          <span className="font-light">{loginAsk.topic ? 'Войдите, чтобы сохранить курс' : 'Войдите, чтобы увидеть свои уровни'}</span>
        </Banner>
      ) : topicHint && topic.trim() ? (
        <Banner>
          <span className="font-light">Нажмите →, чтобы собрать курс</span>
        </Banner>
      ) : !aiReady ? (
        <Banner>
          <span className="font-light">Сборка курсов сейчас недоступна. Мы уже знаем об этом: попробуйте позже.</span>
        </Banner>
      ) : (!user && !authLoading) || (user && loaded && courses.length === 0) ? (
        <Banner>
          <span className="font-light">Напишите тему — за несколько минут соберём мини-курс: конспект, видео, задания и тест</span>
        </Banner>
      ) : null}

      <SearchBar value={topic} onChange={(v) => { setTopic(v); setTopicHint(false); setLoginAsk(null); }} onSubmit={onSubmit} disabled={!!pending && !pending.error} launched={!!flight && !arrowBack} />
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

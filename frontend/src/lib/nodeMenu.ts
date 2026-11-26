import { cleanTitle } from './titles';
import type { Course } from './api';
import { isNested } from './layout';
import type { NodeStyles } from './nodeStyle';
import type { Positions } from './preferences';
import { buildTree, type SphereGroup } from './tree';

export type MenuKind = 'sphere' | 'subtopic' | 'course';

export interface NodeMenuTarget {
  kind: MenuKind;
  label: string;
  // Категория для DELETE /courses/category/{id}; у курса и у фальшивой сферы «general» её нет
  categoryId: string | null;
  courses: Course[];
  // Узлы графа, которые исчезнут вместе с целью: их сохранённые позиции надо очистить
  nodeIds: string[];
}

// Ключ сферы без настоящей категории (см. buildTree): её курсы удаляются по одному
const FAKE_SPHERE = 'general';

// Что лежит за узлом графа. Для me и pending меню нет; неизвестный узел тоже даёт null
export function menuFor(id: string, tree: SphereGroup[]): NodeMenuTarget | null {
  if (id.startsWith('sp-')) {
    const sphere = tree.find((sp) => sp.key === id.slice(3));
    if (!sphere) return null;
    return {
      kind: 'sphere',
      label: sphere.label,
      categoryId: sphere.key === FAKE_SPHERE ? null : sphere.key,
      courses: sphere.subtopics.flatMap((st) => st.courses),
      nodeIds: [id, ...sphere.subtopics.flatMap((st) => (isNested(sphere, st) ? [`st-${st.key}`] : [])), ...sphere.subtopics.flatMap((st) => st.courses.map((c) => `c-${c.id}`))],
    };
  }
  if (id.startsWith('st-')) {
    // Узел подтемы есть только у вложенной: с одним курсом его нет
    for (const sphere of tree) {
      const st = sphere.subtopics.find((s) => `st-${s.key}` === id && isNested(sphere, s));
      if (st) return { kind: 'subtopic', label: st.label, categoryId: st.key, courses: st.courses, nodeIds: [id, ...st.courses.map((c) => `c-${c.id}`)] };
    }
    return null;
  }
  if (id.startsWith('c-')) {
    for (const sphere of tree) {
      for (const st of sphere.subtopics) {
        const course = st.courses.find((c) => `c-${c.id}` === id);
        if (course) return { kind: 'course', label: cleanTitle(course.title), categoryId: null, courses: [course], nodeIds: [id] };
      }
    }
  }
  return null;
}

// Русское число с существительным: 1 курс, 2 курса, 5 курсов, 11 курсов, 21 курс
export function pluralCourses(n: number): string {
  const mod100 = n % 100;
  const mod10 = n % 10;
  const word = mod100 >= 11 && mod100 <= 14 ? 'курсов' : mod10 === 1 ? 'курс' : mod10 >= 2 && mod10 <= 4 ? 'курса' : 'курсов';
  return `${n} ${word}`;
}

// Тексты окна подтверждения
export function confirmCopy(t: NodeMenuTarget): { title: string; button: string } {
  if (t.kind === 'course') return { title: 'Удалить курс?', button: 'Удалить' };
  if (t.kind === 'subtopic') return { title: `Удалить подтему и ${pluralCourses(t.courses.length)}?`, button: 'Удалить' };
  const what = `Удалить сферу и ${pluralCourses(t.courses.length)}`;
  return { title: `${what}?`, button: what };
}

// Ввод названия сферы: пробелы по краям и регистр не важны, пустое не совпадает
export function nameMatches(typed: string, name: string): boolean {
  // Любые серии пробелов, включая неразрывные, считаются одним пробелом
  const norm = (v: string) => v.replace(/[\s ]+/g, ' ').trim().toLowerCase();
  const a = norm(typed);
  return a.length > 0 && a === norm(name);
}

// Узлы графа по списку курсов: сферы, вложенные подтемы и курсы. Тот же состав, что рисует page.tsx
function liveNodeIds(courses: Course[]): Set<string> {
  const ids = new Set<string>();
  for (const sp of buildTree(courses)) {
    ids.add(`sp-${sp.key}`);
    for (const st of sp.subtopics) {
      if (isNested(sp, st)) ids.add(`st-${st.key}`);
      for (const c of st.courses) ids.add(`c-${c.id}`);
    }
  }
  return ids;
}

// Можно ли чистить позиции и цвета: список получен с сервера, пользователь вошёл, пустой ответ при известных курсах не принимаем
export function canPrune(o: { signedIn: boolean; reloaded: boolean; before: number; fresh: { id: string }[] }): boolean {
  if (!o.signedIn || !o.reloaded) return false;
  return !(o.fresh.length === 0 && o.before > 0);
}

// После удаления: позиции и цвета узлов sp-/st-/c-, которых уже нет в дереве оставшихся курсов, убираются.
// Это и опустевшая сфера, и подтема, потерявшая второй курс. Прочие ключи (me, pending) не трогаем
export function pruneStale(courses: Course[], positions: Positions, nodeStyles: NodeStyles) {
  const live = liveNodeIds(courses);
  const keep = <T,>(map: Record<string, T>) => {
    const kept = Object.entries(map).filter(([k]) => !/^(sp|st|c)-/.test(k) || live.has(k));
    return { map: kept.length === Object.keys(map).length ? map : Object.fromEntries(kept), changed: kept.length !== Object.keys(map).length };
  };
  const p = keep(positions);
  const s = keep(nodeStyles);
  return { positions: p.map, nodeStyles: s.map, changed: p.changed || s.changed };
}

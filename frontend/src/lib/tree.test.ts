import { describe, expect, it } from 'vitest';
import type { CategoryBrief, Course } from './api';
import { buildTree } from './tree';

const c = (id: string, category: CategoryBrief | null) => ({ id, title: id, created_by: 'u', created_at: '', views: 0, category }) as Course;
const lang = { id: 'l', label: 'Языки', icon: 'globe' };

describe('buildTree', () => {
  it('группирует подтемы одной сферы', () => {
    const t = buildTree([c('a', { id: 'e', label: 'Английский', parent: lang }), c('b', { id: 'k', label: 'Казахский', parent: lang })]);
    expect(t).toHaveLength(1);
    expect(t[0].subtopics.map((s) => s.label)).toEqual(['Английский', 'Казахский']);
  });

  it('курс без категории уходит в Общее', () => {
    expect(buildTree([c('a', null)])[0].label).toBe('Общее');
  });

  it('категория без родителя - отдельная сфера, курс прямо под ней', () => {
    const t = buildTree([c('a', { id: 'x', label: 'Старая' })]);
    expect(t).toHaveLength(1);
    expect(t[0].label).toBe('Старая');
    expect(t[0].subtopics[0].key).toBe(t[0].key);
    expect(t[0].subtopics[0].courses[0].id).toBe('a');
  });

  it('курс без категории и настоящая сфера Общее дают один узел Общее', () => {
    const t = buildTree([c('a', null), c('b', { id: 'g', label: 'Общее' })]);
    expect(t.filter((s) => s.label === 'Общее')).toHaveLength(1);
    expect(t).toHaveLength(1);
    expect(t[0].subtopics.flatMap((s) => s.courses.map((x) => x.id)).sort()).toEqual(['a', 'b']);
  });

  it('курс на строке сферы Языки показывается под Языки', () => {
    const t = buildTree([c('a', { id: 'l', label: 'Языки', icon: 'globe' })]);
    expect(t.map((s) => s.label)).toEqual(['Языки']);
    expect(t[0].subtopics[0].courses[0].id).toBe('a');
  });

  it('порядок сфер стабилен: идём от старых курсов к новым', () => {
    const dated = (id: string, at: string, cat: CategoryBrief) => ({ ...c(id, cat), created_at: at }) as Course;
    const phys = { id: 'p', label: 'Физика' };
    // как отдаёт /my: новые первыми
    const t = buildTree([dated('new', '2026-02-01', phys), dated('old', '2026-01-01', lang)]);
    expect(t.map((s) => s.label)).toEqual(['Языки', 'Физика']);
  });

  it('несколько курсов одной подтемы остаются в ней', () => {
    const sub = { id: 'e', label: 'Английский', parent: lang };
    expect(buildTree([c('a', sub), c('b', sub)])[0].subtopics[0].courses).toHaveLength(2);
  });
});

describe('несколько курсов без категории', () => {
  it('все попадают в Общее, id сохранены', () => {
    const t = buildTree([c('a', null), c('b', null), c('d', null)]);
    expect(t).toHaveLength(1);
    expect(t[0].label).toBe('Общее');
    expect(t[0].subtopics.flatMap((s) => s.courses.map((x) => x.id))).toEqual(['a', 'b', 'd']);
  });
});

describe('buildTree: общий ключ Общее для видимых и всех курсов', () => {
  const real = c('b', { id: 'g', label: 'Общее' });
  const bare = c('a', null);
  it('курс без категории встаёт в настоящее Общее, даже если его курсов нет среди видимых', () => {
    const t = buildTree([bare], [bare, real]);
    expect(t).toHaveLength(1);
    expect(t[0].key).toBe('g');
  });
  it('без списка всех поведение прежнее', () => {
    expect(buildTree([bare])[0].key).toBe('general');
  });
});

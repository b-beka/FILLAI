// Незавершённая генерация курса: хранение, решение при опросе, подсказки
import type { Level } from './api';

export interface PendingRecord {
  topic: string;
  level: Level;
  startedAt: number; // мс, Date.now() на момент отправки
  knownIds?: string[]; // курсы, что уже были: чужая вкладка или старый курс не примем за результат
}

export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export const POLL_MS = 15_000; // как часто спрашиваем список курсов после перезагрузки
export const GIVE_UP_MS = 600_000; // 10 минут: дальше ждать бессмысленно
export const RESUMED_GIVE_UP_MS = 360_000; // после перезагрузки запроса уже нет: ждём не дольше 6 минут от старта
const SKEW_MS = 2_000; // запас на расхождение часов клиента и сервера
const LEVELS = ['beginner', 'intermediate', 'advanced'];
const key = (userId: string) => `fillai.pending.${userId}`;

export function savePending(s: StorageLike, userId: string, rec: PendingRecord) {
  try {
    s.setItem(key(userId), JSON.stringify(rec));
  } catch {}
}

export function clearPending(s: StorageLike, userId: string) {
  try {
    s.removeItem(key(userId));
  } catch {}
}

export function loadPending(s: StorageLike, userId: string): PendingRecord | null {
  try {
    const raw = s.getItem(key(userId));
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (typeof v?.topic !== 'string' || !LEVELS.includes(v?.level) || typeof v?.startedAt !== 'number' || !Number.isFinite(v.startedAt)) return null;
    return { topic: v.topic, level: v.level, startedAt: v.startedAt, knownIds: Array.isArray(v.knownIds) ? v.knownIds.filter((x: unknown) => typeof x === 'string') : [] };
  } catch {
    return null;
  }
}

// Сервер отдаёт время без пояса: это UTC
const created = (iso: string) => Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(iso) ? iso : `${iso}Z`);

export type Decision = { kind: 'waiting' } | { kind: 'ready'; id: string } | { kind: 'gaveup' };

// Появился ли курс, созданный после старта; если нет, не вышел ли срок
export function decide(rec: PendingRecord, courses: { id: string; created_at: string }[], now: number, giveUpMs = GIVE_UP_MS): Decision {
  let best: { id: string; at: number } | null = null;
  const known = new Set(rec.knownIds ?? []);
  for (const c of courses) {
    if (known.has(c.id)) continue;
    const at = created(c.created_at);
    if (Number.isFinite(at) && at >= rec.startedAt - SKEW_MS && (!best || at > best.at)) best = { id: c.id, at };
  }
  if (best) return { kind: 'ready', id: best.id };
  return now - rec.startedAt > giveUpMs ? { kind: 'gaveup' } : { kind: 'waiting' };
}

export function elapsedText(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Этапы: только догадка по времени, а не сообщение сервера
export function stageHint(seconds: number): string {
  if (seconds < 40) return 'Придумываю структуру курса';
  if (seconds < 120) return 'Пишу уроки';
  if (seconds < 210) return 'Подбираю видео и материалы';
  if (seconds < 300) return 'Собираю всё вместе';
  return 'Дольше обычного, но ещё работаю';
}

const BADGES = { pending: 'Собираю курс… · ', ready: 'Курс готов · ' } as const;

// Заголовок вкладки с отметкой; повторный вызов не накапливает приставки
export function titleBadge(title: string, state: 'pending' | 'ready' | null): string {
  let base = title;
  for (const p of Object.values(BADGES)) if (base.startsWith(p)) base = base.slice(p.length);
  return state ? BADGES[state] + base : base;
}

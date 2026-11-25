// Прикреплённые материалы: типы файлов и обрезка длинных
export const ATTACH_EXTS = ['.txt', '.md', '.csv', '.json'] as const;
export const ACCEPT = ATTACH_EXTS.join(',');
export const MAX_CHARS = 20000;

// Подсказка и accept берутся из одного списка, чтобы не расходились
export const attachHint = () => `(${ATTACH_EXTS.join(', ')})`;

export function truncateFile(text: string): { content: string; cut: boolean } {
  return text.length > MAX_CHARS ? { content: text.slice(0, MAX_CHARS), cut: true } : { content: text, cut: false };
}

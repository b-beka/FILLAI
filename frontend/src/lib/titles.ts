// Чистые названия: без эмодзи и без номера «Модуль N», «Урок N», «N.» в начале.
// Нумерацию в списках рисует интерфейс, поэтому в самом названии она не нужна.
const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{FE0E}\u{FE0F}\u{200D}\u{20E3}\u{1F3FB}-\u{1F3FF}]/gu;
const PREFIX = /^\s*(?:\d+\s*[.)](?!\d)\s*)?(?:(?:модуль|module|урок|lesson)\s*\d+\s*[:.)\-—–]?\s*)?/iu;

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

export function cleanTitle(s: string | null | undefined): string {
  const noEmoji = squash((s ?? '').replace(EMOJI, ' '));
  const cleaned = squash(noEmoji.replace(PREFIX, ''));
  // Пустой результат (название состояло из одного номера) отдаёт исходник без эмодзи
  return cleaned || noEmoji;
}

// Чистые названия: без эмодзи и без номера «Модуль N», «Урок N», «N.» в начале.
// Нумерацию в списках рисует интерфейс, поэтому в самом названии она не нужна.
// © ® ™ остаются: это обычные знаки, а не эмодзи.
const PICT = '(?![©®™])\\p{Extended_Pictographic}';
const MOD = '[\\p{Regional_Indicator}\\u{1F3FB}-\\u{1F3FF}\\u{FE0E}\\u{FE0F}\\u{20E3}]';
// ZWJ убираем только внутри эмодзи-последовательности, в обычном тексте он значим
const EMOJI = new RegExp(`(?:${PICT}|${MOD})+(?:\\u200D(?:${PICT}|${MOD})+)*`, 'gu');
const PREFIX = /^\s*(?:\d+\s*[.)](?!\d)\s*)?(?:(?:модуль|module|урок|lesson)\s*\d+(?![\p{L}\p{N}_])\s*[:.)\-—–]?\s*)?/iu;

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

function stripEmoji(s: string): string {
  let out = s.replace(EMOJI, '');
  // пробел перед знаком препинания остаётся только от вырезанного эмодзи
  if (out !== s) out = out.replace(/\s+([.,!?;:)\]»])/g, '$1');
  return squash(out);
}

export function cleanTitle(s: string | null | undefined): string {
  const noEmoji = stripEmoji(s ?? '');
  const cleaned = squash(noEmoji.replace(PREFIX, ''));
  // Пустой результат (название состояло из одного номера) отдаёт исходник без эмодзи
  return cleaned || noEmoji;
}

// Чистые названия: без эмодзи и без номера «Модуль N», «Урок N», «N.» в начале.
// Нумерацию в списках рисует интерфейс, поэтому в самом названии она не нужна.
// © ® ™ остаются: это обычные знаки, а не эмодзи.
const PICT = '(?![©®™])\\p{Extended_Pictographic}';
const MOD = '[\\p{Regional_Indicator}\\u{1F3FB}-\\u{1F3FF}\\u{FE0E}\\u{FE0F}\\u{20E3}]';
// ZWJ убираем только внутри эмодзи-последовательности, в обычном тексте он значим
const EMOJI = new RegExp(`(?:${PICT}|${MOD})+(?:\\u200D(?:${PICT}|${MOD})+)*`, 'gu');
const PREFIX = /^\s*(?:\d+\s*[.)](?!\d)\s*)?(?:(?:модуль|module|урок|lesson)\s*\d+(?![\p{L}\p{N}_])\s*[:.)\-—–]?\s*)?/iu;

const ALNUM = /^[\p{L}\p{N}]$/u;

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

function stripEmoji(s: string): string {
  // эмодзи между двумя буквами/цифрами даёт пробел, иначе слова слипнутся
  let out = s.replace(EMOJI, (m, off: number) => {
    const before = s.slice(0, off).slice(-1);
    const after = s.charAt(off + m.length);
    return ALNUM.test(before) && ALNUM.test(after) ? ' ' : '';
  });
  if (out !== s) {
    // пробелы у скобок и перед знаками остаются только от вырезанного эмодзи
    out = out.replace(/\s+([.,!?;:)\]»])/g, '$1').replace(/([(\[«])\s+/g, '$1');
  }
  return squash(out);
}

export function cleanTitle(s: string | null | undefined): string {
  const noEmoji = stripEmoji(s ?? '');
  const cleaned = squash(noEmoji.replace(PREFIX, ''));
  // Пустой результат (название состояло из одного номера) отдаёт исходник без эмодзи
  return cleaned || noEmoji;
}

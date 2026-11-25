// Подсказка под кнопкой, пока собирается тест модуля
export const LONG_WAIT_SECONDS = 90;

export const waitHint = (seconds: number): string =>
  seconds >= LONG_WAIT_SECONDS ? 'Ещё немного…' : 'Обычно это 30–40 секунд';

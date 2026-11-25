import { describe, expect, it } from 'vitest';
import { LONG_WAIT_SECONDS, waitHint } from './testWait';

describe('waitHint', () => {
  it('в начале говорит про обычное время', () => {
    expect(waitHint(0)).toBe('Обычно это 30–40 секунд');
    expect(waitHint(89)).toBe('Обычно это 30–40 секунд');
  });
  it('после 90 секунд просит ещё немного подождать', () => {
    expect(LONG_WAIT_SECONDS).toBe(90);
    expect(waitHint(90)).toBe('Ещё немного…');
    expect(waitHint(200)).toBe('Ещё немного…');
  });
});

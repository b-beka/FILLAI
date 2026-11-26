import { describe, expect, it } from 'vitest';
import { canToggleVisibility, SHARE_NOTE, visibilityHint } from './visibility';

describe('visibilityHint', () => {
  it('объясняет, кто видит курс', () => {
    expect(visibilityHint(true)).toBe('Курс виден всем в Сообществе');
    expect(visibilityHint(false)).toBe('Курс видят только те, у кого есть ссылка');
  });
});

describe('canToggleVisibility', () => {
  it('переключает только автор', () => {
    expect(canToggleVisibility('u1', 'u1')).toBe(true);
    expect(canToggleVisibility('u1', 'u2')).toBe(false);
    expect(canToggleVisibility('u1', undefined)).toBe(false);
  });
});

describe('SHARE_NOTE', () => {
  it('говорит, что ссылка работает без Сообщества', () => {
    expect(SHARE_NOTE).toContain('Сообществ');
  });
});

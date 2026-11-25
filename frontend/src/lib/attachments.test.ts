import { describe, expect, it } from 'vitest';
import { ACCEPT, ATTACH_EXTS, attachHint, MAX_CHARS, truncateFile } from './attachments';

describe('вложения', () => {
  it('короткий файл не режется', () => {
    expect(truncateFile('abc')).toEqual({ content: 'abc', cut: false });
  });
  it('ровно по лимиту не режется', () => {
    expect(truncateFile('a'.repeat(MAX_CHARS)).cut).toBe(false);
  });
  it('длинный режется до 20 000 и помечается', () => {
    const r = truncateFile('a'.repeat(MAX_CHARS + 1));
    expect(r.cut).toBe(true);
    expect(r.content.length).toBe(MAX_CHARS);
    expect(MAX_CHARS).toBe(20000);
  });
  it('accept и подсказка из одного списка', () => {
    expect(ACCEPT).toBe(ATTACH_EXTS.join(','));
    for (const e of ATTACH_EXTS) expect(attachHint()).toContain(e);
  });
});

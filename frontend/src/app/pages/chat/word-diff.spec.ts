import { describe, expect, it } from 'vitest';
import { placeholderParts, wordDiff } from './word-diff';

describe('wordDiff', () => {
  it('marks added and removed words and keeps the rest', () => {
    const parts = wordDiff('Hej! Jag heter Alex och har två katter.', 'Hej! Jag heter Alex och har två lugna katter.');
    expect(parts.filter((p) => p.kind === 'add').map((p) => p.text.trim())).toEqual(['lugna']);
    expect(parts.some((p) => p.kind === 'del')).toBe(false);
    expect(parts.filter((p) => p.kind !== 'del').map((p) => p.text).join('')).toBe('Hej! Jag heter Alex och har två lugna katter.');
  });

  it('gives the old text back from the kept and removed parts', () => {
    const before = 'Is parking included?\nWhen can I see it?';
    const parts = wordDiff(before, 'When can I see it?');
    expect(parts.filter((p) => p.kind !== 'add').map((p) => p.text).join('')).toBe(before);
    expect(parts[0]).toEqual({ text: 'Is parking included?\n', kind: 'del' });
  });
});

describe('placeholderParts', () => {
  it('splits out [placeholders]', () => {
    expect(placeholderParts('My cat is [age] years old [and] calm')).toEqual([
      { text: 'My cat is ', ph: false }, { text: '[age]', ph: true }, { text: ' years old ', ph: false },
      { text: '[and]', ph: true }, { text: ' calm', ph: false }]);
  });
});

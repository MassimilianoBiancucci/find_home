/** A piece of a word diff: kept, added (in the new text) or removed (from the old text). */
export interface DiffPart { text: string; kind: 'same' | 'add' | 'del'; }

/** Words and the whitespace after them, so joining the parts gives the text back. */
function tokens(text: string): string[] { return text.match(/\S+\s*|\s+/g) ?? []; }

/**
 * Word diff of two message versions: the longest common subsequence of words; what the new version adds is `add`,
 * what it drops is `del`. Neighbouring parts of the same kind are merged. Quadratic, fine for a message.
 */
export function wordDiff(before: string, after: string): DiffPart[] {
  const a = tokens(before), b = tokens(after);
  const key = (t: string) => t.trim();
  const n = a.length, m = b.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      L[i][j] = key(a[i]) === key(b[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffPart[] = [];
  const push = (text: string, kind: DiffPart['kind']) => {
    const last = out.at(-1);
    if (last && last.kind === kind) last.text += text; else out.push({ text, kind });
  };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (key(a[i]) === key(b[j])) { push(b[j], 'same'); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) push(a[i++], 'del');
    else push(b[j++], 'add');
  }
  while (i < n) push(a[i++], 'del');
  while (j < m) push(b[j++], 'add');
  return out;
}

/** The text split around [placeholders], so the page can show them as pills. */
export function placeholderParts(text: string): { text: string; ph: boolean }[] {
  return text.split(/(\[[^\]\n]{1,60}\])/g).filter((t) => t !== '').map((t) => ({ text: t, ph: /^\[[^\]]+\]$/.test(t) }));
}

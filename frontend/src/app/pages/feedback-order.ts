/**
 * The Feedback card's tag chips, most likely first: the tags the home's facts tick (auto tags), then the open tags by
 * their chance among the similar homes you tagged (the feedback guess's `tag_p`), then the tags it never carried, and
 * last the tags its facts rule out. Ties keep the tags.yaml order.
 */
export function orderByChance<T extends { key: string }>(tags: readonly T[], decided: Record<string, boolean> | null | undefined,
                                                         chance: Record<string, number> | null | undefined): T[] {
  const rank = (k: string) => (decided?.[k] === true ? 2 : decided?.[k] === false ? -1 : chance?.[k] ?? 0);
  return tags.map((t, i) => ({ t, i, r: rank(t.key) })).sort((a, b) => b.r - a.r || a.i - b.i).map((x) => x.t);
}

/** A chip's tooltip: why it sits where it does. */
export function chanceTitle(key: string, decided: Record<string, boolean> | null | undefined,
                            chance: Record<string, number> | null | undefined): string {
  if (decided?.[key] === true) return 'Ticked from the listing’s facts (tags.yaml auto_tags)';
  if (decided?.[key] === false) return 'Ruled out by the listing’s facts (tags.yaml auto_tags)';
  const p = chance?.[key];
  return p ? `${Math.round(p * 100)} % of the similar homes you tagged carry it` : '';
}

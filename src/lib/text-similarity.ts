/**
 * Normalize text for similarity: lowercase, collapse whitespace, trim.
 */
function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Word-level similarity between two strings in [0, 1].
 * Uses Jaccard-like ratio: intersection size / max(a size, b size).
 * Returns 1 if both are empty.
 */
export function textSimilarity(a: string, b: string): number {
  const na = normalize(a);
  const nb = normalize(b);
  if (na === nb) return 1;
  if (!na || !nb) return 0;
  const wordsA = new Set(na.split(" ").filter(Boolean));
  const wordsB = new Set(nb.split(" ").filter(Boolean));
  if (wordsA.size === 0 && wordsB.size === 0) return 1;
  let intersection = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) intersection++;
  }
  const maxSize = Math.max(wordsA.size, wordsB.size);
  return maxSize === 0 ? 1 : intersection / maxSize;
}

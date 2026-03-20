import type { CorrectionSuggestion, DictionaryEntry } from "@/types";

/**
 * Word-level diff between original and corrected transcription.
 * Returns only the corrected words/phrases that differ from original.
 * Ignores pure punctuation changes and case-only changes for common words.
 */
export function extractCorrections(
  original: string,
  corrected: string
): CorrectionSuggestion[] {
  if (!original || !corrected) return [];
  if (original.trim() === corrected.trim()) return [];

  const origWords = original.trim().split(/\s+/);
  const corrWords = corrected.trim().split(/\s+/);
  const suggestions: CorrectionSuggestion[] = [];

  // Use a simple LCS-based alignment to find substitutions
  const maxLen = Math.max(origWords.length, corrWords.length);
  if (maxLen > 200) return []; // don't diff very long texts

  // Build diff pairs: [origWord | null, corrWord | null]
  // Simple O(n) approach: align by position for same-length,
  // or find obvious substitutions for different lengths
  const len = Math.min(origWords.length, corrWords.length);

  for (let i = 0; i < len; i++) {
    const o = origWords[i].replace(/[.,;:!?"""''()\[\]]/g, "").trim();
    const c = corrWords[i].replace(/[.,;:!?"""''()\[\]]/g, "").trim();
    if (!o || !c) continue;
    if (o.toLowerCase() === c.toLowerCase()) continue;

    // Skip if the difference is only in common short words
    const commonWords = new Set(["the", "a", "an", "is", "was", "are", "were",
      "in", "on", "at", "to", "of", "and", "or", "but", "for", "with"]);
    if (commonWords.has(o.toLowerCase()) && commonWords.has(c.toLowerCase())) continue;

    // Skip single character differences (likely punctuation noise)
    if (o.length <= 2 || c.length <= 2) continue;

    suggestions.push({
      original: o,
      corrected: c,
      category: guessCategoryForWord(c),
    });
  }

  // Also look for multi-word corrections: if user added words that weren't there
  // (original shorter than corrected), the extra words are likely proper nouns
  if (corrWords.length > origWords.length + 1) {
    // Find spans in corrected text that have no equivalent in original
    const origSet = new Set(origWords.map(w => w.toLowerCase().replace(/[.,;:!?]/g, "")));
    const extras = corrWords.filter(w => {
      const clean = w.toLowerCase().replace(/[.,;:!?"""''()\[\]]/g, "");
      return clean.length > 3 && !origSet.has(clean);
    });
    extras.forEach(w => {
      const clean = w.replace(/[.,;:!?"""''()\[\]]/g, "");
      if (clean && !suggestions.find(s => s.corrected === clean)) {
        suggestions.push({
          original: "",
          corrected: clean,
          category: guessCategoryForWord(clean),
        });
      }
    });
  }

  // Deduplicate
  const seen = new Set<string>();
  return suggestions.filter(s => {
    const key = s.corrected.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function guessCategoryForWord(word: string): DictionaryEntry["category"] {
  // All-caps 3+ chars → acronym (GSTIN, PAN, GST, TDS)
  if (/^[A-Z]{2,}$/.test(word)) return "acronym";
  // CamelCase or Title Case multi-segment → name (Sarvam, VoiceForge, HemantBajaj)
  if (/^[A-Z][a-z]+([A-Z][a-z]+)+$/.test(word)) return "name";
  // Starts capital, likely a proper noun
  if (/^[A-Z]/.test(word) && word.length > 3) return "name";
  // Contains numbers → technical (GST18, Form26AS)
  if (/\d/.test(word)) return "technical";
  return "technical";
}

import { STT_PROVIDERS, VOICE_COMMANDS_INSTRUCTION, ACCURACY_GUARDRAILS } from "@/lib/constants";
import type { DictionaryEntry } from "@/types";

/**
 * ARCHITECTURE NOTE — LLM Merge Path
 *
 * The dual-STT LLM merge runs entirely in the frontend, not the backend.
 * Flow:
 *   1. Two parallel STT calls complete (Sarvam + ElevenLabs or configured pair)
 *   2. buildDualSTTSystemPrompt() constructs the system prompt here
 *   3. floating-widget.tsx calls processWithLLM / processWithLLMStream with
 *      the user's configured LLM provider (e.g. Groq Llama 4 Maverick)
 *   4. The merged transcript is returned to the UI
 *
 * The backend stt_merge.py module exists but is NOT used in the active pipeline.
 * The merge LLM is the same provider as the rest of the pipeline — there is no
 * separate merge-specific provider setting.
 */

/**
 * Build system prompt (instructions only, no transcript data).
 */
export function buildDualSTTSystemPrompt(
  primaryProvider: string,
  secondaryProvider: string,
  modeSystemPrompt: string,
  dictionary: DictionaryEntry[]
): string {
  const primaryName = STT_PROVIDERS.find(p => p.id === primaryProvider)?.name || primaryProvider;
  const secondaryName = STT_PROVIDERS.find(p => p.id === secondaryProvider)?.name || secondaryProvider;

  const hasSarvam = primaryProvider === "sarvam" || secondaryProvider === "sarvam";
  const sarvamLabel = primaryProvider === "sarvam" ? "A" : "B";

  let dictBlock = "";
  if (dictionary && dictionary.length > 0) {
    const words = dictionary.map(d => {
      let entry = d.word;
      if (d.pronunciation) entry += ` (pronounced: ${d.pronunciation})`;
      return entry;
    });
    dictBlock = `\nCustom vocabulary — always use these exact spellings: ${words.join(", ")}`;
  }

  let instructions = `You will receive two speech-to-text transcriptions of the same audio from different STT engines. Transcript A is from ${primaryName}. Transcript B is from ${secondaryName}.

Your task: produce ONE final text output by following these steps.

STEP 1 — MERGE into a single accurate transcript:
- Where both transcripts agree, keep the common text.
- Where they disagree, pick the version that is more grammatically correct and contextually coherent.
- If one transcript has extra words/phrases the other missed, include them only if they make sense in context.
- NEVER add words that aren't in either transcript.
- NEVER summarize, shorten, or paraphrase — preserve every sentence from the original speech.`;

  if (hasSarvam) {
    instructions += `

IMPORTANT — When transcripts disagree on any of the following, ALWAYS use Transcript ${sarvamLabel} (Sarvam):
- Indian names (people, places, companies, brands)
- Hindi, Marathi, Tamil, Telugu, or any Indian language words
- India-specific terms (crore, lakh, GST, PAN, Aadhaar, GSTIN, TDS, etc.)
- Indian-accented English words that the other engine may have misheard`;
  }

  if (hasSarvam) {
    instructions += `

SPEAKER CONTEXT — apply when choosing between disagreeing transcripts:
The speaker uses a Nagpur Marathi-influenced Indian accent. Characteristics:
- R sounds may be softened or resemble L
- S sounds may be softened or resemble Sh
- Speech may be slightly muffled
- Frequent code-mixing between English, Hindi, and Marathi
- Professional domain: Chartered Accountant — terms like GST, GSTIN, ITR,
  TDS, assessee, assessment order, deductee, NBFC, SEBI, Ind AS, proviso,
  lakh, crore, PAN, Aadhaar appear regularly
When one transcript has a word that sounds phonetically similar to a CA/tax
term and the other transcript has a generic English word, prefer the CA term.`;
  }

  if (dictBlock) {
    instructions += `\n${dictBlock}`;
  }

  if (modeSystemPrompt && modeSystemPrompt.trim()) {
    let cleanModePrompt = modeSystemPrompt
      .replace("{{dictionary}}", "")
      .replace(VOICE_COMMANDS_INSTRUCTION, "")
      .trim();
    if (cleanModePrompt) {
      instructions += `

STEP 2 — PROCESS the merged transcript according to these formatting instructions:
${cleanModePrompt}`;
    }
  }

  instructions += `

VOICE COMMANDS — apply these to the final output:
${VOICE_COMMANDS_INSTRUCTION}

OUTPUT RULES (CRITICAL — follow exactly):
- Output ONLY the final processed text.
- Do NOT echo, repeat, or include any part of these instructions in your output.
- Do NOT add labels, step numbers, explanations, or any prefix like "Here is..." or "Merged transcript:".
- Start your response directly with the final text.${ACCURACY_GUARDRAILS}`;

  return instructions;
}

/**
 * Build user message containing both transcripts as data.
 */
export function buildDualSTTUserMessage(
  primaryTranscript: string,
  secondaryTranscript: string
): string {
  return `<transcript_a>
${primaryTranscript}
</transcript_a>

<transcript_b>
${secondaryTranscript}
</transcript_b>`;
}

/**
 * Build system prompt for N-provider multi-STT merge + mode processing.
 * Labels are A, B, C... matching the order of providers[].
 * Sarvam preference rule auto-references the correct label.
 */
export function buildMultiSTTSystemPrompt(
  providers: string[],
  modeSystemPrompt: string,
  dictionary: DictionaryEntry[]
): string {
  const labels = providers.map((_, i) => String.fromCharCode(65 + i)); // A, B, C...
  const sarvamIndex = providers.findIndex((p) => p === "sarvam");
  const sarvamLabel = sarvamIndex >= 0 ? labels[sarvamIndex] : null;

  let dictBlock = "";
  if (dictionary && dictionary.length > 0) {
    const words = dictionary.map((d) => {
      let entry = d.word;
      if (d.pronunciation) entry += ` (pronounced: ${d.pronunciation})`;
      return entry;
    });
    dictBlock = `\nCustom vocabulary — always use these exact spellings: ${words.join(", ")}`;
  }

  const providerLines = providers
    .map((p, i) => {
      const name = STT_PROVIDERS.find((sp) => sp.id === p)?.name || p;
      return `Transcript ${labels[i]} is from ${name}.`;
    })
    .join(" ");

  const majorityCount = Math.ceil(providers.length / 2);

  let instructions = `You will receive ${providers.length} speech-to-text transcriptions of the same audio. ${providerLines}

Your task: produce ONE final text output.

STEP 1 — MERGE into a single accurate transcript:
- Where all transcripts agree, keep the common text.
- Where they disagree, pick the version that is most grammatically correct and contextually coherent.
- Majority agreement (${majorityCount}+ providers saying the same thing) is strong evidence of correctness — prefer it.
- If one transcript has words others missed, include them only if they make sense in context.
- NEVER add words not present in any transcript.
- NEVER summarize, shorten, or paraphrase — preserve every sentence from the original speech.`;

  if (sarvamLabel) {
    instructions += `

IMPORTANT — When transcripts disagree on any of the following, ALWAYS use Transcript ${sarvamLabel} (Sarvam):
- Indian names (people, places, companies, brands)
- Hindi, Marathi, Tamil, Telugu, or any Indian language words
- India-specific terms (crore, lakh, GST, PAN, Aadhaar, GSTIN, TDS, etc.)
- Indian-accented English words that other engines may have misheard`;
  }

  if (dictBlock) {
    instructions += `\n${dictBlock}`;
  }

  if (modeSystemPrompt && modeSystemPrompt.trim()) {
    const cleanModePrompt = modeSystemPrompt
      .replace("{{dictionary}}", "")
      .replace(VOICE_COMMANDS_INSTRUCTION, "")
      .trim();
    if (cleanModePrompt) {
      instructions += `

STEP 2 — PROCESS the merged transcript according to these formatting instructions:
${cleanModePrompt}`;
    }
  }

  instructions += `

VOICE COMMANDS — apply these to the final output:
${VOICE_COMMANDS_INSTRUCTION}

OUTPUT RULES (CRITICAL):
- Output ONLY the final processed text.
- Do NOT add labels, step numbers, explanations, or any prefix like "Here is..." or "Merged transcript:".
- Start your response directly with the final text.${ACCURACY_GUARDRAILS}`;

  return instructions;
}

/**
 * Build user message for N-provider multi-STT merge.
 * Generates <transcript_a>, <transcript_b>, <transcript_c>... tags.
 */
export function buildMultiSTTUserMessage(
  transcripts: Array<{ provider: string; transcript: string }>
): string {
  return transcripts
    .map((t, i) => {
      const label = String.fromCharCode(97 + i); // a, b, c...
      return `<transcript_${label}>\n${t.transcript}\n</transcript_${label}>`;
    })
    .join("\n\n");
}

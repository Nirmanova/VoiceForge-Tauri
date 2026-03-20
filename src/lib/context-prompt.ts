/**
 * Builds a context prefix that gets prepended to the LLM system prompt
 * so the model knows what the user is looking at when they speak.
 *
 * Includes app-specific accent guidance — e.g. preserve code tokens in
 * VS Code, use professional email English in Gmail, etc.
 */

interface AppContext {
  appName: string;
  windowTitle: string;
  isBrowser: boolean;
}

interface FocusedFieldContext {
  app: string;
  field: string;
  content: string;
}

interface CapturedContext {
  app: AppContext | null;
  screen: { imageBase64: string; width: number; height: number } | null;
  focusedField?: FocusedFieldContext | null;
  capturedAt: number;
}

const CODE_EDITORS = ["visual studio code", "code", "intellij", "pycharm", "webstorm", "neovim", "vim", "sublime"];
const EMAIL_KEYWORDS = ["gmail", "outlook", "mail", "inbox", "compose", "thunderbird"];
const CHAT_KEYWORDS = ["slack", "teams", "discord", "whatsapp", "telegram", "signal"];
const DOC_KEYWORDS = ["word", "docs", "notion", "obsidian", "notepad"];

/** English language codes where we can safely add English-specific hints. */
const ENGLISH_LANGUAGE_CODES = ["en", "en-in"];

function isEnglishSttLanguage(lang: string | undefined): boolean {
  if (!lang || lang === "auto") return false;
  return ENGLISH_LANGUAGE_CODES.includes(lang.toLowerCase().replace("_", "-"));
}

function getAppSpecificHint(
  appName: string,
  windowTitle: string,
  sttLanguage?: string,
): string {
  if (!isEnglishSttLanguage(sttLanguage)) return "";
  const app = appName.toLowerCase();
  const title = windowTitle.toLowerCase();

  if (CODE_EDITORS.some((e) => app.includes(e) || title.includes(e))) {
    return (
      "The user is coding. Preserve variable names, function names, " +
      "technical terms, and programming keywords exactly as intended. " +
      'Interpret ambiguous sounds as code terms (e.g. "none" not "nun", "null" not "nul").'
    );
  }

  if (EMAIL_KEYWORDS.some((e) => title.includes(e))) {
    return (
      "The user is writing an email. Use natural, professional Indian English. " +
      "Preserve names and greetings. Fix grammar but keep the tone polite and conversational."
    );
  }

  if (CHAT_KEYWORDS.some((e) => app.includes(e) || title.includes(e))) {
    return (
      "The user is in a chat/messaging app. Keep the tone informal and conversational. " +
      "Short sentences are fine. Preserve casual Indian English phrasing."
    );
  }

  if (DOC_KEYWORDS.some((e) => app.includes(e) || title.includes(e))) {
    return (
      "The user is writing a document. Use proper sentence structure, " +
      "paragraphing, and formal English. Correct grammar and punctuation thoroughly."
    );
  }

  return "";
}

export function buildContextPrefix(
  ctx: CapturedContext | null,
  screenText?: string | null,
  sttLanguage?: string,
): string {
  // Use app from desktopCapturer, or fall back to focusedField.app (Windows UI Automation)
  const appName = ctx?.app?.appName ?? ctx?.focusedField?.app ?? "";
  const windowTitle = ctx?.app?.windowTitle ?? "";
  const isBrowser = ctx?.app?.isBrowser ?? false;
  if (!appName && !screenText) return "";

  const effectiveApp = appName || "Unknown";

  const lines: string[] = [
    "CONTEXT — The user pressed their voice hotkey while working in an external application.",
    `Active application: "${effectiveApp}"`,
    ...(windowTitle ? [`Window title: "${windowTitle}"`] : []),
    ...(ctx?.focusedField?.field ? [`Focused field: "${ctx.focusedField.field}"`] : []),
  ];

  if (isBrowser) {
    lines.push(
      "This is a web browser. The window title likely contains the page/tab name.",
    );
  }

  const appHint = getAppSpecificHint(effectiveApp, windowTitle, sttLanguage);
  if (appHint) {
    lines.push(appHint);
  }

  if (!isEnglishSttLanguage(sttLanguage)) {
    lines.push(
      "IMPORTANT — Preserve the original language of the transcript. Do NOT translate to English. " +
        "Output in the same language the speaker used.",
    );
  }

  if (screenText && screenText.trim().length > 0) {
    const trimmed =
      screenText.length > 2000 ? screenText.slice(0, 2000) + "…" : screenText;
    lines.push(`Visible on-screen text:\n"""${trimmed}"""`);
  }

  lines.push(
    "Use this context to improve accuracy — prefer words, names, and terms the user can see on their screen. " +
      "If the transcript contains ambiguous words, resolve them using the visible context.",
    "---\n",
  );

  return lines.join("\n");
}

export interface ParsedHotkey {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  key: string;
}

export function parseHotkey(hotkeyString: string): ParsedHotkey {
  const parts = hotkeyString.split("+");
  const result: ParsedHotkey = { ctrl: false, shift: false, alt: false, meta: false, key: "" };

  for (const part of parts) {
    const lower = part.toLowerCase().trim();
    if (lower === "ctrl" || lower === "control") result.ctrl = true;
    else if (lower === "shift") result.shift = true;
    else if (lower === "alt") result.alt = true;
    else if (lower === "meta" || lower === "cmd" || lower === "command" || lower === "win") result.meta = true;
    else result.key = lower;
  }

  return result;
}

export function matchesHotkey(event: KeyboardEvent, hotkeyString: string): boolean {
  const lower = hotkeyString.toLowerCase().trim();
  // Special case: Esc/Escape (used for cancel recording)
  if (lower === "esc" || lower === "escape") {
    return event.key === "Escape" && !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey;
  }

  const parsed = parseHotkey(hotkeyString);

  if (parsed.ctrl !== event.ctrlKey) return false;
  if (parsed.shift !== event.shiftKey) return false;
  if (parsed.alt !== event.altKey) return false;
  if (parsed.meta !== event.metaKey) return false;

  const eventKey = event.key.toLowerCase();
  const eventCode = event.code.toLowerCase()
    .replace(/^key/, "")
    .replace(/^digit/, "")
    .replace(/^numpad/, "numpad");

  return eventKey === parsed.key || eventCode === parsed.key;
}

export function formatKeyCombo(event: KeyboardEvent): string {
  if (event.key === "Escape") return "Esc";

  const parts: string[] = [];

  if (event.ctrlKey) parts.push("Ctrl");
  if (event.shiftKey) parts.push("Shift");
  if (event.altKey) parts.push("Alt");
  if (event.metaKey) parts.push("Meta");

  let key = event.code;
  key = key.replace(/^Key/, "");
  key = key.replace(/^Digit/, "");
  if (key === "Space") key = "Space";

  if (!["Control", "Shift", "Alt", "Meta"].includes(event.key)) {
    parts.push(key);
  }

  return parts.join("+");
}

const COMMON_SHORTCUTS = [
  "Ctrl+C", "Ctrl+V", "Ctrl+Z", "Ctrl+S", "Ctrl+A",
  "Ctrl+W", "Ctrl+T", "Alt+F4",
];

export function validateHotkey(combo: string): { valid: boolean; warning?: string } {
  const parsed = parseHotkey(combo);
  const hasModifier = parsed.ctrl || parsed.shift || parsed.alt || parsed.meta;

  if (!hasModifier) {
    return { valid: false };
  }

  if (!parsed.key) {
    return { valid: false };
  }

  const badKeys = ["escape", "enter", "tab", "esc"];
  if (badKeys.includes(parsed.key)) {
    return { valid: false };
  }

  const match = COMMON_SHORTCUTS.find((s) => s.toLowerCase() === combo.toLowerCase());
  if (match) {
    return { valid: true, warning: `"${combo}" conflicts with a common system shortcut.` };
  }

  return { valid: true };
}

export function hotkeysConflict(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** Validate hotkey for cancel recording — allows Esc/Escape (no modifier required). */
export function validateCancelHotkey(combo: string): { valid: boolean; warning?: string } {
  const lower = combo.toLowerCase().trim();
  if (lower === "esc" || lower === "escape") {
    return { valid: true };
  }
  return validateHotkey(combo);
}

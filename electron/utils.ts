import * as fs from "fs";
import * as path from "path";
import { app } from "electron";

const LOG_DIR = "logs";
const LOG_FILE = "voiceforge.log";

let logStream: fs.WriteStream | null = null;

function getLogPath(): string {
  const userData = app?.getPath?.("userData") ?? process.cwd();
  const logDir = path.join(userData, LOG_DIR);
  if (!fs.existsSync(logDir)) {
    fs.mkdirSync(logDir, { recursive: true });
  }
  return path.join(logDir, LOG_FILE);
}

function ensureLogStream(): fs.WriteStream | null {
  if (logStream) return logStream;
  try {
    const logPath = getLogPath();
    logStream = fs.createWriteStream(logPath, { flags: "a" });
    return logStream;
  } catch {
    return null;
  }
}

export function logger(level: "info" | "warn" | "error", message: string, ...args: unknown[]): void {
  const ts = new Date().toISOString();
  const line = `[${ts}] [${level.toUpperCase()}] ${message} ${args.length ? JSON.stringify(args) : ""}\n`;
  const stream = ensureLogStream();
  if (stream) {
    stream.write(line);
  }
  if (process.env.NODE_ENV === "development") {
    const fn = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
    fn(`[VoiceForge]`, message, ...args);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface RetryOptions {
  maxAttempts?: number;
  delayMs?: number;
  backoff?: boolean;
}

export async function retry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const { maxAttempts = 5, delayMs = 500, backoff = false } = options;
  let lastError: Error | undefined;
  let delay = delayMs;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
      if (attempt === maxAttempts) break;
      await sleep(delay);
      if (backoff) delay *= 2;
    }
  }
  throw lastError;
}

export function closeLogger(): void {
  if (logStream) {
    logStream.end();
    logStream = null;
  }
}

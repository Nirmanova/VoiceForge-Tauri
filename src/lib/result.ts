export type Result<T, E = VoiceForgeError> =
  | { ok: true; data: T }
  | { ok: false; error: E };

export function Ok<T>(data: T): Result<T, never> {
  return { ok: true, data };
}

export function Err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}

export type ErrorType =
  | "network"
  | "timeout"
  | "auth"
  | "stt_failed"
  | "llm_failed"
  | "recording_failed"
  | "cancelled"
  | "validation"
  | "unknown";

export interface VoiceForgeError {
  type: ErrorType;
  title: string;
  description: string;
  provider?: string;
  cause?: unknown;
  retryable?: boolean;
}

export function createError(
  type: ErrorType,
  title: string,
  description: string,
  opts?: { provider?: string; cause?: unknown; retryable?: boolean }
): VoiceForgeError {
  return { type, title, description, ...opts };
}

export function extractMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return "Unknown error";
}

export function networkError(cause: unknown, provider?: string): VoiceForgeError {
  return createError("network", "Connection Failed", extractMessage(cause), {
    provider,
    cause,
    retryable: true,
  });
}

export function timeoutError(durationMs: number, provider?: string): VoiceForgeError {
  return createError(
    "timeout",
    "Request Timed Out",
    `The request took longer than ${Math.round(durationMs / 1000)}s.`,
    { provider, retryable: true }
  );
}

export function authError(provider: string): VoiceForgeError {
  return createError("auth", "Authentication Failed", `API key for ${provider} is invalid or missing.`, {
    provider,
  });
}

export function sttError(cause: unknown, provider?: string): VoiceForgeError {
  return createError("stt_failed", "Transcription Failed", extractMessage(cause), {
    provider,
    cause,
    retryable: true,
  });
}

export function llmError(cause: unknown, provider?: string): VoiceForgeError {
  return createError("llm_failed", "Processing Failed", extractMessage(cause), {
    provider,
    cause,
    retryable: true,
  });
}

/** One provider call, for the analytics page (cost and latency). Stored as an `LlmCall` row. */
export type LlmCallRecord = {
  provider: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  latencyMs: number;
  ok: boolean;
  error: string | null;
};

/** Must not throw or block: recording is best-effort and never delays a reply. */
export type LlmCallRecorder = (call: LlmCallRecord) => void;

export const noopRecorder: LlmCallRecorder = () => {};

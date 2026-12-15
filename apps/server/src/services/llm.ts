import OpenAI from "openai";
import { FastifyBaseLogger } from "fastify";
import { Env } from "../config/env";
import { DraftInput, LlmDraft, llmDraftSchema } from "../types/llm";
import { toErrorMessage } from "../utils/errors";
import { AnthropicLlmService } from "./llmAnthropic";
import { type LlmCallRecorder, noopRecorder } from "./llmCalls";

export type { LlmCallRecord, LlmCallRecorder } from "./llmCalls";
import {
  businessContextBlock,
  DRAFT_SYSTEM_PROMPT,
  draftUserPrompt,
  FALLBACK_DRAFT
} from "./llmShared";

export interface LlmService {
  generateDraft(input: DraftInput): Promise<LlmDraft>;
}

export class OpenAiLlmService implements LlmService {
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    private readonly model: string,
    private readonly logger: FastifyBaseLogger,
    private readonly record: LlmCallRecorder = noopRecorder
  ) {
    // Bounded so one slow call can't hold up the webhook queue; on failure the fallback draft is used.
    this.client = new OpenAI({ apiKey, timeout: 20_000, maxRetries: 1 });
  }

  async generateDraft(input: DraftInput): Promise<LlmDraft> {
    const startedAt = Date.now();
    const base = {
      provider: "openai",
      model: this.model,
      cacheReadTokens: null,
      cacheWriteTokens: null
    };

    let completion: OpenAI.Chat.Completions.ChatCompletion;
    try {
      completion = await this.client.chat.completions.create({
        model: this.model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            // Fixed instructions first, then the business facts: OpenAI caches a repeated prefix.
            content: `${DRAFT_SYSTEM_PROMPT}\n\n${businessContextBlock(input.businessContext)}`
          },
          { role: "user", content: draftUserPrompt(input) }
        ]
      });
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      this.record({
        ...base,
        inputTokens: null,
        outputTokens: null,
        latencyMs,
        ok: false,
        error: toErrorMessage(error)
      });
      this.logger.error({ error, latencyMs }, "LLM draft generation failed");
      return { ...FALLBACK_DRAFT };
    }

    const latencyMs = Date.now() - startedAt;
    // prompt_tokens already includes any cached tokens.
    const call = {
      ...base,
      model: completion.model || this.model,
      inputTokens: completion.usage?.prompt_tokens ?? null,
      outputTokens: completion.usage?.completion_tokens ?? null,
      latencyMs
    };

    try {
      const raw = completion.choices[0]?.message?.content ?? "{}";
      const parsed = llmDraftSchema.parse(JSON.parse(raw));
      this.record({ ...call, ok: true, error: null });
      this.logger.info({ latencyMs, intent: parsed.intent }, "LLM draft generated");
      return parsed;
    } catch (error) {
      // The call was made (and billed), but the output was unusable.
      this.record({ ...call, ok: false, error: toErrorMessage(error) });
      this.logger.error({ error, latencyMs }, "LLM returned an unusable draft");
      return { ...FALLBACK_DRAFT };
    }
  }
}

export function createLlmService(
  env: Env,
  logger: FastifyBaseLogger,
  record: LlmCallRecorder = noopRecorder
): LlmService {
  switch (env.llmProvider) {
    case "openai":
      return new OpenAiLlmService(env.openaiApiKey, env.openaiModel, logger, record);
    case "anthropic":
      return new AnthropicLlmService(env.anthropicApiKey, env.anthropicModel, logger, record);
    case "none":
      return new NoLlmService();
    default:
      throw new Error(`Unsupported LLM provider: ${String(env.llmProvider)}`);
  }
}

/**
 * LLM_PROVIDER=none (e.g. a free demo deployment): no AI calls. Keyword rules still answer;
 * anything else gets the safe holding reply and waits for a person.
 */
export class NoLlmService implements LlmService {
  async generateDraft(): Promise<LlmDraft> {
    return { ...FALLBACK_DRAFT };
  }
}

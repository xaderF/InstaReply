import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import { DraftInput, LlmDraft, llmDraftSchema } from "../types/llm";
import { toErrorMessage } from "../utils/errors";
import type { LlmService } from "./llm";
import { type LlmCallRecorder, noopRecorder } from "./llmCalls";
import {
  businessContextBlock,
  DRAFT_SYSTEM_PROMPT,
  draftUserPrompt,
  FALLBACK_DRAFT
} from "./llmShared";

/**
 * Output schema for structured outputs. The API constrains the response to this shape;
 * the result is then re-validated with the app's own `llmDraftSchema` (which also checks
 * the 0..1 confidence range) so both providers go through identical validation.
 */
const draftOutputSchema = z.object({
  intent: z.enum(["general_question", "pricing", "order_support", "shipping", "refund", "unknown"]),
  confidence: z.number(),
  reply: z.string(),
  needs_human_approval: z.boolean()
});

/**
 * The system prompt as two blocks: fixed instructions, then the business facts. The cache
 * breakpoint on the last block caches both, so repeated drafts only pay full price for the
 * conversation. (Prompts under the model's minimum cacheable length simply aren't cached.)
 */
export function anthropicSystemBlocks(businessContext: string | undefined) {
  return [
    { type: "text" as const, text: DRAFT_SYSTEM_PROMPT },
    {
      type: "text" as const,
      text: businessContextBlock(businessContext),
      cache_control: { type: "ephemeral" as const }
    }
  ];
}

export class AnthropicLlmService implements LlmService {
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    private readonly model: string,
    private readonly logger: FastifyBaseLogger,
    private readonly record: LlmCallRecorder = noopRecorder
  ) {
    // Bounded so one slow call can't hold up the webhook queue; on failure the fallback draft is used.
    this.client = new Anthropic({ apiKey, timeout: 30_000, maxRetries: 1 });
  }

  async generateDraft(input: DraftInput): Promise<LlmDraft> {
    const startedAt = Date.now();
    const base = { provider: "anthropic", model: this.model };

    let response;
    try {
      response = await this.client.beta.messages.parse({
        model: this.model,
        max_tokens: 4096,
        system: anthropicSystemBlocks(input.businessContext),
        messages: [{ role: "user", content: draftUserPrompt(input) }],
        // Short classification + reply: low effort keeps latency and cost down.
        output_config: {
          effort: "low",
          format: zodOutputFormat(draftOutputSchema)
        },
        // If the model declines, the API retries on a fallback model in the same call.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default"
      });
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      this.record({
        ...base,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        latencyMs,
        ok: false,
        error: toErrorMessage(error)
      });
      this.logger.error({ error, latencyMs }, "LLM draft generation failed");
      return { ...FALLBACK_DRAFT };
    }

    const latencyMs = Date.now() - startedAt;
    const usage = response.usage;
    const call = {
      ...base,
      model: response.model || this.model,
      inputTokens: usage?.input_tokens ?? null,
      outputTokens: usage?.output_tokens ?? null,
      cacheReadTokens: usage?.cache_read_input_tokens ?? null,
      cacheWriteTokens: usage?.cache_creation_input_tokens ?? null,
      latencyMs
    };

    if (response.stop_reason === "refusal") {
      this.record({ ...call, ok: false, error: "refusal" });
      this.logger.warn(
        { latencyMs, category: response.stop_details?.category },
        "LLM declined to draft a reply"
      );
      return { ...FALLBACK_DRAFT };
    }

    try {
      const parsed = llmDraftSchema.parse(response.parsed_output);
      this.record({ ...call, ok: true, error: null });
      this.logger.info(
        { latencyMs, intent: parsed.intent, model: response.model },
        "LLM draft generated"
      );
      return parsed;
    } catch (error) {
      this.record({ ...call, ok: false, error: toErrorMessage(error) });
      this.logger.error({ error, latencyMs }, "LLM returned an unusable draft");
      return { ...FALLBACK_DRAFT };
    }
  }
}

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import { DraftInput, LlmDraft, llmDraftSchema } from "../types/llm";
import type { LlmService } from "./llm";
import { DRAFT_SYSTEM_PROMPT, draftUserPrompt, FALLBACK_DRAFT } from "./llmShared";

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

export class AnthropicLlmService implements LlmService {
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly logger: FastifyBaseLogger;

  constructor(apiKey: string, model: string, logger: FastifyBaseLogger) {
    // Bounded so one slow call can't hold up the webhook queue; on failure the fallback draft is used.
    this.client = new Anthropic({ apiKey, timeout: 30_000, maxRetries: 1 });
    this.model = model;
    this.logger = logger;
  }

  async generateDraft(input: DraftInput): Promise<LlmDraft> {
    const startedAt = Date.now();

    try {
      const response = await this.client.beta.messages.parse({
        model: this.model,
        max_tokens: 4096,
        system: DRAFT_SYSTEM_PROMPT,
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

      if (response.stop_reason === "refusal") {
        this.logger.warn(
          { latencyMs: Date.now() - startedAt, category: response.stop_details?.category },
          "LLM declined to draft a reply"
        );
        return { ...FALLBACK_DRAFT };
      }

      const parsed = llmDraftSchema.parse(response.parsed_output);

      this.logger.info(
        { latencyMs: Date.now() - startedAt, intent: parsed.intent, model: response.model },
        "LLM draft generated"
      );

      return parsed;
    } catch (error) {
      this.logger.error(
        { error, latencyMs: Date.now() - startedAt },
        "LLM draft generation failed"
      );
      return { ...FALLBACK_DRAFT };
    }
  }
}

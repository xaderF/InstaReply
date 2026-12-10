import OpenAI from "openai";
import { FastifyBaseLogger } from "fastify";
import { Env } from "../config/env";
import { DraftInput, LlmDraft, llmDraftSchema } from "../types/llm";
import { AnthropicLlmService } from "./llmAnthropic";
import { DRAFT_SYSTEM_PROMPT, draftUserPrompt, FALLBACK_DRAFT } from "./llmShared";

export interface LlmService {
  generateDraft(input: DraftInput): Promise<LlmDraft>;
}

export class OpenAiLlmService implements LlmService {
  private readonly client: OpenAI;
  private readonly model: string;
  private readonly logger: FastifyBaseLogger;

  constructor(apiKey: string, model: string, logger: FastifyBaseLogger) {
    // Bounded so one slow call can't hold up the webhook queue; on failure the fallback draft is used.
    this.client = new OpenAI({ apiKey, timeout: 20_000, maxRetries: 1 });
    this.model = model;
    this.logger = logger;
  }

  async generateDraft(input: DraftInput): Promise<LlmDraft> {
    const startedAt = Date.now();

    try {
      const completion = await this.client.chat.completions.create({
        model: this.model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: DRAFT_SYSTEM_PROMPT },
          { role: "user", content: draftUserPrompt(input) }
        ]
      });

      const raw = completion.choices[0]?.message?.content ?? "{}";
      const parsed = llmDraftSchema.parse(JSON.parse(raw));

      this.logger.info(
        { latencyMs: Date.now() - startedAt, intent: parsed.intent },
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

export function createLlmService(env: Env, logger: FastifyBaseLogger): LlmService {
  switch (env.llmProvider) {
    case "openai":
      return new OpenAiLlmService(env.openaiApiKey, env.openaiModel, logger);
    case "anthropic":
      return new AnthropicLlmService(env.anthropicApiKey, env.anthropicModel, logger);
    default:
      throw new Error(`Unsupported LLM provider: ${String(env.llmProvider)}`);
  }
}

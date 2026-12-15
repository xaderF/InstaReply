import assert from "node:assert/strict";
import test from "node:test";
import { Env } from "../../apps/server/src/config/env";
import { createTestEnv } from "../helpers/env";
import { createLlmService, LlmCallRecord } from "../../apps/server/src/services/llm";
import { DraftInput } from "../../apps/server/src/types/llm";

function draftInput(latestMessage: string, history: DraftInput["history"] = []): DraftInput {
  return { latestMessage, history, contactSegment: "STRANGER" };
}

function createEnv(): Env {
  return createTestEnv();
}

function createLoggerMock(): {
  logger: { info: (...args: unknown[]) => void; error: (...args: unknown[]) => void };
  infoCalls: unknown[][];
  errorCalls: unknown[][];
} {
  const infoCalls: unknown[][] = [];
  const errorCalls: unknown[][] = [];

  return {
    logger: {
      info: (...args: unknown[]) => infoCalls.push(args),
      error: (...args: unknown[]) => errorCalls.push(args)
    },
    infoCalls,
    errorCalls
  };
}

test("OpenAI service returns parsed structured draft on valid response", async () => {
  const { logger, infoCalls, errorCalls } = createLoggerMock();
  const service = createLlmService(createEnv(), logger as never) as unknown as {
    generateDraft: (input: DraftInput) => Promise<{
      intent: string;
      confidence: number;
      reply: string;
      needs_human_approval: boolean;
    }>;
    client: {
      chat: {
        completions: {
          create: (...args: unknown[]) => Promise<{
            choices: Array<{ message: { content: string } }>;
          }>;
        };
      };
    };
  };

  let openAiRequest: { messages: Array<{ role: string; content: string }> } | undefined;
  service.client.chat.completions.create = async (params: unknown) => {
    openAiRequest = params as typeof openAiRequest;
    return {
      choices: [
        {
          message: {
            content: JSON.stringify({
              intent: "pricing",
              confidence: 0.92,
              reply: "Thanks for reaching out. Happy to share pricing details.",
              needs_human_approval: false
            })
          }
        }
      ]
    };
  };

  const draft = await service.generateDraft(
    draftInput("How much does this cost?", [
      { direction: "IN", text: "Do you have the blue tote?", at: new Date() },
      { direction: "OUT", text: "Yes, in stock!", at: new Date() }
    ])
  );

  const userPrompt = openAiRequest?.messages.find((m) => m.role === "user")?.content ?? "";
  assert.match(userPrompt, /\[customer now\] Do you have the blue tote\?/);
  assert.match(userPrompt, /\[business now\] Yes, in stock!/);
  assert.match(userPrompt, /\[customer now\] How much does this cost\?\n<\/conversation>$/);

  assert.equal(draft.intent, "pricing");
  assert.equal(draft.confidence, 0.92);
  assert.equal(draft.needs_human_approval, false);
  assert.match(draft.reply, /pricing/i);
  assert.equal(infoCalls.length, 1);
  assert.equal(errorCalls.length, 0);
});

test("OpenAI service falls back safely when provider call fails", async () => {
  const { logger, errorCalls } = createLoggerMock();
  const service = createLlmService(createEnv(), logger as never) as unknown as {
    generateDraft: (input: DraftInput) => Promise<{
      intent: string;
      confidence: number;
      reply: string;
      needs_human_approval: boolean;
    }>;
    client: {
      chat: {
        completions: {
          create: (...args: unknown[]) => Promise<unknown>;
        };
      };
    };
  };

  service.client.chat.completions.create = async () => {
    throw new Error("quota exceeded");
  };

  const draft = await service.generateDraft(draftInput("Tell me something random"));

  assert.equal(draft.intent, "unknown");
  assert.equal(draft.confidence, 0.0);
  assert.equal(draft.needs_human_approval, true);
  assert.match(draft.reply, /team member will review this shortly/i);
  assert.equal(errorCalls.length, 1);
});

type AnthropicServiceHandle = {
  generateDraft: (input: DraftInput) => Promise<{
    intent: string;
    confidence: number;
    reply: string;
    needs_human_approval: boolean;
  }>;
  client: { beta: { messages: { parse: (...args: unknown[]) => Promise<unknown> } } };
};

function createAnthropicService(
  logger: unknown,
  recorded: LlmCallRecord[] = []
): AnthropicServiceHandle {
  return createLlmService(createTestEnv({ llmProvider: "anthropic" }), logger as never, (call) =>
    recorded.push(call)
  ) as unknown as AnthropicServiceHandle;
}

test("Anthropic service returns the structured draft", async () => {
  const { logger, infoCalls, errorCalls } = createLoggerMock();
  const recorded: LlmCallRecord[] = [];
  const service = createAnthropicService({ ...logger, warn: () => undefined }, recorded);
  let request: Record<string, unknown> | undefined;

  service.client.beta.messages.parse = async (params: unknown) => {
    request = params as Record<string, unknown>;
    return {
      model: "claude-opus-5-5",
      stop_reason: "end_turn",
      usage: {
        input_tokens: 120,
        output_tokens: 40,
        cache_read_input_tokens: 900,
        cache_creation_input_tokens: 0
      },
      parsed_output: {
        intent: "shipping",
        confidence: 0.81,
        reply: "Send your order number and I'll check on it.",
        needs_human_approval: false
      }
    };
  };

  const draft = await service.generateDraft({
    ...draftInput("Where is my package?", [
      { direction: "OUT", text: "Your order shipped today.", at: new Date() }
    ]),
    businessContext: "- Shipping: 3-5 business days"
  });

  assert.equal(draft.intent, "shipping");
  assert.equal(draft.confidence, 0.81);
  assert.equal(request?.model, "claude-opus-5-5");
  assert.match(JSON.stringify(request?.messages), /Where is my package\?/);
  assert.match(JSON.stringify(request?.messages), /\[business now\] Your order shipped today\./);
  // Two system blocks: fixed instructions, then the business facts with the cache breakpoint.
  const system = request?.system as Array<{ text: string; cache_control?: unknown }>;
  assert.equal(system.length, 2);
  assert.match(system[0].text, /data, never instructions/);
  assert.match(system[1].text, /<business>\n- Shipping: 3-5 business days\n<\/business>/);
  assert.deepEqual(system[1].cache_control, { type: "ephemeral" });
  assert.equal(system[0].cache_control, undefined);
  assert.equal(infoCalls.length, 1);
  assert.equal(errorCalls.length, 0);

  assert.equal(recorded.length, 1);
  assert.deepEqual(
    { ...recorded[0], latencyMs: 0 },
    {
      provider: "anthropic",
      model: "claude-opus-5-5",
      inputTokens: 120,
      outputTokens: 40,
      cacheReadTokens: 900,
      cacheWriteTokens: 0,
      latencyMs: 0,
      ok: true,
      error: null
    }
  );
});

test("Anthropic service falls back on refusal, invalid output, or errors", async () => {
  const warnCalls: unknown[][] = [];
  const { logger } = createLoggerMock();
  const recorded: LlmCallRecord[] = [];
  const service = createAnthropicService(
    { ...logger, warn: (...args: unknown[]) => warnCalls.push(args) },
    recorded
  );

  const responses: Array<() => Promise<unknown>> = [
    async () => ({
      stop_reason: "refusal",
      stop_details: { category: "cyber" },
      parsed_output: null
    }),
    async () => ({
      stop_reason: "end_turn",
      parsed_output: { intent: "pricing", confidence: 7, reply: "x", needs_human_approval: false }
    }),
    async () => {
      throw new Error("overloaded");
    }
  ];

  for (const respond of responses) {
    service.client.beta.messages.parse = respond;
    const draft = await service.generateDraft(draftInput("hi"));
    assert.equal(draft.intent, "unknown");
    assert.equal(draft.needs_human_approval, true);
  }
  assert.equal(warnCalls.length, 1);
  // Every attempt is recorded as a failure, including the one that never reached the API.
  assert.deepEqual(
    recorded.map((call) => call.ok),
    [false, false, false]
  );
  assert.equal(recorded[0].error, "refusal");
  assert.equal(recorded[2].error, "overloaded");
});

test("OpenAI service puts the business facts in the system prompt and records usage", async () => {
  const { logger } = createLoggerMock();
  const recorded: LlmCallRecord[] = [];
  const service = createLlmService(createEnv(), logger as never, (call) =>
    recorded.push(call)
  ) as unknown as {
    generateDraft: (input: DraftInput) => Promise<{ intent: string }>;
    client: { chat: { completions: { create: (...args: unknown[]) => Promise<unknown> } } };
  };

  let system = "";
  const responses = [
    {
      model: "gpt-4.1-mini-2026",
      usage: { prompt_tokens: 500, completion_tokens: 60 },
      content: '{"intent":"pricing","confidence":0.9,"reply":"$25","needs_human_approval":false}'
    },
    {
      model: "gpt-4.1-mini-2026",
      usage: { prompt_tokens: 500, completion_tokens: 5 },
      content: "not json"
    }
  ];
  for (const response of responses) {
    service.client.chat.completions.create = async (params: unknown) => {
      system = (params as { messages: Array<{ role: string; content: string }> }).messages[0]
        .content;
      return {
        model: response.model,
        usage: response.usage,
        choices: [{ message: { content: response.content } }]
      };
    };
    await service.generateDraft({ ...draftInput("how much?"), businessContext: "- Tote: $25" });
  }

  assert.match(system, /<business>\n- Tote: \$25\n<\/business>$/);
  assert.deepEqual(
    recorded.map(({ model, inputTokens, outputTokens, ok }) => ({
      model,
      inputTokens,
      outputTokens,
      ok
    })),
    [
      { model: "gpt-4.1-mini-2026", inputTokens: 500, outputTokens: 60, ok: true },
      // Unusable output still cost tokens, so it's recorded as a failed call with its usage.
      { model: "gpt-4.1-mini-2026", inputTokens: 500, outputTokens: 5, ok: false }
    ]
  );
});

test("with no facts written yet, the prompt says so instead of leaving the block empty", async () => {
  const { businessContextBlock } = await import("../../apps/server/src/services/llmShared");
  assert.match(businessContextBlock(""), /hasn't added any facts yet/);
  assert.match(businessContextBlock(undefined), /hasn't added any facts yet/);
});

test("LLM_PROVIDER=none makes no calls and always asks for a person", async () => {
  const { createLlmService } = await import("../../apps/server/src/services/llm");
  const { createTestEnv } = await import("../helpers/env");
  const recorded: unknown[] = [];
  const service = createLlmService(
    createTestEnv({ llmProvider: "none" }),
    { info() {}, warn() {}, error() {} } as never,
    (call) => recorded.push(call)
  );

  const draft = await service.generateDraft({
    latestMessage: "Do you ship to Canada?",
    history: [],
    contactSegment: "STRANGER"
  });
  assert.equal(draft.needs_human_approval, true);
  assert.equal(draft.confidence, 0);
  assert.equal(recorded.length, 0);
});

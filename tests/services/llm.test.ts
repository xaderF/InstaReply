import assert from "node:assert/strict";
import test from "node:test";
import { Env } from "../../apps/server/src/config/env";
import { createTestEnv } from "../helpers/env";
import { createLlmService } from "../../apps/server/src/services/llm";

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
    generateDraft: (text: string) => Promise<{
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

  service.client.chat.completions.create = async () => ({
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
  });

  const draft = await service.generateDraft("How much does this cost?");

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
    generateDraft: (text: string) => Promise<{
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

  const draft = await service.generateDraft("Tell me something random");

  assert.equal(draft.intent, "unknown");
  assert.equal(draft.confidence, 0.0);
  assert.equal(draft.needs_human_approval, true);
  assert.match(draft.reply, /team member will review this shortly/i);
  assert.equal(errorCalls.length, 1);
});

type AnthropicServiceHandle = {
  generateDraft: (text: string) => Promise<{
    intent: string;
    confidence: number;
    reply: string;
    needs_human_approval: boolean;
  }>;
  client: { beta: { messages: { parse: (...args: unknown[]) => Promise<unknown> } } };
};

function createAnthropicService(logger: unknown): AnthropicServiceHandle {
  return createLlmService(
    createTestEnv({ llmProvider: "anthropic" }),
    logger as never
  ) as unknown as AnthropicServiceHandle;
}

test("Anthropic service returns the structured draft", async () => {
  const { logger, infoCalls, errorCalls } = createLoggerMock();
  const service = createAnthropicService({ ...logger, warn: () => undefined });
  let request: Record<string, unknown> | undefined;

  service.client.beta.messages.parse = async (params: unknown) => {
    request = params as Record<string, unknown>;
    return {
      model: "claude-opus-5-5",
      stop_reason: "end_turn",
      parsed_output: {
        intent: "shipping",
        confidence: 0.81,
        reply: "Send your order number and I'll check on it.",
        needs_human_approval: false
      }
    };
  };

  const draft = await service.generateDraft("Where is my package?");

  assert.equal(draft.intent, "shipping");
  assert.equal(draft.confidence, 0.81);
  assert.equal(request?.model, "claude-opus-5-5");
  assert.match(JSON.stringify(request?.messages), /Where is my package\?/);
  assert.equal(infoCalls.length, 1);
  assert.equal(errorCalls.length, 0);
});

test("Anthropic service falls back on refusal, invalid output, or errors", async () => {
  const warnCalls: unknown[][] = [];
  const { logger } = createLoggerMock();
  const service = createAnthropicService({
    ...logger,
    warn: (...args: unknown[]) => warnCalls.push(args)
  });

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
    const draft = await service.generateDraft("hi");
    assert.equal(draft.intent, "unknown");
    assert.equal(draft.needs_human_approval, true);
  }
  assert.equal(warnCalls.length, 1);
});

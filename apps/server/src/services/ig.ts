import { randomUUID } from "node:crypto";
import { FastifyBaseLogger } from "fastify";
import { GRAPH_BASE_URL, META_REQUEST_TIMEOUT_MS } from "./metaGraph";

export interface SendMessageResult {
  messageId: string;
  latencyMs: number;
}

export interface IgProfile {
  username: string | null;
  name: string | null;
  profilePicUrl: string | null;
}

export interface IgService {
  sendMessage(toIgUserId: string, text: string): Promise<SendMessageResult>;
  /** Looks up a customer's public profile. Optional: test doubles and demo mode may skip it. */
  getProfile?(igUserId: string): Promise<IgProfile>;
}

type InstagramServiceOptions = {
  accessToken: string;
  businessAccountId: string;
  logger: FastifyBaseLogger;
  resolveCredentials?: () => Promise<{
    accessToken: string;
    businessAccountId: string;
  }>;
};

export class InstagramGraphService implements IgService {
  private readonly accessToken: string;
  private readonly businessAccountId: string;
  private readonly logger: FastifyBaseLogger;
  private readonly resolveCredentials?: () => Promise<{
    accessToken: string;
    businessAccountId: string;
  }>;

  constructor(options: InstagramServiceOptions) {
    this.accessToken = options.accessToken;
    this.businessAccountId = options.businessAccountId;
    this.logger = options.logger;
    this.resolveCredentials = options.resolveCredentials;
  }

  async sendMessage(toIgUserId: string, text: string): Promise<SendMessageResult> {
    const credentials = await this.getCredentials();
    const startedAt = Date.now();
    const url = `${GRAPH_BASE_URL}/${credentials.businessAccountId}/messages`;

    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${credentials.accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        messaging_product: "instagram",
        recipient: { id: toIgUserId },
        message: { text }
      }),
      signal: AbortSignal.timeout(META_REQUEST_TIMEOUT_MS)
    });

    const latencyMs = Date.now() - startedAt;
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;

    if (!response.ok) {
      const errorMessage = JSON.stringify(body);
      this.logger.error({ latencyMs, errorMessage }, "IG send failed");
      throw new Error(`Meta Graph API error: ${response.status} ${errorMessage}`);
    }

    const messageId =
      typeof body.message_id === "string"
        ? body.message_id
        : `out_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    this.logger.info({ latencyMs, toIgUserId }, "IG message sent");

    return { messageId, latencyMs };
  }

  async getProfile(igUserId: string): Promise<IgProfile> {
    const credentials = await this.getCredentials();
    const url = new URL(`${GRAPH_BASE_URL}/${encodeURIComponent(igUserId)}`);
    url.searchParams.set("fields", "name,username,profile_pic");

    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${credentials.accessToken}` },
      signal: AbortSignal.timeout(META_REQUEST_TIMEOUT_MS)
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      throw new Error(`Meta Graph API error: ${response.status} ${JSON.stringify(body)}`);
    }

    const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);
    return {
      username: text(body.username),
      name: text(body.name),
      profilePicUrl: text(body.profile_pic)
    };
  }

  private async getCredentials(): Promise<{
    accessToken: string;
    businessAccountId: string;
  }> {
    if (this.resolveCredentials) {
      const resolved = await this.resolveCredentials();
      if (resolved.accessToken.trim() && resolved.businessAccountId.trim()) {
        return resolved;
      }
    }

    if (!this.accessToken.trim() || !this.businessAccountId.trim()) {
      throw new Error(
        "Instagram credentials are not configured. Connect an account in /app or set META_ACCESS_TOKEN and META_IG_BUSINESS_ACCOUNT_ID."
      );
    }

    return {
      accessToken: this.accessToken,
      businessAccountId: this.businessAccountId
    };
  }
}

/**
 * Demo mode: pretends to send. Nothing leaves the server; the reply is recorded like a real one.
 * IDs start with "demo_" so the periodic demo reset clears them.
 */
export class DemoIgService implements IgService {
  async sendMessage(): Promise<SendMessageResult> {
    return {
      messageId: `demo_out_${randomUUID()}`,
      latencyMs: 40 + Math.floor(Math.random() * 60)
    };
  }
}

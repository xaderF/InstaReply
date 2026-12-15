export interface MetaWebhookPayload {
  object?: string;
  entry?: MetaEntry[];
}

export interface MetaEntry {
  id?: string;
  time?: number;
  messaging?: MetaMessagingEvent[];
}

export interface MetaMessagingEvent {
  sender?: {
    id?: string;
  };
  recipient?: {
    id?: string;
  };
  timestamp?: number;
  conversation?: {
    id?: string;
  };
  message?: {
    mid?: string;
    text?: string;
    is_echo?: boolean;
  };
}

export interface ParsedWebhookJob {
  messageId: string;
  senderId: string;
  text: string;
  timestamp: number;
  threadId: string;
  /** True for messages the business itself sent (Meta echoes them back to the webhook). */
  isEcho: boolean;
  isFromSelfOrSystem: boolean;
  rawPayload: MetaWebhookPayload;
  /** The webhook request's ID, so logs from the job can be matched to it. */
  traceId?: string;
}

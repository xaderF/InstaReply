import { EventEmitter } from "node:events";

/**
 * In-process events for the console's live updates (GET /api/events). Payloads are small: IDs
 * and a status. The console refetches whatever it needs.
 *
 * Emit only after the database write has succeeded. This reaches browsers connected to this
 * server process only; running several instances would need Redis pub/sub or Postgres
 * LISTEN/NOTIFY behind the same interface.
 */
export type AppEvents = {
  "message.received": { messageId: string; threadId: string; direction: "IN" | "OUT" };
  "draft.created": { draftId: string; threadId: string; status: string };
  "draft.updated": { draftId: string; status: string };
  "connection.updated": { status: string };
};

export type AppEventType = keyof AppEvents;
export type AnyAppEvent = { [K in AppEventType]: { type: K; payload: AppEvents[K] } }[AppEventType];

export class EventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    // One listener per open console tab; the default warning at 10 would be noise.
    this.emitter.setMaxListeners(0);
  }

  emit<K extends AppEventType>(type: K, payload: AppEvents[K]): void {
    this.emitter.emit("event", { type, payload } as AnyAppEvent);
  }

  /** Every event, in order. Returns an unsubscribe function. */
  subscribe(listener: (event: AnyAppEvent) => void): () => void {
    this.emitter.on("event", listener);
    return () => this.emitter.off("event", listener);
  }

  listenerCount(): number {
    return this.emitter.listenerCount("event");
  }
}

/** The process-wide bus. */
export const events = new EventBus();

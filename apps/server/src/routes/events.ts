import { ServerResponse } from "node:http";
import { FastifyInstance } from "fastify";
import { EventBus, events as defaultBus } from "../services/events";

type EventRouteOptions = {
  bus?: EventBus;
  /** A comment line this often keeps proxies from closing an idle connection. */
  pingMs?: number;
};

/**
 * GET /api/events: Server-Sent Events for the console's live updates. Behind the session check
 * like every /api route; EventSource sends the cookie automatically.
 */
export function registerEventRoutes(app: FastifyInstance, options: EventRouteOptions = {}): void {
  const bus = options.bus ?? defaultBus;
  const pingMs = options.pingMs ?? 25_000;
  const open = new Set<ServerResponse>();

  app.get(
    "/api/events",
    {
      schema: {
        tags: ["live"],
        summary: "Live updates as Server-Sent Events",
        description:
          "Events: message.received, draft.created, draft.updated, connection.updated. Each " +
          "carries IDs and a status; refetch what you need. After a reconnect, refetch " +
          "everything: missed events are not replayed."
      }
    },
    (request, reply) => {
      // We write the stream ourselves, so Fastify's reply (and its onSend hooks) is bypassed.
      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-content-type-options": "nosniff",
        // Stops nginx-style proxies from buffering the stream.
        "x-accel-buffering": "no"
      });
      open.add(res);
      res.write("retry: 3000\n\nevent: ready\ndata: {}\n\n");

      const unsubscribe = bus.subscribe(({ type, payload }) => {
        res.write(`event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`);
      });
      const ping = setInterval(() => res.write(": ping\n\n"), pingMs);

      request.raw.on("close", () => {
        clearInterval(ping);
        unsubscribe();
        open.delete(res);
      });
    }
  );

  // Open streams would otherwise keep app.close() (and a graceful shutdown) waiting forever.
  app.addHook("preClose", async () => {
    for (const res of open) res.end();
  });
}

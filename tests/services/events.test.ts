import assert from "node:assert/strict";
import test from "node:test";
import { AnyAppEvent, EventBus } from "../../apps/server/src/services/events";

test("subscribers receive events in order until they unsubscribe", () => {
  const bus = new EventBus();
  const seen: AnyAppEvent[] = [];
  const unsubscribe = bus.subscribe((event) => seen.push(event));

  bus.emit("draft.created", { draftId: "d1", threadId: "t1", status: "PENDING" });
  bus.emit("draft.updated", { draftId: "d1", status: "SENT" });
  assert.equal(bus.listenerCount(), 1);

  unsubscribe();
  bus.emit("connection.updated", { status: "CONNECTED" });

  assert.deepEqual(seen, [
    { type: "draft.created", payload: { draftId: "d1", threadId: "t1", status: "PENDING" } },
    { type: "draft.updated", payload: { draftId: "d1", status: "SENT" } }
  ]);
  assert.equal(bus.listenerCount(), 0);
});

test("many open tabs don't trigger the max-listeners warning", () => {
  const bus = new EventBus();
  const warnings: Error[] = [];
  const onWarning = (warning: Error) => warnings.push(warning);
  process.on("warning", onWarning);
  const unsubscribers = Array.from({ length: 50 }, () => bus.subscribe(() => {}));
  unsubscribers.forEach((unsubscribe) => unsubscribe());
  process.off("warning", onWarning);
  assert.equal(warnings.length, 0);
});

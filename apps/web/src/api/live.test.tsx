import { act, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveUpdatesProvider, useLiveStatus, usePollInterval } from "./live";

/** A stand-in for the browser's EventSource that tests drive by hand. */
class FakeEventSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static last: FakeEventSource | null = null;
  readyState = FakeEventSource.CONNECTING;
  onerror: (() => void) | null = null;
  closed = false;
  private listeners = new Map<string, Array<() => void>>();

  constructor(readonly url: string) {
    FakeEventSource.last = this;
  }
  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  emit(type: string) {
    act(() => this.listeners.get(type)?.forEach((listener) => listener()));
  }
  fail(readyState: number) {
    this.readyState = readyState;
    act(() => this.onerror?.());
  }
  close() {
    this.closed = true;
  }
}

function Probe() {
  return (
    <p>
      {useLiveStatus()} / {String(usePollInterval(15_000))}
    </p>
  );
}

function setup() {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
  const view = render(
    <QueryClientProvider client={client}>
      <LiveUpdatesProvider>
        <Probe />
      </LiveUpdatesProvider>
    </QueryClientProvider>
  );
  return { invalidate, view, source: FakeEventSource.last! };
}

describe("live updates", () => {
  beforeEach(() => vi.stubGlobal("EventSource", FakeEventSource));
  afterEach(() => {
    FakeEventSource.last = null;
  });

  it("polls until the stream is ready, then stops polling", () => {
    const { source } = setup();
    expect(source.url).toBe("/api/events");
    expect(screen.getByText("connecting / 15000")).toBeInTheDocument();

    source.emit("ready");
    expect(screen.getByText("live / false")).toBeInTheDocument();
  });

  it("refetches what each event affects", () => {
    const { source, invalidate } = setup();
    source.emit("ready");
    expect(invalidate).not.toHaveBeenCalled();

    source.emit("draft.created");
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toEqual([["drafts"], ["draft-counts"], ["analytics"], ["conversations"]]);

    invalidate.mockClear();
    source.emit("connection.updated");
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      ["console-state"]
    ]);
  });

  it("after a reconnect, refetches everything (missed events aren't replayed)", () => {
    const { source, invalidate } = setup();
    source.emit("ready");
    source.fail(FakeEventSource.CONNECTING);
    expect(screen.getByText("reconnecting / 15000")).toBeInTheDocument();

    source.emit("ready");
    expect(invalidate).toHaveBeenCalledWith();
    expect(screen.getByText("live / false")).toBeInTheDocument();
  });

  it("falls back to polling when the browser gives up, and closes on unmount", () => {
    const { source, view } = setup();
    source.fail(FakeEventSource.CLOSED);
    expect(screen.getByText("offline / 15000")).toBeInTheDocument();
    view.unmount();
    expect(source.closed).toBe(true);
  });
});

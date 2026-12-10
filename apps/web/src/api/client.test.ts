import { describe, expect, it, vi } from "vitest";
import { mockApi } from "../test/render";
import { api, ApiError, browser, post } from "./client";

describe("api client", () => {
  it("returns JSON and sends bodies as JSON", async () => {
    const calls = mockApi(() => ({ body: { ok: true } }));
    await expect(post("/api/thing", { a: 1 })).resolves.toEqual({ ok: true });
    expect(calls).toEqual([{ method: "POST", url: "/api/thing", body: { a: 1 } }]);
  });

  it("turns the error shape into an ApiError", async () => {
    mockApi(() => ({
      status: 422,
      body: { error: { code: "window_closed", message: "The reply window has closed." } }
    }));
    const error = await api("/api/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 422,
      code: "window_closed",
      message: "The reply window has closed."
    });
  });

  it("still throws a useful error when the body isn't JSON", async () => {
    globalThis.fetch = (async () =>
      new Response("<html>oops</html>", { status: 502 })) as typeof fetch;
    await expect(api("/api/x")).rejects.toMatchObject({ status: 502, code: "http_error" });
  });

  it("sends you to sign in on 401, then back to this page", async () => {
    window.history.pushState({}, "", "/app/inbox?view=failed");
    const assign = vi.spyOn(browser, "assign").mockImplementation(() => {});
    mockApi(() => ({ status: 401, body: { error: { code: "unauthorized", message: "no" } } }));

    await expect(api("/api/drafts")).rejects.toMatchObject({ status: 401 });
    expect(assign).toHaveBeenCalledWith("/login?next=%2Fapp%2Finbox%3Fview%3Dfailed");
  });
});

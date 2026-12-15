import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { JobsSummary } from "../../api/types";
import { mockApi, renderWithApp } from "../../test/render";
import { SettingsPage } from "./SettingsPage";

const failed: JobsSummary = {
  driver: "postgres",
  counts: { queued: 2, running: 1, retrying: 1, dead: 1 },
  dead: [
    {
      id: "job_1",
      name: "webhook.message",
      label: "Message from @maya: “Do you ship to Canada?”",
      attempts: 5,
      maxAttempts: 5,
      lastError: "connect ECONNREFUSED",
      createdAt: new Date().toISOString(),
      finishedAt: new Date().toISOString()
    }
  ]
};

describe("Background jobs", () => {
  it("shows counts and failed jobs, and retries one", async () => {
    const user = userEvent.setup();
    let summary = failed;
    const calls = mockApi(({ url, method }) => {
      if (method === "POST" && url === "/api/jobs/job_1/retry") {
        summary = { ...failed, counts: { ...failed.counts, dead: 0, queued: 3 }, dead: [] };
        return { body: { ok: true } };
      }
      if (url === "/api/jobs") return { body: summary };
      return { status: 404 };
    });
    renderWithApp(<SettingsPage />);

    const list = await screen.findByRole("list", { name: "Failed jobs" });
    expect(within(list).getByText(/Message from @maya/)).toBeInTheDocument();
    expect(within(list).getByText("connect ECONNREFUSED")).toBeInTheDocument();
    expect(screen.getByText("1 failed")).toBeInTheDocument();
    expect(screen.getByText("Retrying").nextSibling).toHaveTextContent("1");

    await user.click(within(list).getByRole("button", { name: "Retry" }));
    expect(calls).toContainEqual(
      expect.objectContaining({ method: "POST", url: "/api/jobs/job_1/retry" })
    );
    expect(await screen.findByText("Job queued to run again.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("list", { name: "Failed jobs" })).toBeNull());
    expect(screen.getByText("Healthy")).toBeInTheDocument();
  });

  it("explains that an in-memory queue has nothing to list", async () => {
    mockApi(({ url }) =>
      url === "/api/jobs"
        ? {
            body: {
              driver: "memory",
              counts: { queued: 0, running: 0, retrying: 0, dead: 0 },
              dead: []
            }
          }
        : { status: 404 }
    );
    renderWithApp(<SettingsPage />);
    expect(await screen.findByRole("note")).toHaveTextContent(/QUEUE_DRIVER=memory/);
  });
});

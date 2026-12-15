import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { makeConsoleState } from "../../test/consoleState";
import { mockApi, renderWithApp } from "../../test/render";
import { ConnectionPage } from "./ConnectionPage";

const DAY = 24 * 60 * 60 * 1000;

function renderWithToken(expiresInDays: number | null, oauthReady = true) {
  const state = makeConsoleState();
  state.connection.tokenExpiresAt =
    expiresInDays === null ? null : new Date(Date.now() + expiresInDays * DAY).toISOString();
  state.oauth.ready = oauthReady;
  mockApi(({ url }) => (url === "/api/app/state" ? { body: state } : { status: 404 }));
  renderWithApp(<ConnectionPage />);
}

describe("Connection page: access token", () => {
  it("shows when the token is valid until, and that it renews", async () => {
    renderWithToken(40);
    expect(await screen.findByText(/valid until .* \(renews automatically\)/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("warns when the token runs out within a week", async () => {
    renderWithToken(3, false);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Instagram access expires .* Reconnect the account before then/
    );
  });

  it("says nothing about expiry when it isn't known", async () => {
    renderWithToken(null);
    expect(await screen.findByText("Stored, encrypted")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

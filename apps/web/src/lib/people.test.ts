import { describe, expect, it } from "vitest";
import { displayName } from "./people";

describe("displayName", () => {
  it("prefers the username, with an @", () => {
    expect(displayName("17841400", "maya.designs")).toBe("@maya.designs");
  });

  it("falls back to the account ID when the username is unknown", () => {
    expect(displayName("17841400", null)).toBe("17841400");
    expect(displayName("17841400")).toBe("17841400");
  });
});

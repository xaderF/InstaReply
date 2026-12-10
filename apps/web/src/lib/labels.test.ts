import { describe, expect, it } from "vitest";
import { makeDraft } from "../test/fixtures";
import { holdReasonText, intentLabel } from "./labels";

describe("holdReasonText", () => {
  it("explains each hold reason in plain English", () => {
    const vip = makeDraft().customer;
    expect(
      holdReasonText({ holdReason: "POLICY_NEEDS_APPROVAL", confidence: 0.9, customer: vip })
    ).toBe("VIP contacts need your approval");
    expect(
      holdReasonText({ holdReason: "POLICY_NO_AUTOSEND", confidence: 0.9, customer: vip })
    ).toBe("Auto-send is off for VIP contacts");
    expect(holdReasonText({ holdReason: "LOW_CONFIDENCE", confidence: 0.42, customer: vip })).toBe(
      "Low confidence (42%)"
    );
    expect(holdReasonText({ holdReason: "MODEL_FLAGGED", confidence: 0.9, customer: vip })).toMatch(
      /person/
    );
    expect(holdReasonText({ holdReason: null, confidence: 0.9, customer: vip })).toBeNull();
  });
});

it("intentLabel falls back to the raw intent", () => {
  expect(intentLabel("refund")).toBe("Refund");
  expect(intentLabel("something_new")).toBe("something_new");
});

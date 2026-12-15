import { describe, expect, it } from "vitest";
import { makeDraft } from "../test/fixtures";
import { holdReasonFix, holdReasonText, intentLabel } from "./labels";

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

describe("holdReasonFix", () => {
  const customer = {
    igId: "1",
    segment: "VIP" as const,
    username: null,
    profilePicUrl: null
  };

  it("points policy holds at that segment's policy", () => {
    expect(holdReasonFix({ holdReason: "POLICY_NO_AUTOSEND", customer })).toEqual({
      label: "VIP policy",
      to: "/policies#policy-VIP"
    });
  });

  it("points rule holds at the rules and AI doubts at the knowledge base", () => {
    expect(holdReasonFix({ holdReason: "RULE_NEEDS_APPROVAL", customer })?.to).toBe("/rules");
    expect(holdReasonFix({ holdReason: "LOW_CONFIDENCE", customer })?.to).toBe("/knowledge");
    expect(holdReasonFix({ holdReason: "MODEL_FLAGGED", customer })?.to).toBe("/knowledge");
  });

  it("offers nothing when the draft isn't held", () => {
    expect(holdReasonFix({ holdReason: null, customer })).toBeNull();
  });
});

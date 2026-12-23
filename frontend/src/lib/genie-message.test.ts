import { describe, expect, it } from "vitest";
import { normalizeGenieMessage } from "./genie-message";

describe("normalizeGenieMessage", () => {
  it("turns an add-this dish request into an explicit cart request", () => {
    expect(normalizeGenieMessage("add this Mutton Biryani")).toBe("Add Mutton Biryani to my cart");
  });

  it("preserves quantities and explicit cart requests", () => {
    expect(normalizeGenieMessage("add two Prawn Curry to my cart")).toBe("Add two Prawn Curry to my cart");
  });

  it("leaves non-add requests alone", () => {
    expect(normalizeGenieMessage("Find Mutton Biryani near me")).toBe("Find Mutton Biryani near me");
  });
});

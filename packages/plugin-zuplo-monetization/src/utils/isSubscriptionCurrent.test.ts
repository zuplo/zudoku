import { describe, expect, it } from "vitest";
import { isSubscriptionCurrent } from "./isSubscriptionCurrent.js";

const now = new Date("2026-12-18T12:00:00Z");

describe("isSubscriptionCurrent", () => {
  it("accepts an active subscription", () => {
    expect(isSubscriptionCurrent({ status: "active" }, now)).toBe(true);
  });

  it("accepts a canceled subscription until its period ends", () => {
    expect(
      isSubscriptionCurrent(
        { status: "canceled", activeTo: "2027-01-01T00:00:00Z" },
        now,
      ),
    ).toBe(true);
  });

  it("rejects a canceled subscription whose period has ended", () => {
    expect(
      isSubscriptionCurrent(
        { status: "canceled", activeTo: "2026-12-01T00:00:00Z" },
        now,
      ),
    ).toBe(false);
  });

  it("rejects a canceled subscription without an end date", () => {
    expect(isSubscriptionCurrent({ status: "canceled" }, now)).toBe(false);
  });

  it.each(["scheduled", "inactive"])("rejects a %s subscription", (status) => {
    expect(
      isSubscriptionCurrent({ status, activeTo: "2027-01-01T00:00:00Z" }, now),
    ).toBe(false);
  });
});

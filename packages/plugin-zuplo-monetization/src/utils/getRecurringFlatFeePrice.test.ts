import { describe, expect, it } from "vitest";
import { prepaidPlan } from "../test-fixtures/prepaidPlan.js";
import type { RateCard } from "../types/PlanType.js";
import { formatPlanPrice } from "./formatPlanPrice.js";
import { getRecurringFlatFeePrice } from "./getRecurringFlatFeePrice.js";

const fee = (
  amount: string,
  billingCadence: string | null,
  key = "fee",
): RateCard => ({
  type: "flat_fee",
  key,
  name: key,
  billingCadence,
  price: { type: "flat", amount },
});
describe("recurring flat-fee price cadences", () => {
  it("keeps the existing label shape for matching cadences", () => {
    for (const cadence of ["PT1H", "P1D", "P1W", "P1M", "P3M", "P6M", "P1Y"]) {
      expect(getRecurringFlatFeePrice([fee("100", cadence)], cadence)).toEqual({
        amount: 100,
      });
    }
  });
  it("retains the fictional plan's quarterly rate without changing monthly quotas", () => {
    const input = prepaidPlan();
    const original = JSON.stringify(input);
    expect(formatPlanPrice(input)).toEqual({
      type: "priced",
      amount: 720,
      rates: [{ amount: 720, billingCadence: "P3M" }],
    });
    expect(JSON.stringify(input)).toBe(original);
  });
  it("groups only fees in the same cadence and keeps unlike rates separate", () => {
    expect(
      getRecurringFlatFeePrice(
        [
          fee("100", "P1M"),
          fee("20", "P1M", "extra"),
          fee("1000", "P1Y", "annual"),
        ],
        "P1M",
      ),
    ).toEqual({
      amount: 1120,
      rates: [
        { amount: 120, billingCadence: "P1M" },
        { amount: 1000, billingCadence: "P1Y" },
      ],
    });
  });
  it("excludes setup fees, free entitlements, zero prices, and invalid amounts from displayed rates", () => {
    expect(
      getRecurringFlatFeePrice(
        [
          fee("720", "P3M"),
          fee("500", null, "setup"),
          fee("0", "P1M", "free"),
          fee("NaN", "P1Y", "invalid"),
        ],
        "P1M",
      ),
    ).toEqual({
      amount: 720,
      rates: [{ amount: 720, billingCadence: "P3M" }],
    });
  });
  it("does not project a monthly fee into a quarterly total", () => {
    expect(getRecurringFlatFeePrice([fee("4.25", "P1M")], "P3M")).toEqual({
      amount: 4.25,
      rates: [{ amount: 4.25, billingCadence: "P1M" }],
    });
  });
  it("groups fees deterministically regardless of their order", () => {
    const cards = [fee("10", "P1Y"), fee("5", "P1M", "extra")];
    expect(getRecurringFlatFeePrice(cards, "P1M")).toEqual(
      getRecurringFlatFeePrice(cards.toReversed(), "P1M"),
    );
  });
});

describe("legacy rate-card cadence fallback", () => {
  it("uses the plan cadence only when an older payload omits the rate-card cadence", () => {
    const legacy: RateCard = JSON.parse(
      '{"type":"flat_fee","key":"legacy_fee","name":"Legacy Fee","price":{"type":"flat","amount":"20"}}',
    );
    const original = JSON.stringify(legacy);
    expect(getRecurringFlatFeePrice([legacy], "P3M")).toEqual({ amount: 20 });
    expect(JSON.stringify(legacy)).toBe(original);
  });
  it("does not replace an explicit quarterly period while resolving a legacy fee", () => {
    const legacy: RateCard = JSON.parse(
      '{"type":"flat_fee","key":"legacy_fee","name":"Legacy Fee","price":{"type":"flat","amount":"20"}}',
    );
    expect(
      getRecurringFlatFeePrice([legacy, fee("720", "P3M")], "P1M"),
    ).toEqual({
      amount: 740,
      rates: [
        { amount: 20, billingCadence: "P1M" },
        { amount: 720, billingCadence: "P3M" },
      ],
    });
  });
});

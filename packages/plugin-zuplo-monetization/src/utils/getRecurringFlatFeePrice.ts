import type { RateCard } from "../types/PlanType.js";
import { sumFlatFeeAmounts } from "./getPlanPrice.js";

export type RecurringPriceRate = {
  amount: number;
  billingCadence?: string;
};

/** Keep fees in their own service periods; never add unlike rates into a displayed total. */
export const getRecurringFlatFeePrice = (
  rateCards: RateCard[],
  planBillingCadence?: string,
): { amount: number; rates?: RecurringPriceRate[] } => {
  const amount = sumFlatFeeAmounts(rateCards);
  const grouped = new Map<string | undefined, number>();
  for (const rc of rateCards) {
    if (rc.type !== "flat_fee" || !rc.price || rc.billingCadence === null)
      continue;
    const fee = Number(rc.price.amount);
    if (!Number.isFinite(fee) || fee === 0) continue;
    // Older payloads may omit the rate-card cadence; retain the existing plan fallback.
    const cadence = rc.billingCadence ?? planBillingCadence;
    grouped.set(cadence, (grouped.get(cadence) ?? 0) + fee);
  }
  const rates = Array.from(grouped, ([billingCadence, amount]) => ({
    amount,
    billingCadence,
  }))
    .filter((rate) => rate.amount !== 0)
    .sort((a, b) =>
      (a.billingCadence ?? "").localeCompare(b.billingCadence ?? ""),
    );
  const needsOwnCadences =
    rates.length > 1 ||
    (planBillingCadence !== undefined &&
      rates.some((rate) => rate.billingCadence !== planBillingCadence));
  // Preserve the existing label shape and markup for standard, uniform-cadence plans.
  return needsOwnCadences ? { amount, rates } : { amount };
};

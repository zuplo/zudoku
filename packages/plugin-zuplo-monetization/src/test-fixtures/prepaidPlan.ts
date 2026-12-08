import type { Plan, RateCard } from "../types/PlanType.js";

// Entirely fictional logistics plan; only the mixed-cadence relationship models the regression.
export const prepaidPlan = (): Plan => ({
  id: "prepaid_plan",
  key: "orbital_dispatch",
  name: "Orbital Dispatch",
  version: 1,
  status: "draft",
  currency: "USD",
  billingCadence: "P1M",
  metadata: { zuplo_private_plan: "true" },
  phases: [
    {
      key: "prepaid",
      name: "Quarterly access",
      duration: null,
      rateCards: [
        ...(
          [
            ["parcels", "Parcels", 7500],
            ["tracking_events", "Tracking Events", 25000],
          ] as const
        ).map(([key, name, quota]): RateCard => ({
          key,
          name,
          featureKey: key,
          type: "flat_fee",
          billingCadence: null,
          price: null,
          entitlementTemplate: {
            type: "metered",
            isSoftLimit: false,
            issueAfterReset: quota,
            issueAfterResetPriority: 1,
            preserveOverageAtReset: false,
            usagePeriod: "P1M",
          },
        })),
        ...["priority_dispatch", "live_tracking"].map((key): RateCard => ({
          key,
          name: key,
          featureKey: key,
          type: "flat_fee",
          billingCadence: null,
          price: null,
          entitlementTemplate: { type: "boolean" },
        })),
        {
          key: "subscription_fee",
          name: "Dispatch access",
          type: "flat_fee",
          billingCadence: "P3M",
          price: { type: "flat", amount: "720", paymentTerm: "in_advance" },
        },
      ],
    },
  ],
});

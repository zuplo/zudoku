import type { Plan, RateCard } from "../types/PlanType.js";

export const prepaidPlan = (): Plan => ({
  id: "prepaid_plan",
  key: "prepaid_200k",
  name: "Six-month prepaid plan",
  version: 2,
  status: "draft",
  currency: "USD",
  billingCadence: "P1M",
  metadata: { zuplo_private_plan: "true" },
  phases: [
    {
      key: "prepaid",
      name: "6 month pre-payment",
      duration: null,
      rateCards: [
        ...(
          [
            ["jobs", "Jobs", 200000],
            ["api_requests", "API Requests", 100000],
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
        ...["expired_jobs_api", "modified_jobs_api"].map((key): RateCard => ({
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
          name: "Subscription Fee",
          type: "flat_fee",
          billingCadence: "P6M",
          price: { type: "flat", amount: "1800", paymentTerm: "in_advance" },
        },
      ],
    },
  ],
});

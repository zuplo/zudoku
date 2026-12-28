import type { Subscription } from "../types/SubscriptionType.js";

/**
 * Whether a subscription still grants access right now. A canceled
 * subscription (plan switch or cancellation) keeps working until `activeTo`,
 * the end of its billing period, so its API keys stay valid at the gateway.
 */
export const isSubscriptionCurrent = (
  subscription: Pick<Subscription, "status" | "activeTo">,
  now: Date = new Date(),
) => {
  if (subscription.status === "active") return true;
  if (subscription.status !== "canceled") return false;
  if (!subscription.activeTo) return false;
  return new Date(subscription.activeTo) > now;
};

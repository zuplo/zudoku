import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { prepaidPlan } from "../test-fixtures/prepaidPlan.js";
import { formatPlanPrice } from "../utils/formatPlanPrice.js";
import { getPlanPriceSchedule } from "../utils/getPlanPriceSchedule.js";
import { PlanEntitlements, PlanPhaseHeader } from "./PlanEntitlements.js";
import { PlanPriceSchedule } from "./PlanPriceSchedule.js";
import { PlanPriceTag } from "./PlanPriceTag.js";
import { PricingCard } from "./PricingCard.js";

const trialAndPrepaid = () => {
  const input = prepaidPlan();
  input.phases.unshift({
    key: "trial",
    name: "Trial",
    duration: "P1M",
    rateCards: [],
  });
  return input;
};

describe("rate-card cadence display across shared price surfaces", () => {
  it("renders $1,800/6 months with monthly hard-limit quotas on the pricing card", () => {
    const plan = prepaidPlan();
    const original = JSON.stringify(plan);
    const { container } = render(<PricingCard plan={plan} />);
    expect(screen.getByText("$1,800")).toBeInTheDocument();
    expect(screen.getByText("/6 months")).toBeInTheDocument();
    expect(screen.getByText(/200,000/)).toBeInTheDocument();
    expect(screen.getByText(/100,000/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\$1,800\s*\/month/);
    expect(JSON.stringify(plan)).toBe(original);
  });
  it("uses the fee cadence in subscription price tags instead of the supplied plan cadence", () => {
    const input = prepaidPlan();
    render(
      <PlanPriceTag
        label={formatPlanPrice(input)}
        billingCadence="P1M"
        currency="USD"
      />,
    );
    expect(screen.getByText("$1,800")).toBeInTheDocument();
    expect(screen.getByText("/6 months")).toBeInTheDocument();
    expect(screen.queryByText("/month")).not.toBeInTheDocument();
  });
  it("retains the actual cadence when checkout omits a fallback cadence", () => {
    render(
      <PlanPriceTag
        label={formatPlanPrice(prepaidPlan())}
        currency="USD"
        size="lg"
      />,
    );
    expect(screen.getByText("/6 months")).toBeInTheDocument();
  });
  it("renders monthly fees on six-month plans as monthly without multiplying their amounts", () => {
    const input = prepaidPlan();
    input.billingCadence = "P6M";
    const fee = input.phases[0].rateCards.at(-1);
    if (fee?.type !== "flat_fee") throw new Error("Expected fixture fee");
    fee.billingCadence = "P1M";
    fee.price = { type: "flat", amount: "2.99" };
    render(<PricingCard plan={input} />);
    expect(screen.getByText("$2.99")).toBeInTheDocument();
    expect(screen.getByText("/month")).toBeInTheDocument();
    expect(screen.queryByText("$17.94")).not.toBeInTheDocument();
  });
  it("shows fees with multiple cadences separately", () => {
    const input = prepaidPlan();
    input.phases[0].rateCards.push({
      type: "flat_fee",
      key: "monthly_extra",
      name: "Monthly extra",
      billingCadence: "P1M",
      price: { type: "flat", amount: "10" },
    });
    render(<PricingCard plan={input} />);
    expect(screen.getByText("$1,800")).toBeInTheDocument();
    expect(screen.getByText("$10")).toBeInTheDocument();
    expect(screen.getByText("/6 months")).toBeInTheDocument();
    expect(screen.getByText("/month")).toBeInTheDocument();
    expect(screen.queryByText("$1,810")).not.toBeInTheDocument();
  });
  it("shows the correct fee period in a trial-to-paid schedule", () => {
    const input = trialAndPrepaid();
    const schedule = getPlanPriceSchedule(input);
    if (!schedule) throw new Error("Expected trial schedule");
    const { container } = render(
      <PlanPriceSchedule
        schedule={schedule}
        billingCadence="P1M"
        currency="USD"
      />,
    );
    expect(screen.getByText("First month")).toBeInTheDocument();
    expect(screen.getByText("Free")).toBeInTheDocument();
    expect(screen.getByText("/6 months")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\$1,800\s*\/month/);
  });
  it("does not mislabel the price in per-phase entitlement headers", () => {
    const input = trialAndPrepaid();
    const { container } = render(
      <PlanEntitlements
        phases={input.phases}
        billingCadence="P1M"
        currency="USD"
      />,
    );
    expect(container.textContent).toContain("$1,800/6 months");
    expect(container.textContent).not.toContain("$1,800/month");
  });
  it("renders unlike rates separately inside an individual phase header", () => {
    const input = prepaidPlan();
    input.phases[0].rateCards.push({
      type: "flat_fee",
      key: "monthly",
      name: "Monthly",
      billingCadence: "P1M",
      price: { type: "flat", amount: "10" },
    });
    const { container } = render(
      <PlanPhaseHeader
        phase={input.phases[0]}
        billingCadence="P1M"
        currency="USD"
      />,
    );
    expect(container.textContent).toContain("$10/month + $1,800/6 months");
    expect(container.textContent).not.toContain("$1,810");
  });
  it("does not collapse phases that have equal amounts but different cadences", () => {
    const input = prepaidPlan();
    input.phases.unshift({
      key: "intro",
      name: "Intro",
      duration: "P1M",
      rateCards: [
        {
          type: "flat_fee",
          key: "monthly",
          name: "Monthly",
          billingCadence: "P1M",
          price: { type: "flat", amount: "1800" },
        },
      ],
    });
    expect(getPlanPriceSchedule(input)).toHaveLength(2);
  });
});

describe("mixed-cadence display compatibility", () => {
  it.each(["tag", "schedule"] as const)(
    "shows unlike fees separately in the %s",
    (surface) => {
      const input = prepaidPlan();
      input.phases[0].rateCards.push({
        type: "flat_fee",
        key: "monthly",
        name: "Monthly",
        billingCadence: "P1M",
        price: { type: "flat", amount: "10" },
      });
      const label = formatPlanPrice(input);
      const { container } = render(
        surface === "tag" ? (
          <PlanPriceTag label={label} currency="USD" billingCadence="P1M" />
        ) : (
          <PlanPriceSchedule
            schedule={[{ key: "prepaid", label: "Prepaid", price: label }]}
            currency="USD"
            billingCadence="P1M"
          />
        ),
      );
      expect(screen.getByText("$10")).toBeInTheDocument();
      expect(screen.getByText("$1,800")).toBeInTheDocument();
      expect(screen.getByText("/month")).toBeInTheDocument();
      expect(screen.getByText("/6 months")).toBeInTheDocument();
      expect(container.textContent).toContain("+");
      expect(container.textContent).not.toContain("$1,810");
    },
  );

  it.each([
    ["EUR", "€1,800"],
    ["GBP", "£1,800"],
    ["JPY", "¥1,800"],
  ])(
    "preserves %s prices, badges, payment messaging, and the subscribe action",
    (currency, amount) => {
      const input = prepaidPlan();
      input.currency = currency;
      input.paymentRequired = false;
      const original = JSON.stringify(input);
      render(
        <PricingCard
          plan={input}
          isPopular
          action={<button type="button">Subscribe</button>}
        />,
      );
      expect(screen.getByText(amount)).toBeInTheDocument();
      expect(screen.getByText("/6 months")).toBeInTheDocument();
      expect(screen.getByText("Most Popular")).toBeInTheDocument();
      expect(screen.getByText("No CC required")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Subscribe" }),
      ).toBeInTheDocument();
      expect(JSON.stringify(input)).toBe(original);
    },
  );

  it.each([true, "true"])(
    "preserves contact-sales pricing for custom flag %s",
    (isCustom) => {
      const input = prepaidPlan();
      input.metadata = { isCustom };
      render(<PricingCard plan={input} />);
      expect(screen.getByText("Custom")).toBeInTheDocument();
      expect(screen.getByText("Contact Sales")).toBeInTheDocument();
      expect(screen.queryByText("$1,800")).not.toBeInTheDocument();
    },
  );

  it("collapses identical mixed-cadence prices even when rate cards are reordered", () => {
    const input = prepaidPlan();
    input.phases[0].rateCards.push({
      type: "flat_fee",
      key: "monthly",
      name: "Monthly",
      billingCadence: "P1M",
      price: { type: "flat", amount: "10" },
    });
    const current = input.phases[0];
    input.phases = [
      { ...current, key: "intro", name: "Intro", duration: "P1M" },
      {
        ...current,
        key: "ongoing",
        name: "Ongoing",
        rateCards: current.rateCards.toReversed(),
      },
    ];
    expect(getPlanPriceSchedule(input)).toBeUndefined();
  });
});

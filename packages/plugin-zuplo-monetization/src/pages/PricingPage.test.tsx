import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MonetizationContext,
  type MonetizationConfig,
} from "../MonetizationContext.js";
import type { Plan } from "../types/PlanType.js";
import PricingPage from "./PricingPage.js";

vi.mock("../utils/pricingTaxLegend.js", async (importOriginal) => {
  const original = (await importOriginal()) as Record<string, unknown>;
  return {
    ...original,
    collectDefaultTaxBehaviors: (plan: Plan) => {
      const behavior = plan.defaultTaxConfig?.behavior;
      if (typeof behavior !== "string" || behavior.trim().length === 0) {
        return "unspecified";
      }
      const key = behavior.trim().toLowerCase();
      if (key === "exclusive" || key === "tax_exclusive") return "exclusive";
      if (key === "inclusive" || key === "tax_inclusive") return "inclusive";
      return "unspecified";
    },
    taxBehaviorLegendSentence: (behavior: string) => {
      const key = behavior.trim().toLowerCase();
      if (key === "exclusive") {
        return "Prices exclude tax; taxes may be added at checkout if applicable.";
      }
      if (key === "inclusive") return "Prices include tax where applicable.";
      return undefined;
    },
  };
});

vi.mock("zudoku/components", async (importOriginal) => ({
  ...(await importOriginal()),
  Head: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Slot: {
    Target: () => null,
    Source: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  },
}));

vi.mock("zudoku/router", () => ({
  Link: ({
    children,
    to,
    ...props
  }: {
    children: React.ReactNode;
    to: string;
  }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("zudoku/hooks", () => ({
  useAuth: () => ({ isAuthenticated: false }),
  useZudoku: () => ({
    env: { ZUPLO_PUBLIC_DEPLOYMENT_NAME: "test-env" },
    getAuthState: () => ({ isAuthenticated: false }),
  }),
}));

const mockPricingData: {
  items: Plan[];
  multipleSubscriptionsEnabled?: boolean;
} = { items: [] };
const mockSubscriptionData: {
  items: Array<{ status: string; plan: { id: string; key?: string } }>;
} = { items: [] };

vi.mock("zudoku/react-query", () => ({
  useSuspenseQuery: () => ({ data: mockPricingData }),
  useQuery: () => ({ data: mockSubscriptionData }),
  queryOptions: <T,>(opts: T) => opts,
}));

vi.mock("../hooks/useDeploymentName", () => ({
  useDeploymentName: () => "test-deployment",
}));

const makePlan = (id: string, key: string, name: string): Plan => ({
  id,
  key,
  name,
  billingCadence: "P1M",
  phases: [
    {
      key: "default",
      name: "Default",
      rateCards: [
        {
          type: "flat_fee",
          key: "base-fee",
          name: "Base Fee",
          billingCadence: "P1M",
          price: { type: "flat", amount: "49" },
        },
      ],
    },
  ],
  currency: "USD",
});

const renderWithConfig = (config: MonetizationConfig = {}) =>
  render(
    <MonetizationContext value={config}>
      <PricingPage />
    </MonetizationContext>,
  );

describe("PricingPage", () => {
  beforeEach(() => {
    mockPricingData.items = [];
    mockPricingData.multipleSubscriptionsEnabled = undefined;
    mockSubscriptionData.items = [];
  });

  it("Shows a helpful message when no plans are available", () => {
    mockPricingData.items = [];
    mockSubscriptionData.items = [];

    renderWithConfig();

    expect(
      screen.getByText("No plans are currently available."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Make sure your plans are set up and published."),
    ).toBeInTheDocument();
  });

  it("Renders without crashing and omits the tax legend when no plans are published", () => {
    mockPricingData.items = [];
    mockSubscriptionData.items = [];

    expect(() => renderWithConfig()).not.toThrow();
    expect(screen.queryByText("Tax & Pricing")).not.toBeInTheDocument();
  });

  it("Shows 'Manage Subscriptions' if the user has any active subscriptions", () => {
    mockPricingData.items = [
      makePlan("1", "starter", "Starter"),
      makePlan("2", "pro", "Pro"),
      makePlan("3", "business", "Business"),
    ];
    mockSubscriptionData.items = [{ status: "active", plan: { id: "2" } }];

    renderWithConfig();

    const buttons = screen.getAllByText("Manage Subscriptions");
    expect(buttons).toHaveLength(3);
  });

  it("Shows 'Subscribe' if the user has no subscriptions", () => {
    mockPricingData.items = [
      makePlan("1", "starter", "Starter"),
      makePlan("2", "pro", "Pro"),
      makePlan("3", "business", "Business"),
    ];
    mockSubscriptionData.items = [];

    renderWithConfig();

    const buttons = screen.getAllByText("Subscribe");
    expect(buttons).toHaveLength(3);
  });

  it("With multiple subscriptions enabled, only held plans switch to 'Manage Subscriptions'", () => {
    mockPricingData.items = [
      makePlan("1", "starter", "Starter"),
      makePlan("2", "pro", "Pro"),
      makePlan("3", "business", "Business"),
    ];
    mockPricingData.multipleSubscriptionsEnabled = true;
    mockSubscriptionData.items = [
      { status: "active", plan: { id: "2", key: "pro" } },
    ];

    renderWithConfig();

    expect(screen.getAllByText("Manage Subscriptions")).toHaveLength(1);
    expect(screen.getAllByText("Subscribe")).toHaveLength(2);
  });

  it("With multiple subscriptions enabled, falls back to matching held plans by id when key is missing", () => {
    mockPricingData.items = [
      makePlan("1", "starter", "Starter"),
      makePlan("2", "pro", "Pro"),
    ];
    mockPricingData.multipleSubscriptionsEnabled = true;
    // The subscription's plan carries no key: matching must fall back to id.
    mockSubscriptionData.items = [{ status: "active", plan: { id: "2" } }];

    renderWithConfig();

    expect(screen.getAllByText("Manage Subscriptions")).toHaveLength(1);
    expect(screen.getAllByText("Subscribe")).toHaveLength(1);
  });

  it("With multiple subscriptions enabled, matches held plans by key across plan versions", () => {
    mockPricingData.items = [
      makePlan("1", "starter", "Starter"),
      makePlan("2", "pro", "Pro"),
    ];
    mockPricingData.multipleSubscriptionsEnabled = true;
    // The subscription references an older version of the pro plan (different id, same key).
    mockSubscriptionData.items = [
      { status: "active", plan: { id: "2-v1", key: "pro" } },
    ];

    renderWithConfig();

    expect(screen.getAllByText("Manage Subscriptions")).toHaveLength(1);
    expect(screen.getAllByText("Subscribe")).toHaveLength(1);
  });

  it("With multiple subscriptions enabled and no subscriptions, shows 'Subscribe' for every plan", () => {
    mockPricingData.items = [
      makePlan("1", "starter", "Starter"),
      makePlan("2", "pro", "Pro"),
    ];
    mockPricingData.multipleSubscriptionsEnabled = true;
    mockSubscriptionData.items = [];

    renderWithConfig();

    expect(screen.getAllByText("Subscribe")).toHaveLength(2);
    expect(screen.queryByText("Manage Subscriptions")).not.toBeInTheDocument();
  });

  it("With multiple subscriptions enabled, canceled subscriptions still count as held plans", () => {
    mockPricingData.items = [
      makePlan("1", "starter", "Starter"),
      makePlan("2", "pro", "Pro"),
    ];
    mockPricingData.multipleSubscriptionsEnabled = true;
    mockSubscriptionData.items = [
      { status: "canceled", plan: { id: "2", key: "pro" } },
    ];

    renderWithConfig();

    expect(screen.getAllByText("Manage Subscriptions")).toHaveLength(1);
    expect(screen.getAllByText("Subscribe")).toHaveLength(1);
  });

  it("Shows 'no cc required' if no rate card has 'in_advance' fee with 'amount=0'", () => {
    mockPricingData.items = [
      {
        ...makePlan("1", "free", "Free"),
        paymentRequired: false,
        phases: [
          {
            key: "default",
            name: "Default",
            rateCards: [
              {
                type: "flat_fee",
                key: "base-fee",
                name: "Base Fee",
                billingCadence: "P1M",
                price: { type: "flat", amount: "0" },
              },
            ],
          },
        ],
      },
    ];
    mockSubscriptionData.items = [];

    renderWithConfig();

    expect(screen.getByText("No CC required")).toBeInTheDocument();
  });

  it("Does not show 'no cc required' if any rate card has 'in_advance' fee", () => {
    mockPricingData.items = [
      {
        ...makePlan("1", "starter", "Starter"),
        paymentRequired: true,
        phases: [
          {
            key: "default",
            name: "Default",
            rateCards: [
              {
                type: "flat_fee",
                key: "base-fee",
                name: "Base Fee",
                billingCadence: "P1M",
                price: {
                  type: "flat",
                  amount: "49",
                  paymentTerm: "in_advance",
                },
              },
            ],
          },
        ],
      },
    ];
    mockSubscriptionData.items = [];

    renderWithConfig();

    expect(screen.queryByText("No CC required")).not.toBeInTheDocument();
  });

  it("Shows 'Most Popular' badge when plan.metadata.zuplo_most_popular is 'true'", () => {
    mockPricingData.items = [
      makePlan("1", "starter", "Starter"),
      {
        ...makePlan("2", "pro", "Pro"),
        metadata: { zuplo_most_popular: "true" },
      },
      makePlan("3", "business", "Business"),
    ];
    mockSubscriptionData.items = [];

    renderWithConfig();

    expect(screen.getByText("Most Popular")).toBeInTheDocument();
  });

  it("Shows custom unit label in tier breakdown when units config is provided", () => {
    mockPricingData.items = [
      {
        ...makePlan("1", "pro", "Pro"),
        phases: [
          {
            key: "default",
            name: "Default",
            rateCards: [
              {
                type: "usage_based",
                key: "api-requests",
                name: "API Requests",
                billingCadence: "P1M",
                price: {
                  type: "tiered",
                  mode: "graduated",
                  tiers: [
                    { flatPrice: { amount: "0" }, upToAmount: "1000" },
                    {
                      flatPrice: { amount: "0" },
                      unitPrice: { amount: "0.001" },
                    },
                  ],
                },
                entitlementTemplate: {
                  type: "metered",
                  issueAfterReset: 1000,
                  isSoftLimit: true,
                },
              },
            ],
          },
        ],
      },
    ];
    mockSubscriptionData.items = [];

    renderWithConfig({
      pricing: { units: { "api-requests": "request" } },
    });

    expect(
      screen.getByText(/Over 1,000: \$0\.001\/request/),
    ).toBeInTheDocument();
  });

  it("Does not render an annual price line", () => {
    mockPricingData.items = [makePlan("1", "starter", "Starter")];
    mockSubscriptionData.items = [];

    renderWithConfig();

    expect(screen.queryByText(/\/year/)).not.toBeInTheDocument();
  });

  it("Shows the fee interval when it differs from the plan billing cadence", () => {
    const plan = makePlan("1", "starter", "Starter");
    plan.phases[0].rateCards[0].billingCadence = "P6M";
    mockPricingData.items = [plan];
    mockSubscriptionData.items = [];

    renderWithConfig();

    expect(screen.getByText("/6 months")).toBeInTheDocument();
    expect(screen.queryByText("/month")).not.toBeInTheDocument();
  });

  it("Does not show 'Most Popular' badge when plan.metadata.zuplo_most_popular is not 'true' or missing", () => {
    mockPricingData.items = [
      makePlan("1", "starter", "Starter"),
      {
        ...makePlan("2", "pro", "Pro"),
        metadata: { zuplo_most_popular: "false" },
      },
      makePlan("3", "business", "Business"),
    ];
    mockSubscriptionData.items = [];

    renderWithConfig();

    expect(screen.queryByText("Most Popular")).not.toBeInTheDocument();
  });

  it("Shows a tax legend when the first plan has defaultTaxConfig.behavior set", () => {
    mockPricingData.items = [
      {
        ...makePlan("1", "starter", "Starter"),
        defaultTaxConfig: { behavior: "exclusive" },
      },
      makePlan("2", "pro", "Pro"),
    ];
    mockSubscriptionData.items = [];

    renderWithConfig();

    expect(screen.getByText("Tax & Pricing")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Prices exclude tax; taxes may be added at checkout if applicable.",
      ),
    ).toBeInTheDocument();
  });

  it("Normalizes defaultTaxConfig.behavior case for legend copy", () => {
    mockPricingData.items = [
      {
        ...makePlan("1", "starter", "Starter"),
        defaultTaxConfig: { behavior: "Inclusive" },
      },
    ];
    mockSubscriptionData.items = [];

    renderWithConfig();

    expect(screen.getByText("Tax & Pricing")).toBeInTheDocument();
    expect(
      screen.getByText("Prices include tax where applicable."),
    ).toBeInTheDocument();
  });

  it("Does not show a tax legend for unsupported behavior values", () => {
    mockPricingData.items = [
      {
        ...makePlan("1", "starter", "Starter"),
        defaultTaxConfig: { behavior: "no_tax" },
      },
    ];
    mockSubscriptionData.items = [];

    renderWithConfig();

    expect(screen.queryByText("Tax & Pricing")).not.toBeInTheDocument();
  });
});

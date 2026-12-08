import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { prepaidPlan } from "../../test-fixtures/prepaidPlan.js";
import { PlanSummaryCard } from "./PlanSummaryCard.js";

describe("checkout and plan-change price summary", () => {
  it("shows the prepaid rate separately from the plan cycle while retaining quotas and taxes", () => {
    const { container } = render(
      <PlanSummaryCard
        plan={prepaidPlan()}
        descriptionFallback="Plan"
        taxLabel="tax"
        taxAmount={36000}
        taxInclusive={false}
      />,
    );
    expect(screen.getByText("$1,800")).toBeInTheDocument();
    expect(screen.getByText("/6 months")).toBeInTheDocument();
    expect(screen.getByText("Plan billing cadence: month")).toBeInTheDocument();
    expect(screen.queryByText("Billed monthly")).not.toBeInTheDocument();
    expect(screen.getByText(/200,000/)).toBeInTheDocument();
    expect(screen.getByText(/100,000/)).toBeInTheDocument();
    expect(screen.getByText("+ $360.00 tax")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\$1,800\s*\/month/);
  });
});

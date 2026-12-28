/**
 * @vitest-environment happy-dom
 */

import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { NavigationItem } from "../../../config/validators/NavigationSchema.js";
import { useCurrentItem } from "./utils.js";

const navigationRef = vi.hoisted(() => ({
  current: [] as NavigationItem[],
}));

vi.mock("../context/ZudokuContext.js", () => ({
  useCurrentNavigation: () => ({ navigation: navigationRef.current }),
}));

const currentItemAt = (navigation: NavigationItem[], pathname: string) => {
  navigationRef.current = navigation;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[pathname]}>{children}</MemoryRouter>
  );
  return renderHook(() => useCurrentItem(), { wrapper }).result.current;
};

const navigation: NavigationItem[] = [
  {
    type: "category",
    label: "Product",
    items: [
      {
        type: "doc",
        file: "product/security",
        label: "Security",
        path: "product/security",
        categoryLabel: "Product",
      },
      {
        type: "category",
        label: "Orders",
        link: {
          type: "doc",
          file: "product/orders",
          label: "Orders",
          path: "product/orders",
          categoryLabel: "Product",
        },
        items: [
          {
            type: "doc",
            file: "product/open-orders",
            label: "Open Orders",
            path: "product/open-orders",
            categoryLabel: "Orders",
          },
        ],
      },
    ],
  },
  {
    type: "category",
    label: "Shipping",
    link: {
      type: "doc",
      file: "shipping/overview",
      label: "Shipping",
      path: "shipping/overview",
    },
    items: [],
  },
];

describe("useCurrentItem", () => {
  it("matches doc items", () => {
    expect(currentItemAt(navigation, "/product/security")?.categoryLabel).toBe(
      "Product",
    );
    expect(
      currentItemAt(navigation, "/product/open-orders")?.categoryLabel,
    ).toBe("Orders");
  });

  it("matches a page that is only a category link", () => {
    expect(currentItemAt(navigation, "/product/orders")).toMatchObject({
      path: "product/orders",
      categoryLabel: "Product",
    });
  });

  it("returns no category label for a top-level category link", () => {
    const item = currentItemAt(navigation, "/shipping/overview");
    expect(item).toMatchObject({ path: "shipping/overview" });
    expect(item?.categoryLabel).toBeUndefined();
  });

  it("prefers a doc entry over a category link to the same page", () => {
    const ordersLink = {
      type: "doc",
      file: "product/orders",
      label: "Orders",
      path: "product/orders",
      categoryLabel: "Product",
    } as const;
    const ordersDoc = (categoryLabel: string) =>
      ({ ...ordersLink, categoryLabel }) as const;
    const withOrders = (items: NavigationItem[]): NavigationItem[] => [
      {
        type: "category",
        label: "Product",
        items: [{ type: "category", label: "Orders", link: ordersLink, items }],
      },
    ];

    // Listed directly under the category it is the link of.
    expect(
      currentItemAt(withOrders([ordersDoc("Orders")]), "/product/orders")
        ?.categoryLabel,
    ).toBe("Orders");

    // Listed deeper below the category it is the link of.
    expect(
      currentItemAt(
        withOrders([
          {
            type: "category",
            label: "Overview",
            items: [ordersDoc("Overview")],
          },
        ]),
        "/product/orders",
      )?.categoryLabel,
    ).toBe("Overview");
  });

  it("returns undefined for unknown paths", () => {
    expect(currentItemAt(navigation, "/nope")).toBeUndefined();
  });
});

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ConfigWithMeta } from "../loader.js";
import {
  type NavigationCategory,
  type NavigationItem,
  NavigationResolver,
} from "./NavigationSchema.js";
import { validateConfig } from "./ZudokuConfig.js";

describe("NavigationResolver category labels", () => {
  let tempDir: string;
  let originalCwd: string;

  const writeDoc = async (relativePath: string, title: string) => {
    const absolute = path.join(tempDir, relativePath);
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, `# ${title}\n`);
  };

  beforeEach(async () => {
    originalCwd = process.cwd();
    // glob resolves relative patterns against cwd
    tempDir = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), "zudoku-nav-test-")),
    );
    process.chdir(tempDir);
    await writeDoc("pages/product/security.md", "Security");
    await writeDoc("pages/product/orders.md", "Orders");
    await writeDoc("pages/product/open-orders.md", "Open Orders");
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  const resolve = (navigation: ConfigWithMeta["navigation"]) => {
    const config: ConfigWithMeta = {
      ...validateConfig({ docs: { files: "pages/**/*.{md,mdx}" } }),
      __meta: {
        rootDir: tempDir,
        moduleDir: path.join(tempDir, "node_modules"),
        mode: "module",
        dependencies: [],
        configPath: path.join(tempDir, "zudoku.config.ts"),
      },
      navigation,
    };
    return new NavigationResolver(config).resolve();
  };

  const asCategory = (item: NavigationItem | undefined) => {
    if (item?.type !== "category") throw new Error("Expected a category");
    return item;
  };

  const ordersLink = (category: NavigationCategory) => {
    const orders = asCategory(category.items[1]);
    if (orders.link?.type !== "doc") throw new Error("Expected a doc link");
    return { orders, link: orders.link };
  };

  it("gives a nested category link the parent category's label", async () => {
    const [product] = await resolve([
      {
        type: "category",
        label: "Product",
        items: [
          { type: "doc", file: "product/security" },
          {
            type: "category",
            label: "Orders",
            link: "product/orders",
            items: [{ type: "doc", file: "product/open-orders" }],
          },
        ],
      },
    ]);

    const productCategory = asCategory(product);
    const { orders, link } = ordersLink(productCategory);

    expect(productCategory.items[0]).toMatchObject({
      path: "product/security",
      categoryLabel: "Product",
    });
    expect(link).toMatchObject({
      path: "product/orders",
      categoryLabel: "Product",
    });
    expect(orders.items[0]).toMatchObject({
      path: "product/open-orders",
      categoryLabel: "Orders",
    });
  });

  it("gives the parent category's label to an object category link", async () => {
    const [product] = await resolve([
      {
        type: "category",
        label: "Product",
        items: [
          { type: "doc", file: "product/security" },
          {
            type: "category",
            label: "Orders",
            link: { type: "doc", file: "product/orders" },
            items: [{ type: "doc", file: "product/open-orders" }],
          },
        ],
      },
    ]);

    expect(ordersLink(asCategory(product)).link.categoryLabel).toBe("Product");
  });

  it("keeps no label on a top-level category link", async () => {
    const [orders] = await resolve([
      {
        type: "category",
        label: "Orders",
        link: "product/orders",
        items: [{ type: "doc", file: "product/open-orders" }],
      },
    ]);

    const { link } = asCategory(orders);
    if (link?.type !== "doc") throw new Error("Expected a doc link");
    expect(link.path).toBe("product/orders");
    expect(link.categoryLabel).toBeUndefined();
  });

  it("keeps separate labels when the link is also an item of its category", async () => {
    const [product] = await resolve([
      {
        type: "category",
        label: "Product",
        items: [
          { type: "doc", file: "product/security" },
          {
            type: "category",
            label: "Orders",
            link: "product/orders",
            items: [
              { type: "doc", file: "product/orders" },
              { type: "doc", file: "product/open-orders" },
            ],
          },
        ],
      },
    ]);

    const { orders, link } = ordersLink(asCategory(product));

    expect(orders.items[0]).toMatchObject({
      path: "product/orders",
      categoryLabel: "Orders",
    });
    expect(link.categoryLabel).toBe("Product");
  });
});

import { Suspense, use } from "react";
import { Outlet, type RouteObject } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RenderContext } from "../lib/components/context/RenderContext.js";

vi.mock("virtual:zudoku-auth", () => ({
  configuredAuthProvider: undefined,
}));

vi.mock("virtual:zudoku-config", () => ({
  default: {
    docs: {
      publishMarkdown: true,
      contentNegotiation: true,
      llms: { llmsTxt: true },
    },
    sitemap: { siteUrl: "https://example.com" },
    protectedRoutes: ["/docs/*"],
  },
}));

vi.mock("virtual:zudoku-markdown-files", () => ({
  default: { "/": "# Home\n\nWelcome." },
}));

vi.mock("virtual:zudoku-shiki-register", () => ({
  registerShiki: vi.fn(),
}));

vi.mock("../lib/shiki.js", () => ({
  highlighterPromise: Promise.resolve({}),
}));

vi.mock("../lib/manifest.js", () => ({
  buildManifest: () => ({ auth: { sessionEndpoint: "/auth/session" } }),
}));

vi.mock("./main.js", () => ({
  getRoutesByConfig: vi.fn(),
}));

vi.mock("../lib/components/StatusPage.js", () => ({
  StatusPage: () => <main>Not found</main>,
}));

const { handleRequest } = await import("./entry.server.js");
const { notFoundRoute } = await import("./notFoundRoute.js");
const { Redirect } = await import("../lib/components/Redirect.js");

const template =
  "<!doctype html><html><head></head><body><!--app-html--></body></html>";

const ExistingStatus = ({ status }: { status: number }) => {
  const renderContext = use(RenderContext);
  renderContext.status = status;
  return <Outlet />;
};

// Created per test so the boundary is still pending on React's first render
// pass and only completes before the stream is read.
let deferredContent: Promise<string>;

const DeferredPage = () => <main>{use(deferredContent)}</main>;

const routes: RouteObject[] = [
  { path: "/", element: <main>Home</main> },
  {
    path: "/deferred",
    // Nested in an element like `Layout` does: React never outlines a boundary
    // rendered at the root, so this mirrors the real page structure.
    element: (
      <div>
        <Suspense fallback={<div>Loading fallback</div>}>
          <DeferredPage />
        </Suspense>
      </div>
    ),
  },
  { path: "/404", element: <main>Explicit status page</main> },
  {
    path: "/api",
    children: [
      {
        index: true,
        element: <Redirect to={{ pathname: "/api/first", search: "?a=1" }} />,
      },
      { path: "first", element: <main>First tag</main> },
      { path: "missing", element: <Redirect to=".." replace /> },
      { path: "unicode", element: <Redirect to="/api/日本語 テスト?q=%20" /> },
    ],
  },
  {
    path: "/protected",
    element: <ExistingStatus status={401} />,
    children: [notFoundRoute],
  },
  notFoundRoute,
];

const renderPath = (
  path: string,
  { accept, method }: { accept?: string; method?: string } = {},
) =>
  handleRequest({
    template,
    request: new Request(`http://localhost${path}`, {
      method,
      headers: accept ? { Accept: accept } : undefined,
    }),
    routes,
  });

describe("handleRequest", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    {
      path: "/",
      status: 200,
      cacheControl: "public, max-age=0, s-maxage=60, must-revalidate",
    },
    {
      path: "/404",
      status: 200,
      cacheControl: "public, max-age=0, s-maxage=60, must-revalidate",
    },
    { path: "/missing", status: 404, cacheControl: null },
    { path: "/protected/missing", status: 401, cacheControl: null },
  ])("returns $status for $path", async ({ path, status, cacheControl }) => {
    const response = await renderPath(path);

    expect(response.status).toBe(status);
    expect(response.headers.get("Cache-Control")).toBe(cacheControl);
  });

  it.each([
    { path: "/api", location: "/api/first?a=1" },
    { path: "/api/missing", location: "/api" },
    {
      path: "/api/unicode",
      location:
        "/api/%E6%97%A5%E6%9C%AC%E8%AA%9E%20%E3%83%86%E3%82%B9%E3%83%88?q=%20",
    },
  ])("redirects $path rendered with <Redirect>", async ({ path, location }) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const response = await renderPath(path);

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(location);
    expect(await response.text()).toBe("");
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("serves a Markdown representation from the canonical URL", async () => {
    const response = await renderPath("/", { accept: "text/markdown" });

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "text/markdown; charset=utf-8",
    );
    expect(response.headers.get("Vary")).toBe("Accept");
    expect(response.headers.get("Link")).toBe(
      '</index.md>; rel="alternate"; type="text/markdown"',
    );
    await expect(response.text()).resolves.toBe("# Home\n\nWelcome.");
  });

  it("advertises the Markdown variant on the HTML response", async () => {
    const response = await renderPath("/", { accept: "text/html" });

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(response.headers.get("Vary")).toBe("Accept");
    expect(response.headers.get("Link")).toBe(
      '</index.md>; rel="alternate"; type="text/markdown"',
    );
  });

  it("returns a recoverable Markdown 404", async () => {
    const response = await renderPath("/missing", {
      accept: "text/markdown",
    });
    const body = await response.text();

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toBe(
      "text/markdown; charset=utf-8",
    );
    expect(response.headers.get("Vary")).toBe("Accept");
    expect(body).toContain("# Page not found");
    expect(body).toContain("[Markdown documentation index](/index.md)");
    expect(body).toContain("[Agent documentation index](/llms.txt)");
    expect(body).toContain("[Sitemap](/sitemap.xml)");
  });

  it("does not advertise SSG-only indexes from an SSR deployment", async () => {
    vi.stubEnv("ZUDOKU_HAS_SERVER", "true");
    const response = await renderPath("/missing", {
      accept: "text/markdown",
    });
    const body = await response.text();

    expect(response.status).toBe(404);
    expect(body).toContain("[Markdown documentation index](/index.md)");
    expect(body).not.toContain("llms.txt");
    expect(body).not.toContain("sitemap.xml");
  });

  it("returns 406 when neither representation is acceptable", async () => {
    const response = await renderPath("/", { accept: "application/json" });

    expect(response.status).toBe(406);
    expect(response.headers.get("Vary")).toBe("Accept");
  });

  it("returns Markdown headers without a body for HEAD", async () => {
    const response = await renderPath("/", {
      accept: "text/markdown",
      method: "HEAD",
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "text/markdown; charset=utf-8",
    );
    await expect(response.text()).resolves.toBe("");
  });

  it("returns HTML headers without a body for HEAD", async () => {
    const response = await renderPath("/", {
      accept: "text/html",
      method: "HEAD",
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(response.headers.get("Vary")).toBe("Accept");
    await expect(response.text()).resolves.toBe("");
  });

  // With basePath "/docs", a page at "/docs/intro" is served at
  // /docs/docs/intro. Its route path is relative to the basename, so
  // "/docs/*" protects it and its chunk must not load for a signed-out user.
  it("does not load a protected chunk for a route under the basePath", async () => {
    const protectedLazy = vi.fn(async () => ({
      element: <main>Protected content</main>,
    }));
    const response = await handleRequest({
      template,
      request: new Request("http://localhost/docs/docs/intro", {
        headers: { Accept: "text/html" },
      }),
      routes: [{ path: "/docs/intro", lazy: protectedLazy }, notFoundRoute],
      basePath: "/docs",
    });

    expect(protectedLazy).not.toHaveBeenCalled();
    await expect(response.text()).resolves.not.toContain("Protected content");
  });

  it("inlines large suspended content instead of deferring it to a script", async () => {
    deferredContent = new Promise((resolve) => {
      setTimeout(() => resolve("Deferred paragraph. ".repeat(1000)), 10);
    });
    const response = await renderPath("/deferred", { accept: "text/html" });
    const body = await response.text();

    expect(response.status).toBe(200);
    // React outlines completed boundaries above `progressiveChunkSize` into a
    // hidden segment swapped in by an inline script. Crawlers without JS would
    // only see the fallback, so the content must be rendered in place.
    expect(body).toContain("<main>Deferred paragraph. ");
    expect(body).not.toContain("Loading fallback");
    expect(body).not.toContain('<div hidden id="S:');
    expect(body).not.toContain('<template id="B:');
  });
});

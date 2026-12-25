/**
 * @vitest-environment happy-dom
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ZudokuPasswordResetUi, ZudokuSignInUi } from "./ZudokuAuthUi.js";

type RenderOptions = Parameters<NonNullable<Window["turnstile"]>["render"]>[1];

let widgetOptions: RenderOptions | undefined;
const renderWidget = vi.fn((_el: HTMLElement, options: RenderOptions) => {
  widgetOptions = options;
  return "widget-1";
});
const removeWidget = vi.fn();

const renderUi = async (element: ReactNode) => {
  const router = createMemoryRouter([{ path: "/", element }]);
  await act(async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
  });
};

const solveCaptcha = async (token: string) => {
  await waitFor(() => expect(widgetOptions).toBeDefined());
  act(() => widgetOptions?.callback(token));
};

describe("auth forms with captcha", () => {
  beforeEach(() => {
    window.turnstile = { render: renderWidget, remove: removeWidget };
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    widgetOptions = undefined;
    window.turnstile = undefined;
  });

  it("blocks sign-in until the captcha is solved, then sends the token", async () => {
    const onSignIn = vi.fn().mockResolvedValue(undefined);
    await renderUi(
      <ZudokuSignInUi
        providers={[]}
        enableUsernamePassword
        captcha={{ provider: "turnstile", siteKey: "site-key" }}
        onOAuthSignIn={vi.fn()}
        onUsernamePasswordSignIn={onSignIn}
      />,
    );

    const submit = screen.getByRole("button", { name: "Sign in" });
    expect(submit).toBeDisabled();

    await solveCaptcha("token-1");
    expect(widgetOptions?.sitekey).toBe("site-key");
    expect(submit).toBeEnabled();

    fireEvent.change(screen.getByPlaceholderText("Email"), {
      target: { value: "u@example.com" },
    });
    fireEvent.change(screen.getByPlaceholderText("Password"), {
      target: { value: "pw" },
    });
    await act(async () => fireEvent.click(submit));

    await waitFor(() =>
      expect(onSignIn).toHaveBeenCalledWith("u@example.com", "pw", "token-1"),
    );
    // Tokens are single-use: the widget is replaced after the request.
    await waitFor(() => expect(removeWidget).toHaveBeenCalledWith("widget-1"));
  });

  it("sends the token on password reset", async () => {
    const onReset = vi.fn().mockResolvedValue(undefined);
    await renderUi(
      <ZudokuPasswordResetUi
        onPasswordReset={onReset}
        captcha={{ provider: "turnstile", siteKey: "site-key" }}
      />,
    );

    await solveCaptcha("token-2");
    fireEvent.change(screen.getByPlaceholderText("you@example.com"), {
      target: { value: "u@example.com" },
    });
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Reset password" })),
    );

    await waitFor(() =>
      expect(onReset).toHaveBeenCalledWith("u@example.com", "token-2"),
    );
  });

  it("renders no widget without captcha config", async () => {
    await renderUi(
      <ZudokuSignInUi
        providers={[]}
        enableUsernamePassword
        onOAuthSignIn={vi.fn()}
        onUsernamePasswordSignIn={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
    expect(renderWidget).not.toHaveBeenCalled();
  });
});

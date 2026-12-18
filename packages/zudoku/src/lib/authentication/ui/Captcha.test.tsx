/**
 * @vitest-environment happy-dom
 */

import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCaptcha } from "./Captcha.js";

const Widget = () => {
  const { widget } = useCaptcha({ provider: "hcaptcha", siteKey: "site-key" });
  return widget;
};

describe("captcha script loading", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.hcaptcha = undefined;
  });

  it("renders only after the SDK's onload callback, not the script load event", async () => {
    const renderWidget = vi.fn(() => "widget-1");
    // Keep the script out of the DOM so the test environment doesn't fetch it.
    const appendChild = vi
      .spyOn(document.head, "appendChild")
      .mockImplementation((node) => node);
    render(<Widget />);

    await waitFor(() => expect(appendChild).toHaveBeenCalledTimes(1));
    const script = appendChild.mock.calls[0]?.[0];
    if (!(script instanceof HTMLScriptElement)) throw new Error("no script");
    const url = new URL(script.src);
    expect(url.searchParams.get("render")).toBe("explicit");
    const callbackName = url.searchParams.get("onload");
    expect(callbackName).toBe("__zudokuCaptchaOnload_hcaptcha");

    window.hcaptcha = { render: renderWidget, remove: vi.fn() };
    script.dispatchEvent(new Event("load"));
    await Promise.resolve();
    expect(renderWidget).not.toHaveBeenCalled();

    act(() => window.__zudokuCaptchaOnload_hcaptcha?.());
    await waitFor(() => expect(renderWidget).toHaveBeenCalledTimes(1));
    expect(window.__zudokuCaptchaOnload_hcaptcha).toBeUndefined();
  });
});

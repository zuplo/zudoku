import { useEffect, useRef, useState } from "react";
import type { CaptchaConfig } from "../../../config/validators/ZudokuConfig.js";
import { useTheme } from "../../hooks/index.js";

// Turnstile and hCaptcha expose the same explicit-render API shape, so one
// widget covers both: https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/
// and https://docs.hcaptcha.com/configuration#javascript-api
type CaptchaApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: "light" | "dark";
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ) => string | undefined | null;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: CaptchaApi;
    hcaptcha?: CaptchaApi;
    [onloadCallback: `__zudokuCaptchaOnload_${string}`]:
      | (() => void)
      | undefined;
  }
}

const SCRIPT_URLS: Record<CaptchaConfig["provider"], string> = {
  turnstile: "https://challenges.cloudflare.com/turnstile/v0/api.js",
  hcaptcha: "https://js.hcaptcha.com/1/api.js",
};

// Only ever written from effects, so this stays empty during SSR.
const scriptLoaders = new Map<CaptchaConfig["provider"], Promise<CaptchaApi>>();

const loadCaptchaApi = (provider: CaptchaConfig["provider"]) => {
  const cached = scriptLoaders.get(provider);
  if (cached) return cached;

  const loader = new Promise<CaptchaApi>((resolve, reject) => {
    const existing = window[provider];
    if (existing) return resolve(existing);

    // Both SDKs call the `onload` query-parameter callback once they are
    // initialized; the script element's load event can fire before that.
    const callbackName = `__zudokuCaptchaOnload_${provider}` as const;
    window[callbackName] = () => {
      delete window[callbackName];
      const api = window[provider];
      if (api) return resolve(api);
      reject(new Error(`The ${provider} script loaded without its API.`));
    };

    const url = new URL(SCRIPT_URLS[provider]);
    url.searchParams.set("render", "explicit");
    url.searchParams.set("onload", callbackName);

    const script = document.createElement("script");
    script.src = url.toString();
    script.async = true;
    script.onerror = () => {
      delete window[callbackName];
      scriptLoaders.delete(provider);
      script.remove();
      reject(new Error(`Could not load the ${provider} script.`));
    };
    document.head.appendChild(script);
  });

  scriptLoaders.set(provider, loader);
  return loader;
};

const CaptchaWidget = ({
  config,
  onTokenChange,
}: {
  config: CaptchaConfig;
  onTokenChange: (token: string | undefined) => void;
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [loadError, setLoadError] = useState<string>();
  const { resolvedTheme } = useTheme();
  const theme = resolvedTheme === "dark" ? "dark" : "light";

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;

    loadCaptchaApi(config.provider)
      .then((api) => {
        const container = containerRef.current;
        if (cancelled || !container) return;
        const widgetId = api.render(container, {
          sitekey: config.siteKey,
          theme,
          callback: (token) => onTokenChange(token),
          "expired-callback": () => onTokenChange(undefined),
          "error-callback": () => onTokenChange(undefined),
        });
        if (widgetId == null) return;
        cleanup = () => api.remove(widgetId);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(
          error instanceof Error ? error.message : "Could not load captcha.",
        );
      });

    return () => {
      cancelled = true;
      cleanup?.();
      onTokenChange(undefined);
    };
  }, [config.provider, config.siteKey, theme, onTokenChange]);

  return (
    <div className="flex flex-col items-center gap-1">
      <div ref={containerRef} data-captcha-provider={config.provider} />
      {loadError && <p className="text-sm text-destructive">{loadError}</p>}
    </div>
  );
};

/**
 * Renders a captcha widget when `config` is set and tracks its token. Tokens
 * are single-use, so call `reset()` after every request that consumed one.
 */
export const useCaptcha = (config?: CaptchaConfig) => {
  const [token, setToken] = useState<string>();
  const [widgetKey, setWidgetKey] = useState(0);

  const reset = () => {
    setToken(undefined);
    setWidgetKey((key) => key + 1);
  };

  return {
    token,
    reset,
    isReady: !config || token !== undefined,
    widget: config ? (
      <CaptchaWidget key={widgetKey} config={config} onTokenChange={setToken} />
    ) : null,
  };
};

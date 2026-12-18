import { createContext } from "react";
import type { UserProfile } from "../../authentication/state.js";

export type SSRAuthState = {
  accessToken?: string;
  // `null` means the user is logged out; undefined means auth isn't configured.
  profile: UserProfile | null;
};

export type RenderContextValue = {
  status: number;
  bypassProtection: boolean;
  ssrAuth?: SSRAuthState;
  // Set during SSR when a component asks for a redirect (see `Redirect`).
  // The server then answers with a redirect instead of the rendered HTML.
  redirect?: { location: string; status: number };
};

export const RenderContext = createContext<RenderContextValue>({
  status: 200,
  bypassProtection: false,
});

export const setSsrStatus = (
  renderContext: RenderContextValue,
  status: number,
  { onlyIfUnset = false }: { onlyIfUnset?: boolean } = {},
) => {
  if (typeof window !== "undefined") return;
  if (onlyIfUnset && renderContext.status !== 200) return;
  renderContext.status = status;
};

export const setSsrRedirect = (
  renderContext: RenderContextValue,
  location: string,
  status = 302,
) => {
  if (typeof window !== "undefined") return;
  // The first redirect rendered wins, like the first matching loader redirect.
  if (renderContext.redirect) return;
  renderContext.redirect = { location, status };
};

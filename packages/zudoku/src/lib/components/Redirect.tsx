import { use } from "react";
import { Navigate, type NavigateProps, useHref } from "react-router";
import { RenderContext, setSsrRedirect } from "./context/RenderContext.js";

// `useHref` keeps Unicode and spaces as-is (e.g. a slugified non-ASCII tag),
// but header values must be ByteStrings. Encode only what isn't already a
// valid URL character so existing `%xx` escapes are preserved.
const toLocationHeader = (href: string) =>
  href.replace(/[^A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/g, encodeURIComponent);

/**
 * Drop-in replacement for `<Navigate>` when the redirect is decided during
 * render. `<Navigate>` is a no-op inside a `<StaticRouter>` (and logs a
 * warning), so on the server this records the target in the render context
 * and the server responds with a real HTTP redirect instead.
 */
export const Redirect = ({ to, relative, ...props }: NavigateProps) => {
  const renderContext = use(RenderContext);
  const href = useHref(to, { relative });

  if (typeof window === "undefined") {
    setSsrRedirect(renderContext, toLocationHeader(href));
    return null;
  }

  return <Navigate to={to} relative={relative} {...props} />;
};

import { use } from "react";
import { Navigate, type NavigateProps, useHref } from "react-router";
import { RenderContext, setSsrRedirect } from "./context/RenderContext.js";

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
    setSsrRedirect(renderContext, href);
    return null;
  }

  return <Navigate to={to} relative={relative} {...props} />;
};

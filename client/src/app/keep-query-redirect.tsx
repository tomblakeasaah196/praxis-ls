import { Navigate, useLocation } from "react-router-dom";

/**
 * A moved screen, with its query string carried across — a `?focus=` deep link
 * to the old address still opens the record at the new one (meeting 6, G6).
 *
 * A target may carry its own query (`/hr/recruitment?view=pool`, the Empower
 * lean round of 4 Dec 2026). The target's parameters win, because they are what
 * says WHERE on the new screen the old one now lives; the old link's other
 * parameters ride along.
 */
export function KeepQueryRedirect({ to }: { to: string }) {
  const { search, hash } = useLocation();
  if (!to.includes("?")) return <Navigate to={`${to}${search}${hash}`} replace />;
  const [path, fixed] = to.split("?");
  const params = new URLSearchParams(fixed);
  new URLSearchParams(search).forEach((v, k) => {
    if (!params.has(k)) params.set(k, v);
  });
  return <Navigate to={`${path}?${params.toString()}${hash}`} replace />;
}

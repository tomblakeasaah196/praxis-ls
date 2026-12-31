import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "./auth-context";
import { Spinner } from "@/components/ui/states";

/**
 * Gate for protected routes: waits for boot, redirects to /login if anonymous.
 *
 * It carries the WHOLE address, not only its path. The record on the screen is
 * in `?focus=` and its tab in `?tab=`, so with the path alone a person came back
 * from a sign-in to the first record of the list (PPL-28).
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const loc = useLocation();

  if (status === "loading") {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="h-6 w-6 text-muted-foreground" />
      </div>
    );
  }
  if (status === "anon")
    return <Navigate to="/login" state={{ from: loc.pathname + loc.search + loc.hash }} replace />;
  return <>{children}</>;
}

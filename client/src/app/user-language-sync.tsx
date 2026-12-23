/**
 * Brings the signed-in person's language in line with their account, once, on
 * sign-in (lib/language-sync.ts has the rules). Beside UserAppearanceSync, and
 * for the same reason: it needs to know who is signed in. Renders nothing.
 */
import * as React from "react";
import { useAuth } from "@/app/auth/auth-context";
import { syncLanguage } from "@/lib/language-sync";

export function UserLanguageSync() {
  const { status, user } = useAuth();
  const userId = status === "authed" ? (user?.user_id ?? null) : null;

  React.useEffect(() => {
    if (!userId) return;
    void syncLanguage(userId).catch(() => {
      /* @silent:storage offline: the browser's own choice is already on screen,
         and the next sign-in asks again. */
    });
  }, [userId]);

  return null;
}

export default UserLanguageSync;

/**
 * The lock screen, over the staff app only.
 *
 * The pages below are read by people with no account: a client who signs a
 * paper, whoever checks a code, a reader of the privacy policy. They share this
 * address with the staff app, so on a computer where somebody had been signed
 * in, the lock screen covered them and asked a client to log in (SIG-04, seen
 * on 25/12/2026). They show nothing of the session, so there is nothing to lock.
 *
 * A new route outside RequireAuth in app.tsx is added here too.
 */
import { useLocation } from "react-router-dom";
import { LockLayer } from "@/features/auth/lock-screen";

const PUBLIC_PATHS = /^\/(sign|v|verify|s|privacy|terms)(\/|$)/;

export function StaffLock() {
  const { pathname } = useLocation();
  return PUBLIC_PATHS.test(pathname) ? null : <LockLayer />;
}

/**
 * Global AI gate.
 *
 * Every AI affordance in the app checks useAiEnabled(). AI is toggled per tenant from the developer dashboard (the
 * `ai.assistant.backend` feature flag); when it is OFF, no AI UI appears in ANY
 * module. The FE learns the state from `user.ai_enabled` on the auth session
 * (see app/auth/auth-context). It defaults to OFF when the field is absent, so
 * nothing leaks before the backend populates it: AI is opt-in.
 *
 * BE contract (handoff): `ai_enabled: boolean`, resolved from the tenant's
 * `ai.assistant.backend` feature flag, on the user object returned by
 * /auth/login, /auth/2fa/verify and /auth/pin/login so it is cached + restored
 * like the rest of the user. See doc/AI_GATE_BE_HANDOFF.md.
 *
 * There used to be an "AI actions on this screen" panel here, printed under
 * every list. It was removed on the tenant's instruction (Dec 2026): the
 * assistant is reached from ⌘K and the shell, not from a block on each page.
 */
import { useAuth } from "@/app/auth/auth-context";

/** True only when the tenant has AI enabled. Defaults false until BE populates. */
export function useAiEnabled(): boolean {
  const { user } = useAuth();
  return user?.ai_enabled === true;
}

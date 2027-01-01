/**
 * The faked API of a screen test, keeping what the screen writes. A file of its
 * own: `vi.mock` loads it before the screen, so it may import no part of the app.
 */
import { apiClientMock } from "@/test/screen-harness";

export type Sent = { method: string; path: string; body?: unknown };
/** Every write the screen sent, oldest first. Empty it in `beforeEach`. */
export const sent: Sent[] = [];

/** `apiClientMock()` that also keeps what is written. */
export async function recordingClientMock() {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method) sent.push({ method: init.method, path, body: init.body });
      return base.tenant(path);
    },
  };
}

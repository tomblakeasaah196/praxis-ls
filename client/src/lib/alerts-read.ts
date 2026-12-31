/** An alert read somewhere else than in the bell: by reading what it is about. */
import { tenant } from "./api-client";
import { TENANT_KEY, queryClient } from "./query-client";

/** One alert is read, as pressing it in the bell does. */
export const readAlert = (id: string) => tenant(`/notifications/${id}/read`, { method: "POST" });

/**
 * An email or a chat was read, and the server took the reader's alerts about it
 * out of the bell (`alerts`: how many). The badge is asked for again now, rather
 * than at its next poll.
 */
export function alertsRead(read?: { alerts?: number } | null): void {
  if (read?.alerts) void queryClient.invalidateQueries({ queryKey: [TENANT_KEY, "unread-counts"] });
}

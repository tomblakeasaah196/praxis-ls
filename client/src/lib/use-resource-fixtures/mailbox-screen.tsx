/**
 * Test fixture for use-resource.test.tsx: the twin of ./delay-screen.tsx, in a
 * file of its own, with a fetcher that prints as the same text.
 */
import { useResource } from "../use-resource";

export function MailboxScreen({ Js }: { Js: () => Promise<unknown> }) {
  const r = useResource(() => Js(), []);
  return <span data-testid="mailboxes">{r.data ? (Array.isArray(r.data) ? "list" : "object") : "none"}</span>;
}

/**
 * Test fixture for use-resource.test.tsx: one of two screens in two FILES
 * whose fetchers print as the same text, as two production chunks did on
 * 3 Dec 2026 (`()=>Js()`). Its twin is ./mailbox-screen.tsx.
 */
import { useResource } from "../use-resource";

export function DelayScreen({ Js }: { Js: () => Promise<unknown> }) {
  const r = useResource(() => Js(), []);
  return <span data-testid="delays">{r.data ? (Array.isArray(r.data) ? "list" : "object") : "none"}</span>;
}

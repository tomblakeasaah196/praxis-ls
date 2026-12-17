/**
 * Where a moved address sends its old links (Transact restructure §3.3,
 * TRX-28). Pure, so the redirect table can be tested without a router.
 *
 * `to` with the old address's trailing id carried: as a path segment where
 * the new address has a record page, else as `?focus=` on the list, which the
 * moved lists read to open the record. The old query string is laid over the
 * result by KeepQueryRedirect, the target's own parameters winning.
 */
export function movedTarget(to: string, rest: string | undefined, idAs: "path" | "focus"): string {
  const id = (rest || "").split("/").filter(Boolean)[0];
  if (!id) return to;
  const [path, query] = to.split("?");
  if (idAs === "path") return `${path}/${id}${query ? `?${query}` : ""}`;
  const params = new URLSearchParams(query || "");
  params.set("focus", id);
  return `${path}?${params.toString()}`;
}
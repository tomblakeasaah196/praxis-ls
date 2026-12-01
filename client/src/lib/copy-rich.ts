/**
 * Copy formatted content (HTML with a plain-text alternative) to the clipboard.
 *
 * Plain `writeText` is not enough for a signature: pasted into Outlook's or
 * Gmail's signature box it would arrive as text, with the card image as a bare
 * URL. Writing `text/html` makes the paste a real signature, image and all.
 *
 * Browsers without `ClipboardItem` (older Firefox, some webviews) get the
 * selection fallback: the HTML is rendered off-screen, selected and copied,
 * which carries the formatting the same way a person's own Ctrl+C would.
 *
 * @returns true when something was copied.
 */
export async function copyRich(html: string, text: string): Promise<boolean> {
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([text], { type: "text/plain" }),
        }),
      ]);
      return true;
    }
  } catch {
    /* @silent:storage the async API refused (permissions, insecure context); the selection fallback below still copies */
  }
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.position = "fixed";
  host.style.left = "-10000px";
  host.style.top = "0";
  host.innerHTML = html;
  document.body.appendChild(host);
  try {
    const range = document.createRange();
    range.selectNodeContents(host);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    const ok = document.execCommand("copy");
    sel?.removeAllRanges();
    return ok;
  } finally {
    host.remove();
  }
}

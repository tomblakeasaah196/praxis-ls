/**
 * What a browser's page translator does to the DOM, for tests.
 * The same file as `client/src/test/page-translator.ts`: change both.
 *
 * Checked against Google's own translator in Chromium (22 Dec 2026): each run
 * of words is replaced by `<font><font>…</font></font>`, a text node holding
 * only spaces is left where it is, and what is already translated is left
 * alone. Call it again after the page changes, as the browser does.
 */

/** Places a translator does not write in: code, and what a person is typing. */
const LEFT_ALONE = "font, script, style, textarea, [contenteditable='true']";

/** Translate everything under `root`. Answers how many pieces it replaced. */
export function translatePage(
  root: HTMLElement = document.body,
  words: (text: string) => string = (text) => text,
): number {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!node.data.trim() || node.parentElement?.closest(LEFT_ALONE)) continue;
    found.push(node);
  }
  for (const node of found) {
    const outer = document.createElement("font");
    const inner = document.createElement("font");
    inner.textContent = words(node.data);
    outer.appendChild(inner);
    node.parentNode?.replaceChild(outer, node);
  }
  return found.length;
}

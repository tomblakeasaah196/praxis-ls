/**
 * What a browser's page translator does to the DOM, for tests.
 * The same file as `client/src/test/page-translator.ts`: change both.
 *
 * Checked against Google's own translator in Chromium and against Edge itself
 * (22 Dec 2026). What is already translated is left alone. Call it again after
 * the page changes, as the browser does.
 */
import { beforeEach, describe } from "vitest";

/** Places a translator does not write in: code, and what a person is typing. */
const LEFT_ALONE = "font, script, style, textarea, [contenteditable='true']";

/**
 * Whose translator. They leave different holes, and both have crashed a page:
 *
 *   chrome  Each run of words is replaced by `<font><font>…</font></font>`. A
 *           text node holding only spaces is left where it is.
 *   edge    Neighbouring text nodes are read as one sentence: the first keeps
 *           all the words and the others go, bare spaces included. Words beside
 *           an element are replaced by one `<font>`. Seen in Edge 159 on 22 Dec
 *           2026; SmartLS's crash on /comms/mail that morning was this one.
 */
type Translator = "chrome" | "edge";
let translator: Translator = "chrome";

/** `describe`, run once for each browser's translator. */
export function describeTranslated(name: string, tests: () => void) {
  describe.each<Translator>(["chrome", "edge"])(`${name}, by %s`, (browser) => {
    beforeEach(() => {
      translator = browser;
    });
    tests();
  });
}

/** Translate everything under `root`. Answers how many pieces it replaced. */
export function translatePage(
  root: HTMLElement = document.body,
  words: (text: string) => string = (text) => text,
): number {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.parentElement?.closest(LEFT_ALONE)) continue;
    found.push(node);
  }
  if (translator === "edge") return asEdge(found, words);
  const spoken = found.filter((node) => node.data.trim());
  for (const node of spoken) {
    const outer = document.createElement("font");
    outer.appendChild(font(words(node.data)));
    node.parentNode?.replaceChild(outer, node);
  }
  return spoken.length;
}

function font(text: string): HTMLElement {
  const el = document.createElement("font");
  el.textContent = text;
  return el;
}

function asEdge(found: Text[], words: (text: string) => string): number {
  let pieces = 0;
  for (const first of found) {
    // Already taken into the run before it, or not the start of one.
    if (!first.parentNode || first.previousSibling?.nodeType === Node.TEXT_NODE) continue;
    const run: Text[] = [first];
    while (run[run.length - 1].nextSibling?.nodeType === Node.TEXT_NODE)
      run.push(run[run.length - 1].nextSibling as Text);
    const text = run.map((node) => node.data).join("");
    if (!text.trim()) continue;
    pieces += 1;
    const alone = run.length === first.parentNode.childNodes.length;
    run.slice(1).forEach((node) => node.remove());
    if (alone) first.data = words(text);
    else first.replaceWith(font(words(text)));
  }
  return pieces;
}

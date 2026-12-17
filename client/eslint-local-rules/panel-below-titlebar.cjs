/**
 * panel-below-titlebar: a drawer, sheet or side panel starts under the title
 * bar, at `var(--titlebar-h)`, never at the top of the window.
 *
 * WHY THIS IS A GATE. In the installed app (window-controls-overlay) the
 * browser paints its own buttons, extensions, minimise, maximise and close,
 * over the top corner of the window. A panel pinned to `top-0` puts its header
 * underneath them, and its header is where its Close is. It happened three
 * times: the Praxis AI drawer (its Close closed the application), the Chat and
 * Mail drawer, and every side panel built on <Dialog placement="right">, the
 * Organisation department panel among them (owner, 17/12/2026). Each looked
 * right in a browser tab, which is where it was built and tested.
 *
 * WHAT TO DO INSTEAD: start the panel at the bar, `top-[var(--titlebar-h)]`
 * (with `h-[calc(100dvh-var(--titlebar-h))]` or `bottom-0`), and pad its top by
 * `var(--below-titlebar-pad)`, which is the notch on a phone screen in
 * immersive mode, where the bar is hidden and `--titlebar-h` is 0
 * (client/src/index.css). Or build it on <Dialog placement="right">,
 * <RecordSheet> or <PraxisDrawer>, which already do.
 *
 * DETECTION, on the class text of one className (gathered across `cn()` and
 * conditionals, as the real panels write it):
 *   1. a side panel: `fixed`, pinned to a side (`right-0`, `left-0` or
 *      `inset-y-0`) and to the top (`top-0`, `inset-y-0`, `h-dvh`, `h-screen`);
 *   2. a full-screen surface: `fixed inset-0` laid out as a column (`flex-col`,
 *      a header over a body).
 * Either is fine when `--titlebar-h` appears in the same class text. A backdrop
 * (`fixed inset-0 bg-black/40`) is not a column and is not caught; neither is a
 * surface that is full screen only on a phone and something else from `sm:`,
 * `md:` or `lg:` up (`md:hidden`, `md:inset-auto`): phones have no window
 * controls.
 *
 * ESCAPE HATCH: `eslint-disable-next-line praxis/panel-below-titlebar` with a
 * written reason (a splash screen that is meant to cover everything, say).
 */
"use strict";

const CLASS_HELPERS = new Set(["cn", "clsx", "classNames", "twMerge", "cva"]);

/** Every string fragment anywhere under `node` (literals and template quasis). */
function collectText(node, out) {
  if (!node || typeof node.type !== "string") return out;
  if (node.type === "Literal") {
    if (typeof node.value === "string") out.push(node.value);
    return out;
  }
  if (node.type === "TemplateElement") {
    out.push(node.value.cooked || "");
    return out;
  }
  for (const key of Object.keys(node)) {
    if (key === "parent" || key === "loc" || key === "range") continue;
    const child = node[key];
    if (Array.isArray(child)) child.forEach((c) => collectText(c, out));
    else if (child && typeof child.type === "string") collectText(child, out);
  }
  return out;
}

const WIDE_ESCAPE = /^(?:sm|md|lg):(?:hidden|inset-auto)$/;

/** The reason a class text pins a panel to the top of the window, or null. */
function pinnedToTop(text) {
  if (text.includes("--titlebar-h")) return null;
  const tokens = new Set(text.split(/\s+/).filter(Boolean));
  if (!tokens.has("fixed")) return null;
  const side = tokens.has("right-0") || tokens.has("left-0") || tokens.has("inset-y-0");
  const top = tokens.has("top-0") || tokens.has("inset-y-0") || tokens.has("h-dvh") || tokens.has("h-screen");
  if (side && top) return "side";
  if (tokens.has("inset-0") && tokens.has("flex-col")) {
    for (const t of tokens) if (WIDE_ESCAPE.test(t)) return null;
    return "full";
  }
  return null;
}

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A drawer, sheet or side panel starts under the title bar (top: var(--titlebar-h)), never at the top of the window, where an installed app's window controls cover its header.",
    },
    schema: [],
    messages: {
      side:
        "This panel is pinned to the top of the window, so in the installed app the window's own buttons cover its header and its Close. Start it at the title bar: `top-[var(--titlebar-h)]` with `bottom-0` or `h-[calc(100dvh-var(--titlebar-h))]`, and `pt-[var(--below-titlebar-pad)]` (client/src/index.css), or build it on <Dialog placement=\"right\">. If it really must cover the bar, add `eslint-disable-next-line praxis/panel-below-titlebar` with a written reason.",
      full:
        "This full-screen surface starts at the top of the window, so in the installed app the window's own buttons cover its header. Use `inset-x-0 bottom-0 top-[var(--titlebar-h)]` and `pt-[var(--below-titlebar-pad)]` (client/src/index.css), or <RecordSheet>. If it really must cover the bar, add `eslint-disable-next-line praxis/panel-below-titlebar` with a written reason.",
    },
  },

  create(context) {
    const reported = new Set();

    function insideReported(node) {
      for (let p = node.parent; p; p = p.parent) if (reported.has(p)) return true;
      return false;
    }

    function check(node) {
      if (reported.has(node) || insideReported(node)) return;
      const why = pinnedToTop(collectText(node, []).join(" "));
      if (!why) return;
      reported.add(node);
      context.report({ node, messageId: why });
    }

    return {
      JSXAttribute(node) {
        if (node.name.type === "JSXIdentifier" && node.name.name === "className" && node.value) check(node.value);
      },
      CallExpression(node) {
        if (node.callee.type === "Identifier" && CLASS_HELPERS.has(node.callee.name)) check(node);
      },
    };
  },
};

module.exports.pinnedToTop = pinnedToTop;

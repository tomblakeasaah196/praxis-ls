/**
 * The picture node of the composer.
 *
 * TipTap's own keeps the address and the description. An email also needs the
 * width: without one the server sends a picture as wide as the message, which
 * for the logo of a signature written in Outlook is four times too big.
 *
 * A draft begun outside Praxis (MAI-33) names its pictures `cid:…`, a file
 * travelling with the email, which a browser cannot fetch. They are drawn from
 * the `pictures` that came with the draft, and the document keeps the `cid:`
 * the email needs. In such a draft a picture kept on somebody's server is not
 * fetched, as in the reading pane: opening it would tell them it was read.
 */
import Image from "@tiptap/extension-image";
import { tr } from "@/lib/i18n";

/** The width a picture asks for, in pixels, from its attribute or its style. */
export function widthOf(el: HTMLElement): number | null {
  const said = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(el.getAttribute("width") || "")
    || /^(\d+(?:\.\d+)?)px$/i.exec(el.style.width || "");
  const n = said ? Math.round(Number(said[1])) : 0;
  return n > 0 ? n : null;
}

export function mailImage(pictures: Record<string, string> | null) {
  return Image.extend({
    addAttributes() {
      return { ...this.parent?.(), width: { default: null, parseHTML: widthOf } };
    },
    addNodeView() {
      return ({ node }) => {
        const src = String(node.attrs.src || "");
        const shown = src.startsWith("cid:") ? pictures?.[src.slice(4)] : pictures ? undefined : src;
        if (!shown) {
          const dom = document.createElement("span");
          dom.className = "inline-block rounded border border-dashed border-border px-2 py-1 text-xs text-muted-foreground";
          dom.textContent = node.attrs.alt || tr("Picture");
          dom.title = tr("This picture is sent with the email. It is not shown here.");
          return { dom };
        }
        const dom = document.createElement("img");
        dom.src = shown;
        dom.alt = node.attrs.alt || "";
        dom.className = "h-auto max-w-full";
        if (node.attrs.width) dom.width = node.attrs.width;
        return { dom };
      };
    },
  }).configure({ inline: false, allowBase64: false });
}

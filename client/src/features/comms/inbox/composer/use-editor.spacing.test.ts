/**
 * Q-06 (demo of 3 Dec 2026): the composer draws a message with the spacing the
 * server will SEND it with, so the blank space before "Kind regards" in the
 * message that arrives is the space the writer saw.
 *
 * The editor used to carry `prose prose-sm`, which this app does not define,
 * so paragraphs had the reset's zero margin and sat flush, while compose.js
 * puts 12px under every one. These read the numbers out of compose.js itself,
 * so changing the sent spacing without the composer's fails here.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EDITOR_CLASS } from "./use-editor";

const here = path.dirname(fileURLToPath(import.meta.url));
const compose = fs.readFileSync(path.join(here, "../../../../../../src/modules/mail/mail/compose.js"), "utf8");
const classes = new Set(EDITOR_CLASS.split(/\s+/));

describe("the composer's spacing is the sent spacing", () => {
  it("a paragraph: 14px at 1.5, 12px under and none above", () => {
    expect(compose).toMatch(/const BASE_TEXT = `margin:0 0 12px 0;[^`]*font-size:14px;line-height:1\.5;/);
    for (const c of ["text-[0.875rem]", "leading-normal", "[&_p]:mt-0", "[&_p]:mb-3"]) expect(classes).toContain(c);
  });

  it("a list: 12px under, a 24px indent, 4px under each bullet and no paragraph margin inside one", () => {
    expect(compose).toContain('"margin:0 0 12px 0", "padding-left:24px"');
    expect(compose).toContain('<li style="margin:0 0 4px 0">');
    expect(compose).toContain('.replace(/margin:0 0 12px 0/g, "margin:0")');
    for (const c of ["[&_ul]:mb-3", "[&_ol]:mb-3", "[&_ul]:pl-6", "[&_ol]:pl-6", "[&_li]:mb-1", "[&_li>p]:my-0"]) {
      expect(classes).toContain(c);
    }
  });

  it("bullets and numbers show, as they do in the sent message", () => {
    expect(classes).toContain("[&_ul]:list-disc");
    expect(classes).toContain("[&_ol]:list-decimal");
  });

  it("does not lean on prose classes the app never defined", () => {
    expect(classes.has("prose")).toBe(false);
    expect(classes.has("prose-sm")).toBe(false);
  });
});

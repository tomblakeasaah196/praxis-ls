"use strict";

/**
 * The browser never translates the staff app or the admin console (owner's
 * decision, 22/12/2026).
 *
 * Its wording is wrong for the trade, and a translated page brought the mail
 * screen down when Send was pressed (seven Fatal faults at SmartLS, 21 and 22
 * Dec 2026). French is the app's own, chosen in the top bar.
 *
 * TWO marks, because they stop two different things. Tried on Google's own page
 * translator: with only the meta tag, a translation somebody ASKS for from the
 * menu still rewrites the page; `translate="no"` on <html> is what it obeys,
 * for what is on the page and for a dialog that opens later. The tag is what
 * stops Chrome and Edge offering it, or doing it by themselves.
 *
 * The public site and client portal keep their visitors' translation, by the
 * same decision: a reader of neither French nor English has nothing else.
 */

const fs = require("fs");
const path = require("path");

const shell = (app) => fs.readFileSync(path.resolve(__dirname, `../../${app}/index.html`), "utf8").replace(/<!--[\s\S]*?-->/g, "");
const htmlTag = (page) => /<html\b[^>]*>/i.exec(page)[0];
const NEVER_OFFERED = /<meta\s+name="google"\s+content="notranslate"\s*\/?>/i;

describe.each(["client", "platform-console"])("%s is never translated by the browser", (app) => {
  const page = shell(app);

  it("refuses a translation asked for from the menu", () => {
    expect(htmlTag(page)).toMatch(/\stranslate="no"/);
    expect(htmlTag(page)).toMatch(/\sclass="[^"]*\bnotranslate\b[^"]*"/);
  });

  it("is not offered one: the tag is in <head>, where the browser looks", () => {
    expect(page.slice(page.indexOf("<head"), page.indexOf("</head>"))).toMatch(NEVER_OFFERED);
  });
});

it("public-web keeps its visitors' own translation", () => {
  const page = shell("public-web");
  expect(htmlTag(page)).not.toMatch(/translate="no"|notranslate/);
  expect(page).not.toMatch(NEVER_OFFERED);
});

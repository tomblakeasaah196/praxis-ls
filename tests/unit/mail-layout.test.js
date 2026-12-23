"use strict";
// The shared frame for system emails (src/services/mail-layout.js): one centred
// 600px column, escaped input, the signature inside that column, no em dash.
const { systemMailHtml, systemMailText, SIGNATURE_SLOT } = require("../../src/services/mail-layout");
const { appendToHtml } = require("../../src/modules/mail/signature/signature.html");

const base = {
  brand: "Acme Freight",
  heading: "Reset your password",
  lead: ["Hi Marie, choose a new one."],
  action: { href: "https://app.example.test/reset-password?token=abc", label: "Reset password" },
  linkIntro: "If the button does not work, paste this link into your browser:",
  notes: ["Did not request this? Ignore it."],
};

describe("systemMailHtml", () => {
  test("is one centred 600px column that goes full width on a phone", () => {
    const html = systemMailHtml(base);
    expect(html).toMatch(/width="600"[^>]*max-width:600px/);
    expect(html).toContain("width:100%");
    expect(html).toContain('name="viewport"');
  });

  test("uses a table-cell button, so Outlook keeps its colour", () => {
    const html = systemMailHtml(base);
    expect(html).toMatch(/<td bgcolor="#F5821F"[^>]*>\s*<a href="https:\/\/app\.example\.test\/reset-password\?token=abc"/);
  });

  test("escapes every string it is given", () => {
    const html = systemMailHtml({ ...base, brand: "<b>x</b>", heading: "A & B", lead: ['<script>alert("1")</script>'], code: "<1>" });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>x</b>");
    expect(html).toContain("A &amp; B");
    expect(html).toContain("&lt;1&gt;");
  });

  test("shows a one-time code large, when given one", () => {
    const html = systemMailHtml({ brand: "Acme", heading: "Your sign-in code", code: "123456" });
    expect(html).toContain("123456");
    expect(html).toContain("font-size:34px");
    expect(html).not.toContain("<a href");
  });

  test("builds no copy with an em dash", () => {
    expect(systemMailHtml(base)).not.toContain("\u2014");
  });

  test("names only fonts from the shipped library", () => {
    expect(systemMailHtml(base)).not.toMatch(/Segoe|Arial|Helvetica|Menlo|Consolas/);
  });
});

describe("the signature sits inside the column", () => {
  test("it replaces the slot, under the card, and is not appended after the page", () => {
    const html = appendToHtml(systemMailHtml(base), "<table>SIG</table>");
    expect(html).not.toContain(SIGNATURE_SLOT);
    const sig = html.indexOf("SIG");
    const card = html.indexOf("Reset your password</h1>");
    const endOfColumn = html.lastIndexOf("</table>\n  </td></tr>\n</table>");
    expect(sig).toBeGreaterThan(card);
    expect(sig).toBeLessThan(endOfColumn);
  });

  test("a message without the slot still gets it before </body>", () => {
    const html = appendToHtml("<html><body><p>hi</p></body></html>", "SIG");
    expect(html).toMatch(/<p>hi<\/p><div[^>]*>SIG<\/div><\/body>/);
  });

  test("a signature containing $& is inserted literally", () => {
    const html = appendToHtml(systemMailHtml(base), "cost $& more");
    expect(html).toContain("cost $& more");
  });
});

/**
 * The letterhead (owner, 23/12/2026: "why is the logo just hanging on the top
 * left like that?"). The logo and the reference are inside the sheet, on the same
 * line as the text, whatever the company's logo and colour.
 */
describe("the letterhead", () => {
  const brand = { name: "Acme Freight", primary: "#F5821F", onPrimary: "#101E34", logo: "https://x.test/logo.png" };
  const at = (html, piece) => { expect(html).toContain(piece); return html.indexOf(piece); };

  test("puts the logo and the reference inside the sheet, above the heading", () => {
    const html = systemMailHtml({ ...base, brand, reference: "SQ-2026-0014" });
    const sheet = at(html, "border-radius:16px");
    const logo = at(html, 'src="https://x.test/logo.png"');
    const ref = at(html, "SQ-2026-0014");
    expect(sheet).toBeLessThan(logo);
    expect(logo).toBeLessThan(ref);
    expect(ref).toBeLessThan(at(html, "<h1"));
    // The same side margin for the logo row and the text, on a phone and wider.
    expect(html.match(/class="lg-pad" style="padding:20px 24px/g)).toHaveLength(1);
    expect(html.match(/class="lg-body" align="left" style="padding:28px 24px/g)).toHaveLength(1);
  });

  test("neither stretches nor shrinks away a logo: two limits, no fixed side", () => {
    const html = systemMailHtml({ ...base, brand });
    expect(html).toMatch(/max-width:220px;max-height:44px/);
    expect(html).toMatch(/width:auto;height:auto/);
  });

  test("a company without a logo gets its name there, never an empty corner", () => {
    const html = systemMailHtml({ ...base, brand: { ...brand, logo: null } });
    expect(html).not.toContain("<img");
    expect(html.indexOf("Acme Freight")).toBeLessThan(html.indexOf("<h1"));
  });

  test("the strip and the button take the company's colour", () => {
    const html = systemMailHtml({ ...base, brand });
    expect(html.match(/bgcolor="#F5821F"/gi).length).toBeGreaterThanOrEqual(2);
  });
});

describe("the hero, in the page and in the plain half", () => {
  const both = (o) => [systemMailHtml({ ...base, ...o }), systemMailText({ ...base, ...o })];
  test.each([
    ["route", { kind: "route", from: { label: "From", place: "Shanghai" }, to: { label: "To", place: "Douala" }, note: "Sea import" }, ["Shanghai", "Douala", "Sea import"]],
    ["amount", { kind: "amount", label: "Total", value: "1,450,000 XAF", note: "Port charges" }, ["Total", "1,450,000 XAF", "Port charges"]],
    ["quote", { kind: "quote", text: "Send a second quote.", by: "Ama Mensah" }, ["Send a second quote.", "Ama Mensah"]],
    ["when", { kind: "when", day: "29", month: "DEC", title: "Tuesday, 09:00 to 10:00", note: "Meeting room" }, ["Tuesday, 09:00 to 10:00", "Meeting room"]],
  ])("%s says everything it is given", (_kind, hero, said) => {
    for (const out of both({ hero })) for (const piece of said) expect(out).toContain(piece);
  });

  test.each([
    ["a route with one end", { kind: "route", from: { place: "Shanghai" }, to: {} }],
    ["an amount with no figure", { kind: "amount", label: "Total", value: "" }],
    ["a quote with no words", { kind: "quote", text: "", by: "Ama" }],
    ["a day with no title", { kind: "when", day: "29", month: "DEC", title: "" }],
    ["a kind nobody drew", { kind: "constructor" }],
  ])("%s is left out, never half drawn", (_what, hero) => {
    const [html, text] = both({ hero });
    const [plainHtml, plainText] = both({});
    expect(html).toBe(plainHtml);
    expect(text).toBe(plainText);
  });

  test("somebody's line breaks are kept, and their markup is not", () => {
    const html = systemMailHtml({ ...base, hero: { kind: "quote", text: "One\n<img src=x>" } });
    expect(html).toContain("One<br>&lt;img src=x&gt;");
  });
});

describe("what follows the button", () => {
  const more = {
    ...base,
    secondary: [{ href: "tel:+237677001122", label: "Call Paul" }, { href: "https://x.test/b", label: "Open the file" }, { href: "", label: "Nowhere" }],
    footer: "You get this because email is on for Tasks.",
    footerLink: { href: "https://x.test/preferences", label: "Change what you get by email" },
    facts: [{ label: "Phone", value: "+237 677 00 11 22", href: "tel:+237677001122" }],
  };
  test("the quieter actions and the way to change them are links; one that goes nowhere is left out", () => {
    const html = systemMailHtml(more);
    expect(html).toContain('href="tel:+237677001122"');
    expect(html).toContain('href="https://x.test/preferences"');
    expect(html).not.toContain("Nowhere");
  });
  test("the plain half types out addresses a person can use, and speaks the mail's language", () => {
    const en = systemMailText(more);
    expect(en).toContain("Phone: +237 677 00 11 22");
    expect(en).toContain("Open the file: https://x.test/b");
    expect(en).not.toContain("tel:");
    expect(systemMailText({ ...more, lang: "fr" })).toContain("Phone\u00a0: +237 677 00 11 22");
    expect(systemMailHtml({ ...more, lang: "fr" })).toContain('<html lang="fr">');
  });
});

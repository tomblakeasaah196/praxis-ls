"use strict";
// The shared frame for system emails (src/services/mail-layout.js): one centred
// 600px column, escaped input, the signature inside that column, no em dash.
const { systemMailHtml, SIGNATURE_SLOT } = require("../../src/services/mail-layout");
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

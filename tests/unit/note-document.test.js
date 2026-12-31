"use strict";
/** The note's PDF (My Notes): what stands around the words somebody wrote. */
const note = require("../../src/services/documents/templates/note");

const NOTE = {
  title: "Port visit", author: "Awa Ndiaye", updated_at: "2026-12-25T09:05:00Z", links: [{ label: "SLAS-OPS-2026-0001" }],
  doc: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Call the agent: Monday" }] }] },
};
const text = (language) =>
  note.toHtml(NOTE, { language, time_zone: "Africa/Douala" }).replace(/<style>[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, "");

describe("the labels of a note", () => {
  it("stand apart from their colon in French, on one line with it (WSP-08)", () => {
    const fr = text("fr");
    expect(fr).toMatch(/Rédigé par\u00a0: *Awa Ndiaye/);
    expect(fr).toMatch(/Modifiée le\u00a0: *25/);
    expect(fr).toMatch(/Concerne\u00a0: *SLAS-OPS-2026-0001/);
  });

  it("touch it in English, and the note's own words are left as they were written", () => {
    const en = text("en");
    expect(en).toMatch(/Written by: *Awa Ndiaye/);
    expect(en).toMatch(/Last changed: *25/);
    for (const said of [en, text("fr")]) expect(said).toContain("Call the agent: Monday");
  });
});

it("names the document and the page under a sentence taken from one, in the language asked for", () => {
  const quote = { type: "paragraph", attrs: { from: { name: "Customs <Code>", page: 46 } }, content: [{ type: "text", text: "The sentence" }] };
  const html = note.toHtml({ ...NOTE, doc: { type: "doc", content: [quote] } }, { language: "en", time_zone: "Africa/Douala" });
  expect(html).toContain('<p class="quote">The sentence<span class="src">Customs &lt;Code&gt; · page 46</span></p>');
});

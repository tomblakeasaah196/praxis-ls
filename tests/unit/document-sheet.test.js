"use strict";
/**
 * The sheet every document is built from (owner, 22/12/2026: the approved
 * payslip is the design every document follows, and one page unless the
 * content is truly long).
 *
 *   1. Its sizes ARE the payslip's: change one and the other must follow.
 *   2. What fits on one page prints on one, as large as it can and never below
 *      the readable size.
 *   3. What truly does not fit takes clean pages: the document's name on each,
 *      the table's headings again, "Page 2 / 3", a total with its last rows,
 *      and never a last page with next to nothing on it.
 */
const s = require("../../src/services/documents/templates/sheet");
const k = require("../../src/services/documents/templates/kit");
const registry = require("../../src/services/documents/templates/registry");
const letterhead = require("../../src/services/documents/templates/letterhead-blocks");

const entity = { legal_name: "Demo Freight SARL", address: "Douala", niu: "M0123" };
const cfg = (over = {}) => ({ language: "en", show: {}, ...over });

/** selector → { property: value } of one stylesheet. */
function css(sheet) {
  const out = {};
  for (const [, selectors, body] of sheet.replace(/<\/?style>|\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const sel of selectors.split(",")) {
      const rule = (out[sel.trim()] = out[sel.trim()] || {});
      for (const d of body.split(";")) {
        const at = d.indexOf(":");
        if (at > 0) rule[d.slice(0, at).trim()] = d.slice(at + 1).trim();
      }
    }
  }
  return out;
}

describe("the sheet's sizes are the approved payslip's", () => {
  const payslip = registry.get("PAYSLIP");
  const styles = [...payslip.build(payslip.sampleData, cfg(), entity, null).matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
  const theirs = css(styles.find((sheet) => sheet.includes(".ps-pay")));
  const ours = css(s.STYLE);
  test.each([
    ["a table's headings", ".ps-pay th", ".s-t th", ["padding", "font-size", "font-weight", "letter-spacing", "text-transform", "border-bottom"]],
    ["a table's rows", ".ps-pay td", ".s-t td", ["padding", "font-size", "line-height", "vertical-align"]],
    ["a code", ".ps-pay td.c", ".s-t td.code", ["font-size"]],
    ["a family's name", ".ps-pay tr.ps-grp td", ".s-t tr.grp td", ["font-size", "font-weight", "letter-spacing", "padding-top", "padding-bottom"]],
    ["a subtotal", ".ps-pay tr.ps-sub td", ".s-t tr.sub td", ["font-weight"]],
    ["a small note", ".ps-pay .ps-why", ".s-t .note", ["font-size"]],
    ["the figures' boxes", ".ps-sum > div", ".s-sum > div", ["padding"]],
    ["a figure's label", ".ps-sum .k", ".s-sum .k", ["font-size", "letter-spacing", "text-transform"]],
    ["a figure", ".ps-sum .v", ".s-sum .v", ["font-size", "font-weight", "margin-top"]],
    ["the figure that matters", ".ps-sum .net .v", ".s-sum .net .v", ["font-size"]],
    ["the amount in words", ".ps-sum .net .w", ".s-sum .w", ["font-size", "line-height", "margin-top"]],
    ["running text", ".ps-ln", ".s-tx", ["font-size", "line-height"]],
    ["a text's label", ".ps-ln .k", ".s-tx .k", ["font-size", "letter-spacing", "text-transform"]],
    ["a fact", ".ps-low .facts .v", ".sheet .facts .v", ["font-size"]],
    ["the gap above a block", ".ps-pay", ".s-t", ["margin-top", "border-radius"]],
  ])("%s", (_what, a, b, props) => {
    const read = (rule) => Object.fromEntries(props.map((p) => [p, String(rule[p]).replace(/var\(--(?:ps|s)-/g, "var(--")]));
    expect(theirs[a]).toBeDefined();
    expect(read(ours[b])).toEqual(read(theirs[a]));
  });
});

const rows = (n) => Array.from({ length: n }, (_, i) => ({ label: `Charge number ${i + 1}`, amount: k.figure(1000 * (i + 1), "XAF", {}) }));
const paper = (n, over = {}) => s.print({
  title: s.L("Relevé", "Statement"),
  number: "ST-2026-0001",
  blocks: [
    s.facts([[s.L("Client", "Client"), "Acme Trading"]]),
    s.table([{ key: "label", label: s.L("Désignation", "Description") }, { key: "amount", label: s.L("Montant", "Amount"), num: true }], rows(n)),
    s.summary([], { label: s.L("Total", "Total"), value: "1 000 000" }),
  ],
  foot: {},
}, cfg(over), entity);

const sheets = (html) => html.split('<div class="sheet"').slice(1);
/** The size the document chose: the last `--k` written, the first being the stylesheet's default. */
const size = (html) => Number([...html.matchAll(/--k:\s*([\d.]+)/g)].pop()[1]);

describe("one page, as large as it can be", () => {
  test("a short document keeps the full size; a longer one shrinks to stay on its page", () => {
    expect(sheets(paper(6))).toHaveLength(1);
    expect(size(paper(6))).toBe(1);
    const fuller = paper(58);
    expect(sheets(fuller)).toHaveLength(1);
    expect(size(fuller)).toBeLessThan(1);
    expect(size(fuller)).toBeGreaterThanOrEqual(s.READABLE);
    expect(fuller).toContain("Page 1 / 1");
  });
});

describe("and when it truly does not fit", () => {
  const html = paper(130);
  const pages = sheets(html);

  test("it takes the pages it needs, at a readable size, each numbered", () => {
    expect(pages.length).toBeGreaterThan(1);
    expect(size(html)).toBeGreaterThanOrEqual(s.READABLE);
    pages.forEach((p, i) => expect(p).toContain(`Page ${i + 1} / ${pages.length}`));
  });

  test("every following page opens with the document's name and number, and the table's headings again", () => {
    for (const p of pages.slice(1)) {
      expect(p).toMatch(/class="s-run"[\s\S]*Statement[\s\S]*ST-2026-0001/);
      expect(p).toMatch(/<th[^>]*>[^<]*Description/);
    }
    expect(pages[0]).not.toContain('class="s-run"');
  });

  test("no row is lost or printed twice", () => {
    const printed = [...html.matchAll(/Charge number (\d+)</g)].map((m) => Number(m[1]));
    expect(printed).toEqual(Array.from({ length: 130 }, (_, i) => i + 1));
  });

  test("the total comes with the rows it adds up, whatever the length", () => {
    for (let n = 60; n <= 200; n += 7) {
      const last = sheets(paper(n)).pop();
      expect(last).toContain("1 000 000");
      expect((last.match(/Charge number/g) || []).length).toBeGreaterThanOrEqual(3);
    }
  });

  test("in French, the following page says so in French", () => {
    const next = sheets(paper(130, { language: "fr" }))[1];
    expect(next).toContain("Relevé");
    expect(next).toMatch(/<th[^>]*>[^<]*Désignation/);
    expect(next).not.toContain("Statement");
  });
});

describe("the company's mark, one for the whole document", () => {
  const PRINTED = "data:image/png;base64,PRINTED";
  const STORED = "tenant_demo/branding/logo.webp";
  const company = { ...entity, logo_light_ref: STORED };
  /** What stands in the mark's place, page by page: the picture, or the company's name. */
  const marks = (html) => sheets(html).map((p) => (/<img[^>]*src="([^"]*)"/.exec(p) || /class="(?:wordmark|nm)">([^<]*)</.exec(p) || [])[1]);
  const under = (logo, picture) => ({ logo: { height_mm: 15, ...logo }, letterhead: letterhead.compose({ entity: company, logo_url: picture, logo_height_mm: 15 }, "en") });

  test("the following pages carry the first page's own picture, whatever the settings beside it hold", () => {
    const seen = marks(paper(200, under({ url: "data:image/png;base64,ANOTHER" }, PRINTED)));
    expect(seen.length).toBeGreaterThan(2);
    expect(new Set(seen)).toEqual(new Set([PRINTED]));
    expect(new Set(marks(paper(200, { logo: { url: PRINTED, height_mm: 15 } })))).toEqual(new Set([PRINTED]));
  });

  test("a company that shows no logo is named on every page, and the address its logo is kept under is never printed", () => {
    const html = paper(200, under({ url: PRINTED, show: false }, null));
    expect(new Set(marks(html))).toEqual(new Set([entity.legal_name]));
    expect(html).not.toContain(STORED);
  });
});

describe("a checklist, and a space to write in", () => {
  const ctx = (over = {}) => ({ k: 1, width: 178, lang: "en", ...over });
  const choices = [{ on: true, label: "Invoice" }, { on: false, label: "Packing list" }, { label: "Other", write: null }];

  test("every choice prints, the chosen one ticked; one to write in gets a line, or its words", () => {
    const html = s.ticks("Attached", choices).html(ctx());
    expect(html.match(/&#10005;/g)).toHaveLength(1);
    expect(html).toMatch(/tk on"><span class="tick">&#10005;<\/span><span>Invoice/);
    expect(html).toMatch(/tk off"><span class="tick"><\/span><span>Packing list/);
    expect(html).toContain('<span class="off">Other:</span><span class="wr"></span>');
    expect(s.ticks("Attached", [{ label: "Other", write: "<b>IM5</b>" }]).html(ctx())).toContain("<b>&lt;b&gt;IM5&lt;/b&gt;</b>");
    expect(s.ticks("Attached", [])).toBeNull();
  });

  test("a ticked one says which it is: in its place when that fits, else on a line of the whole width", () => {
    const four = (name, on = true) => s.ticks("Attached", [{ label: "Invoice" }, { label: "Insurance" }, { label: "Permit" }, { on, label: "Other", name }], { cols: 4 });
    const long = "Certificate of conformity of the goods, given by the laboratory of the port of loading";
    expect(four("Permit <b>").html(ctx())).toContain('<div class="tk on"><span class="tick">&#10005;</span><span>Other: Permit &lt;b&gt;</span></div>');
    expect(four("Permit").html(ctx({ lang: "fr" }))).toContain("Other\u00a0: Permit");
    expect(four(long).html(ctx())).toContain(`<div class="tk on" style="grid-column:1/-1"><span class="tick">&#10005;</span><span>Other: ${long}</span></div>`);
    // One line more on the paper, and the sum says so; a longer one takes two.
    const mm = (name, on) => four(name, on).mm(1, 178, "en");
    expect(mm("Permit")).toBe(mm(null));
    const line = mm(long) - mm(null);
    expect(line).toBeGreaterThan(3);
    expect(line).toBeLessThan(6);
    expect(mm(`${long}, ${long}`)).toBeGreaterThan(mm(long));
    // Not ticked, a name left behind says nothing.
    expect(four(long, false).html(ctx())).toContain('<div class="tk off"><span class="tick"></span><span>Other</span></div>');
    expect(mm(long, false)).toBe(mm(null, false));
  });

  test("more choices, or fewer abreast, take more height", () => {
    const mm = (n, cols) => s.ticks("Attached", Array.from({ length: n }, (_, i) => ({ label: `Paper ${i}` })), { cols }).mm(1, 178, "en");
    expect(mm(8, 4)).toBeGreaterThan(mm(4, 4));
    expect(mm(8, 1)).toBeGreaterThan(mm(8, 4));
  });

  test("a reserved space prints when there is nothing to say, and does not shrink with the type", () => {
    const space = s.text("Reservations", [{ typed: "" }], { reserve: 18 });
    expect(space.html(ctx())).toContain("min-height:18mm");
    expect(space.mm(0.7, 178, "en")).toBeGreaterThan(18);
    expect(space.mm(1, 178, "en") - space.mm(0.7, 178, "en")).toBeLessThan(4);
  });
});

describe("what a record carries is text", () => {
  test("nothing in it becomes markup", () => {
    const html = s.print({
      title: s.L("Relevé", "Statement"),
      number: "<b>1</b>",
      blocks: [
        s.facts([["Client", "<script>a</script>", { sub: "<i>x</i>" }]]),
        s.table([{ key: "label", label: "<u>head</u>" }], [{ label: "<img src=x>", note: "<em>n</em>" }]),
        s.text("Notes", [{ typed: "<script>b</script>" }, { text: "<script>c</script>" }]),
      ],
      foot: {},
    }, cfg(), entity);
    expect(html).not.toMatch(/<script|<img src=x|<i>x|<u>head|<em>n|<b>1/);
    expect(html).toContain("&lt;script&gt;a&lt;/script&gt;");
  });

  test("a block with nothing to say is not there, and an empty cell is left out", () => {
    expect(s.facts([["Client", ""], ["Ref", null]])).toBeNull();
    expect(s.text("Notes", [{ typed: "" }])).toBeNull();
    expect(s.pair([null, null])).toBeNull();
  });
});

const at = (over = {}) => ({ k: 1, width: 178, lang: "en", cfg: cfg(), ...over });
const mm = (block, kk = 1, width = 178) => block.mm(kk, width, "en");

describe("a form's cells", () => {
  test("a question stays when its answer is missing, and an empty fact is left out", () => {
    const html = s.facts([["Phone", "", { keep: true }], ["Fax", ""]]).html(at());
    expect(html).toContain('<div class="k">Phone</div><div class="v">&nbsp;</div>');
    expect(html).not.toContain("Fax");
  });

  test("room to write by hand keeps its millimetres whatever the type does, with the unit at its end", () => {
    const cell = s.facts([["Amount asked", "XAF", { write: 12 }]]);
    expect(cell.html(at())).toContain('<div class="wr" style="height:12mm">XAF</div>');
    expect(mm(cell, 0.7)).toBeGreaterThan(12);
    expect(mm(s.facts([["Amount asked", "XAF", { write: 20 }]]), 0.7) - mm(cell, 0.7)).toBeCloseTo(8, 5);
  });

  test("a choice prints every answer with its box, the chosen one ticked", () => {
    const html = s.facts([["Paid by", null, { choices: [{ on: true, label: "Bank" }, { label: "<Cash>" }] }]]).html(at());
    expect(html).toContain('<span class="ch on"><span class="tick">&#10005;</span>Bank</span><span class="ch"><span class="tick"></span>&lt;Cash&gt;</span>');
  });

  test("a note and a closing line print inside the frame; only the closing line is the document's own markup", () => {
    const html = s.facts([["Name", "Awa"]], { note: "<i>small</i>", under: { html: "the <strong>Employee</strong>,", pt: s.LETTER } }).html(at());
    expect(html).toContain('<div class="s-note">&lt;i&gt;small&lt;/i&gt;</div>');
    expect(html).toContain('<div class="s-note own" style="font-size:calc(9pt * var(--k))">the <strong>Employee</strong>,</div>');
    expect(mm(s.facts([["Name", "Awa"]], { note: "One line." }))).toBeGreaterThan(mm(s.facts([["Name", "Awa"]])));
  });
});

describe("a typed text set apart from the one before it", () => {
  test("stands off as far as its height was counted", () => {
    const apart = s.text(null, [{ typed: "One", apart: true }, { typed: "Two", apart: true }]);
    const close = s.text(null, [{ typed: "One" }, { typed: "Two" }]);
    expect(apart.html(at())).toContain('<div class="ln apart"><p class="q-p">Two</p></div>');
    expect(apart.mm(1, 178, "en") - close.mm(1, 178, "en")).toBeCloseTo(s.M.article.top, 5);
  });
});

describe("a table's rows", () => {
  test("a family may stand beside its own figures, which are said once however many pages it takes", () => {
    const columns = [{ key: "label", label: "Item" }, { key: "detail", label: "Detail", num: true }, { key: "amount", label: "Amount", num: true }];
    const entries = Array.from({ length: 120 }, (_, i) => ({ label: `Entry ${i + 1}`, detail: "10" }));
    const block = s.table(columns, [{ kind: "group", label: "Paid out", amount: "-1 200" }, ...entries]);
    expect(block.html(at())).toContain('<tr class="grp"><td colspan="1">Paid out</td><td class="num"></td><td class="num">-1 200</td></tr>');
    const [first, rest] = block.take(1, 178, "en", 200);
    expect(first.rows[0].amount).toBe("-1 200");
    expect(rest.rows[0]).toMatchObject({ label: "Paid out", cont: true, amount: null });
    // The figure's column is as wide as the family's figure needs.
    const wide = s.table(columns, [{ kind: "group", label: "Paid out", amount: "-1 200 000 000 000" }, ...entries.slice(0, 2)]).html(at());
    expect(wide).not.toBe(block.html(at()));
    const width = (html) => Number(/<col style="width:calc\(([\d.]+)mm \* var\(--k\)\)"><\/colgroup>/.exec(html)[1]);
    expect(width(wide)).toBeGreaterThan(width(block.html(at())));
  });

  const column = [{ key: "label", label: "Item" }];

  test("a row set in by steps reads as a tree, and never past the eighth", () => {
    const html = s.table(column, [{ label: "A" }, { label: "B", indent: true }, { label: "C", indent: 2 }, { label: "D", indent: 40 }]).html(at());
    const insets = [...html.matchAll(/<td class=""(?: style="padding-left:calc\(([\d.]+)mm \* var\(--k\)\)")?>([A-D])</g)].map((m) => [m[2], Number(m[1] || 0)]);
    const [step, pad] = [s.M.cell.indent, s.M.cell.padX];
    expect(insets).toEqual([["A", 0], ["B", pad + step], ["C", pad + 2 * step], ["D", pad + 8 * step]]);
  });

  test("a tag stands beside the line's name, and the row is no taller for it", () => {
    const plain = s.table(column, [{ label: "Port charges" }]);
    const tagged = s.table(column, [{ label: "Port charges", tag: "<PORT>" }]);
    expect(tagged.html(at())).toContain('Port charges <span class="tag">&lt;PORT&gt;</span>');
    expect(mm(tagged)).toBe(mm(plain));
  });

  test("a short list may end with its last row instead of taking the page", () => {
    const page = (grow) => s.print({ title: s.L("Relevé", "Statement"), blocks: [s.table(column, [{ label: "A" }], { grow })], foot: {} }, cfg(), entity);
    expect(page(true)).toContain('<div class="grow"><div class="s-t">');
    expect(page(false)).not.toContain('<div class="grow">');
    expect(page(false)).toContain('<div class="s-end"></div>');
  });
});

describe("the figures", () => {
  test("what a figure is made of prints small under it", () => {
    const html = s.summary([["Total", "500 000", "of which <port> 80 000"]], { label: "To Pay", value: "420 000" }).html(at());
    expect(html).toContain('500 000</div><div class="p">of which &lt;port&gt; 80 000</div>');
  });

  test("a second row of figures stands under the last box of the first", () => {
    const last = (html) => Number(/grid-template-columns:[^"]*?([\d.]+)fr"/.exec(html)[1]);
    const total = s.summary([["Subtotal", "1"], ["VAT", "2"], ["Withheld", "3"]], { label: "Total", value: "6" }).html(at());
    const left = s.summary([["Paid", "1"]], { label: "Left", value: "5" }, { under: 3 }).html(at());
    expect(last(left)).toBe(last(total));
    expect(last(s.summary([["Paid", "1"]], { label: "Left", value: "5" }).html(at()))).not.toBe(last(total));
  });
});

describe("the paragraphs of an agreement", () => {
  const article = (n, lines = 2) => ({ head: { no: `Article ${n}`, html: `Clause <em>${n}</em>` }, html: `Words of clause ${n}. `.repeat(8 * lines) });
  const clauses = (n) => Array.from({ length: n }, (_, i) => article(i + 1));
  const agreement = (blocks, over = {}) => s.print({ title: s.L("Accord", "Agreement"), number: "AG-1", blocks, foot: {}, ...over }, cfg(), entity);

  test("an article opens with its number in the accent and its name, and gives a little room above", () => {
    const html = s.text("Agreed", [article(1), article(2)], { pt: s.LETTER }).html(at());
    expect(html).toContain('<div class="ln art"><h3><span class="no accent">Article 1</span><span>Clause <em>1</em></span></h3>');
    const with2 = mm(s.text("Agreed", [article(1), article(2)], { pt: s.LETTER }));
    const bare = mm(s.text("Agreed", [article(1), { ...article(2), head: undefined }], { pt: s.LETTER }));
    expect(with2 - bare).toBeGreaterThan(s.M.article.top);
  });

  test("a heading never ends a page, and no clause is lost", () => {
    const html = agreement([s.text("Agreed", clauses(40), { pt: s.LETTER, grow: true })], { floor: 0.9 });
    const pages = sheets(html);
    expect(pages.length).toBeGreaterThan(2);
    expect([...html.matchAll(/class="no accent">Article (\d+)</g)].map((m) => Number(m[1]))).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
    for (const page of pages) expect(page).not.toMatch(/<\/h3><\/div>/);
  });

  test("its label is said again on the next page, unless it opens the document's own sentence", () => {
    const pages = (again) => sheets(agreement([s.text("It is agreed", clauses(40), { pt: s.LETTER, again })], { floor: 0.9 }));
    expect(pages(true)[1]).toContain("It is agreed");
    expect(pages(false)[0]).toContain("It is agreed");
    expect(pages(false)[1]).not.toContain("It is agreed");
  });

  test("a closing line stands apart from the last clause", () => {
    const parts = [article(1), { html: "Done in Douala.", apart: true }];
    expect(s.text("Agreed", parts).html(at())).toContain('<div class="ln apart">Done in Douala.</div>');
    expect(mm(s.text("Agreed", parts))).toBeCloseTo(mm(s.text("Agreed", [article(1), { html: "Done in Douala." }])) + s.M.article.top, 5);
  });

  test("the type never goes below the floor a document of prose asks for", () => {
    for (let n = 6; n <= 40; n += 2) {
      const blocks = () => [s.text("Agreed", clauses(n), { pt: s.LETTER, grow: true })];
      expect(size(agreement(blocks(), { floor: 0.9 }))).toBeGreaterThanOrEqual(0.9);
      expect(size(agreement(blocks()))).toBeGreaterThanOrEqual(s.READABLE);
    }
  });

  test("a short one goes under that floor to stand on one page whole, a long one never does", () => {
    let saved = 0;
    for (let n = 2; n <= 40; n += 1) {
      const blocks = () => [s.text("Agreed", clauses(n), { pt: s.LETTER, grow: true })];
      const strict = agreement(blocks(), { floor: 0.9 });
      const html = agreement(blocks(), { floor: 0.9, whole: 0.8 });
      if (sheets(html).length === 1) expect(size(html)).toBeGreaterThanOrEqual(0.8);
      else expect([size(html), sheets(html).length]).toEqual([size(strict), sheets(strict).length]);
      if (sheets(html).length < sheets(strict).length) saved += 1;
    }
    expect(saved).toBeGreaterThan(0);
  });

  test("a line that announces a list is never the last on its page", () => {
    const list = (n) => [
      { head: { no: `Article ${n}`, html: "Duties" }, html: "<p>The intern undertakes to:</p>" },
      ...[1, 2, 3].map((i) => ({ html: `<ul><li>Carry out duty ${n}.${i} with care and in good faith,</li></ul>` })),
    ];
    const typed = Array.from({ length: 60 }, (_, i) => (i % 4 ? `- Condition ${i}` : `The price does not include for case ${i} :`)).join("\n");
    const lastLines = (html) => sheets(html).slice(0, -1).map((page) => {
      const said = page.slice(0, page.indexOf('class="sfoot"') > 0 ? page.indexOf('class="sfoot"') : undefined).split('<div class="strip">')[0];
      return said.slice(said.lastIndexOf('<div class="ln')).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
    });
    let turned = 0;
    for (let n = 6; n <= 30; n += 1) {
      const parts = Array.from({ length: n }, (_, i) => list(i + 1)).flat();
      for (const blocks of [[s.text("Agreed", parts, { pt: s.LETTER })], [s.text("Agreed", parts, { pt: s.LETTER }), s.sign([{ title: "The company" }])]]) {
        for (const line of lastLines(agreement(blocks, { floor: 0.9 }))) {
          turned += 1;
          expect(line).toContain("duty");
        }
      }
    }
    expect(turned).toBeGreaterThan(10);
    const [now] = s.text("Terms", [{ typed }]).take(1, 178, "en", 80);
    expect(now.parts[0].typed.split("\n").pop()).toMatch(/^- Condition/);
  });

  test("signatures never stand on a page without the end of what they sign", () => {
    for (let n = 6; n <= 40; n += 1) {
      const html = agreement([s.text("Agreed", clauses(n), { pt: s.LETTER }), s.sign([{ title: "The company" }, { title: "The employee" }])], { floor: 0.9 });
      const pages = sheets(html);
      expect(pages[pages.length - 1]).toContain('class="strip"');
      expect((pages[pages.length - 1].match(/class="ln art"/g) || []).length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("the places to sign", () => {
  const seal = { reason: "Approved", signerName: "Awa Mbarga", signedAt: "23/12/2026 10:00 WAT", contentHash: "a".repeat(20), code: "A4B7K92MXQ1P", qrSvg: "<svg></svg>" };
  const flex = (html) => [...html.matchAll(/<div class="sb"(?: style="flex:([\d.]+) 1 0")?>/g)].map((m) => Number(m[1] || 0));

  test("signing never moves the page", () => {
    const boxes = (seals) => s.sign([{ title: "Prepared By", seals }, { title: "Approved By" }]);
    expect(mm(boxes([seal]))).toBe(mm(boxes([])));
    expect(mm(boxes([seal]), 0.8)).toBe(mm(boxes([]), 0.8));
  });

  test("what the person declares stands over the space, in the document's own words", () => {
    const box = { title: "The Employee", says: "I accept the <strong>terms</strong>.", hint: "Name & signature" };
    const html = s.sign([box]).html(at());
    expect(html).toMatch(/<div class="s-says">I accept the <strong>terms<\/strong>\.<\/div><div class="hint">Name &amp; signature<\/div>/);
    expect(mm(s.sign([box]))).toBeGreaterThan(mm(s.sign([{ ...box, says: null }])));
  });

  test("somebody who approved without a seal is named, with their function and the day", () => {
    const decided = { name: "Awa Mbarga", role: "Finance Director", at: "23/12/2026" };
    expect(s.sign([{ title: "Approved By", decided }]).html(at())).toContain("<b>Awa MBARGA</b><div>Finance director</div><div>23/12/2026</div>");
    // The seal says all of it itself.
    expect(s.sign([{ title: "Approved By", decided, seals: [seal] }]).html(at())).not.toContain('class="s-dec"');
  });

  test("a company's stamp sent as a picture stands in the space, at the height it was given", () => {
    const html = s.sign([{ title: "For the client", image: 'data:image/png;base64,AAAA"><b>', reserve: 30 }]).html(at());
    expect(html).toContain('<div class="s-stamp" style="height:30mm"><img src="data:image/png;base64,AAAA&quot;&gt;&lt;b&gt;" alt=""></div>');
  });

  test("among many, the one who sealed gets the width a seal is read at", () => {
    const four = (at1) => [0, 1, 2, 3].map((i) => ({ title: `Step ${i + 1}`, ...(i === at1 ? { seals: [seal] } : { decided: { name: "Jean Mballa" } }) }));
    const widths = flex(s.sign(four(3)).html(at()));
    expect(widths[3]).toBe(56);
    expect(new Set(widths.slice(0, 3)).size).toBe(1);
    expect(flex(s.sign(four(-1)).html(at()))).toEqual([0, 0, 0, 0]);
  });
});

describe("the foot of the page", () => {
  const verify = { code: "A4B7K92MXQ1P", url: "https://erp.example.com/v/A4B7K92MXQ1P", qrSvg: "<svg id='code'></svg>" };
  const shown = (over = {}) => cfg({ show: { qr: true }, ...over });
  const long = (foot, over = {}) => sheets(s.print({
    title: s.L("Relevé", "Statement"), number: "ST-1", foot, blocks: [s.table([{ key: "label", label: "Item" }], rows(130))], floor: over.floor,
  }, shown(over.cfg), entity));

  test("the page's own code is on the last page, and nowhere on a signed paper", () => {
    const open = long({ verify });
    expect(open.map((p) => p.includes("<svg id='code'>"))).toEqual([...Array(open.length - 1).fill(false), true]);
    const signed = long({ verify, signed: true });
    expect(signed.join("")).not.toContain("<svg id='code'>");
    expect(signed.map((p) => p.includes("Verify at erp.example.com/verify"))).toEqual([...Array(signed.length - 1).fill(false), true]);
    expect(long({ verify, signed: true }, { cfg: { language: "fr" } }).pop()).toContain("Vérifiez sur erp.example.com/verify");
  });

  test("the pages before it keep the room it takes on the last", () => {
    // At one size of type, so that only the foot can make a difference.
    const perPage = (foot) => long(foot, { floor: 1 }).map((p) => (p.match(/Charge number/g) || []).length);
    const [coded, bare] = [perPage({ verify }), perPage({})];
    expect(coded.length).toBeGreaterThan(2);
    expect(coded.slice(0, -1)).toEqual(bare.slice(0, coded.length - 1));
  });

  test("a paper printed to be signed by hand carries its mark on every page, and still fits", () => {
    const job = { code: "0123456789ABCDEFGH", svg: "<svg id='mark'></svg>" };
    const marked = (over) => long({}, { cfg: { wet_print: { ...job, ...over } } });
    for (const page of marked()) expect(page).toContain("<svg id='mark'>");
    expect(marked({ reprintNo: 2 })[0]).toContain("Copy 2");
    expect(long({}, { cfg: { wet_print: job, show: { qr: false } } }).join("")).not.toContain("<svg id='mark'>");
    // Its millimetres are the paper's: they come off the size of the type, not off the foot of the page.
    const one = (over) => size(paper(48, over));
    expect(one({ wet_print: job, show: { qr: true } })).toBeLessThan(one({ show: { qr: true } }));
  });

  test("every page can be initialled, in a box a pen fits in", () => {
    for (const page of long({ initials: s.L("Paraphes", "Initials") })) expect(page).toContain('<div class="s-ini"><span>Initials</span><i></i><i></i></div>');
  });

  test("a line of its own under the page number stands on every page", () => {
    for (const page of long({ provenance: s.L("Édité le 26/12/2026", "Printed on 26/12/2026") })) expect(page).toContain("Printed on 26/12/2026");
  });
});

describe("a document in a third language", () => {
  const html = s.print({
    title: "Antrag auf Kontoeröffnung", blocks: [s.table([{ key: "label", label: "Bezeichnung" }], rows(130))], foot: { verify: { code: "A4B7K92MXQ1P", url: "https://erp.example.com/v/A4B7K92MXQ1P", qrSvg: "<svg></svg>" } },
    words: { page: "Seite", verifyAt: "Prüfen auf" },
  }, cfg({ show: { qr: true } }), entity);

  test("its name and the sheet's own words are in that language, and it prints no empty number", () => {
    expect(html).toContain("Antrag auf Kontoeröffnung");
    expect(html).toContain("Seite 1 / ");
    expect(html).toContain("Prüfen auf");
    expect(html).not.toMatch(/Page \d|Verify at/);
    expect(html).not.toMatch(/class="no accent"><\/span>|class="nr[^"]*"><\/div>/);
  });
});

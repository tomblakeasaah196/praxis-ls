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

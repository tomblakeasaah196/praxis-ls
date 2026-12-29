"use strict";
/** What a note may hold and how its lines are read (@praxis/shared my-note). */
const { myNote } = require("@praxis/shared");

const p = (text, attrs) => ({ type: "paragraph", ...(attrs ? { attrs } : {}), content: text ? [{ type: "text", text }] : [] });
const doc = (...content) => ({ type: "doc", content });
const todo = (text, checked, attrs) => ({ type: "taskItem", attrs: { checked }, content: [p(text, attrs)] });

describe("what is stored", () => {
  test("keeps the editor's own blocks, stars and ticks, exactly", () => {
    const d = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Vessel" }] },
        { type: "paragraph", attrs: { starred: true }, content: [{ type: "text", text: "ETA Friday", marks: [{ type: "bold" }] }, { type: "hardBreak" }, { type: "text", text: "Kribi" }] },
        { type: "taskList", content: [todo("Call the agent", true, { starred: true }), todo("Book the scanner", false)] },
        { type: "orderedList", content: [{ type: "listItem", content: [p("one")] }] },
      ],
    };
    expect(myNote.cleanDoc(d)).toEqual(d);
    expect(myNote.cleanDoc(myNote.cleanDoc(d))).toEqual(d);
  });

  test("drops markup nobody drew and keeps its words", () => {
    const out = myNote.cleanDoc(doc(
      { type: "blockquote", content: [p("quoted")] },
      { type: "image", attrs: { src: "https://x.example/a.png" } },
      { type: "paragraph", attrs: { starred: "yes", onclick: "x" }, content: [
        { type: "text", text: "go", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }, { type: "textStyle", attrs: { color: "red" } }] },
        { type: "text", text: " there", marks: [{ type: "link", attrs: { href: "https://a.example", target: "_top" } }] },
      ] },
    ));
    expect(out).toEqual(doc(
      p("quoted"),
      { type: "paragraph", content: [{ type: "text", text: "go" }, { type: "text", text: " there", marks: [{ type: "link", attrs: { href: "https://a.example" } }] }] },
    ));
  });

  test("a list nested past the limit is flattened, not refused, and not walked for ever", () => {
    let inner = { type: "bulletList", content: [{ type: "listItem", content: [p("deep")] }] };
    for (let i = 0; i < 40; i += 1) inner = { type: "bulletList", content: [{ type: "listItem", content: [p(`l${i}`), inner] }] };
    const out = myNote.cleanDoc(doc(inner));
    const depth = (n) => 1 + Math.max(0, ...(n.content || []).map(depth));
    expect(depth(out)).toBeLessThan(25);
    expect(myNote.digest({ title: "", doc: out }).text).toContain("deep");
  });

  test("drops what PostgreSQL cannot store, so an error never quotes the note", () => {
    const nul = String.fromCharCode(0);
    const out = myNote.save.parse({ title: `a${nul}b\ud83d`, doc: doc(p(`x${nul}y\ud83d z 😀`)), base_rev: 0 });
    expect(out.title).toBe("ab");
    expect(out.doc.content[0].content[0].text).toBe("xy z 😀");
  });

  test("an empty document is one empty line", () => {
    expect(myNote.cleanDoc({ type: "doc" })).toEqual({ type: "doc", content: [{ type: "paragraph" }] });
  });
});

describe("how a note is read", () => {
  test("the title names it, or its first line does", () => {
    expect(myNote.digest({ title: "Monday meeting", doc: doc(p(""), p("Rates")) })).toMatchObject({ label: "Monday meeting", snippet: "Rates" });
    expect(myNote.digest({ title: " ", doc: doc(p("First"), p(""), p("Second")) })).toMatchObject({ label: "First", snippet: "Second" });
  });

  test("starred lines and tick boxes are counted, blank ones are not", () => {
    const d = doc(p("Call Awa", { starred: true }), p("", { starred: true }), { type: "taskList", content: [todo("Sign", true, { starred: true }), todo("Send", false), todo("", false)] });
    expect(myNote.digest({ title: "", doc: d })).toMatchObject({
      starred_lines: [{ n: 0, text: "Call Awa", done: false }, { n: 1, text: "Sign", done: true }],
      todo_total: 2,
      todo_done: 1,
    });
  });

  test("blank is no title and no word, tick boxes included", () => {
    expect(myNote.isBlank({ title: " ", doc: doc(p(" "), { type: "taskList", content: [todo("", false)] }) })).toBe(true);
    expect(myNote.isBlank({ title: "", doc: doc(p("a")) })).toBe(false);
    expect(myNote.isBlank({ title: "a", doc: doc(p("")) })).toBe(false);
  });
});

describe("what the API accepts", () => {
  test("a note too long is refused in words", () => {
    const r = myNote.save.safeParse({ title: "", doc: doc(p("x".repeat(myNote.MAX_TEXT + 1))), base_rev: 0 });
    expect(r.success).toBe(false);
    expect(r.error.issues[0].message).toBe("This note is too long. Start a second one.");
  });

  test("nobody can send whose note it is", () => {
    expect(myNote.save.safeParse({ title: "a", doc: doc(p("a")), base_rev: 0, user_id: "x" }).success).toBe(false);
    expect(myNote.list.safeParse({ user_id: "x" }).success).toBe(false);
  });
});

describe("a sentence taken from a document", () => {
  const D = "0f8c1c9e-5a44-4d1c-9f0e-2b8a7c3d1e11";
  const F = "1f8c1c9e-5a44-4d1c-9f0e-2b8a7c3d1e12";
  const from = { name: "Customs Code", page: 46, to: `/library/learning?focus=${D}&read=${F}&page=46` };

  test("keeps the document, the page and the way back", () => {
    const d = doc(p("The sentence", { from }));
    expect(myNote.cleanDoc(d)).toEqual(d);
    expect(myNote.linesOf(d)[0].from).toEqual(from);
    expect(myNote.cleanFrom({ ...from, to: `/library/documents?focus=${D}&page=2` }).to).toMatch(/documents/);
  });

  test("leads to a page of the Library and nowhere else", () => {
    for (const to of ["https://x.example/library/learning", "javascript:alert(1)", `//x.example/library/documents?focus=${D}&page=1`, `/library/learning?focus=${D}&page=1`, `${from.to}&x=1`, undefined]) {
      expect(myNote.cleanFrom({ ...from, to })).toEqual({ name: "Customs Code", page: 46 });
    }
    for (const bad of [null, "x", { ...from, name: " " }, { ...from, page: 0 }, { ...from, page: "a" }, { ...from, page: 1.5 }]) expect(myNote.cleanFrom(bad)).toBeNull();
  });

  test("is found by the document's name, which is never the note's own title or first line", () => {
    const g = myNote.digest({ title: "", doc: doc(p("The sentence", { from }), p("Mine")) });
    expect(g.text).toBe("The sentence (Customs Code, p. 46)\nMine");
    expect(g.label).toBe("The sentence");
  });
});

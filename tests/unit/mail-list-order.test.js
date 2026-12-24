/**
 * The mail list: its orders (MAI-03), its filters (MAI-02), the records a search
 * names (MAI-10) and the names of our own mailboxes (MAI-05).
 *
 * The repo runs for real against a recording client, so what is asserted is the
 * SQL that would reach the database.
 */
"use strict";

const repo = require("../../src/modules/mail/mail/thread.repo");
const world = require("../../src/modules/mail/binding/binding.world");
const search = require("../../src/modules/mail/mail/search");

const recorder = (rows = []) => {
  const calls = [];
  return { calls, query: async (text, params) => { calls.push({ text, params }); return { rows }; } };
};
const listed = async (q) => {
  const c = recorder();
  await repo.listThreads(c, "user-1", q);
  return c.calls[0];
};
const orderOf = async (q) => {
  const { text } = await listed(q);
  return text.slice(text.lastIndexOf("ORDER BY"), text.lastIndexOf("LIMIT")).trim();
};

describe("the order is the database's, so it covers the whole folder", () => {
  test("newest first, VIP on top, until somebody chooses", async () => {
    expect(await orderOf({})).toBe("ORDER BY t.is_vip DESC, t.last_message_at DESC");
  });

  test("each order the menu offers, and names go from A to Z", async () => {
    expect(await orderOf({ sort: "date", dir: "asc" })).toBe("ORDER BY t.last_message_at ASC");
    expect(await orderOf({ sort: "from" })).toMatch(/last_sender_name.* ASC NULLS LAST, t\.last_message_at DESC$/);
    expect(await orderOf({ sort: "to", dir: "desc" })).toMatch(/last_to\.name.* DESC NULLS LAST/);
    expect(await orderOf({ sort: "subject" })).toMatch(/regexp_replace.*subject.* ASC NULLS LAST/);
    expect(await orderOf({ sort: "attachment" })).toBe("ORDER BY t.has_attachment DESC, t.last_message_at DESC");
  });

  test("NOTHING TYPED REACHES THE ORDER: a word it does not know is the default", async () => {
    for (const sort of ["subject; DROP TABLE lead", "constructor", "__proto__", "", null]) {
      expect(await orderOf({ sort, dir: "asc; --" })).toBe("ORDER BY t.is_vip DESC, t.last_message_at DESC");
    }
  });
});

describe("a draft never has the last word (MAI-17)", () => {
  // The preview, the address and the name of a row are three lookups: one of
  // them left behind and the row names one person and quotes another.
  const picks = async (q) => (await listed(q)).text.match(/ORDER BY [^\n]*?received_at DESC(?= LIMIT 1\) (AS preview|AS last_from,|last ON))/g);

  test("an unfinished draft, or a deleted one with no sender, comes after every real email", async () => {
    const orders = await picks({});
    expect(orders).toHaveLength(3);
    for (const o of orders) expect(o).toMatch(/^ORDER BY \((\w+)\.folder IS NOT DISTINCT FROM 'DRAFTS' OR \1\.from_address = 'unknown@unknown'\), \1\.received_at DESC$/);
  });

  test("in Drafts, the row speaks for the draft", async () => {
    const orders = await picks({ folder: "DRAFTS" });
    expect(orders).toHaveLength(3);
    for (const o of orders) expect(o).toMatch(/^ORDER BY \w+\.received_at DESC$/);
  });
});

describe("PRESS B AND IT GOES TO B, over the whole folder", () => {
  const start = async (q) => { const { text, params } = await listed(q); return { where: text.slice(text.lastIndexOf("WHERE"), text.lastIndexOf("ORDER BY")), params }; };

  test("A to Z starts at the letter; Z to A starts at its last name", async () => {
    const up = await start({ sort: "from", startsAt: "b" });
    expect(up.where).toMatch(/last_sender_name.*, ''\) >= \$2/);
    expect(up.params[1]).toBe("b");
    const down = await start({ sort: "subject", dir: "desc", startsAt: "b" });
    expect(down.where).toMatch(/subject.*, ''\) < \$2/);
    expect(down.params[1]).toBe("c");
    expect((await start({ sort: "to", dir: "desc", startsAt: "z" })).where).not.toMatch(/last_to\.name/);
  });

  test("a list arranged by date has no letters, and only a letter is one", async () => {
    for (const q of [{ startsAt: "b" }, { sort: "attachment", startsAt: "b" }, { sort: "from", startsAt: "b'" }, { sort: "from", startsAt: "bc" }]) {
      expect((await start(q)).where).not.toMatch(/, ''\) [<>]/);
    }
  });

  test("the recipient's name is looked up only for a list arranged by it", async () => {
    expect((await listed({ sort: "to" })).text).toMatch(/WHERE true\) last_to ON true/);
    expect((await listed({ sort: "from" })).text).toMatch(/WHERE false\) last_to ON true/);
  });
});

describe("filters", () => {
  test("Mentioned is an email that writes @ and the reader's name, or a note that does", async () => {
    const { text, params } = await listed({ mentioned: true, connectionId: "box-1", myNames: ["Désiré", "Mballa"] });
    expect(text).toMatch(/mn\.mentioned_user_id = \$1 AND mn\.context_ref = 'email_thread:'/);
    expect(params).toEqual(expect.arrayContaining(["desire | mballa", "(^|[\\s(>,;:])@(Désiré|Mballa|Desire)\\M"]));
    // What the writer typed, not a mention quoted from an older email.
    expect(text).toMatch(/left\(mm\.body_text, 4000\) ~\*/);
    const pattern = new RegExp("(^|[\\s(>,;:])@(Désiré|Mballa|Desire)\\b", "i");
    expect(pattern.test("Bonjour @desire, merci")).toBe(true);
    expect(pattern.test("write to info@mballa.cm")).toBe(false);
  });

  test("a name that could change the pattern never reaches it, and no name leaves the notes", async () => {
    const { text, params } = await listed({ mentioned: true, myNames: [".*", "a|b"] });
    expect(text).not.toMatch(/mm\.body_text/);
    expect(params[0]).toBe("user-1");
  });

  test("the search box knows both, Outlook's word for a star included", () => {
    expect(search.parseQuery("is:mentioned").filters.mentioned).toBe(true);
    expect(search.parseQuery("is:flagged").filters.starred).toBe(true);
  });
});

describe("a search that names a record finds the mail about it", () => {
  test("the words, or the record, or its people: one of the three is enough", async () => {
    const { text, params } = await listed({ tsquery: "kribi:*", about: { refs: ["lead:1"], addresses: ["buyer@kribi.cm"] } });
    expect(text).toMatch(/search_tsv @@ [\s\S]* OR t\.entity_ref = ANY\([\s\S]* OR t\.participants && /);
    expect(params).toEqual(expect.arrayContaining([["lead:1"], ["buyer@kribi.cm"]]));
    // Still inside what this reader may see: the OR is one bracketed condition.
    expect(text).toMatch(/AND \(EXISTS \(SELECT 1 FROM email_message m5/);
  });

  test("words that name nothing leave the text search as it was", async () => {
    const { text } = await listed({ tsquery: "demur:*", about: { refs: [], addresses: [] } });
    expect(text).not.toMatch(/ OR t\.entity_ref = ANY/);
  });

  test("a name is a name and a number is a number, however it is typed", async () => {
    const asked = async (words) => { const c = recorder([{ refs: ["client:1"], addresses: [] }]); const out = await world.named(c, words); return { params: c.calls[0] && c.calls[0].params, out }; };
    expect((await asked("Kribi Foods")).params).toEqual(["%Kribi Foods%", null]);
    expect((await asked("ACME-SQ-2026-0012")).params).toEqual(["%ACME-SQ-2026-0012%", "%ACMESQ20260012%"]);
    expect((await asked("50%_off")).params[0]).toBe("%50\\%\\_off%");
    expect(await asked("ab")).toEqual({ params: undefined, out: { refs: [], addresses: [] } });
  });
});

describe("our own mailboxes have names", () => {
  test("in Sent too: mail we sent from another program names nobody, so its address is looked up like any other", async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    await repo.listThreads(client, "u", {});
    const sql = client.query.mock.calls[0][0];
    expect(sql).toContain(`${repo.partyNameOf("ml.from_address")}) AS last_sender_name`);
    expect(sql).not.toMatch(/ml\.direction = 'IN' THEN/);
  });

  test("a shared one by its name, a colleague's by the colleague, and only after the people we know", () => {
    const sql = repo.partyNameOf("m.from_address");
    expect(sql).toMatch(/mb\.kind = 'PERSONAL' THEN COALESCE\(ow\.full_name, mb\.display_name\) ELSE mb\.display_name END, 8/);
    expect(sql.indexOf("FROM employee")).toBeLessThan(sql.indexOf("FROM email_connection mb"));
  });

  test("the address the app sends from, which is no mailbox, by the name in Email Setup, and last of all", () => {
    const sql = repo.partyNameOf("m.from_address");
    expect(sql).toMatch(/st\.value ->> 'from_name', CASE st\.section WHEN 'email' THEN 9 ELSE 10 END FROM setting st/);
    expect(sql.indexOf("FROM email_connection mb")).toBeLessThan(sql.indexOf("FROM setting st"));
  });
});

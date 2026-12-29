"use strict";

/**
 * What a certified conversation says on paper, and who may ask for one.
 *
 * Three promises a reader of the PDF relies on and nobody would see break: the
 * system is what certifies (never a person), nothing somebody typed can become
 * part of the page, and a deleted message keeps its number while its words stay
 * off the page.
 */

const template = require("../../src/services/documents/templates/conversation-certificate");
const { composeChat, publicPeople, conversationTitle } = require("../../src/modules/smartcomm/smartcomm.certificate.compose");
const { conversationCertificate } = require("../../packages/shared");

const entity = { entity_id: "e-1", legal_name: "Demo Transit SARL" };
const cfg = (language) => ({ language, time_zone: "Africa/Douala" });
const verify = { code: "ABCD-EFGH-JKMN", url: "https://example.test/v/ABCDEFGHJKMN", qr: "data:image/png;base64,AA==" };
const print = (over = {}, language = "en") =>
  template.build({ ...template.sampleData, language, ...over }, cfg(language), entity, verify);
/** The words on the page, without its markup or its styles. */
const words = (html) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;|&rsquo;/g, "'").replace(/\s+/g, " ");

describe("the certified conversation, on paper", () => {
  it.each([
    ["en", "Certified by the system", /nobody read|no one read|no person read/i],
    ["fr", "Certifié par le système", /personne n['’]a lu/i],
  ])("says in %s that the system certifies, and that no person read it", (language, title, nobody) => {
    const page = words(print({}, language));
    expect(page).toContain(title);
    expect(page).toMatch(nobody);
    expect(page).toContain("CONV-2026-A4B7K9");
  });

  it("prints every message in the period, numbered, with a deleted one in its place", () => {
    const page = words(print());
    expect(page).toContain("customs released it at 08:50");
    expect(page).toMatch(/deleted/i);
    expect(page).toMatch(/edited/i);
    expect(page).toContain("Bill of lading.pdf");
    expect(page.replace(/\s/g, "")).toContain(template.sampleData.files[0].sha256);
  });

  it("prints what somebody typed as words, never as part of the page", () => {
    const items = template.sampleData.items.map((x, i) => (i ? x : { ...x, body: "<script>alert(1)</script><b>bold</b>" }));
    const html = print({ items, people: [{ name: "<i>Jean</i>", role: null, side: "STAFF", wrote: 1 }, template.sampleData.people[1]] });
    expect(html).not.toContain("<script>alert(1)");
    expect(html).not.toContain("<b>bold</b>");
    expect(html).not.toContain("<i>Jean</i>");
  });

  // Every call whose connection went was stored FAILED until 29/12/2026, and
  // this paper said such a call "could not connect" after ten minutes of talk.
  it("a call that took place is certified as answered, however it was stored", () => {
    const at = "2026-12-22T09:00:00.000Z";
    const call = (over) => words(print({
      items: [{ type: "call", id: "c-1", at, caller: 0, callee: 1, connected_at: at, ended_at: "2026-12-22T09:03:00.000Z", ...over }],
    }));
    expect(call({ status: "FAILED", seconds: 180 })).toMatch(/answered, lasted 3/);
    expect(call({ status: "ENDED", seconds: 180 })).toMatch(/answered, lasted 3/);
    expect(call({ status: "FAILED", seconds: 0 })).toContain("could not connect");
    expect(call({ status: "FAILED", seconds: 0, connected_at: null })).toContain("could not connect");
  });

  it.each(["en", "fr"])("has no em dash or double dash in %s", (language) => {
    expect(words(print({}, language))).not.toMatch(/—|--/);
  });
});

describe("what goes into it", () => {
  const T = "2026-12-22T08:00:00.000Z";
  const state = (over = {}) => ({ baseline: false, edits: [], deleted_at: null, files: new Map(), ...over });
  const message = (id, over = {}) => ({ message_id: id, created_at: T, sender_user_id: "u-1", body: "Hello", facts: {}, ...over });
  const compose = (over = {}) => composeChat({
    messages: [], files: [], states: new Map(), group: { group_id: "g-1", kind: "DIRECT", name: "x" },
    members: [{ user_id: "u-1", joined_at: "2026-01-01T00:00:00Z" }, { user_id: "u-2", joined_at: "2026-01-01T00:00:00Z" }],
    staff: [{ user_id: "u-1", full_name: "Jean", name: "Jean" }, { user_id: "u-2", full_name: "Awa", name: "Awa" }],
    reactions: [], marks: [], calls: [], events: [], ...over,
  });

  it("numbers every message without a gap, and never carries a deleted one's words", () => {
    const out = compose({
      messages: [message("a"), message("b", { body: "GONE", deleted_at: T }), message("c")],
      states: new Map([["a", state()], ["b", state({ deleted_at: T })], ["c", state()]]),
    });
    expect(out.items.filter((x) => x.type === "message").map((x) => x.n)).toEqual([1, 2, 3]);
    expect(JSON.stringify(out)).not.toContain("GONE");
    expect(out.counts).toMatchObject({ messages: 3, deleted: 1 });
  });

  it("says which words the system wrote in somebody's name, and names the task under them", () => {
    const task = { message_id: "m-1", attachment_kind: "TASK", facts: { attachment_id: "a-1", task_id: "t-1", label: "Call the port" } };
    const out = compose({
      messages: [message("m-1", { body: "Hello Awa, please take care of this task.", facts: { auto: '{"kind": "ASSIGNED"}' } }), message("m-2")],
      files: [task], states: new Map([["m-1", state()], ["m-2", state()]]),
    });
    expect(out.items.map((x) => x.auto)).toEqual([true, false]);
    expect(out.counts).toMatchObject({ auto: 1, records: 1, files: 0 });
    const page = words(print({ ...out, items: out.items }));
    expect(page).toContain("Automatic message, written by the system in this person's name");
    expect(page).toContain("Task shared: Call the port");
    expect(words(print({ ...out }, "fr"))).toContain("Message automatique, écrit par le système au nom de cette personne");
  });

  it("tells the public page who took part, by name and side only", () => {
    const people = publicPeople([{ key: "u:1", name: "Jean", role: "Manager", email: "jean@example.test", side: "STAFF", wrote: 1 }]);
    expect(people).toEqual([{ name: "Jean", side: "STAFF" }]);
  });

  it("names a one-to-one conversation by the two people in it", () => {
    expect(conversationTitle(compose({ messages: [message("a")], states: new Map([["a", state()]]) }).conversation)).toBe("Jean, Awa");
  });
});

describe("what may be asked for", () => {
  const id = "4bc37450-558e-46d7-8d96-7a508f99fd4a";
  const issue = (over = {}) => conversationCertificate.issue.safeParse({ from_message_id: id, to_message_id: id, language: "en", ...over });

  it("takes two messages, a language and a letterhead, and nothing else", () => {
    expect(issue().success).toBe(true);
    expect(issue({ entity_id: id }).success).toBe(true);
    expect(issue({ language: "de" }).success).toBe(false);
    expect(issue({ from_message_id: "1" }).success).toBe(false);
    // Nobody signs it, so nobody can put a name on it.
    expect(issue({ certified_by: "Jean" }).success).toBe(false);
  });

  /** The permission each certificate route asks for, off the real routers. */
  function gates(file) {
    let out;
    jest.isolateModules(() => {
      jest.doMock("../../src/middleware/auth", () => ({ authMiddleware: (_q, _s, next) => next() }));
      jest.doMock("../../src/middleware/rbac", () => ({
        ...jest.requireActual("../../src/middleware/rbac"),
        requirePermission: (module, action) => Object.assign((_q, _s, next) => next(), { gate: `${module} ${action}` }),
      }));
      const router = require(file);
      out = new Map((router.router || router).stack.filter((l) => l.route).map((l) => [
        `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`,
        l.route.stack.map((s) => s.handle.gate).find(Boolean) || null,
      ]));
    });
    return (route) => out.get(route);
  }

  it("asks a colleague for view on Chat, and for approve to read what a message said before", () => {
    const gate = gates("../../src/modules/smartcomm/smartcomm.routes");
    for (const r of ["GET /channels/:id/certificate/messages", "GET /channels/:id/certificate/summary", "GET /channels/:id/certificates", "POST /channels/:id/certificates", "GET /certificates/:id/file"])
      expect([r, gate(r)]).toEqual([r, "MOD-64T view"]);
    expect(gate("GET /messages/:id/history")).toBe("MOD-64T approve");
  });

  it("asks for view on the Client Inbox for a client's thread", () => {
    const gate = gates("../../src/modules/portal_auth/portal_auth.routes");
    for (const r of ["GET /chat/certificate/messages", "GET /chat/certificate/summary", "GET /chat/certificates", "POST /chat/certificates", "GET /chat/certificates/:id/file"])
      expect([r, gate(r)]).toEqual([r, "MOD-64C view"]);
  });
});

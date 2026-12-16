/**
 * MBX-01, MBX-03, MBX-04: mail conversations follow the Outlook rule (owner
 * decision, 16 Dec 2026). A conversation is a reply chain with one subject.
 *
 * The two failures seen on LIVE are rebuilt here with made-up addresses and
 * subjects of the same shape:
 *
 *   MERGED  A quote request to a new supplier was written by replying inside
 *           an old DHL chain, with a new subject and new people. It kept the
 *           DHL References, so the supplier's answer joined the DHL thread.
 *   SPLIT   One DHL conversation sat in two threads because Outlook trimmed
 *           the long References list and its root fell off.
 */
"use strict";

const t = require("../../src/modules/mail/mail/threading");

let clock = Date.parse("2026-11-20T08:00:00Z");
const at = () => new Date((clock += 3600 * 1000)).toISOString();

/** A stored row, as thread.repo hands it to the rule. */
function row(id, thread, subject, { inReplyTo = null, refs = [], guid = null } = {}) {
  return {
    email_message_id: `m-${id}`, email_thread_id: thread, message_id_header: `<${id}@mail.test>`,
    external_message_id: `<${id}@mail.test>`, in_reply_to: inReplyTo ? `<${inReplyTo}@mail.test>` : null,
    references_header: refs.map((r) => `<${r}@mail.test>`), subject, thread_index_guid: guid, received_at: at(),
  };
}

/** The same message as it arrives from a provider. */
const arriving = (r) => ({
  externalMessageId: r.external_message_id, messageIdHeader: r.message_id_header,
  inReplyTo: r.in_reply_to, references: r.references_header, subject: r.subject,
});

/* ── The DHL chain both cases start from ─────────────────────────────────── */

function dhlChain(thread = "thr-dhl", n = 6) {
  const rows = [row("dhl-1", thread, "AWB 4417 Import Douala")];
  for (let i = 2; i <= n; i += 1) {
    const refs = rows.map((r) => r.message_id_header.slice(1, -1).replace("@mail.test", ""));
    rows.push(row(`dhl-${i}`, thread, i % 2 ? "RE: AWB 4417 Import Douala" : "RE: RE: AWB 4417 Import Douala",
      { inReplyTo: `dhl-${i - 1}`, refs }));
  }
  return rows;
}

describe("subjectKey: what counts as the same subject", () => {
  test.each([
    ["RE: AWB 4417", "AWB 4417"],
    ["RE : TR: Re: AWB 4417", "awb 4417"],
    ["[EXTERNAL] RE: AWB  4417", "AWB 4417"],
    ["Réf : AWB 4417", "AWB 4417"],
    ["AW: WG: AWB 4417", "AWB 4417"],
  ])("%s is the same conversation as %s", (a, b) => {
    expect(t.subjectKey(a)).toBe(t.subjectKey(b));
  });

  test("anything else the person changed is a different subject", () => {
    expect(t.sameSubject("RE: AWB 4417 Import Douala", "DEMANDE DEVIS // CHARPENTE BOIS")).toBe(false);
    expect(t.sameSubject("AWB 4417", "AWB 4418")).toBe(false);
  });
});

describe("LIVE case MERGED: a new subject written inside an old chain is a new conversation", () => {
  const chain = dhlChain();
  const quote = row("quote-1", "thr-quote", "DEMANDE DEVIS // CHARPENTE BOIS",
    { inReplyTo: "dhl-6", refs: ["dhl-1", "dhl-4", "dhl-5", "dhl-6"] });
  const answer = row("supplier-1", "?", "RE: DEMANDE DEVIS // CHARPENTE BOIS",
    { inReplyTo: "quote-1", refs: ["dhl-1", "dhl-4", "dhl-5", "dhl-6", "quote-1"] });

  test("the staff member's quote request does not join the DHL conversation", () => {
    expect(t.pickConversation(arriving(quote), chain)).toBeNull();
  });

  test("the supplier's answer joins the quote request, not DHL", () => {
    expect(t.pickConversation(arriving(answer), [...chain, quote])).toBe("thr-quote");
  });

  test("the supplier's answer stays out of DHL even when the quote request was never stored", () => {
    // Sent from a phone, say, before Sent was synced: its only stored relatives are DHL's.
    expect(t.pickConversation(arriving(answer), chain)).toBeNull();
  });

  test("the next DHL reply still joins DHL", () => {
    const next = row("dhl-7", "?", "RE: AWB 4417 Import Douala", { inReplyTo: "dhl-6", refs: ["dhl-1", "dhl-6"] });
    expect(t.pickConversation(arriving(next), [...chain, quote])).toBe("thr-dhl");
  });
});

describe("LIVE case SPLIT: a trimmed References list still finds its conversation", () => {
  const chain = dhlChain("thr-dhl", 12);

  test("Outlook dropped the root; the parent is still found by In-Reply-To", () => {
    const trimmed = row("dhl-13", "?", "RE: AWB 4417 Import Douala", { inReplyTo: "dhl-12", refs: ["dhl-10", "dhl-11", "dhl-12"] });
    // The old rule keyed on References[0], a different root: a second thread.
    expect(t.threadKeyFor(arriving(trimmed))).not.toBe(t.threadKeyFor(arriving(chain[1])));
    expect(t.pickConversation(arriving(trimmed), chain)).toBe("thr-dhl");
  });

  test("with no In-Reply-To either, the nearest stored reference is enough", () => {
    const trimmed = row("dhl-13", "?", "RE: AWB 4417 Import Douala", { refs: ["dhl-11", "dhl-12"] });
    expect(t.pickConversation(arriving(trimmed), chain)).toBe("thr-dhl");
  });
});

describe("pickConversation: the rest of the ladder", () => {
  test("a reply stored before the message it answers pulls that message in", () => {
    const reply = row("r-2", "thr-early", "RE: Booking 88", { inReplyTo: "r-1", refs: ["r-1"] });
    const original = row("r-1", "?", "Booking 88");
    expect(t.pickConversation(arriving(original), [reply])).toBe("thr-early");
  });

  test("two answers to a message this mailbox never stored are one conversation", () => {
    const first = row("cc-1", "thr-cc", "RE: Rate sheet", { inReplyTo: "unseen", refs: ["unseen"] });
    const second = row("cc-2", "?", "RE: Rate sheet", { inReplyTo: "unseen", refs: ["unseen"] });
    expect(t.pickConversation(arriving(second), [first])).toBe("thr-cc");
  });

  test("but not when the message they answer IS stored under another subject", () => {
    const root = row("root", "thr-root", "Old subject");
    const a = row("a", "thr-a", "New subject", { inReplyTo: "root", refs: ["root"] });
    const b = row("b", "?", "New subject", { inReplyTo: "root", refs: ["root"] });
    expect(t.pickConversation(arriving(b), [root, a])).toBeNull();
  });

  test("Outlook's Thread-Index joins mail that carries no References", () => {
    const earlier = row("ti-1", "thr-ti", "Customs release", { guid: "abc" });
    const later = row("ti-2", "?", "RE: Customs release");
    expect(t.pickConversation(arriving(later), [earlier], { threadIndexGuid: "abc" })).toBe("thr-ti");
    expect(t.pickConversation({ ...arriving(later), subject: "Invoice" }, [earlier], { threadIndexGuid: "abc" })).toBeNull();
  });

  test("the same subject alone never joins anything", () => {
    const a = row("x-1", "thr-x", "RE: Invoice");
    const b = row("x-2", "?", "RE: Invoice");
    expect(t.pickConversation(arriving(b), [a])).toBeNull();
  });

  test("a new conversation's key can never meet a key from before the rule", () => {
    expect(t.conversationKeyFor({ messageIdHeader: "<n@x>" })).toBe("c:<n@x>");
  });
});

describe("groupConversations and planResort: re-sorting the mail already stored (MBX-03)", () => {
  /** Both LIVE cases in one mailbox, as they were stored under the old rule. */
  function mailbox() {
    const dhl = dhlChain("thr-A", 8);
    // The trimmed half of the DHL exchange, keyed on another root: thread B.
    const dhlLater = [
      row("dhl-9", "thr-B", "RE: AWB 4417 Import Douala", { inReplyTo: "dhl-8", refs: ["dhl-6", "dhl-7", "dhl-8"] }),
      row("dhl-10", "thr-B", "RE: AWB 4417 Import Douala", { inReplyTo: "dhl-9", refs: ["dhl-6", "dhl-7", "dhl-8", "dhl-9"] }),
    ];
    // The quote request and its answers, wrongly sitting in thread B too.
    const quote = [
      row("quote-1", "thr-B", "DEMANDE DEVIS // CHARPENTE BOIS", { inReplyTo: "dhl-10", refs: ["dhl-6", "dhl-9", "dhl-10"] }),
      row("supplier-1", "thr-B", "RE: DEMANDE DEVIS // CHARPENTE BOIS", { inReplyTo: "quote-1", refs: ["dhl-6", "dhl-10", "quote-1"] }),
      row("quote-2", "thr-B", "RE: DEMANDE DEVIS // CHARPENTE BOIS", { inReplyTo: "supplier-1", refs: ["dhl-6", "quote-1", "supplier-1"] }),
    ];
    const other = [row("solo", "thr-C", "Welcome pack")];
    return [...dhl, ...dhlLater, ...quote, ...other];
  }
  const threads = (over = {}) => new Map(["thr-A", "thr-B", "thr-C"].map((id) => [id, { worked: false, visibility: "TEAM", ...(over[id] || {}) }]));
  const ids = (list) => list.map((x) => x.replace("m-", ""));

  test("three conversations: DHL whole, the quote on its own, the rest untouched", () => {
    const groups = t.groupConversations(mailbox()).map(ids);
    expect(groups).toHaveLength(3);
    expect(groups[0]).toEqual(["dhl-1", "dhl-2", "dhl-3", "dhl-4", "dhl-5", "dhl-6", "dhl-7", "dhl-8", "dhl-9", "dhl-10"]);
    expect(groups[1]).toEqual(["quote-1", "supplier-1", "quote-2"]);
    expect(groups[2]).toEqual(["solo"]);
  });

  test("nobody worked on either: B empties into A and the quote starts clean", () => {
    const plan = t.planResort(mailbox(), threads());
    const to = Object.fromEntries(plan.moves.map((m) => [m.message.replace("m-", ""), m.to]));
    expect(to["dhl-9"]).toBe("thr-A");
    expect(to["dhl-10"]).toBe("thr-A");
    expect(to["quote-1"]).toBe("new:0");
    expect(plan.created).toEqual([{ ref: "new:0", source: "thr-B", messages: ["m-quote-1", "m-supplier-1", "m-quote-2"] }]);
    expect(plan.emptied).toEqual(["thr-B"]);
    expect(plan.moves.some((m) => m.from === "thr-C")).toBe(false);
    expect(plan.kept).toBe(0);
  });

  test("B was worked on (say, linked to a record): B becomes DHL's home, A empties into it, the quote still leaves", () => {
    const plan = t.planResort(mailbox(), threads({ "thr-B": { worked: true } }));
    expect(plan.moves.filter((m) => m.from === "thr-A").every((m) => m.to === "thr-B")).toBe(true);
    expect(plan.moves.filter((m) => m.from === "thr-B" && m.to === "thr-A")).toHaveLength(0);
    expect(plan.created).toHaveLength(1);
    expect(plan.created[0].messages).toHaveLength(3);
    expect(plan.emptied).toEqual(["thr-A"]);
  });

  test("both were worked on: they stay side by side, nothing chooses between two links", () => {
    const plan = t.planResort(mailbox(), threads({ "thr-A": { worked: true }, "thr-B": { worked: true } }));
    expect(plan.moves.some((m) => /dhl/.test(m.message))).toBe(false);
    expect(plan.created[0].messages).toHaveLength(3);
    expect(plan.emptied).toEqual([]);
  });

  test("a message never moves to a conversation seen by different people", () => {
    const plan = t.planResort(mailbox(), threads({ "thr-B": { visibility: "PRIVATE" } }));
    expect(plan.moves.some((m) => m.from === "thr-B" && m.to === "thr-A")).toBe(false);
    expect(plan.kept).toBe(2);
    // The quote still leaves for a new conversation, which keeps B's visibility.
    expect(plan.created[0].source).toBe("thr-B");
  });

  test("a mailbox already sorted by the rule plans nothing", () => {
    const rows = mailbox().map((r) => {
      if (/quote|supplier/.test(r.email_message_id)) return { ...r, email_thread_id: "thr-Q" };
      if (r.email_thread_id === "thr-B") return { ...r, email_thread_id: "thr-A" };
      return r;
    });
    const plan = t.planResort(rows, new Map([...threads(), ["thr-Q", { worked: false, visibility: "TEAM" }]]));
    expect(plan.moves).toEqual([]);
    expect(plan.groups).toBe(3);
  });
});

describe("Thread-Index (MS-OXOMSG 2.2.1.3)", () => {
  const guid = Buffer.from("00112233445566778899aabbccddeeff", "hex");

  test("a new conversation's index is 22 bytes: start time, then its GUID", () => {
    const v = t.newThreadIndex(new Date("2026-12-07T10:00:00Z"), guid);
    const p = t.parseThreadIndex(v);
    expect(Buffer.from(v, "base64")).toHaveLength(22);
    expect(Buffer.from(v, "base64")[0]).toBe(0x01);
    expect(p.guid).toBe("00112233445566778899aabbccddeeff");
    expect(p.replies).toBe(0);
  });

  test("a reply's index is its parent's plus one 5-byte block, same GUID", () => {
    const parent = t.newThreadIndex(new Date("2026-12-07T10:00:00Z"), guid);
    const child = t.childThreadIndex(parent, new Date("2026-12-08T10:00:00Z"), 7);
    const raw = Buffer.from(child, "base64");
    expect(raw).toHaveLength(27);
    expect(raw.subarray(0, 22).equals(Buffer.from(parent, "base64"))).toBe(true);
    expect(t.parseThreadIndex(child).guid).toBe(t.parseThreadIndex(parent).guid);
    expect(t.parseThreadIndex(child).replies).toBe(1);
  });

  test("a header that is not a Thread-Index is no index", () => {
    expect(t.parseThreadIndex("not base64 at all !!")).toBeNull();
    expect(t.parseThreadIndex(Buffer.alloc(10).toString("base64"))).toBeNull();
    expect(t.parseThreadIndex(null)).toBeNull();
  });

  test("read from mailparser's header Map or a plain object", () => {
    expect(t.headerValue(new Map([["thread-index", "AQ=="]]), "Thread-Index")).toBe("AQ==");
    expect(t.headerValue({ "Thread-Index": "AQ==" }, "thread-index")).toBe("AQ==");
    expect(t.headerValue(null, "thread-index")).toBeNull();
  });
});

describe("outgoingThreadHeaders: mail Praxis sends files where Praxis files it (MBX-04)", () => {
  const outlookParent = {
    message_id_header: "<dhl-6@mail.test>", references_header: ["<dhl-1@mail.test>", "<dhl-5@mail.test>"],
    subject: "RE: AWB 4417 Import Douala",
    thread_index: t.newThreadIndex(new Date("2026-12-01T09:00:00Z"), Buffer.alloc(16, 9)),
  };

  test("a reply continues the parent's chain and its Outlook conversation", () => {
    const h = t.outgoingThreadHeaders({ parent: outlookParent, subject: "RE: AWB 4417 Import Douala" });
    expect(h.inReplyTo).toBe("<dhl-6@mail.test>");
    expect(h.references).toEqual(["<dhl-1@mail.test>", "<dhl-5@mail.test>", "<dhl-6@mail.test>"]);
    expect(h.threadTopic).toBe("AWB 4417 Import Douala");
    expect(t.parseThreadIndex(h.threadIndex).guid).toBe(t.parseThreadIndex(outlookParent.thread_index).guid);
    expect(t.parseThreadIndex(h.threadIndex).replies).toBe(1);
  });

  test("a changed subject is a new Outlook conversation on the recipient's side too", () => {
    const h = t.outgoingThreadHeaders({ parent: outlookParent, subject: "DEMANDE DEVIS // CHARPENTE BOIS" });
    expect(h.threadTopic).toBe("DEMANDE DEVIS // CHARPENTE BOIS");
    expect(t.parseThreadIndex(h.threadIndex).guid).not.toBe(t.parseThreadIndex(outlookParent.thread_index).guid);
    expect(t.parseThreadIndex(h.threadIndex).replies).toBe(0);
  });

  test("a reply to mail with no Thread-Index sends none, so Outlook relies on References", () => {
    const h = t.outgoingThreadHeaders({ parent: { ...outlookParent, thread_index: null }, subject: "RE: AWB 4417 Import Douala" });
    expect(h.threadIndex).toBeNull();
    expect(h.inReplyTo).toBe("<dhl-6@mail.test>");
  });

  test("a new message starts its own conversation", () => {
    const h = t.outgoingThreadHeaders({ parent: null, subject: "Rate request" });
    expect(h.inReplyTo).toBeNull();
    expect(h.references).toEqual([]);
    expect(t.parseThreadIndex(h.threadIndex).replies).toBe(0);
  });

  test("a long References list keeps its first id and the latest ones", () => {
    const refs = Array.from({ length: 40 }, (_, i) => `<r${i}@mail.test>`);
    const h = t.outgoingThreadHeaders({ parent: { ...outlookParent, references_header: refs }, subject: outlookParent.subject });
    expect(h.references).toHaveLength(20);
    expect(h.references[0]).toBe("<r0@mail.test>");
    expect(h.references[19]).toBe("<dhl-6@mail.test>");
  });
});

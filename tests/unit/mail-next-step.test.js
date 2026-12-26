/**
 * The summary and the one thing left to do (MAI-11), the names on a
 * conversation's To, Cc and Bcc lines (MAI-01), and the order each person chose
 * for each folder (MAI-03).
 */
"use strict";

const { splitNext } = require("../../src/modules/mail/assist/assist.service");
const threads = require("../../src/modules/mail/mail/thread.repo");
const preferences = require("../../src/modules/preference/preference.service");
const { validateMail } = require("../../src/modules/preference/preference.validator");

describe("the next step is read off the last line of the summary", () => {
  test("in either language, however the model decorates it", () => {
    expect(splitNext("They ask for the packing list.\nNEXT: Send the packing list to Kribi Foods by 24/12."))
      .toEqual({ summary: "They ask for the packing list.", next_action: "Send the packing list to Kribi Foods by 24/12." });
    expect(splitNext("Ils attendent la cotation.\n\n**NEXT:** Envoyer la cotation."))
      .toEqual({ summary: "Ils attendent la cotation.", next_action: "Envoyer la cotation." });
  });

  test("nothing to do is nothing, not a step called none", () => {
    for (const none of ["none", "None.", "aucune", "Rien"]) {
      expect(splitNext(`All settled.\nNEXT: ${none}`)).toEqual({ summary: "All settled.", next_action: null });
    }
  });

  test("a summary written before the rule reads as it always did", () => {
    expect(splitNext("The next step was agreed: next: week.")).toEqual({ summary: "The next step was agreed: next: week.", next_action: null });
    expect(splitNext(null)).toEqual({ summary: "", next_action: null });
  });
});

test("each address of a conversation is given the name we know it by", async () => {
  const c = {
    asked: null,
    query: async (text, params) => {
      if (/unnest/.test(text)) { c.asked = params[0]; return { rows: [{ address: "ops@ours.cm", name: "Operations" }, { address: "new@x.cm", name: null }] }; }
      if (/FROM email_message m/.test(text)) {
        return { rows: [{ from_address: "Buyer@kribi.cm", from_name: "Estelle Bikai", to_address: ["ops@ours.cm"], cc_address: ["buyer@kribi.cm", "new@x.cm"], bcc_address: null }] };
      }
      return { rows: [{ email_thread_id: "t1" }] };
    },
  };
  const t = await threads.getThread(c, "u1", "t1");
  expect(c.asked).toEqual(["ops@ours.cm", "new@x.cm"]);
  expect(t.names).toEqual({ "buyer@kribi.cm": "Estelle Bikai", "ops@ours.cm": "Operations" });
});

describe("the order chosen for a folder", () => {
  const store = (value) => {
    const c = {
      value,
      query: async (text, params) => {
        if (/INSERT INTO user_preference/.test(text)) c.value = JSON.parse(params[3]);
        if (/DELETE FROM user_preference/.test(text)) c.value = null;
        return { rows: c.value ? [{ key: "arrange", value: c.value }] : [] };
      },
    };
    return c;
  };

  test("arranging Sent keeps how the Inbox was; null clears both", async () => {
    const c = store({ INBOX: { sort: "from", dir: "asc" } });
    expect(await preferences.setMail(c, { userId: "u1", arrange: { SENT: { sort: "to", dir: "asc" } } }))
      .toEqual({ arrange: { INBOX: { sort: "from", dir: "asc" }, SENT: { sort: "to", dir: "asc" } }, folded: null });
    expect(await preferences.setMail(c, { userId: "u1", arrange: null })).toEqual({ arrange: null, folded: null });
  });

  test("a word the list does not know is refused", () => {
    const answer = (body) => {
      let status = 200;
      validateMail({ body }, { status: (s) => { status = s; return { json: () => {} }; } }, () => {});
      return status;
    };
    expect(answer({ arrange: { INBOX: { sort: "size", dir: "asc" } } })).toBe(422);
    expect(answer({ arrange: { OUTBOX: { sort: "date", dir: "asc" } } })).toBe(422);
    expect(answer({ arrange: { INBOX: { sort: "date", dir: "asc" } } })).toBe(200);
  });
});

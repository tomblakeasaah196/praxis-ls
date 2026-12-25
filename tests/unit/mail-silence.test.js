/**
 * Forty-eight hours of silence (MAI-09, owner 23/12/2026): who is reminded,
 * when, and how the sweep never becomes the flood of 25 Nov 2026.
 */
"use strict";

let mockSetting = null;
jest.mock("../../src/shared/config/settings", () => ({ getSetting: jest.fn(async (_c, _s, _k, fallback) => mockSetting || fallback) }));
jest.mock("../../src/modules/notification/notification.service", () => ({ notify: jest.fn(async () => ({ notification_id: "n-1" })) }));

const { notify } = require("../../src/modules/notification/notification.service");
const silence = require("../../src/modules/mail/triage/silence.service");

const OFFICE = [1, 2, 3, 4, 5].map((d) => ({ day_of_week: d, opens_at: "08:00", closes_at: "17:00", timezone: "Africa/Douala" }));
// Wednesday 25 Nov 2026, 10:00 in Douala (UTC+1).
const WEDNESDAY = new Date("2026-11-25T09:00:00Z");

const silent = (n, over = {}) => ({
  email_thread_id: `t${n}`, email_message_id: `m${n}`, message_id_header: `<${n}@x>`, subject: `Offer ${n}`,
  direction: "OUT", received_at: "2026-11-23T08:00:00Z", user_id: "u1", managers: [], company: "Kribi Foods", ...over,
});

function client(rows, { holidays = [] } = {}) {
  const calls = [];
  return {
    calls,
    query: async (text, params) => {
      calls.push({ text, params });
      if (/FROM business_hours/.test(text)) return { rows: OFFICE };
      if (/FROM business_holiday/.test(text)) return { rows: holidays };
      if (/FROM email_connection$/.test(text)) return { rows: [{ address: "sales@ours.cm", shared: true }, { address: "ceo@gmail.com", shared: false }] };
      if (/AS managers/.test(text)) return { rows };
      return { rows: [] };
    },
    kept: () => calls.filter((c) => /INSERT INTO email_followup/.test(c.text)),
    asked: () => calls.find((c) => /AS managers/.test(c.text)),
  };
}

beforeEach(() => { notify.mockClear(); mockSetting = null; });

describe("who is told, and what", () => {
  test("the client has not answered us: the writer, with a follow-up ready to open", async () => {
    const c = client([silent(1)]);
    expect(await silence.sweep(c, { now: WEDNESDAY })).toMatchObject({ reminded: 1 });
    expect(notify).toHaveBeenCalledWith(c, expect.objectContaining({
      userId: "u1", title: "Kribi Foods has not answered for 48 hours",
      body: expect.stringContaining("«Offer 1»"), url: "/comms/mail?thread=t1&followup=1",
    }));
  });

  test("we have not answered the client: the person whose mailbox it is", async () => {
    await silence.sweep(client([silent(1, { direction: "IN" })]), { now: WEDNESDAY });
    expect(notify.mock.calls[0][1]).toMatchObject({ title: "Kribi Foods is waiting for an answer", url: "/comms/mail?thread=t1" });
  });

  test("nobody in particular: the mailbox's managers", async () => {
    await silence.sweep(client([silent(1, { user_id: null, managers: ["m1", "m2"] })]), { now: WEDNESDAY });
    expect(notify.mock.calls.map((x) => x[1].userId)).toEqual(["m1", "m2"]);
  });
});

describe("what keeps it from becoming noise", () => {
  test("ONCE PER SILENCE: a row is kept, and the query leaves out what has one", async () => {
    const c = client([silent(1)]);
    await silence.sweep(c, { now: WEDNESDAY });
    expect(c.kept()).toHaveLength(1);
    expect(c.asked().text).toMatch(/NOT EXISTS \(SELECT 1 FROM email_followup f[\s\S]*f\.created_at > last\.received_at/);
  });

  test("only a client's or a lead's, only this week's, only what crossed the company's edge", async () => {
    const c = client([]);
    await silence.sweep(c, { now: WEDNESDAY });
    const { text, params } = c.asked();
    expect(text).toMatch(/t\.entity_ref ~ '\^\(client\|lead\|dossier\):'/);
    expect(params).toEqual([WEDNESDAY, 48, 7, ["sales@ours.cm", "ceo@gmail.com"], ["ours.cm"]]);
  });

  test("MANY AT ONCE ARE ONE SUMMARY, which names them", async () => {
    const c = client([1, 2, 3, 4].map((n) => silent(n, { company: `Client ${n}`, direction: n === 4 ? "IN" : "OUT" })));
    await silence.sweep(c, { now: WEDNESDAY });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][1]).toMatchObject({
      title: "4 client conversations are waiting",
      body: "3 emails of yours have no answer. 1 client email waits for your answer. Clients: Client 1, Client 2, Client 3, Client 4.",
      url: "/comms/mail",
    });
    expect(c.kept()).toHaveLength(4);
  });

  test("one email in two of our mailboxes is one reminder", async () => {
    const c = client([silent(1), silent(2, { message_id_header: "<1@x>" })]);
    await silence.sweep(c, { now: WEDNESDAY });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(c.kept()).toHaveLength(2);
  });

  test("not at night, not at the weekend, not on a holiday", async () => {
    for (const [now, holidays] of [
      [new Date("2026-11-25T05:00:00Z"), []],
      [new Date("2026-11-25T18:00:00Z"), []],
      [new Date("2026-11-28T09:00:00Z"), []],
      [WEDNESDAY, [{ holiday_on: "2026-11-25" }]],
    ]) {
      const c = client([silent(1)], { holidays });
      expect(await silence.sweep(c, { now })).toMatchObject({ reminded: 0, skipped: "office closed" });
      expect(c.asked()).toBeUndefined();
    }
  });

  test("the company can change the hours, or turn it off with 0", async () => {
    mockSetting = { hours: 24 };
    const c = client([silent(1)]);
    await silence.sweep(c, { now: WEDNESDAY });
    expect(c.asked().params[1]).toBe(24);
    expect(notify.mock.calls[0][1].title).toMatch(/24 hours/);
    mockSetting = { hours: 0 };
    expect(await silence.sweep(client([silent(1)]), { now: WEDNESDAY })).toEqual({ reminded: 0, skipped: "off" });
  });

  test("a reminder that cannot be delivered does not stop the others, or come back", async () => {
    notify.mockRejectedValueOnce(new Error("down"));
    const c = client([silent(1), silent(2, { user_id: "u2" })]);
    expect((await silence.sweep(c, { now: WEDNESDAY })).reminded).toBe(1);
    expect(c.kept()).toHaveLength(2);
  });

  test("it reminds and never sends", () => {
    const src = require("fs").readFileSync(require.resolve("../../src/modules/mail/triage/silence.service"), "utf8");
    expect(src).not.toMatch(/outbox|send_queue|\.send\(/);
  });
});

describe("the email of that reminder, as a person reads it", () => {
  const { compose } = require("../../src/shared/notifications/mail/compose");
  const read = (sent, lang) => compose({
    alert: { ...sent, linkUrl: sent.url, category: "comms", record: null },
    lang, tz: "Africa/Douala", origin: "https://acme.app.test", company: "Acme Freight",
  });
  const sent = async (rows) => { await silence.sweep(client(rows), { now: WEDNESDAY }); return notify.mock.calls[0][1]; };

  test("never claims the person planned it: it says who has not answered, and offers the follow-up", async () => {
    const m = await sent([silent(1)]);
    const en = read(m, "en");
    expect(en.heading).toBe("Kribi Foods has not answered for 48 hours");
    expect(en.lead.join(" ")).toBe('Your email "Offer 1" has no answer yet. Open it to send a follow-up.');
    expect(en.action).toEqual({ href: "https://acme.app.test/comms/mail?thread=t1&followup=1", label: "Write a Follow-Up" });
    expect(read(m, "fr").heading).toBe("Kribi Foods n'a pas répondu depuis 48 heures");
  });

  test("lists several, each with whose turn it is", async () => {
    const m = await sent([1, 2, 3, 4].map((n) => silent(n, { company: `Client ${n}`, direction: n === 4 ? "IN" : "OUT" })));
    const en = read(m, "en");
    expect(en.heading).toBe("4 client conversations are waiting");
    expect(en.list.items).toEqual(["Client 1, Offer 1: no answer from them", "Client 2, Offer 2: no answer from them", "Client 3, Offer 3: no answer from them", "Client 4, Offer 4: waiting for your answer"]);
    expect(en.action.label).toBe("Open the Inbox");
  });
});

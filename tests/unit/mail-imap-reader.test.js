"use strict";

/**
 * Many originals from one mailbox, over one connection (year-end review,
 * MLB-05): `ImapSmtpProvider.reader()` and `body.service.sourceReader()`,
 * with the real imapflow client against a mail server on this machine.
 *
 * What it holds down: the mail server is signed in to once and never twice at
 * the same time; and what is read is what a connection per email would have
 * read, whatever the line does in between.
 */

const { FakeImap } = require("../helpers/fake-imap");
const { ImapSmtpProvider } = require("../../src/modules/mail/mail/providers/imapSmtp.provider");

const id = (n) => `<mail-${n}@client.test>`;
const source = (n) => `Message-ID: ${id(n)}\r\nSubject: Mail ${n}\r\n\r\nWords of ${n}`;
const folder = (...ns) => Object.fromEntries(ns.map((n) => [id(n), source(n)]));
const TEN = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

let server;
const mailbox = async (options) => {
  server = new FakeImap(options);
  return new ImapSmtpProvider({
    email_address: "ops@acme.test", auth_user: "ops@acme.test", password: "not-a-real-one",
    imap_host: "127.0.0.1", imap_port: await server.start(), imap_secure: false,
  });
};
/** What each read gave: its text, null when the server has no such mail, or "refused". */
const readAll = async (reader, asked) => {
  const out = [];
  for (const [n, folderPath] of asked) {
    out.push(await reader.getRawMessage(id(n), { folderPath }).then((b) => b && b.toString(), () => "refused"));
  }
  return out;
};

afterEach(async () => { if (server) await server.stop(); server = null; });

describe("one mailbox read over one connection", () => {
  test("ten emails, one sign-in, and the same bytes as ten connections would give", async () => {
    const box = await mailbox({ folders: { INBOX: folder(...TEN) } });
    const reader = box.reader();
    const together = await readAll(reader, TEN.map((n) => [n]));
    await reader.close();
    expect([server.connections, server.mostAtOnce]).toEqual([1, 1]);

    const apart = [];
    for (const n of TEN) apart.push((await box.getRawMessage(id(n))).toString());
    expect(together).toEqual(apart);
    expect(server.connections).toBe(11);
  });

  test("each email in the folder it was synced from, then the inbox, and null for one the server no longer has", async () => {
    const box = await mailbox({ folders: { INBOX: folder(1, 4), Archive: folder(2) } });
    const reader = box.reader();
    await expect(readAll(reader, [[2, "Archive"], [1, "INBOX"], [4, "A Folder Since Removed"], [3, "Archive"], [1]]))
      .resolves.toEqual([source(2), source(1), source(4), null, source(1)]);
    await reader.close();
    expect(server.connections).toBe(1);
  });

  test("a line dropped between two emails is opened again, and no email is lost to it", async () => {
    const box = await mailbox({ folders: { INBOX: folder(...TEN) }, hangsUp: (search) => search === 4 });
    const reader = box.reader();
    await expect(readAll(reader, TEN.map((n) => [n]))).resolves.toEqual(TEN.map(source));
    await reader.close();
    expect(server.connections).toBe(2);
    expect(server.mostAtOnce).toBe(1);
  });

  test("an email that fails on a connection of its own is given up on, and the next ones are still read", async () => {
    // The 2nd email drops the line, and drops the new one opened for it too.
    const box = await mailbox({ folders: { INBOX: folder(1, 2, 3) }, hangsUp: (search) => search === 2 || search === 3 });
    const reader = box.reader();
    const [one, two, three] = await readAll(reader, [[1], [2], [3]]);
    await reader.close();
    expect([one, three]).toEqual([source(1), source(3)]);
    expect([null, "refused"]).toContain(two);
    expect(server.connections).toBe(3);
  });

  test("a server that will not let us in is asked three times, not once per email", async () => {
    const box = await mailbox({ folders: { INBOX: folder(...TEN) }, refuses: () => true });
    const reader = box.reader();
    await expect(readAll(reader, TEN.map((n) => [n]))).resolves.toEqual(TEN.map(() => "refused"));
    await reader.close();
    // And none is left open behind the refusal: stopping the server would wait for it.
    expect(server.connections).toBe(3);
  });

  test("a server that was refusing and no longer does is read from there on", async () => {
    const box = await mailbox({ folders: { INBOX: folder(1, 2, 3) }, refuses: (connection) => connection < 3 });
    const reader = box.reader();
    await expect(readAll(reader, [[1], [2], [3]])).resolves.toEqual(["refused", "refused", source(3)]);
    await reader.close();
  });

  test("nothing read, nothing opened", async () => {
    const box = await mailbox({ folders: { INBOX: {} } });
    const reader = box.reader();
    await expect(reader.getRawMessage(null)).resolves.toBeNull();
    await reader.close();
    expect(server.connections).toBe(0);
  });
});

describe("the emails of a certified copy, read through the mailboxes that hold them", () => {
  const mailRepo = require("../../src/modules/mail/mail/mail.repo");
  const mailService = require("../../src/modules/mail/mail/mail.service");
  const { sourceReader } = require("../../src/modules/mail/mail/body.service");

  /** Rows by id, and how many database connections are out at any moment. */
  const lent = { now: 0 };
  const rows = {};
  const run = async (fn) => {
    lent.now += 1;
    try {
      return await fn({ query: async (_sql, [key]) => ({ rows: rows[key] ? [rows[key]] : [] }) });
    } finally {
      lent.now -= 1;
    }
  };
  const row = (n, over = {}) => ({
    email_message_id: `m${n}`, email_connection_id: "box", direction: "IN", provider_folder: "INBOX", external_message_id: id(n), ...over,
  });

  beforeEach(() => {
    for (const key of Object.keys(rows)) delete rows[key];
    jest.spyOn(mailRepo, "getConnection").mockImplementation(async (_c, key) => ({ email_connection_id: key, status: key === "off" ? "DISABLED" : "ACTIVE" }));
  });
  afterEach(() => jest.restoreAllMocks());

  test("the mailbox is opened once, and no database connection is held while its server answers", async () => {
    const box = await mailbox({ folders: { INBOX: folder(1, 2, 3) } });
    const read = box._findSource.bind(box);
    const heldWhileReading = [];
    box._findSource = (...args) => { heldWhileReading.push(lent.now); return read(...args); };
    jest.spyOn(mailService, "resolveAdapter").mockResolvedValue(box);
    for (const n of [1, 2, 3]) rows[`m${n}`] = row(n);
    const reader = sourceReader(run);
    const got = [];
    for (const n of [1, 2, 3]) got.push(String(await reader.read(`m${n}`)));
    await reader.close();
    expect(got).toEqual([source(1), source(2), source(3)]);
    expect(server.connections).toBe(1);
    expect(heldWhileReading).toEqual([0, 0, 0]);
    expect(server.open).toBeLessThanOrEqual(1);
  });

  test("a provider asked over the web is asked email by email, as before", async () => {
    const getRawMessage = jest.fn(async (key) => Buffer.from(`raw ${key}`));
    jest.spyOn(mailService, "resolveAdapter").mockResolvedValue({ getRawMessage });
    rows.m1 = row(1);
    rows.m2 = row(2, { provider_folder: "Label_7" });
    const reader = sourceReader(run);
    expect(String(await reader.read("m1"))).toBe(`raw ${id(1)}`);
    expect(String(await reader.read("m2"))).toBe(`raw ${id(2)}`);
    await reader.close();
    expect(getRawMessage).toHaveBeenLastCalledWith(id(2), { folderPath: "Label_7" });
  });

  test("an original that cannot be had is null and never an error; an email that is not ours is one", async () => {
    jest.spyOn(mailService, "resolveAdapter").mockResolvedValue({ getRawMessage: async () => { throw new Error("token revoked"); } });
    rows.m1 = row(1);
    rows.m2 = row(2, { external_message_id: null });
    rows.m3 = row(3, { email_connection_id: "off" });
    const reader = sourceReader(run);
    for (const key of ["m1", "m2", "m3"]) await expect(reader.read(key)).resolves.toBeNull();
    await expect(reader.read("gone")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await reader.close();
  });
});

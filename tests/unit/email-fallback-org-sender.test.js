"use strict";

/**
 * The fallback sender speaks for the organisation (owner decision, 3 Dec 2026).
 *
 * An organisation with no email of its own sends its password resets, invites
 * and notifications through the Praxis fallback. Those now read
 * "<organisation> via Praxis LS" and reply to the organisation's own contact
 * address. The address stays the fallback's configured From, and a tenant with
 * its own SMTP is untouched.
 */

jest.mock("../../src/services/email.repo", () => ({
  identityFor: jest.fn(),
  identityForSection: jest.fn(),
  recordSend: jest.fn(),
}));
jest.mock("../../src/shared/config/settings", () => ({
  getSetting: jest.fn(),
}));
jest.mock("../../src/modules/security/setting/setting.service", () => ({
  readSecret: jest.fn(),
}));
jest.mock("../../src/services/platform/mail-fallback.service", () => ({
  resolve: jest.fn(),
}));

const emailRepo = require("../../src/services/email.repo");
const { getSetting } = require("../../src/shared/config/settings");
const settingService = require("../../src/modules/security/setting/setting.service");
const mailFallback = require("../../src/services/platform/mail-fallback.service");
const { resolveMail, send } = require("../../src/services/email.service");
const MailComposer = require("nodemailer/lib/mail-composer");

/** The fallback as configured in the Platform Console: a real mailbox on the host. */
const FB = {
  from: "admin@example.com",
  support_from: "support@example.com",
  from_name: "Praxis Logistics Solutions",
  reply_to: "admin@example.com",
  fallback_domain: "example.com",
  smtp_host: "mail.example.com",
  smtp_port: 465,
  smtp_user: "admin@example.com",
  smtp_pass: "fb-pass",
  source: "platform",
};
const ENTITY_ID = "6f1c2b9e-1d2c-4f7a-9a51-0c2d3e4f5a6b";

/** A tenant client whose corporate_entity read answers `row` (or nothing). */
function clientWith(row) {
  return { query: jest.fn(async () => ({ rows: row ? [row] : [] })) };
}

/** The From and Reply-To header lines exactly as the mailer would write them. */
function headersOf(mail) {
  return new Promise((resolve, reject) => {
    new MailComposer({ to: "user@example.org", subject: "s", text: "t", ...mail })
      .compile()
      .build((err, msg) => {
        if (err) return reject(err);
        const head = String(msg).split("\r\n\r\n")[0].replace(/\r\n\s+/g, " ");
        resolve(Object.fromEntries(
          head.split("\r\n").filter((l) => /^(From|Reply-To):/.test(l)).map((l) => [l.split(":")[0], l.slice(l.indexOf(":") + 1).trim()]),
        ));
      });
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  emailRepo.identityFor.mockResolvedValue(null);
  emailRepo.identityForSection.mockResolvedValue(null);
  emailRepo.recordSend.mockResolvedValue({});
  getSetting.mockResolvedValue({});
  settingService.readSecret.mockResolvedValue(null);
  mailFallback.resolve.mockResolvedValue(FB);
});

describe("fallback tier: the organisation's name and contact", () => {
  test("reads '<organisation> via Praxis LS' from the configured address, replying to the organisation", async () => {
    const client = clientWith({ trading_name: "SmartLS", legal_name: "SmartLS Group SARL", email: "contact@smartls.example" });
    const cfg = await resolveMail(client, { purpose: "NOTIFICATIONS" });
    expect(cfg.from).toBe('"SmartLS via Praxis LS" <admin@example.com>');
    expect(cfg.reply_to).toBe("contact@smartls.example");
    expect(cfg.sender_source).toBe("fallback");
    // The relay is still asked to send as its own mailbox.
    expect(cfg.smtp_host).toBe("mail.example.com");
  });

  test("uses the legal name when there is no trading name", async () => {
    const cfg = await resolveMail(clientWith({ trading_name: " ", legal_name: "Acme Logistics SA", email: null }), {});
    expect(cfg.from).toBe('"Acme Logistics SA via Praxis LS" <admin@example.com>');
  });

  test("SUPPORT keeps its own fallback address, with the organisation's name", async () => {
    const cfg = await resolveMail(clientWith({ trading_name: "SmartLS", email: null }), { purpose: "SUPPORT" });
    expect(cfg.from).toBe('"SmartLS via Praxis LS" <support@example.com>');
  });

  test("no contact email on file: replies go to the fallback's own reply-to", async () => {
    const cfg = await resolveMail(clientWith({ trading_name: "SmartLS", email: null }), {});
    expect(cfg.reply_to).toBe("admin@example.com");
  });

  test("a contact email that is not an address is ignored", async () => {
    const cfg = await resolveMail(clientWith({ trading_name: "SmartLS", email: "call us" }), {});
    expect(cfg.reply_to).toBe("admin@example.com");
  });

  test("no organisation on file: the fallback's own name and reply-to, as before", async () => {
    const cfg = await resolveMail(clientWith(null), {});
    expect(cfg.from).toBe('"Praxis Logistics Solutions" <admin@example.com>');
    expect(cfg.reply_to).toBe("admin@example.com");
  });

  test("a failed profile read never fails the send", async () => {
    const client = { query: jest.fn(async () => { throw new Error("relation does not exist"); }) };
    const cfg = await resolveMail(client, {});
    expect(cfg.from).toBe('"Praxis Logistics Solutions" <admin@example.com>');
  });

  test("the send's own entity is the one asked for; a malformed id is not sent to Postgres", async () => {
    const client = clientWith({ trading_name: "SmartLS Gabon", email: null });
    await resolveMail(client, { entityId: ENTITY_ID });
    expect(client.query.mock.calls[0][1]).toEqual([ENTITY_ID]);
    await resolveMail(client, { entityId: "not-a-uuid'; drop table x" });
    expect(client.query.mock.calls[1][1]).toEqual([]);
  });

  test("a caller's own Reply-To still wins", async () => {
    const client = clientWith({ trading_name: "SmartLS", email: "contact@smartls.example" });
    const tx = { sendMail: jest.fn(async () => ({ messageId: "m" })) };
    await send(client, { to: "user@example.org", subject: "s", replyTo: "desk@smartls.example", signature: "none" }, tx);
    expect(tx.sendMail.mock.calls[0][0]).toMatchObject({
      from: '"SmartLS via Praxis LS" <admin@example.com>',
      replyTo: "desk@smartls.example",
    });
  });
});

describe("tenant tier is unchanged", () => {
  test("own SMTP: its own From, no 'via', no organisation read", async () => {
    getSetting.mockResolvedValue({ smtp_host: "smtp.smartls.example", smtp_port: 465, smtp_user: "support@smartls.example" });
    const client = clientWith({ trading_name: "SmartLS", email: "contact@smartls.example" });
    const cfg = await resolveMail(client, {});
    expect(cfg.from).toBe("support@smartls.example");
    expect(cfg.reply_to).toBeNull();
    expect(mailFallback.resolve).not.toHaveBeenCalled();
    expect(client.query).not.toHaveBeenCalled();
  });
});

describe("the organisation's name in the header", () => {
  test("quotes, angle brackets and line breaks cannot break out of the display name", async () => {
    const cfg = await resolveMail(
      clientWith({ trading_name: 'Evil" <x@evil.example>\r\nBcc: all@example.org', email: null }), {},
    );
    expect(cfg.from).toBe('"Evil x@evil.example Bcc: all@example.org via Praxis LS" <admin@example.com>');
    const h = await headersOf({ from: cfg.from });
    expect(h.From).toMatch(/<admin@example\.com>$/);
    expect(Object.keys(h)).toEqual(["From"]);
  });

  test("non-ASCII names are RFC 2047 encoded by the mailer and survive intact", async () => {
    const cfg = await resolveMail(clientWith({ trading_name: "Société Générale de Transit", email: null }), {});
    const h = await headersOf({ from: cfg.from });
    expect(h.From).toMatch(/^=\?UTF-8\?Q\?/);
    expect(h.From).toMatch(/<admin@example\.com>$/);
    const decoded = h.From.replace(/\s*<.*$/, "").split(/\s+/)
      .map((w) => w.replace(/^=\?UTF-8\?Q\?(.*)\?=$/, "$1").replace(/_/g, " ")
        .replace(/=([0-9A-F]{2})/g, (_, x) => `%${x}`))
      .join("");
    expect(decodeURIComponent(decoded)).toBe("Société Générale de Transit via Praxis LS");
  });

  test("a long name is capped, so the address stays visible", async () => {
    const cfg = await resolveMail(clientWith({ trading_name: "A".repeat(200), email: null }), {});
    expect(cfg.from).toBe(`"${"A".repeat(60)} via Praxis LS" <admin@example.com>`);
  });
});

"use strict";

/**
 * The tenant tier answers its own From (3 Dec 2026).
 *
 * A tenant saved its own SMTP (host, port, sign-in, password) on a System Email
 * screen that had no From field. resolveMail then fell through to the Praxis
 * no-reply address, the tenant's own server refused to send as it
 * (`550 5.7.1 Sender is not allowed to relay emails`), and every message failed,
 * password resets included.
 *
 * Now: on the tenant tier a missing From is the sign-in when the sign-in is an
 * address, and a named configuration error when it is not. It is never the
 * Praxis address. The fallback tier is unchanged.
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
jest.mock("nodemailer", () => ({
  createTransport: jest.fn(() => ({ verify: jest.fn(async () => true) })),
}));

const emailRepo = require("../../src/services/email.repo");
const { getSetting } = require("../../src/shared/config/settings");
const settingService = require("../../src/modules/security/setting/setting.service");
const mailFallback = require("../../src/services/platform/mail-fallback.service");
const { resolveMail, send, verifyTransport } = require("../../src/services/email.service");

const client = { query: jest.fn() };
const FB = {
  from: "no-reply@praxisls.com",
  support_from: "support@praxisls.com",
  from_name: null,
  reply_to: null,
  fallback_domain: "praxisls.com",
  smtp_host: "mail.praxisls.com",
  smtp_port: 587,
  smtp_user: "relay",
  smtp_pass: "fb-pass",
  source: "platform",
};
/** The SmartLS shape: own host and sign-in, no From. */
const OWN_SMTP = {
  smtp_host: "smtp.example.com",
  smtp_port: 465,
  smtp_user: "support@example.com",
};

beforeEach(() => {
  jest.clearAllMocks();
  emailRepo.identityFor.mockResolvedValue(null);
  emailRepo.identityForSection.mockResolvedValue(null);
  emailRepo.recordSend.mockResolvedValue({});
  getSetting.mockResolvedValue({});
  settingService.readSecret.mockResolvedValue("secret");
  mailFallback.resolve.mockResolvedValue(FB);
});

describe("resolveMail, tenant tier with no From", () => {
  test("sends from the sign-in when the sign-in is an email address", async () => {
    getSetting.mockResolvedValue({ ...OWN_SMTP });
    const cfg = await resolveMail(client, { purpose: "NOTIFICATIONS" });
    expect(cfg.from).toBe("support@example.com");
    expect(cfg.from_source).toBe("smtp_user");
    expect(cfg.sender_source).toBe("settings");
    expect(cfg.config_error).toBeNull();
    expect(cfg.smtp_host).toBe("smtp.example.com");
  });

  test("gives the sign-in From the saved From Name", async () => {
    getSetting.mockResolvedValue({ ...OWN_SMTP, from_name: "Example Support" });
    const cfg = await resolveMail(client, {});
    expect(cfg.from).toBe('"Example Support" <support@example.com>');
  });

  test("a sign-in that is not an address is a named error, never the Praxis no-reply", async () => {
    getSetting.mockResolvedValue({ ...OWN_SMTP, smtp_user: "apikey" });
    const cfg = await resolveMail(client, {});
    expect(cfg.from).toBeNull();
    expect(cfg.config_error).toMatchObject({ code: "MAIL_FROM_MISSING" });
    expect(cfg.config_error.message).toMatch(/Add a From address in Comms, Setup, System Email/);
    // The tiers do not mix: the fallback was not even consulted.
    expect(mailFallback.resolve).not.toHaveBeenCalled();
  });

  test("no sign-in at all is the same named error", async () => {
    getSetting.mockResolvedValue({ smtp_host: "smtp.example.com" });
    const cfg = await resolveMail(client, {});
    expect(cfg.from).toBeNull();
    expect(cfg.config_error).toMatchObject({ code: "MAIL_FROM_MISSING" });
  });
});

describe("resolveMail, a From that is set wins", () => {
  test("an identity's From beats the sign-in", async () => {
    getSetting.mockResolvedValue({ ...OWN_SMTP });
    emailRepo.identityFor.mockResolvedValue({
      purpose: "NOTIFICATIONS",
      from_address: "alerts@example.com",
      from_name: "Example Alerts",
      smtp_host: "smtp.example.com",
      smtp_port: 465,
    });
    const cfg = await resolveMail(client, { purpose: "NOTIFICATIONS" });
    expect(cfg.from).toBe('"Example Alerts" <alerts@example.com>');
    expect(cfg.from_source).toBe("identity");
    expect(cfg.config_error).toBeNull();
  });

  test("the saved From and From Name beat the sign-in", async () => {
    getSetting.mockResolvedValue({ ...OWN_SMTP, from: "billing@example.com", from_name: "Example" });
    const cfg = await resolveMail(client, {});
    expect(cfg.from).toBe('"Example" <billing@example.com>');
    expect(cfg.from_source).toBe("settings");
  });

  test("a saved From already in display form is used as it is", async () => {
    getSetting.mockResolvedValue({ ...OWN_SMTP, from: '"Old Name" <billing@example.com>', from_name: "New" });
    const cfg = await resolveMail(client, {});
    expect(cfg.from).toBe('"Old Name" <billing@example.com>');
  });
});

describe("resolveMail, the fallback tier is unchanged", () => {
  test("no own host: the Praxis sender, even with an address-shaped sign-in saved", async () => {
    getSetting.mockResolvedValue({ smtp_user: "support@example.com" });
    const cfg = await resolveMail(client, {});
    expect(cfg.from).toBe("no-reply@praxisls.com");
    expect(cfg.sender_source).toBe("fallback");
    expect(cfg.from_source).toBe("fallback");
    expect(cfg.config_error).toBeNull();
    expect(cfg.smtp_user).toBe("relay");
  });
});

describe("send with no From on the tenant tier", () => {
  test("throws MAIL_FROM_MISSING and records a FAILED row, sending nothing", async () => {
    getSetting.mockResolvedValue({ ...OWN_SMTP, smtp_user: "apikey" });
    const tx = { sendMail: jest.fn() };
    await expect(
      send(client, { to: "user@example.org", subject: "Reset your password", signature: "none" }, tx),
    ).rejects.toMatchObject({ code: "MAIL_FROM_MISSING", status: 422 });
    expect(tx.sendMail).not.toHaveBeenCalled();
    expect(emailRepo.recordSend).toHaveBeenCalledTimes(1);
    expect(emailRepo.recordSend.mock.calls[0][1]).toMatchObject({
      status: "FAILED",
      to_address: "user@example.org",
      error: expect.stringMatching(/Add a From address/),
    });
  });

  test("sends as the sign-in when it is an address (the SmartLS case)", async () => {
    getSetting.mockResolvedValue({ ...OWN_SMTP });
    const tx = { sendMail: jest.fn(async () => ({ messageId: "m-1" })) };
    await send(client, { to: "user@example.org", subject: "Reset your password", signature: "none" }, tx);
    expect(tx.sendMail.mock.calls[0][0].from).toBe("support@example.com");
    expect(tx.sendMail.mock.calls[0][0].messageId).toMatch(/@example\.com>$/);
  });

  test("a caller's own From satisfies the tier", async () => {
    getSetting.mockResolvedValue({ ...OWN_SMTP, smtp_user: "apikey" });
    const tx = { sendMail: jest.fn(async () => ({ messageId: "m-2" })) };
    await send(client, { to: "user@example.org", subject: "Hi", from: "desk@example.com", signature: "none" }, tx);
    expect(tx.sendMail.mock.calls[0][0].from).toBe("desk@example.com");
  });
});

describe("verifyTransport (the System Email Test)", () => {
  test("reports the missing From without trying the connection", async () => {
    getSetting.mockResolvedValue({ ...OWN_SMTP, smtp_user: "apikey" });
    const r = await verifyTransport(client, {});
    expect(r).toMatchObject({ ok: false, code: "MAIL_FROM_MISSING" });
    expect(require("nodemailer").createTransport).not.toHaveBeenCalled();
  });

  test("says when the From matches the sign-in", async () => {
    getSetting.mockResolvedValue({ ...OWN_SMTP, from: "Support@Example.com" });
    const r = await verifyTransport(client, {});
    expect(r).toMatchObject({ ok: true, from_matches_user: true });
  });

  test("warns when the From differs from the sign-in", async () => {
    getSetting.mockResolvedValue({ ...OWN_SMTP, from: "billing@example.com" });
    const r = await verifyTransport(client, {});
    expect(r).toMatchObject({ ok: true, from_matches_user: false, from: "billing@example.com" });
  });

  test("says nothing about matching when the sign-in is not an address", async () => {
    getSetting.mockResolvedValue({ ...OWN_SMTP, smtp_user: "apikey", from: "billing@example.com" });
    const r = await verifyTransport(client, {});
    expect(r).toMatchObject({ ok: true, from_matches_user: null });
  });

  test("says nothing about matching when the Praxis relay sends: its sign-in is not the organisation's", async () => {
    // No server of its own; the relay signs in as one account and sends as
    // another, which the organisation can neither see nor change.
    mailFallback.resolve.mockResolvedValue({ ...FB, smtp_user: "relay@praxisls.com" });
    const r = await verifyTransport(client, {});
    expect(r.from_source).toBe("fallback");
    expect(r.from_matches_user).toBeNull();
  });
});

describe("setEmail (System Email Save)", () => {
  const setting = require("../../src/modules/security/setting/setting.service");
  const { setEmail } = require("../../src/modules/smartcomm/smartcomm.config.service");

  test("refuses an own server whose sign-in is not an address when no From is given", async () => {
    getSetting.mockResolvedValue({});
    setting.put = jest.fn();
    await expect(
      setEmail(client, { smtp_host: "smtp.example.com", smtp_user: "apikey", from: null }),
    ).rejects.toMatchObject({ code: "MAIL_FROM_MISSING", status: 422 });
    expect(setting.put).not.toHaveBeenCalled();
  });

  test("saves the same server with a From", async () => {
    getSetting.mockResolvedValue({});
    setting.put = jest.fn().mockResolvedValue({});
    await setEmail(client, { smtp_host: "smtp.example.com", smtp_user: "apikey", from: "billing@example.com" });
    expect(setting.put).toHaveBeenCalled();
  });
});

/**
 * Email from the ops server (ops-server/backup-agent/mail.js).
 *
 * The mail host bans an address after repeated failed sign-ins (CSF/LFD), and
 * on 9 Nov 2026 a loop of refused sign-ins stopped all system email for eight
 * days. These tests are the brake's only guard: an empty password sends
 * nothing, a refused password stops sending until it changes, and any other
 * failure backs off 5, 15, 60, 180, then 360 minutes.
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const mail = require("../../ops-server/backup-agent/mail.js");

function mailFile(pass) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "praxis-mail-"));
  const file = path.join(dir, "alerts.env");
  fs.writeFileSync(
    file,
    [
      "# shared mail file",
      "SMTP_HOST=mail.example.com",
      "SMTP_PORT=465",
      "SMTP_SECURE=true",
      "SMTP_USER=admin@example.com",
      `SMTP_PASS=${pass}`,
      "SMTP_FROM=admin@example.com",
      'ALERT_TO="a@example.com, b@example.com"',
    ].join("\n"),
  );
  return file;
}

const msg = { subject: "s", text: "t" };
const t0 = Date.parse("2026-12-03T12:00:00Z");

test("an empty password means mail is not set up, and nothing is attempted", async () => {
  const transport = jest.fn();
  const r = await mail.send(mailFile(""), {}, msg, t0, transport);
  expect(r.sent).toBe(false);
  expect(transport).not.toHaveBeenCalled();
});

test("the file is read as written, recipients as a list", () => {
  const s = mail.readSettings(mailFile("pw"));
  expect(s).toMatchObject({ configured: true, port: 465, secure: true, to: ["a@example.com", "b@example.com"] });
  expect(s.passId).not.toContain("pw");
});

test("a refused password stops sending after 3 tries, until the password changes", async () => {
  const file = mailFile("wrong");
  const refuse = jest.fn(async () => {
    throw new Error("AUTH PLAIN: 535 Incorrect authentication data");
  });
  let brake = {};
  for (let i = 0; i < 3; i++) brake = (await mail.send(file, brake, msg, t0 + i * 60_000, refuse)).brake;
  expect(refuse).toHaveBeenCalledTimes(3);

  // A day later, still the same password: no fourth sign-in.
  const held = await mail.send(file, brake, msg, t0 + 86_400_000, refuse);
  expect(refuse).toHaveBeenCalledTimes(3);
  expect(held.reason).toMatch(/refused the password/);

  // The owner puts the right password in the file: one try at once.
  const ok = jest.fn(async () => {});
  const r = await mail.send(mailFile("right"), brake, msg, t0 + 86_400_000, ok);
  expect(ok).toHaveBeenCalledTimes(1);
  expect(r.sent).toBe(true);
  expect(r.brake.failures).toBe(0);
});

test("other failures back off 5, 15, 60 minutes and so on", () => {
  const s = mail.readSettings(mailFile("pw"));
  const brake = (failures, at) => ({ failures, last_failure_at: new Date(at).toISOString(), last_reason: "connect ETIMEDOUT" });
  expect(mail.verdict(brake(2, t0), s, t0 + 1).due).toBe(true);
  expect(mail.verdict(brake(3, t0), s, t0 + 4 * 60_000).due).toBe(false);
  expect(mail.verdict(brake(3, t0), s, t0 + 5 * 60_000).due).toBe(true);
  expect(mail.verdict(brake(4, t0), s, t0 + 14 * 60_000).due).toBe(false);
  expect(mail.verdict(brake(20, t0), s, t0 + 359 * 60_000).due).toBe(false);
  expect(mail.verdict(brake(20, t0), s, t0 + 360 * 60_000).due).toBe(true);
});

test("sign-in refusals are recognised by what servers say", () => {
  expect(mail.isSignInRefusal("AUTH PLAIN: 535 5.7.8 Error: authentication failed")).toBe(true);
  expect(mail.isSignInRefusal("connect ECONNREFUSED")).toBe(false);
});

test("a display name in SMTP_FROM stays in the header and out of the envelope", () => {
  expect(mail.splitFrom("Praxis LS Ops <admin@example.com>")).toEqual({ from: "admin@example.com", fromHeader: "Praxis LS Ops <admin@example.com>" });
  expect(mail.splitFrom("admin@example.com")).toEqual({ from: "admin@example.com", fromHeader: "Praxis LS <admin@example.com>" });
  const injected = ["Ops <a@example.com>", "Bcc: x@evil.test"].join(String.fromCharCode(13, 10));
  expect(mail.splitFrom(injected).fromHeader).not.toContain(String.fromCharCode(10));
  expect(mail.splitFrom(injected).fromHeader).not.toContain(String.fromCharCode(13));
});

/**
 * "Sign in with Zoho" and several personal mailboxes per person (owner's
 * decisions of 2 Dec 2026).
 *
 *   · Zoho is detected by MX for ANY domain, and the data centre is read off
 *     the MX host (US and EU pinned here; AU because `zoho.com.au` must not be
 *     read as `zoho.com`).
 *   · The short form sends an address and a password; the server fills in the
 *     hosts and never takes them from the browser.
 *   · A refused Zoho password reads as a wrong password, in one sentence.
 *   · A person may connect a second and third mailbox of their own; the first
 *     becomes the default by itself, later ones only when "Make this my
 *     default" is ticked.
 *   · One person's mailboxes stay invisible to another, including through the
 *     AI's mailbox list.
 *
 * NOTE: jest.mock factories are hoisted, so any var they reference must be
 * `mock`-prefixed (jest's babel-hoist rule).
 */
"use strict";

const mockResolveMx = jest.fn();
jest.mock("dns", () => {
  const actual = jest.requireActual("dns");
  return { ...actual, promises: { ...actual.promises, resolveMx: (...a) => mockResolveMx(...a) } };
});

const mockVerify = jest.fn(async () => ({ ok: true }));
const mockProviderConns = [];
jest.mock("../../src/modules/mail/mail/providers/imapSmtp.provider", () => ({
  ImapSmtpProvider: jest.fn().mockImplementation((conn) => {
    mockProviderConns.push({ ...conn });
    return { verify: (...a) => mockVerify(conn, ...a) };
  }),
}));
jest.mock("../../src/modules/security/setting/setting.service", () => ({
  SECRET_SECTION: "integration_secret",
  put: jest.fn(async () => ({})),
  remove: jest.fn(async () => ({})),
  readSecret: jest.fn(async () => "pw"),
}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => {}),
  audit: jest.fn(async () => {}),
  resolveActorId: async (_c, id) => id || null,
}));
jest.mock("../../src/shared/config/settings", () => ({ getSetting: jest.fn(async () => ({})) }));
jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => ({ createDocument: jest.fn() }));
jest.mock("sanitize-html", () => {
  const fn = (h) => h;
  fn.defaults = { allowedTags: [], allowedAttributes: {} };
  return fn;
});

// A tiny in-memory email_connection table, so the hosts the connect path
// writes are the hosts the next test reads, as in the database.
const mockRows = new Map();
jest.mock("../../src/modules/mail/mail/mail.repo", () => ({
  insertConnection: jest.fn(async (_c, d) => {
    const id = `conn-${mockRows.size + 1}`;
    const row = { email_connection_id: id, ...d };
    mockRows.set(id, row);
    return { ...row };
  }),
  findByAddress: jest.fn(async () => null),
  getConnection: jest.fn(async (_c, id) => (mockRows.has(id) ? { ...mockRows.get(id) } : null)),
  updateConnection: jest.fn(async (_c, id, p) => { Object.assign(mockRows.get(id) || {}, p); return { ...mockRows.get(id) }; }),
  setError: jest.fn(async (_c, id, msg) => { Object.assign(mockRows.get(id) || {}, { status: "ERROR", last_error: msg }); }),
  ensureDefaultConnection: jest.fn(async () => {}),
  setDefaultConnection: jest.fn(async () => []),
  hasSmtpCredentials: jest.fn(async () => false),
  listConnections: jest.fn(async () => []),
}));
// Shares the rows above, so `classify` writing the kind is what the MANAGER
// grant on a team address reads back.
jest.mock("../../src/modules/mail/mail/mailbox.repo", () => ({
  getConnection: jest.fn(async (_c, id) => (mockRows.has(id) ? { ...mockRows.get(id) } : null)),
  updateConnection: jest.fn(async (_c, id, p) => { Object.assign(mockRows.get(id) || {}, p); return { email_connection_id: id, ...p }; }),
  liveMember: jest.fn(async () => null),
  insertMember: jest.fn(async () => ({})),
  recordAccessAudit: jest.fn(async () => ({})),
  bumpFailure: jest.fn(async () => ({})),
  clearFailures: jest.fn(async () => ({})),
}));

const autodiscover = require("../../src/modules/mail/mail/autodiscover");
const mailRepo = require("../../src/modules/mail/mail/mail.repo");
const service = require("../../src/modules/mail/mail/mail.service");
const errors = require("../../src/modules/mail/mail/smtp-error.map");
const validator = require("../../src/modules/mail/mail/mail.validator");
const manifest = require("../../src/modules/mail/mail/mail.ai");

/** The `imap_smtp` provider flag is read off feature_state; it is always on. */
const client = { query: jest.fn(async () => ({ rows: [{ state: "on" }] })) };

const mx = (...hosts) => hosts.map((exchange, i) => ({ exchange, priority: (i + 1) * 10 }));
const ZOHO_US = mx("mx.zoho.com", "mx2.zoho.com", "mx3.zoho.com");
const ZOHO_EU = mx("mx.zoho.eu", "mx2.zoho.eu", "mx3.zoho.eu");

const refusedImap = { ok: false, stage: "imap", code: "IMAP_AUTH_FAILED", error: "Receiving (IMAP) was refused: the mail server rejected this mailbox's sign-in (AUTHENTICATIONFAILED)." };

beforeEach(() => {
  jest.clearAllMocks();
  mockRows.clear();
  mockProviderConns.length = 0;
  mockVerify.mockReset();
  mockVerify.mockResolvedValue({ ok: true });
  mockResolveMx.mockReset();
  mockResolveMx.mockResolvedValue(ZOHO_US);
  mailRepo.findByAddress.mockResolvedValue(null);
});

/* ── Detection ───────────────────────────────────────────────────────────── */

describe("Zoho detection by MX, for any domain", () => {
  test("a custom domain on Zoho's US centre gets the paid-organisation hosts, with the plain ones as fallback", async () => {
    // smartlsgroup.com's real MX on 2 Dec 2026, and the hosts its Zoho admin
    // console lists under Tools & Configurations.
    const z = await autodiscover.zohoPreset("t.forghab@smartlsgroup.com");
    expect(mockResolveMx).toHaveBeenCalledWith("smartlsgroup.com");
    expect(z).toMatchObject({
      zoho: true, data_centre: "US", account: "organisation",
      imap_host: "imappro.zoho.com", imap_port: 993, imap_secure: true,
      smtp_host: "smtppro.zoho.com", smtp_port: 465, smtp_secure: true,
      auth_user: "t.forghab@smartlsgroup.com",
      fallback: { imap_host: "imap.zoho.com", smtp_host: "smtp.zoho.com" },
    });
  });

  test("the EU centre is read off the MX host", async () => {
    mockResolveMx.mockResolvedValue(ZOHO_EU);
    const z = await autodiscover.zohoPreset("ops@example.de");
    expect(z).toMatchObject({
      zoho: true, data_centre: "EU",
      imap_host: "imappro.zoho.eu", smtp_host: "smtppro.zoho.eu",
      fallback: { imap_host: "imap.zoho.eu", smtp_host: "smtp.zoho.eu" },
    });
  });

  test("zoho.com.au is the Australian centre, not the US one", async () => {
    mockResolveMx.mockResolvedValue(mx("mx.zoho.com.au"));
    const z = await autodiscover.zohoPreset("a@example.com.au");
    expect(z).toMatchObject({ data_centre: "AU", imap_host: "imappro.zoho.com.au" });
  });

  test("a Zoho-issued address uses the personal hosts and has no fallback", async () => {
    const z = await autodiscover.zohoPreset("someone@zohomail.com");
    expect(mockResolveMx).not.toHaveBeenCalled();
    expect(z).toMatchObject({ zoho: true, account: "personal", imap_host: "imap.zoho.com", smtp_host: "smtp.zoho.com", fallback: null });
  });

  test("a domain whose mail is elsewhere is not Zoho", async () => {
    mockResolveMx.mockResolvedValue(mx("mail.smartls.cm"));
    await expect(autodiscover.zohoPreset("a@smartls.cm")).resolves.toEqual({ email: "a@smartls.cm", zoho: false });
  });

  test("a DNS failure is \"could not tell\", never a refusal", async () => {
    mockResolveMx.mockRejectedValue(Object.assign(new Error("queryMx ETIMEOUT"), { code: "ETIMEOUT" }));
    await expect(autodiscover.zohoPreset("a@slow.example")).resolves.toMatchObject({ zoho: false });
  });

  test("a half-typed address is a validation error", async () => {
    await expect(autodiscover.zohoPreset("not-an-address")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  test("the general autodiscover gives a Zoho domain its data centre's paid hosts too", async () => {
    mockResolveMx.mockResolvedValue(ZOHO_EU);
    await expect(autodiscover.autodiscover({ email: "ops@example.de" })).resolves.toMatchObject({
      source: "mx:zoho", imap_host: "imappro.zoho.eu", smtp_host: "smtppro.zoho.eu",
    });
  });
});

/* ── The short form ──────────────────────────────────────────────────────── */

const ZOHO_FORM = {
  preset: "zoho",
  email_address: "t.forghab@smartlsgroup.com",
  display_name: "Tom Forghab",
  password: "app-password",
};

describe("Sign in with Zoho saves with the right hosts", () => {
  test("the validator accepts the three-field form and requires the password", () => {
    expect(validator.schemas.connect.safeParse(ZOHO_FORM).success).toBe(true);
    const noPw = validator.schemas.connect.safeParse({ ...ZOHO_FORM, password: undefined });
    expect(noPw.success).toBe(false);
    expect(noPw.error.flatten().fieldErrors.password).toBeTruthy();
    // The shared-mailbox route carries the same preset.
    expect(validator.schemas.sharedMailbox.safeParse({ ...ZOHO_FORM, catalogue_key: "OPERATIONS" }).success).toBe(true);
  });

  test("the server fills in the hosts, and ignores any the browser sent", async () => {
    const r = await service.connect(client, {
      ...ZOHO_FORM,
      imap_host: "mail.smartlsgroup.com", smtp_host: "evil.example", auth_user: "t.forghab",
      actor: { user_id: "tom" },
    });
    expect(mailRepo.insertConnection).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      provider: "imap_smtp",
      imap_host: "imappro.zoho.com", imap_port: 993, imap_secure: true,
      smtp_host: "smtppro.zoho.com", smtp_port: 465, smtp_secure: true,
      auth_user: "t.forghab@smartlsgroup.com",
      display_name: "Tom Forghab",
    }));
    expect(r).toMatchObject({ status: "CONNECTED" });
    // Tested once, on the paid hosts, which worked.
    expect(mockVerify).toHaveBeenCalledTimes(1);
  });

  test("a separate sending sign-in sent alongside is dropped: Zoho uses one credential", async () => {
    await service.connect(client, {
      ...ZOHO_FORM, smtp_auth: "separate", smtp_user: "x", smtp_password: "y", actor: { user_id: "tom" },
    });
    expect(mailRepo.updateConnection).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ smtp_user: "x" }));
  });

  test("when Zoho refuses the paid hosts, the plain ones are tried once and kept if they work", async () => {
    mockVerify
      .mockResolvedValueOnce(refusedImap)
      .mockResolvedValueOnce({ ok: true });
    const r = await service.connect(client, { ...ZOHO_FORM, actor: { user_id: "tom" } });
    expect(mockVerify).toHaveBeenCalledTimes(2);
    expect(mockProviderConns[1]).toMatchObject({ imap_host: "imap.zoho.com", smtp_host: "smtp.zoho.com" });
    const row = mockRows.get(r.email_connection_id);
    expect(row).toMatchObject({ imap_host: "imap.zoho.com", smtp_host: "smtp.zoho.com" });
    expect(r.status).toBe("CONNECTED");
  });

  test("when both refuse, the paid hosts are put back and the refusal says the password is wrong", async () => {
    mockVerify.mockResolvedValue(refusedImap);
    const r = await service.connect(client, { ...ZOHO_FORM, actor: { user_id: "tom" } });
    expect(mockVerify).toHaveBeenCalledTimes(2);
    const row = mockRows.get(r.email_connection_id);
    expect(row).toMatchObject({ imap_host: "imappro.zoho.com", smtp_host: "smtppro.zoho.com" });
    expect(r.status).toBe("ERROR");
    expect(r.test.cause).toBe("wrong_password");
    expect(r.test.error).toBe(errors.zohoWrongPasswordMessage(ZOHO_FORM.email_address, "mail.zoho.com"));
    // What is STORED keeps the server's own words and the mark the sync brake reads.
    expect(row.last_error).toBe(refusedImap.error);
    expect(errors.isSignInRefusal(row.last_error)).toBe(true);
  });

  test("\"Try another password\" works the hosts out again, fallback included", async () => {
    mockVerify.mockResolvedValue(refusedImap);
    const created = await service.connect(client, { ...ZOHO_FORM, actor: { user_id: "tom" } });
    mockVerify.mockReset();
    mockProviderConns.length = 0;
    // IMAP access now switched on in Zoho, on an organisation on the free plan.
    mockVerify.mockResolvedValueOnce(refusedImap).mockResolvedValueOnce({ ok: true });
    const r = await service.updateImapConnection(client, created.email_connection_id, {
      preset: "zoho", password: "new-app-password", ownerUserId: "tom", actor: { user_id: "tom" },
    });
    expect(r.status).toBe("CONNECTED");
    expect(mockRows.get(created.email_connection_id)).toMatchObject({ imap_host: "imap.zoho.com", smtp_host: "smtp.zoho.com", auth_user: "t.forghab@smartlsgroup.com" });
    expect(validator.schemas.connectPatch.safeParse({ preset: "zoho", password: "x" }).success).toBe(true);
  });

  test("an unreachable host is not a refusal: no second try", async () => {
    mockVerify.mockResolvedValue({ ok: false, stage: "imap", code: "IMAP_UNREACHABLE", error: "Could not reach imappro.zoho.com" });
    await service.connect(client, { ...ZOHO_FORM, actor: { user_id: "tom" } });
    expect(mockVerify).toHaveBeenCalledTimes(1);
  });

  test("a Zoho-issued address has no fallback, so a refusal is not retried", async () => {
    mockVerify.mockResolvedValue(refusedImap);
    await service.connect(client, { ...ZOHO_FORM, email_address: "me@zohomail.com", actor: { user_id: "tom" } });
    expect(mockVerify).toHaveBeenCalledTimes(1);
    expect(mailRepo.insertConnection).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ imap_host: "imap.zoho.com" }));
  });

  test("when DNS cannot say, the person's choice of Zoho still gets the US organisation hosts", async () => {
    mockResolveMx.mockRejectedValue(new Error("ECONNREFUSED"));
    await service.connect(client, { ...ZOHO_FORM, actor: { user_id: "tom" } });
    expect(mailRepo.insertConnection).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      imap_host: "imappro.zoho.com", smtp_host: "smtppro.zoho.com",
    }));
  });
});

/* ── The refused-password wording ────────────────────────────────────────── */

describe("a refused Zoho sign-in is said in plain words", () => {
  // MAIL-01 (Configure review 09/12/2026): when Zoho SAYS why, the window says
  // that one cause in one sentence, not three guesses and "check the password".
  const zohoSaid = (words, code) => {
    const err = new Error("Command failed");
    err.authenticationFailed = true;
    err.response = words;
    if (code) err.serverResponseCode = code;
    return err;
  };
  // Zoho's reply to a wrong password, word for word as it reached LIVE on 10/12/2026.
  const WRONG_PASSWORD_REPLY = "3 NO [AUTHENTICATIONFAILED] Invalid credentials(Failure)";
  const ZOHO_MAILBOX = { imap_host: "imappro.zoho.com", smtp_host: "smtppro.zoho.com", email_address: "ada@example.com" };

  test("Zoho's \"Invalid credentials\" says the password is wrong, and only that", () => {
    const d = errors.describeImapFailure(zohoSaid(WRONG_PASSWORD_REPLY, "AUTHENTICATIONFAILED"));
    expect(d.code).toBe("IMAP_AUTH_FAILED");
    expect(d.cause).toBeUndefined();

    const r = errors.withZohoAdvice({ ok: false, stage: "imap", code: d.code, error: d.message }, ZOHO_MAILBOX);
    expect(r.error).toBe("Zoho says this password is wrong for ada@example.com. Use the password you sign in to mail.zoho.com with.");
    expect(r.cause).toBe("wrong_password");
    expect(r.provider_hint).toBe("zoho");
    // No guesses and no protocol dump in the window.
    expect(r.error).not.toMatch(/IMAP|two-step|administrator|AUTHENTICATIONFAILED|Invalid credentials|Failure|—/i);
    // The one other cause of this exact reply is the ⓘ, not a second guess here.
    expect(r.hint).toBe(errors.ZOHO_APP_PASSWORD_HINT);
    expect(r.hint).toMatch(/Zoho Accounts \(Security, App Passwords\)/);
    expect(r.hint).not.toMatch(/IMAP|—/);
    // The raw reply is kept in what is stored, with the mark the sync brake reads.
    expect(r.detail).toContain(WRONG_PASSWORD_REPLY);
    expect(r.detail).toContain(errors.SIGN_IN_REFUSED_MARK);
    expect(errors.isSignInRefusal(r.detail)).toBe(true);
    expect(errors.isSignInRefusal(r.error)).toBe(true);
  });

  test("the sign-in site follows the mailbox's Zoho data centre", () => {
    expect(errors.withZohoAdvice(refusedImap, { imap_host: "imappro.zoho.eu", email_address: "a@example.de" }).sign_in_site).toBe("mail.zoho.eu");
    expect(errors.withZohoAdvice(refusedImap, { imap_host: "imappro.zoho.com.au" }).sign_in_site).toBe("mail.zoho.com.au");
    expect(errors.withZohoAdvice(refusedImap, { imap_host: "imap.zoho.com" }).sign_in_site).toBe("mail.zoho.com");
  });

  test("a refused SMTP sign-in on Zoho, with the mailbox password, is the same wrong password", () => {
    const r = errors.withZohoAdvice({ ok: false, code: "SMTP_AUTH_FAILED", smtp_auth: "same", error: "Sending (SMTP) was refused" }, ZOHO_MAILBOX);
    expect(r.cause).toBe("wrong_password");
    expect(r.error).toMatch(/^Zoho says this password is wrong for ada@example.com\./);
  });

  test("a refused SEPARATE sending sign-in keeps its own sentence: it is not the mailbox password", () => {
    const r = errors.withZohoAdvice({ ok: false, code: "SMTP_AUTH_FAILED", smtp_auth: "separate", error: "Sending (SMTP) was refused: the SEPARATE sending credentials" }, ZOHO_MAILBOX);
    expect(r.error).toMatch(/SEPARATE sending credentials/);
    expect(r.cause).toBeUndefined();
  });

  test("IMAP switched off is told apart from a wrong password even under Zoho's AUTHENTICATIONFAILED code", () => {
    const d = errors.describeImapFailure(zohoSaid(
      "NO [AUTHENTICATIONFAILED] You are yet to enable IMAP for your account. Please contact your administrator (Failure)",
      "AUTHENTICATIONFAILED",
    ));
    expect(d.cause).toBe("imap_disabled");
    const r = errors.withZohoAdvice({ ok: false, code: d.code, error: d.message }, ZOHO_MAILBOX);
    expect(r.error).toBe(errors.IMAP_DISABLED_MESSAGE);
    expect(r.cause).toBe("imap_disabled");
    expect(r.error).not.toMatch(/password is wrong/);
  });

  test("IMAP switched off is named in one sentence with where to switch it on", () => {
    const d = errors.describeImapFailure(zohoSaid("NO [ALERT] You are yet to enable IMAP for your account. Please contact your administrator (Failure)"));
    expect(d.message).toBe(errors.IMAP_DISABLED_MESSAGE);
    expect(d.message.match(/[.!?](\s|$)/g)).toHaveLength(1);
    expect(d.message).toMatch(/Settings, Mail Accounts, IMAP Access/);
    expect(d.message).toMatch(/Users, this user, Mailbox Actions/);
    expect(d.message).not.toMatch(/password|—/i);

    const r = errors.withZohoAdvice({ ok: false, code: d.code, error: d.message }, { imap_host: "imappro.zoho.com" });
    expect(r.error).toBe(errors.IMAP_DISABLED_MESSAGE);
    expect(r.provider_hint).toBe("zoho");
    expect(errors.isSignInRefusal(r.error)).toBe(true);
  });

  test("a password that must be changed at first sign-in gets its own sentence", () => {
    const d = errors.describeImapFailure(zohoSaid("NO [ALERT] Please change your password to continue (Failure)"));
    expect(d.message).toBe(errors.PASSWORD_CHANGE_MESSAGE);
    expect(d.message.match(/[.!?](\s|$)/g)).toHaveLength(1);
    const r = errors.withZohoAdvice({ ok: false, code: d.code, error: d.message }, { imap_host: "imappro.zoho.com" });
    expect(r.error).toBe(errors.PASSWORD_CHANGE_MESSAGE);
    expect(errors.isSignInRefusal(r.error)).toBe(true);
  });

  test("a plain wrong password still reads as one, without a dash", () => {
    const d = errors.describeImapFailure(zohoSaid("NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)"));
    expect(d.code).toBe("IMAP_AUTH_FAILED");
    expect(d.message).toMatch(/Check the username and password/);
    expect(d.message).not.toMatch(/—/);
  });

  test("no server error sentence in the map carries an em dash", () => {
    const src = require("fs").readFileSync(require.resolve("../../src/modules/mail/mail/smtp-error.map.js"), "utf8");
    const code = src.split(/\r?\n/).filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join(" ");
    const strings = code.match(/"[^"]*"|`[^`]*`/g) || [];
    expect(strings.filter((t) => t.includes("—"))).toEqual([]);
  });

  test("other hosts and other failures are left exactly as they were", () => {
    expect(errors.withZohoAdvice(refusedImap, { imap_host: "mail.smartls.cm" })).toBe(refusedImap);
    const unreachable = { ok: false, code: "IMAP_UNREACHABLE", error: "x" };
    expect(errors.withZohoAdvice(unreachable, { imap_host: "imappro.zoho.com" })).toBe(unreachable);
    expect(errors.withZohoAdvice({ ok: true }, { imap_host: "imappro.zoho.com" })).toEqual({ ok: true });
    expect(errors.isZohoMailbox({ imap_host: "mail.notzoho.com" })).toBe(false);
  });
});

/* ── Several personal mailboxes and the default ──────────────────────────── */

const imapForm = (email, extra = {}) => ({
  email_address: email, provider: "imap_smtp",
  imap_host: "mail.smartls.cm", smtp_host: "mail.smartls.cm", password: "pw",
  actor: { user_id: "tom" }, ...extra,
});

describe("a second and third personal mailbox", () => {
  test("each is connected as another PERSONAL mailbox owned by the same person", async () => {
    const first = await service.connect(client, imapForm("tom@smartls.cm"));
    const second = await service.connect(client, imapForm("t.forghab@smartlsgroup.com"));
    const third = await service.connect(client, { ...ZOHO_FORM, email_address: "tom@smartlsgroup.com", actor: { user_id: "tom" } });
    for (const r of [first, second, third]) expect(r.status).toBe("CONNECTED");
    const inserts = mailRepo.insertConnection.mock.calls.map(([, d]) => d);
    expect(inserts).toHaveLength(3);
    for (const d of inserts) expect(d).toMatchObject({ kind: "PERSONAL", owner_user_id: "tom" });
  });

  test("unticked, the default is only ever resolved (first mailbox), never moved", async () => {
    await service.connect(client, imapForm("tom@smartls.cm"));
    await service.connect(client, imapForm("t.forghab@smartlsgroup.com"));
    expect(mailRepo.ensureDefaultConnection).toHaveBeenCalledTimes(2);
    expect(mailRepo.ensureDefaultConnection).toHaveBeenCalledWith(expect.anything(), "tom");
    expect(mailRepo.setDefaultConnection).not.toHaveBeenCalled();
  });

  test("\"Make this my default\" ticked makes the new one the default", async () => {
    const r = await service.connect(client, imapForm("t.forghab@smartlsgroup.com", { make_default: true }));
    expect(mailRepo.setDefaultConnection).toHaveBeenCalledWith(expect.anything(), r.email_connection_id, "tom");
    // After the first-mailbox rule, so a ticked box is the last word.
    const ensureOrder = mailRepo.ensureDefaultConnection.mock.invocationCallOrder[0];
    const setOrder = mailRepo.setDefaultConnection.mock.invocationCallOrder[0];
    expect(setOrder).toBeGreaterThan(ensureOrder);
  });

  test("the tick box means nothing on a team address", async () => {
    await service.connect(client, imapForm("ops@smartls.cm", { kind: "SHARED", make_default: true }));
    expect(mailRepo.setDefaultConnection).not.toHaveBeenCalled();
    expect(mailRepo.ensureDefaultConnection).not.toHaveBeenCalled();
  });

  test("the validator carries the tick box", () => {
    const p = validator.schemas.connect.safeParse({ email_address: "a@b.cm", password: "x", make_default: true });
    expect(p.success).toBe(true);
    expect(p.data.make_default).toBe(true);
  });
});

/* ── Privacy ─────────────────────────────────────────────────────────────── */

describe("one person's mailboxes stay invisible to another", () => {
  test("the AI's mailbox list is scoped to the person asking", async () => {
    const read = manifest.reads.find((r) => r.key === "list_mail_connections");
    await read.service(client, { limit: 10 }, { user_id: "amina" });
    expect(mailRepo.listConnections).toHaveBeenCalledWith(client, expect.objectContaining({ ownerUserId: "amina", limit: 10 }));
  });

  test("with nobody asking, the AI gets nothing rather than every mailbox", async () => {
    const read = manifest.reads.find((r) => r.key === "list_mail_connections");
    await expect(read.service(client, {}, {})).resolves.toEqual([]);
    expect(mailRepo.listConnections).not.toHaveBeenCalled();
  });

  test("the connections listing filters by owner in SQL", async () => {
    const real = jest.requireActual("../../src/modules/mail/mail/mail.repo");
    const q = jest.fn(async () => ({ rows: [] }));
    await real.listConnections({ query: q }, { ownerUserId: "amina" });
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/WHERE c\.owner_user_id = \$3/);
    expect(params[2]).toBe("amina");
  });

  test("the workspace list only returns a PERSONAL mailbox to its owner", async () => {
    const realBoxes = jest.requireActual("../../src/modules/mail/mail/mailbox.repo");
    const q = jest.fn(async () => ({ rows: [] }));
    await realBoxes.listForUser({ query: q }, "amina");
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/c\.kind = 'PERSONAL' AND c\.owner_user_id = \$1/);
    expect(params).toEqual(["amina"]);
  });

  test("making one of your own mailboxes the default can never touch somebody else's", async () => {
    const real = jest.requireActual("../../src/modules/mail/mail/mail.repo");
    const q = jest.fn(async () => ({ rowCount: 0, rows: [] }));
    await expect(real.setDefaultConnection({ query: q }, "conn-of-tom", "amina")).resolves.toEqual([]);
    // Only the ownership check ran; no UPDATE was sent.
    expect(q).toHaveBeenCalledTimes(1);
    expect(q.mock.calls[0][0]).toMatch(/owner_user_id = \$2/);
  });

  test("a new default is only ever chosen from the person's own live personal mailboxes", async () => {
    const real = jest.requireActual("../../src/modules/mail/mail/mail.repo");
    const q = jest.fn(async () => ({ rows: [] }));
    await real.ensureDefaultConnection({ query: q }, "amina");
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/owner_user_id = \$1 AND kind = 'PERSONAL' AND status <> 'ARCHIVED'/);
    expect(params).toEqual(["amina"]);
  });
});

/* ── Fault 35cbfe2c (10/12/2026): 23505 on ux_email_connection_address_live ── */

describe("connecting an address that is already connected says so", () => {
  test("the lookup asks for the live row before any retired one", async () => {
    // An address may have several ARCHIVED rows beside its live one; with no
    // order Postgres handed back an archived row, the check passed, and the
    // INSERT hit the index. Checked on Postgres 16: the old query returns the
    // archived row first for exactly that data.
    const realRepo = jest.requireActual("../../src/modules/mail/mail/mail.repo");
    const q = jest.fn(async () => ({ rows: [] }));
    await realRepo.findByAddress({ query: q }, "ops@example.com", "imap_smtp");
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/ORDER BY \(status = 'ARCHIVED'\) ASC/);
    expect(sql).toMatch(/LIMIT 1/);
    expect(params).toEqual(["ops@example.com", "imap_smtp"]);
  });

  test("a second save of the same address at once (the index refuses it) names the mailbox, not a raw 23505", async () => {
    const dup = Object.assign(new Error("duplicate key value violates unique constraint"), {
      code: "23505", constraint: "ux_email_connection_address_live",
    });
    mailRepo.insertConnection.mockRejectedValueOnce(dup);
    await expect(service.connect(client, { ...ZOHO_FORM, actor: { user_id: "tom" } })).rejects.toMatchObject({
      code: "MAILBOX_ADDRESS_IN_USE",
      status: 409,
      message: expect.stringContaining(ZOHO_FORM.email_address),
    });
  });
});

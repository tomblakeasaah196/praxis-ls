"use strict";

/**
 * Email Deliverability judges only what a tenant can fix (10/12/2026).
 *
 * #847 went live and the console called Smart Logistics "Failing", 5 of 8
 * domains, while its mail was fine:
 *   1. smartlsgroup.com read DKIM Fail. Its key sits at zmail._domainkey, Zoho's
 *      selector, and the check never looked there.
 *   2. gmail.com and outlook.com were judged. Nobody but Google and Microsoft
 *      can publish a record on them.
 *   3. Every from_address ever written was a "sending domain", so domains the
 *      tenant left months ago went on failing.
 *   4. Reverse DNS and blocklists read Unknown on every row: there was no
 *      sending server of the tenant's own to look up.
 */

const dns = require("dns/promises");

jest.mock("dns/promises", () => ({
  resolveMx: jest.fn(),
  resolveTxt: jest.fn(),
  resolve4: jest.fn(),
}));

const { checkDomain, selectorsFor } = require("../../src/modules/mail/mail/dns-check");
const { isProviderDomain } = require("../../src/modules/mail/deliverability/provider-domains");
const repo = require("../../src/modules/mail/deliverability/deliverability.repo");
const service = require("../../src/modules/mail/deliverability/deliverability.service");

const NOT_FOUND = () => Promise.reject(Object.assign(new Error("not found"), { code: "ENOTFOUND" }));

beforeEach(() => jest.resetAllMocks());

describe("DKIM looks where the provider puts its key", () => {
  it("finds Zoho's key at zmail._domainkey", async () => {
    dns.resolveMx.mockResolvedValue([{ exchange: "mx.zoho.com", priority: 10 }]);
    dns.resolveTxt.mockImplementation((name) => {
      if (name === "smartlsgroup.com") return Promise.resolve([["v=spf1 include:zoho.com ~all"]]);
      if (name === "zmail._domainkey.smartlsgroup.com") return Promise.resolve([["v=DKIM1; k=rsa; p=MIIBIjAN"]]);
      return NOT_FOUND();
    });
    const out = await checkDomain("smartlsgroup.com", { smtpHost: "smtp.zoho.com" });
    expect(out.dkim).toEqual(expect.objectContaining({ ok: true, selector: "zmail" }));
    expect(out.done).toBe(true);
  });

  it("finds it with no host at all, because zmail is among the selectors tried", async () => {
    dns.resolveMx.mockResolvedValue([]);
    dns.resolveTxt.mockImplementation((name) =>
      name === "zmail._domainkey.acme.cm" ? Promise.resolve([["v=DKIM1; p=x"]]) : NOT_FOUND());
    const out = await checkDomain("acme.cm");
    expect(out.dkim.selector).toBe("zmail");
  });

  it("tries the provider's own selectors first", () => {
    expect(selectorsFor(["imap.zoho.com"]).slice(0, 2)).toEqual(["zmail", "zoho"]);
    expect(selectorsFor(["microsoft_graph"]).slice(0, 2)).toEqual(["selector1", "selector2"]);
    expect(selectorsFor(["smtp.sendgrid.net"])[0]).toBe("s1");
    for (const sel of ["zmail", "google", "selector1", "selector2", "k1", "k2", "k3", "s1", "s2", "mxvault",
      "zoho", "protonmail", "protonmail2", "protonmail3", "fm1", "fm2", "fm3", "smtpapi", "sig1",
      "zendesk1", "zendesk2", "mandrill", "brevo", "mail"]) {
      expect(selectorsFor([])).toContain(sel);
    }
  });
});

describe("a provider's own domain is never judged", () => {
  it("knows the consumer providers and Microsoft's tenant domains", () => {
    for (const d of ["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.fr", "icloud.com", "smartls.onmicrosoft.com"]) {
      expect(isProviderDomain(d)).toBe(true);
    }
    for (const d of ["smartlsgroup.com", "jbspraxis.com", "microsoft.com.cm"]) {
      expect(isProviderDomain(d)).toBe(false);
    }
  });
});

describe("only the domains a tenant sends from today", () => {
  const client = (rows) => ({ query: jest.fn(async () => ({ rows })) });

  it("asks only for active, unarchived identities that are not the Praxis fallback, and live mailboxes", async () => {
    const c = client([]);
    await repo.sendingTargets(c);
    const sql = c.query.mock.calls[0][0];
    expect(sql).toMatch(/is_active = true/);
    expect(sql).toMatch(/archived_at IS NULL/);
    expect(sql).toMatch(/is_fallback = false/);
    expect(sql).toMatch(/status NOT IN \('ARCHIVED', 'DISABLED'\)/);
  });

  it("leaves out provider domains and keeps each domain's hosts for its DKIM selector", async () => {
    const c = client([
      { domain: "smartlsgroup.com", smtp_host: null, imap_host: "imappro.zoho.com", provider: "imap_smtp" },
      { domain: "smartlsgroup.com", smtp_host: "smtppro.zoho.com", imap_host: null, provider: null },
      { domain: "gmail.com", smtp_host: "smtp.gmail.com", imap_host: null, provider: null },
      { domain: "smartls.onmicrosoft.com", smtp_host: null, imap_host: null, provider: "microsoft_graph" },
    ]);
    const out = await repo.sendingTargets(c);
    expect(out).toEqual([
      { domain: "smartlsgroup.com", smtpHost: "smtppro.zoho.com", hosts: ["imappro.zoho.com", "imap_smtp", "smtppro.zoho.com"] },
    ]);
  });
});

describe("reverse DNS and blocklists belong to the server that sends", () => {
  it("are checked for an organisation's own server only", () => {
    expect(service.ownServer("mail.acme.cm")).toBe(true);
    expect(service.ownServer("smtppro.zoho.com")).toBe(false);
    expect(service.ownServer("smtp.office365.com")).toBe(false);
    expect(service.ownServer(null)).toBe(false);
  });

  it("writes no PTR or RBL row for a domain sent through a provider", async () => {
    dns.resolveMx.mockResolvedValue([{ exchange: "mx.zoho.com", priority: 10 }]);
    dns.resolveTxt.mockImplementation(() => NOT_FOUND());
    const written = [];
    const c = {
      query: jest.fn(async (sql, params) => {
        if (/INSERT INTO domain_health_check/.test(sql)) {
          written.push(params[1]);
          return { rows: [{ record: params[1], verdict: params[3] }] };
        }
        return { rows: [] };
      }),
    };
    await service.checkOne(c, "smartlsgroup.com", { smtpHost: "smtppro.zoho.com", hosts: ["imappro.zoho.com"] });
    expect(written.sort()).toEqual(["DKIM", "DMARC", "MX", "SPF"]);
    expect(dns.resolve4).not.toHaveBeenCalled();
  });
});

describe("SPF that could not be read", () => {
  it("is not called missing when the parent domain could not be looked up", async () => {
    // mail.example.com has no TXT; example.com, where SPF usually lives, times out.
    dns.resolveTxt.mockImplementation((name) =>
      name === "mail.example.com"
        ? NOT_FOUND()
        : Promise.reject(Object.assign(new Error("timeout"), { code: "ETIMEOUT" })));
    dns.resolveMx.mockResolvedValue([]);
    const out = await checkDomain("mail.example.com", { smtpHost: "smtp.zoho.com" });
    expect(out.spf).toEqual(expect.objectContaining({ ok: null, error: "ETIMEOUT" }));
  });
});

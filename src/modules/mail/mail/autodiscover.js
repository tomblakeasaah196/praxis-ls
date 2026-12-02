/**
 * IMAP/SMTP autodiscovery for the "Other email provider" connect flow. Given an
 * address, suggest transport settings so the user rarely types hosts by hand:
 *   1) known consumer domains (gmail, outlook, yahoo, icloud, zoho…),
 *   2) MX-record inference (Google Workspace / Microsoft 365 / Zoho custom domains),
 *   3) convention (imap./smtp./mail.<domain>) confirmed by a short TLS probe.
 * Best-effort and fast: every network step is timeout-bounded and falls back to a
 * plain convention guess. The user can always override before saving.
 */
"use strict";

const dns = require("dns").promises;
const tls = require("tls");
const { AppError } = require("../../../utils/errors");

const gmail = { imap_host: "imap.gmail.com", imap_port: 993, imap_secure: true, smtp_host: "smtp.gmail.com", smtp_port: 465, smtp_secure: true, oauth_hint: "google_gmail" };
const o365 = { imap_host: "outlook.office365.com", imap_port: 993, imap_secure: true, smtp_host: "smtp.office365.com", smtp_port: 587, smtp_secure: false, oauth_hint: "microsoft_graph" };
const yahoo = { imap_host: "imap.mail.yahoo.com", imap_port: 993, imap_secure: true, smtp_host: "smtp.mail.yahoo.com", smtp_port: 465, smtp_secure: true };
const icloud = { imap_host: "imap.mail.me.com", imap_port: 993, imap_secure: true, smtp_host: "smtp.mail.me.com", smtp_port: 587, smtp_secure: false };
const zoho = { imap_host: "imap.zoho.com", imap_port: 993, imap_secure: true, smtp_host: "smtp.zoho.com", smtp_port: 465, smtp_secure: true };

const KNOWN = {
  "gmail.com": gmail, "googlemail.com": gmail,
  "outlook.com": o365, "hotmail.com": o365, "live.com": o365, "msn.com": o365, "office365.com": o365,
  "yahoo.com": yahoo, "ymail.com": yahoo,
  "icloud.com": icloud, "me.com": icloud, "mac.com": icloud,
  "zoho.com": zoho, "zohomail.com": zoho,
};

/**
 * Which managed provider runs a domain's mailboxes, read off its MX.
 *
 * ONE list, used twice: `autodiscover` turns a hit into transport settings, and
 * the connect path uses the same hit to refuse a password where the provider no
 * longer accepts one. A second copy of these patterns would drift, and the
 * symptom of that drift is a mailbox that autodiscovers as Microsoft and is then
 * waved through as IMAP with a password that cannot work.
 */
const MX_PROVIDERS = [
  { key: "google", match: /google|googlemail|aspmx/, settings: gmail },
  { key: "microsoft", match: /outlook|office365|protection\.outlook/, settings: o365 },
  { key: "zoho", match: /zoho/, settings: zoho },
];

/** Consumer domains whose provider is known without a lookup. */
const CONSUMER_PROVIDERS = {
  "gmail.com": "google", "googlemail.com": "google",
  "outlook.com": "microsoft", "hotmail.com": "microsoft", "live.com": "microsoft",
  "msn.com": "microsoft", "office365.com": "microsoft",
};

/**
 * `{ key, source }` naming who runs this domain's mailboxes, or null when it is
 * an ordinary mail host (cPanel, a private server) or cannot be determined.
 *
 * A resolver failure returns null — "we could not tell", never "nobody". Callers
 * gate on a POSITIVE answer only, so a DNS hiccup can never block a connection
 * that would otherwise have worked.
 */
async function hostedProviderOf(domain) {
  const d = String(domain || "").trim().toLowerCase().replace(/^.*@/, "");
  if (!d) return null;
  if (CONSUMER_PROVIDERS[d]) return { key: CONSUMER_PROVIDERS[d], source: "known" };
  let mxHosts = "";
  try {
    mxHosts = (await dns.resolveMx(d)).map((m) => String(m.exchange || "").toLowerCase()).join(" ");
  } catch {
    return null;
  }
  const hit = MX_PROVIDERS.find((p) => p.match.test(mxHosts));
  return hit ? { key: hit.key, source: "mx", mx: mxHosts } : null;
}

/**
 * The cPanel preset.
 *
 * The first tenant runs cPanel, and this programme deliberately does one provider
 * properly rather than four adequately — so the single most common setup in the
 * target market gets a one-click answer instead of five fields to guess at.
 *
 * cPanel mail is predictable to the point of being boring, which is exactly why
 * a preset works: `mail.<domain>`, IMAP 993 over SSL, SMTP 465 over SSL, and the
 * username is the FULL email address, not the local part. That last one is the
 * single most common reason a cPanel mailbox fails to authenticate, so it is
 * returned explicitly rather than left for the user to work out from a rejection.
 */
function cpanelPreset(email) {
  const domain = String(email || "").split("@").pop().trim().toLowerCase();
  if (!domain || !domain.includes(".")) {
    throw new AppError("VALIDATION_ERROR", "A full email address is needed to work out the cPanel settings.", 422);
  }
  return {
    email, domain, source: "cpanel-preset",
    imap_host: `mail.${domain}`, imap_port: 993, imap_secure: true,
    smtp_host: `mail.${domain}`, smtp_port: 465, smtp_secure: true,
    auth_user: email,
    note: "cPanel mailboxes authenticate with the full email address as the username, not just the part before the @.",
  };
}

/* ── Zoho ────────────────────────────────────────────────────────────────── */

/**
 * Zoho Mail's data centres, keyed by the domain Zoho runs each one under.
 *
 * Zoho publishes its IMAP and SMTP hosts for the US centre only
 * (zoho.com/mail/help/imap-access.html, checked 2 Dec 2026). Every other centre
 * uses the same host names under its own domain, which is also the domain its
 * MX records sit under (`mx.zoho.eu` for the EU centre). So the centre is read
 * off the MX host and the hosts are built from it. An MX that mentions Zoho
 * under a domain not in this list falls back to the US centre rather than to a
 * guess: a wrong guess is a host that does not resolve, while the US hosts at
 * least answer.
 */
const ZOHO_DATA_CENTRES = {
  "zoho.com": "US",
  "zoho.eu": "EU",
  "zoho.in": "IN",
  "zoho.com.au": "AU",
  "zoho.jp": "JP",
  "zohocloud.ca": "CA",
  "zoho.sa": "SA",
  "zoho.uk": "UK",
  "zoho.com.cn": "CN",
};

/** Addresses Zoho itself issues: a personal Zoho account, not an organisation. */
const ZOHO_PERSONAL_DOMAINS = new Set(["zoho.com", "zohomail.com", "zoho.eu", "zohomail.eu", "zoho.in", "zohomail.in", "zoho.com.au", "zohomail.com.au", "zoho.jp", "zohomail.jp"]);

/** The Zoho data-centre domain an MX host belongs to, or null if it is not Zoho's. */
function zohoDomainOfMx(mxHost) {
  const h = String(mxHost || "").trim().toLowerCase().replace(/\.$/, "");
  if (!/zoho/.test(h)) return null;
  // Longest suffix first, so `zoho.com.au` is not read as `zoho.com`.
  const known = Object.keys(ZOHO_DATA_CENTRES).sort((a, b) => b.length - a.length)
    .find((d) => h === d || h.endsWith(`.${d}`));
  return known || "zoho.com";
}

/**
 * The server settings for a Zoho mailbox, worked out from where its mail lives.
 *
 * Zoho runs two pairs of hosts and the wrong one refuses the sign-in:
 *
 *   · `imappro.<dc>` / `smtppro.<dc>` for a PAID organisation's domain address
 *     (you@yourcompany.com on Mail Lite, Premium and the rest),
 *   · `imap.<dc>` / `smtp.<dc>` for a personal Zoho account and for an
 *     organisation on Zoho's FREE plan.
 *
 * Nothing public says which plan a domain is on, so a domain address is given
 * the paid hosts first, because a business that connects its mail to an ERP is
 * almost always on a paid plan, and the plain hosts as `fallback`. The connect
 * path tries the fallback by itself if Zoho refuses the first pair, so the
 * person never has to know which plan they are on. A Zoho-issued address
 * (@zoho.com, @zohomail.com) only ever uses the plain hosts.
 *
 * Ports and encryption are the same everywhere: IMAP 993 over SSL, SMTP 465
 * over SSL. The username is the full address.
 */
function zohoSettings(email, { dcDomain = "zoho.com", personal = false } = {}) {
  const plain = {
    imap_host: `imap.${dcDomain}`, imap_port: 993, imap_secure: true,
    smtp_host: `smtp.${dcDomain}`, smtp_port: 465, smtp_secure: true,
  };
  const pro = {
    imap_host: `imappro.${dcDomain}`, imap_port: 993, imap_secure: true,
    smtp_host: `smtppro.${dcDomain}`, smtp_port: 465, smtp_secure: true,
  };
  return {
    email,
    source: "zoho-preset",
    zoho: true,
    data_centre: ZOHO_DATA_CENTRES[dcDomain] || "US",
    account: personal ? "personal" : "organisation",
    ...(personal ? plain : pro),
    auth_user: email,
    fallback: personal ? null : plain,
  };
}

/**
 * Is this address's mail on Zoho, and if so with what settings?
 *
 * By MX for ANY domain, not a list of known customers: a company moves its mail
 * to Zoho without telling us, and the first we should know of it is the form
 * getting shorter. `{ zoho: false }` when it is not, or when DNS could not say.
 * Like `hostedProviderOf`, a resolver failure is "could not tell", which leaves
 * the person on the ordinary form rather than blocking them.
 */
async function zohoPreset(email) {
  const address = String(email || "").trim();
  const domain = address.split("@").pop().toLowerCase();
  if (!address.includes("@") || !domain.includes(".")) {
    throw new AppError("VALIDATION_ERROR", "A full email address is needed to check whether its mail is on Zoho.", 422);
  }
  if (ZOHO_PERSONAL_DOMAINS.has(domain)) {
    const dc = domain.replace(/^zohomail\./, "zoho.");
    return zohoSettings(address, { dcDomain: ZOHO_DATA_CENTRES[dc] ? dc : "zoho.com", personal: true });
  }
  let mx = [];
  try {
    mx = (await dns.resolveMx(domain)).map((m) => String(m.exchange || "").toLowerCase());
  } catch {
    return { email: address, zoho: false };
  }
  const dcDomain = mx.map(zohoDomainOfMx).find(Boolean);
  if (!dcDomain) return { email: address, zoho: false };
  return zohoSettings(address, { dcDomain });
}

/** TLS-connect probe: true if host:port accepts a TLS handshake within `ms`. */
function probe(host, port, ms = 2500) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => { if (!done) { done = true; try { socket.destroy(); } catch { /* @silent:teardown the socket may already be gone; the probe verdict is the useful answer */ } resolve(ok); } };
    const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: false }, () => finish(true));
    socket.setTimeout(ms, () => finish(false));
    socket.on("error", () => finish(false));
  });
}

async function firstReachable(hosts, port) {
  for (const h of hosts) {
     
    if (await probe(h, port)) return h;
  }
  return null;
}

async function autodiscover({ email } = {}) {
  const domain = String(email || "").split("@")[1]?.toLowerCase();
  if (!domain) throw new AppError("VALIDATION_ERROR", "a full email address is required", 422);

  if (KNOWN[domain]) return { source: "known", provider: domain, ...KNOWN[domain] };

  let mxHosts = "";
  // @silent:parse — a domain with no usable MX answer falls through to the
  // convention guess below, which is the defined fallback for exactly this case.
  try { mxHosts = (await dns.resolveMx(domain)).map((m) => m.exchange.toLowerCase()).join(" "); } catch { /* @silent:parse no MX; the convention guess below is the fallback */ }
  const hosted = MX_PROVIDERS.find((p) => p.match.test(mxHosts));
  if (hosted && hosted.key === "zoho") {
    // The data centre and the paid-plan hosts, not the one US personal pair.
    const z = zohoSettings(email, { dcDomain: mxHosts.split(" ").map(zohoDomainOfMx).find(Boolean) || "zoho.com" });
    return {
      source: "mx:zoho",
      imap_host: z.imap_host, imap_port: z.imap_port, imap_secure: z.imap_secure,
      smtp_host: z.smtp_host, smtp_port: z.smtp_port, smtp_secure: z.smtp_secure,
    };
  }
  if (hosted) return { source: `mx:${hosted.key}`, ...hosted.settings };

  // Convention: prefer a host that actually answers TLS on 993 / 465.
  const imap_host = (await firstReachable([`imap.${domain}`, `mail.${domain}`], 993)) || `mail.${domain}`;
  const smtpSecureHost = await firstReachable([`smtp.${domain}`, `mail.${domain}`], 465);
  return {
    source: mxHosts ? "convention+mx" : "convention",
    imap_host, imap_port: 993, imap_secure: true,
    smtp_host: smtpSecureHost || `smtp.${domain}`,
    smtp_port: smtpSecureHost ? 465 : 587,
    smtp_secure: Boolean(smtpSecureHost),
  };
}

module.exports = { autodiscover, cpanelPreset, hostedProviderOf, zohoPreset, zohoSettings, zohoDomainOfMx, ZOHO_DATA_CENTRES };

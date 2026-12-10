/**
 * Domains that belong to a mail PROVIDER, not to the organisation sending from
 * them (Email Deliverability, 10/12/2026).
 *
 * A tenant with a gmail.com or outlook.com mailbox cannot publish a record on
 * gmail.com, so judging that domain is a verdict nobody can act on: on LIVE it
 * showed gmail.com "DKIM Fail" and counted it among the tenant's failing
 * domains. These are left out of the checks and the console entirely.
 */
"use strict";

const PROVIDER_DOMAINS = new Set([
  "gmail.com", "googlemail.com",
  "outlook.com", "outlook.fr", "hotmail.com", "hotmail.fr", "hotmail.co.uk",
  "live.com", "live.fr", "msn.com",
  "yahoo.com", "yahoo.fr", "yahoo.co.uk", "ymail.com", "rocketmail.com",
  "icloud.com", "me.com", "mac.com",
  "aol.com", "aim.com",
  "proton.me", "protonmail.com", "pm.me",
  "zoho.com", "zohomail.com", "zohomail.eu",
  "gmx.com", "gmx.net", "gmx.fr", "mail.com",
  "yandex.com", "yandex.ru",
  "orange.fr", "free.fr", "laposte.net", "sfr.fr", "wanadoo.fr",
]);

/** Sub-domains a provider hands out (contoso.onmicrosoft.com). */
const PROVIDER_SUFFIXES = [".onmicrosoft.com", ".mail.onmicrosoft.com"];

function isProviderDomain(domain) {
  const d = String(domain || "").trim().toLowerCase();
  if (!d) return false;
  return PROVIDER_DOMAINS.has(d) || d === "onmicrosoft.com" || PROVIDER_SUFFIXES.some((s) => d.endsWith(s));
}

module.exports = { isProviderDomain, PROVIDER_DOMAINS };

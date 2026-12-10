/**
 * Outbound domain health: MX, SPF, DKIM, DMARC, the sending IP's PTR and the
 * public blocklists, one row per record per check in `domain_health_check`.
 *
 * PRAXIS ONLY (SET-04, owner decision 10/12/2026). The tenant has no screen, no
 * API and no notification for this any more: the checks run for every LIVE
 * tenant from the daily job (jobs/handlers/deliverability-check.js), Praxis
 * reads them in the admin console's Email Deliverability page
 * (services/platform/deliverability-monitor.service.js), and a PASS to FAIL
 * transition goes to Praxis's morning summary. `checkOne` therefore RETURNS its
 * regressions and tells nobody itself: who hears about them is the caller's
 * decision, and the tenant is not on that list.
 */
"use strict";

const dnsCheck = require("../mail/dns-check");
const { parseDmarc } = require("./dmarc");
const { checkRbl, hostsFrom } = require("./rbl");
const { checkPtr } = require("./ptr");
const { toRow, regression } = require("./evaluate");
const repo = require("./deliverability.repo");
const { config } = require("../../../config/env");

const dns = require("dns/promises");

async function checkDmarc(domain) {
  try {
    const txts = await dns.resolveTxt(`_dmarc.${domain}`);
    const joined = (txts || []).map((t) => t.join(""));
    const rec = joined.find((t) => /v=dmarc1/i.test(t));
    if (!rec) {
      return {
        ok: false,
        hint: `No DMARC record at _dmarc.${domain}. Add a TXT record starting with v=DMARC1; p=none; rua=mailto:postmaster@${domain} to start monitoring spoofing.`,
      };
    }
    const parsed = parseDmarc(rec);
    return { ok: parsed.ok, record: parsed.raw, reading: parsed.reading, parsed };
  } catch (err) {
    const code = err && err.code;
    if (code === "ENOTFOUND" || code === "ENODATA" || code === "NXDOMAIN") {
      return {
        ok: false,
        hint: `No DMARC record at _dmarc.${domain}. Add a TXT record starting with v=DMARC1; p=none to start monitoring.`,
      };
    }
    return { ok: null, error: code || err.message, hint: "DMARC check could not complete right now." };
  }
}

async function resolveIpv4(host) {
  if (!host) return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return host;
  try {
    const addrs = await dns.resolve4(host);
    return addrs[0] || null;
  } catch {
    return null;
  }
}

async function checkOne(client, domain, { smtpHost = null, ip = null } = {}) {
  const base = await dnsCheck.checkDomain(domain, { smtpHost });
  const dmarc = await checkDmarc(domain);
  const sendingIp = ip || await resolveIpv4(smtpHost);
  const ptr = sendingIp ? await checkPtr(sendingIp) : { ok: null, hint: "No sending IP to check PTR against." };
  const rbl = sendingIp
    ? await checkRbl(sendingIp, { hosts: hostsFrom(config.MAIL_RBL_HOSTS) })
    : { ok: null, hint: "No sending IP to check RBLs against." };

  const rows = [
    toRow(domain, "MX", base.mx),
    toRow(domain, "SPF", base.spf),
    toRow(domain, "DKIM", base.dkim, { selector: base.dkim && base.dkim.selector }),
    toRow(domain, "DMARC", dmarc),
    toRow(domain, "PTR", ptr),
    toRow(domain, "RBL", rbl),
  ];

  const stored = [];
  const regressions = [];
  for (const row of rows) {
    const prev = await repo.previous(client, domain, row.record);
    const saved = await repo.insertCheck(client, row);
    stored.push(saved);
    if (regression(prev, saved)) {
      regressions.push({ domain, record: row.record, from: prev.verdict, to: saved.verdict, suggestion: saved.suggestion });
    }
  }

  return { domain, checks: stored, regressions, checked_at: new Date().toISOString() };
}

async function checkAll(client) {
  const domains = await repo.sendingDomains(client);
  const smtpHost = await repo.sendingIp(client);
  const results = [];
  for (const domain of domains) {
    results.push(await checkOne(client, domain, { smtpHost }));
  }
  return { domains: domains.length, results };
}

const dashboard = (client) => repo.latestByDomain(client);
const history = (client, domain, q) => repo.history(client, domain, q);

module.exports = { checkOne, checkAll, checkDmarc, dashboard, history };

"use strict";

const { isProviderDomain } = require("./provider-domains");

const insertCheck = (client, row) =>
  client.query(
    `INSERT INTO domain_health_check (domain, record, selector, verdict, value, suggestion, checked_at)
     VALUES ($1,$2,$3,$4,$5,$6, now()) RETURNING *`,
    [row.domain, row.record, row.selector || null, row.verdict, row.value || null, row.suggestion || null],
  ).then((r) => r.rows[0]);

const latestByDomain = (client) =>
  client.query(
    `SELECT DISTINCT ON (domain, record) *
       FROM domain_health_check
      ORDER BY domain, record, checked_at DESC`,
  ).then((r) => r.rows);

const history = (client, domain, { limit = 50 } = {}) =>
  client.query(
    `SELECT * FROM domain_health_check WHERE domain = $1
      ORDER BY checked_at DESC LIMIT $2`,
    [domain, Math.min(Number(limit) || 50, 200)],
  ).then((r) => r.rows);

const previous = (client, domain, record) =>
  client.query(
    `SELECT * FROM domain_health_check
      WHERE domain = $1 AND record = $2
      ORDER BY checked_at DESC LIMIT 1`,
    [domain, record],
  ).then((r) => r.rows[0] || null);

/**
 * The domains this tenant sends from TODAY, each with the hosts that say which
 * provider carries its mail (for that provider's DKIM selector).
 *
 * In use means an identity that is active and not archived, and is not the
 * Praxis fallback (nmail.praxisls.com is Praxis's domain, not the tenant's),
 * and a mailbox connection that is neither archived nor disabled. The first
 * version took every from_address ever written, so a domain the tenant left
 * months ago went on being judged, and read "failing", on the console.
 *
 * A provider's own domain (gmail.com, outlook.com, x.onmicrosoft.com) is left
 * out: the tenant cannot publish a record on it (provider-domains.js).
 */
async function sendingTargets(client) {
  const { rows } = await client.query(
    `SELECT lower(split_part(from_address, '@', 2)) AS domain, smtp_host, NULL::text AS imap_host, NULL::text AS provider
       FROM email_identity
      WHERE from_address LIKE '%@%' AND is_active = true AND archived_at IS NULL AND is_fallback = false
     UNION ALL
     SELECT lower(split_part(email_address, '@', 2)), smtp_host, imap_host, provider
       FROM email_connection
      WHERE email_address LIKE '%@%' AND status NOT IN ('ARCHIVED', 'DISABLED')`,
  );
  const byDomain = new Map();
  for (const r of rows) {
    if (!r.domain || isProviderDomain(r.domain)) continue;
    const t = byDomain.get(r.domain) || { domain: r.domain, smtpHost: null, hosts: [] };
    if (!t.smtpHost && r.smtp_host) t.smtpHost = r.smtp_host;
    for (const h of [r.smtp_host, r.imap_host, r.provider]) if (h && !t.hosts.includes(h)) t.hosts.push(h);
    byDomain.set(r.domain, t);
  }
  return [...byDomain.values()].sort((x, y) => x.domain.localeCompare(y.domain));
}

async function sendingDomains(client) {
  return (await sendingTargets(client)).map((t) => t.domain);
}

const sendingIp = async (client) => {
  const { rows } = await client.query(
    `SELECT smtp_host FROM email_identity WHERE smtp_host IS NOT NULL LIMIT 1`,
  );
  return (rows[0] && rows[0].smtp_host) || null;
};

module.exports = { insertCheck, latestByDomain, history, previous, sendingDomains, sendingTargets, sendingIp };

/**
 * Tell the Tenant (owner's decision 4, audit of 08/12/2026).
 *
 * A failure caused by a tenant's OWN settings (their mailbox password changed,
 * say) is recorded as a fault with `context.cause = "tenant"`. It reaches the
 * owner first, in Faults, and NOTHING goes to the tenant automatically. The
 * fault drawer's Tell the Tenant button asks for:
 *
 *   draft(errorId)   a ready-written plain email saying what failed and what
 *                    to do, the tenant's active users with its admins (and the
 *                    person the failing setting belongs to) suggested;
 *   send(errorId, …) the owner's choice of recipients and his edited words,
 *                    sent from the Praxis sender (platform-mail.service), not
 *                    the tenant's own mail server, which may be the thing that
 *                    is broken. Audited on platform.platform_audit.
 *
 * A capture site makes a fault tellable by reporting with
 *   extra: { cause: "tenant", kind: "<one of DRAFTS>", ...what its draft reads }
 * or, for a kind with no draft here, extra.tell = { subject, body }.
 */
"use strict";

const db = require("./db");
const errors = require("./errors.service");
const { AppError } = require("../../utils/errors");
const { logger } = require("../../config/logger");
const { SYSTEM } = require("../../shared/db/viewer");

/** Roles whose holders are suggested: the people who can change a setting. */
const ADMIN_ROLES = ["SUPER_ADMIN", "ADMIN"];
const MAX_RECIPIENTS = 50;

const fmtDay = (at) =>
  new Date(at).toLocaleString("en-GB", {
    timeZone: "Africa/Lagos",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * The words per kind. `facts` is what draft() read from the tenant's database
 * for this fault (the mailbox's address and owner, for a mailbox).
 */
const DRAFTS = {
  mailbox_signin: {
    async facts(client, ctx) {
      if (!ctx.connection_id) return {};
      const { rows } = await client.query(
        "SELECT email_address, owner_user_id FROM email_connection WHERE email_connection_id = $1",
        [ctx.connection_id],
      );
      return rows[0] ? { address: rows[0].email_address, owner: rows[0].owner_user_id } : {};
    },
    write(f, fault) {
      const which = f.address ? `the mailbox ${f.address}` : "one of your mailboxes";
      return {
        subject: f.address ? `Praxis LS cannot sign in to ${f.address}` : "Praxis LS cannot sign in to one of your mailboxes",
        body: [
          "Hello,",
          "",
          `Since ${fmtDay(fault.first_seen)} (Lagos time), Praxis LS has not been able to sign in to ${which}. Its mail server refused the password three times in a row, which usually means the password was changed or the account was locked.`,
          "",
          `What to do: in Praxis LS, open Comms, then Email Setup. On My Mailbox (for your own address) or Company Mail (for a shared one), choose ${f.address || "the mailbox"}, enter its current password and run the test.`,
          "",
          "Until then, new mail for this mailbox is not collected. Nothing already in Praxis LS is lost, and collection resumes by itself once the password is accepted.",
          "",
          "If you need help, reply to this email.",
          "",
          "The Praxis LS team",
        ].join("\n"),
      };
    },
  },
};

function generic(fault) {
  const tell = (fault.context && fault.context.tell) || {};
  return {
    subject: tell.subject || "A setting in your Praxis LS needs attention",
    body:
      tell.body ||
      [
        "Hello,",
        "",
        `Since ${fmtDay(fault.first_seen)} (Lagos time), something in your Praxis LS settings has stopped working: ${fault.message}`,
        "",
        "Please check it, or reply to this email and we will help.",
        "",
        "The Praxis LS team",
      ].join("\n"),
  };
}

/** The fault, if it is one a tenant can be told about. */
async function tellable(errorId) {
  const fault = await errors.get(errorId);
  const ctx = fault.context || {};
  if (ctx.cause !== "tenant" || !fault.tenant_slug) {
    throw new AppError("NOT_TENANT_CAUSED", "This fault was not caused by an organisation's own settings, so there is nobody to tell.", 409);
  }
  return fault;
}

async function withTenant(fault, fn) {
  const registry = require("../tenant/registry.service");
  const meta = await registry.resolveBySlug(fault.tenant_slug);
  if (!meta) throw new AppError("NOT_FOUND", "That organisation no longer exists.", 404);
  const env = fault.context && fault.context.env === "sandbox" ? "sandbox" : "live";
  return registry.withTenantConnection(meta, env, (client) => fn(client, meta), { viewer: SYSTEM });
}

async function users(client) {
  const { rows } = await client.query(
    `SELECT u.user_id, u.full_name, u.email,
            COALESCE(bool_or(r.code::text = ANY($1::text[])), false) AS is_admin
       FROM app_user u
       LEFT JOIN user_role ur ON ur.user_id = u.user_id
       LEFT JOIN role r       ON r.role_id = ur.role_id
      WHERE u.status = 'ACTIVE'
      GROUP BY u.user_id, u.full_name, u.email
      ORDER BY is_admin DESC, u.full_name`,
    [ADMIN_ROLES],
  );
  return rows;
}

/**
 * The ready-written email and who could receive it.
 * @returns {Promise<{tenant, subject, body, users: Array<{user_id, full_name, email, is_admin, suggested}>}>}
 */
async function draft(errorId) {
  const fault = await tellable(errorId);
  const kind = DRAFTS[fault.context.kind];
  return withTenant(fault, async (client, meta) => {
    let facts = {};
    if (kind) {
      try {
        facts = await kind.facts(client, fault.context);
      } catch (err) {
        // The draft still reads, without the mailbox's name.
        logger.warn({ err, errorId }, "tell the tenant: draft facts not read");
      }
    }
    const words = kind ? kind.write(facts, fault) : generic(fault);
    const people = (await users(client)).map((u) => ({
      ...u,
      suggested: u.is_admin || (facts.owner && u.user_id === facts.owner) || false,
    }));
    return {
      tenant: { slug: meta.slug, name: fault.tenant_name || meta.slug },
      subject: words.subject,
      body: words.body,
      users: people,
    };
  });
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const asHtml = (text) =>
  String(text)
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;font:15px/1.5 Arial,sans-serif;color:#1f2937;">${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");

/**
 * Send the owner's words to the users he ticked, one email each, from the
 * Praxis sender. Only active users of THAT organisation can receive it.
 * @returns {Promise<{sent: string[], failed: string[]}>}
 */
async function send(errorId, { userIds, subject, body }, actorId) {
  const fault = await tellable(errorId);
  const ids = [...new Set(userIds || [])].slice(0, MAX_RECIPIENTS);
  if (!ids.length) throw new AppError("VALIDATION_ERROR", "Choose at least one person to tell.", 422);
  const chosen = await withTenant(fault, async (client) => (await users(client)).filter((u) => ids.includes(u.user_id)));
  if (!chosen.length) throw new AppError("VALIDATION_ERROR", "None of the people chosen is an active user of this organisation.", 422);

  const mail = require("./platform-mail.service");
  const sent = [];
  const failed = [];
  for (const u of chosen) {
    try {
      await mail.send({ to: u.email, subject, text: body, html: asHtml(body) });
      sent.push(u.user_id);
    } catch (err) {
      logger.warn({ err, errorId, user_id: u.user_id }, "tell the tenant: one email not sent");
      failed.push(u.user_id);
    }
  }
  await db
    .query(
      "INSERT INTO platform.platform_audit (actor_id, tenant_id, action, entity_ref, payload) " +
        "VALUES ($1, (SELECT tenant_id FROM platform.tenant WHERE slug = $2), $3, $4, $5)",
      [actorId, fault.tenant_slug, "error.tell_tenant", `error_event:${errorId}`, JSON.stringify({ subject, sent: sent.length, failed: failed.length, to: sent })],
    )
    .catch((err) => logger.warn({ err, errorId }, "tell the tenant: audit row not written"));
  if (!sent.length) throw new AppError("EMAIL_SEND_FAILED", "The email could not be sent to anyone. Try again in a few minutes.", 502);
  return { sent, failed };
}

module.exports = { draft, send, DRAFTS, ADMIN_ROLES };

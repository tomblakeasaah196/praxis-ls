/**
 * An email a record sends to somebody outside, with what the sender chose at
 * the top of its window (owner, 31/12/2026; MAI-40): the mailbox, the people in
 * copy and the conversation. The papers of a file have their own (paper-send.js);
 * this is for every other window.
 *
 *   opening  what the window opens on
 *   chosen   the mailbox or the conversation, asked BEFORE anything is written:
 *            one that is no longer theirs must not leave a request nobody got
 *   post     the email: from there, or from the company's outgoing address
 *
 * `ctx` is `sendContext(req)`: who sends, the way to their mailboxes (null for
 * somebody who may not write from one), TEST or LIVE, and the company's slug.
 */
"use strict";

const conversations = require("./record-conversations");
const sendFrom = require("./send-from");
const { AppError } = require("../../../utils/errors");

const lower = (a) => String(a || "").trim().toLowerCase();

/** `file` is the record a conversation may be linked to, `addresses` the people it is with; `purpose` as `post` passes it. */
async function opening(client, { ctx, sendPoint, purpose, entityId = null, file = null, addresses = [] }) {
  const { mail, actor } = ctx;
  return {
    from: await sendFrom.choices(client, { mail, actor, sendPoint, purpose, entityId }),
    // Null for a sender with no mailbox here: the window offers no conversation.
    conversation: mail ? { suggested: await mail((m) => conversations.suggested(m, { actor, file, addresses })) } : null,
  };
}

/** Null when it leaves from the company's address, or from no window at all. */
async function chosen({ ctx, choice }) {
  if (!choice || !(choice.conversation_id || choice.from_connection_id)) return null;
  if (!ctx || !ctx.mail) throw new AppError("FORBIDDEN", "You cannot send from this company's mailboxes. Send a new email instead.", 403);
  return ctx.mail((m) => conversations.open(m, {
    actor: ctx.actor, conversationId: choice.conversation_id || null, connectionId: choice.from_connection_id || null,
  }));
}

/**
 * @param {object} email    { to, subject, html, text, files }
 * @param {object} through  what the company's own outgoing email records with it:
 *                          purpose, moduleKey, entityRef, language, actorUserId
 * @param {boolean} signed  the sender's signature on a reply too: a paper's closes in the company's name
 * @returns {{ suppressed: boolean, subject: string }}
 */
async function post(client, { ctx, choice = null, into = null, sendPoint, entityId = null, about = null, signed = false, email, through = {} }, deps = {}) {
  const to = [].concat(email.to);
  const written = new Set(to.map(lower));
  const others = (list) => {
    const out = (list || []).filter((a) => !written.has(lower(a)));
    return out.length ? out : null;
  };
  const cc = others(choice && choice.cc);
  const bcc = others(choice && choice.bcc);
  const subject = (into && into.thread ? into.subject : choice && choice.subject) || email.subject;
  const files = email.files && email.files.length ? email.files : null;
  const sent = into
    ? await ctx.mail((m) => conversations.send(m, {
      actor: ctx.actor, into, env: ctx.env, slug: ctx.slug, sendPoint, signed: signed || !into.thread, companyId: entityId, entityRef: about,
      message: { to: email.to, cc, bcc, subject, html: email.html, text: email.text, files: files || [] },
    }))
    : await (deps.email || require("../../../services/email.service")).send(client, {
      ...through, to: email.to, ...(cc ? { cc } : {}), ...(bcc ? { bcc } : {}), subject, html: email.html, text: email.text,
      ...(files ? { attachments: files } : {}), sendPoint, entityId,
    });
  return { suppressed: Boolean(sent && sent.suppressed), subject };
}

module.exports = { opening, chosen, post };

"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

/** The undo-window choices, repeated from outbox.service so this stays a plain
 *  schema module. `mail-outbox.test.js` asserts the two lists are the same. */
const UNDO_CHOICES = [0, 5, 10, 20, 30];

/**
 * The record a message was written from (LED-01). Only its length is checked:
 * the composer opens from many kinds of record, `binding.linkWritten` links the
 * ones a conversation can be named after, and a link is never a reason to
 * refuse a message.
 */
const writtenFrom = z.string().trim().max(128).nullable().optional();

/* ── Recipient lists ────────────────────────────────────────────────────────
 *
 * WHAT THE CLIENT ACTUALLY SENDS IS NOT ALWAYS AN ARRAY OF BARE ADDRESSES.
 *
 * `to` accepted a single string or an array; `cc` and `bcc` accepted an array
 * and nothing else, each item having to be a bare address. Everything a person
 * naturally does in a copy field therefore came back as a 422 whose whole text
 * was "Invalid body" and whose fields were `["cc"]` — no offending address, no
 * hint of what was wrong with it:
 *
 *   "ops@camrail.cm, billing@camrail.cm"   one field, two addresses, no comma
 *                                          split anywhere on the way out
 *   "Jean Dupont <jean@acme.cm>"           what every mail client puts on the
 *                                          clipboard, and what reply-all carries
 *                                          when the stored header kept the name
 *   null                                   a field the caller cleared
 *   ["a@b.cm", ""]                         a trailing separator
 *
 * None of those is a message anyone would refuse to send, so none of them is
 * refused here any more. The list is PARSED first — split outside quotes and
 * angle brackets, so `"Dupont, Jean" <j@acme.cm>` stays one recipient rather
 * than becoming two broken ones — and only then are the addresses checked.
 *
 * What is still refused is an address that is not one, and it is refused BY
 * NAME: `"jean dupont" is not an email address` next to the Cc field beats a
 * bounce twenty minutes later, phrased by a mail server.
 */

/** Split a recipient list on separators that are not inside "…" or <…>. */
const splitAddressList = (raw) => {
  const out = [];
  let buf = "";
  let quoted = false;
  let angled = false;
  for (const ch of String(raw)) {
    if (ch === '"') { quoted = !quoted; buf += ch; continue; }
    if (!quoted && ch === "<") { angled = true; buf += ch; continue; }
    if (!quoted && ch === ">") { angled = false; buf += ch; continue; }
    if (!quoted && !angled && (ch === "," || ch === ";" || ch === "\n" || ch === "\r")) {
      out.push(buf); buf = ""; continue;
    }
    buf += ch;
  }
  out.push(buf);
  return out;
};

/**
 * `a@b.cm c@d.cm` → two recipients; `Jean Dupont` → one bad one.
 *
 * A space is a separator ONLY when every piece either side of it is already an
 * address, which is the one reading with no second interpretation. A display
 * name is full of spaces and is not two recipients, so a token carrying `<` or
 * a quote is left alone whatever is in it.
 */
const expandSpaced = (token) => {
  const t = String(token).trim();
  if (!/\s/.test(t) || t.includes("<") || t.includes('"')) return [t];
  const parts = t.split(/\s+/);
  return parts.every((x) => /^[^\s@]+@[^\s@]+$/.test(x)) ? parts : [t];
};

/** "Jean Dupont <jean@acme.cm>" → "jean@acme.cm". Anything else, trimmed. */
const bareAddress = (raw) => {
  const s = String(raw === null || raw === undefined ? "" : raw).trim();
  const angled = s.match(/<([^<>]*)>\s*$/);
  return (angled ? angled[1] : s).trim().replace(/^["']|["']$/g, "").trim();
};

/**
 * Whatever the caller sent → a list of addresses, in the order they were given.
 *
 * `undefined` is left alone so `.optional()` still means optional; `null` and
 * `""` become an empty list, because a cleared copy field is a request to send
 * to nobody rather than a malformed one.
 */
const parseAddresses = (v) => {
  if (v === undefined) return undefined;
  if (v === null) return [];
  const items = (Array.isArray(v) ? v : [v])
    .flatMap((x) => splitAddressList(x))
    .flatMap(expandSpaced);
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const a = bareAddress(item);
    if (!a) continue;
    // Case-insensitively, and keeping the first spelling: the same person twice
    // in one Cc is one recipient who would otherwise get the message twice.
    const k = a.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(a);
  }
  return out;
};

/** The same parse, minus the de-duplication — see `draft` below. */
const parseDraftAddresses = (v) => {
  if (v === undefined) return undefined;
  if (v === null) return [];
  return (Array.isArray(v) ? v : [v])
    .flatMap((x) => splitAddressList(x))
    .flatMap(expandSpaced)
    .filter(Boolean);
};

const EMAIL = z.string().email();

/** One address, refused by name rather than by field. */
const address = z.string().trim().max(320)
  // Zod 4 takes `{ error }` where Zod 3 took a function returning `{ message }`; the issue carries the value.
  .refine((v) => EMAIL.safeParse(v).success, { error: (iss) => `"${iss.input}" is not an email address` });

/** A recipient list that has to hold real addresses — a send, not a draft. */
const addressList = ({ min = 0, max = 100 } = {}) => z.preprocess(
  // A required list reads "absent" as "empty" so the refusal is the sentence
  // below rather than zod's "Required", which names no field a person can see.
  min > 0 ? (v) => parseAddresses(v) || [] : parseAddresses,
  z.array(address).min(min, { message: "Add at least one recipient." }).max(max, {
    message: `No more than ${max} recipients at a time.`,
  }),
);

/** A recipient list on a work in progress, where half an address is normal. */
const draftAddressList = (max = 100) => z.preprocess(
  parseDraftAddresses,
  z.array(z.string().trim().max(320)).max(max),
);

/* ── The sending leg's own sign-in ──────────────────────────────────────────
 *
 * Three mailbox payloads carry transport credentials — `connect`, `connectPatch`
 * and `sharedMailbox` — and all three now have to carry the same choice, so the
 * fields are declared once and spread into each. Three hand-copied blocks are
 * three places for the max length to drift.
 *
 * `smtp_auth` is the MODE and is what makes the choice explicit on the wire.
 * Deriving it from "did they send a password" would be ambiguous in the one case
 * that matters: on an edit, a blank SMTP password means "keep the stored one",
 * which is indistinguishable from "there is no separate sign-in" unless the
 * caller says which it meant. Absent = leave the mailbox's current mode alone,
 * so every client written before this field keeps working unchanged.
 *
 * `smtp_user` is nullable so clearing it is expressible; the empty string is
 * accepted for the same reason a form sends one, and the service normalises it.
 */
const SMTP_SIGN_IN = {
  smtp_auth: z.enum(["same", "separate"]).optional(),
  smtp_user: z.string().trim().max(320).nullable().optional(),
  smtp_password: z.string().min(1).max(4000).optional(),
};

/**
 * On CREATE, "different credentials" means both halves or neither.
 *
 * A create has no stored secret to fall back on, so this is decidable from the
 * body alone and belongs here — the 422 names the field and arrives before the
 * connection row exists. The edit path cannot be checked here at all (see
 * `connectPatch`), so it is not.
 */
const requireSmtpSignIn = (val, ctx) => {
  if (val.smtp_auth !== "separate") return;
  if (!val.smtp_user) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["smtp_user"],
      message: "required when sending uses different credentials",
    });
  }
  if (!val.smtp_password) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["smtp_password"],
      message: "required when sending uses different credentials",
    });
  }
};

/**
 * "Sign in with Zoho" and "Make this my default".
 *
 * `preset: "zoho"` is the short form: the server fills in every host, port and
 * username itself (mail.service `zohoTransport`), so only the address and the
 * password have to arrive, and the password is required because there is no
 * other credential. `make_default` is the tick box on a personal connect; on a
 * team address it means nothing and the service ignores it.
 */
const CONNECT_CHOICES = {
  preset: z.enum(["zoho"]).optional(),
  make_default: z.boolean().optional(),
};

const requirePresetPassword = (val, ctx) => {
  if (val.preset === "zoho" && !val.password) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["password"],
      message: "the Zoho password is required",
    });
  }
};

const connectRefine = (val, ctx) => {
  requireSmtpSignIn(val, ctx);
  requirePresetPassword(val, ctx);
};

const schemas = {
  // SEC H3 guard. The two provider webhooks passed req.body straight into the
  // notification handlers with nothing checking it.
  //
  // These are the ONLY schemas here that are deliberately loose on their inner
  // objects. The payload shape belongs to Microsoft and Google, not to us, and
  // a strict schema would start rejecting real notifications the next time
  // either provider adds a field. What is enforced is the ENVELOPE — the parts
  // the handlers actually destructure — plus a cap on the array so a malformed
  // or hostile POST cannot hand the handler a million items to loop over.
  //
  // Note this is a shape check, not an authenticity check. Whether the caller
  // is really Microsoft is a separate question (clientState / Pub/Sub JWT) and
  // a separate finding.
  msWebhook: z.object({
    value: z.array(z.object({}).passthrough()).max(1000),
  }).passthrough(),
  ggWebhook: z.object({
    message: z.object({
      data: z.string().max(1_000_000).optional(),
      messageId: z.string().max(256).optional(),
    }).passthrough(),
    subscription: z.string().max(512).optional(),
  }).passthrough(),
  // API F-15: POST /mail/senders, PATCH /mail/senders/:id and
  // POST /mail/thread/:id/link all read req.body with no validator. The sender
  // routes write the address the tenant's outbound mail is FROM, so an
  // unchecked value here is a deliverability and spoofing question, not just a
  // typo — and `purpose` selects which identity row gets overwritten.
  sender: z.object({
    purpose: z.string().trim().min(1).max(64),
    from_address: z.string().email().optional(),
    from_name: z.string().trim().max(200).optional(),
    reply_to: z.string().email().nullable().optional(),
    smtp_host: z.string().trim().max(255).nullable().optional(),
    smtp_port: z.coerce.number().int().min(1).max(65535).nullable().optional(),
    is_active: z.boolean().optional(),
    sections: z.array(z.string().trim().max(64)).optional(),
  }).strict(),
  // PATCH is the same shape with nothing required; `purpose` selects the row on
  // upsert but must not be repurposed to move an existing one.
  senderPatch: z.object({
    from_address: z.string().email().optional(),
    from_name: z.string().trim().max(200).optional(),
    reply_to: z.string().email().nullable().optional(),
    smtp_host: z.string().trim().max(255).nullable().optional(),
    smtp_port: z.coerce.number().int().min(1).max(65535).nullable().optional(),
    is_active: z.boolean().optional(),
  }).strict(),
  // "invoice:UUID" | "dossier:SLAS-2026-0001" — the entity_ref convention.
  threadLink: z.object({
    entity_ref: z.string().trim().min(3).max(128).regex(/^[a-z_]+:[A-Za-z0-9-]+$/, "expected entity_ref like invoice:UUID"),
  }).strict(),
  connect: z.object({
    email_address: z.string().email(),
    provider: z.enum(["imap_smtp", "microsoft_graph", "google_gmail"]).optional(),
    display_name: z.string().optional(),
    imap_host: z.string().min(1).optional(),
    imap_port: z.coerce.number().int().positive().optional(),
    imap_secure: z.boolean().optional(),
    smtp_host: z.string().min(1).optional(),
    smtp_port: z.coerce.number().int().positive().optional(),
    smtp_secure: z.boolean().optional(),
    auth_user: z.string().optional(),
    password: z.string().min(1).max(4000).optional(),
    ...SMTP_SIGN_IN,
    ...CONNECT_CHOICES,
  }).superRefine(connectRefine),
  // Edit an existing IMAP/SMTP connection — everything optional (blank password
  // keeps the current one). email_address stays optional so a rename is allowed.
  connectPatch: z.object({
    email_address: z.string().email().optional(),
    // Nullable so the edit form can CLEAR the name: a blank used to be sent as
    // absent, and absent leaves the column alone.
    display_name: z.string().nullable().optional(),
    imap_host: z.string().min(1).optional(),
    imap_port: z.coerce.number().int().positive().optional(),
    imap_secure: z.boolean().optional(),
    smtp_host: z.string().min(1).optional(),
    smtp_port: z.coerce.number().int().positive().optional(),
    smtp_secure: z.boolean().optional(),
    auth_user: z.string().optional(),
    password: z.string().min(1).max(4000).optional(),
    ...SMTP_SIGN_IN,
    preset: CONNECT_CHOICES.preset,
    // NOT superRefined. On an edit a blank SMTP password is legitimate — it
    // keeps the stored one, the same convention `password` above already has —
    // and only the server can tell "keeping a stored secret" from "storing
    // nothing at all". mail.service.assertSmtpCredentialsComplete makes that
    // call, because it is the only layer that can see the vault.
  }),
  // The old inline `send` schema is gone: POST /mail/send now queues rather than
  // talking to SMTP, and its schema lives with the other PR-1B ones below. Two
  // `send` keys in this object would have silently kept the last one, which is
  // the kind of thing that passes review and then rejects a real request.
  reply: z.object({
    connectionId: z.string().guid(),
    html: z.string().optional(),
    text: z.string().optional(),
  }),
  // AI copilot reply carries the target message id in the body (no route param).
  aiReply: z.object({
    connectionId: z.string().guid(),
    inboundId: z.string().guid(),
    html: z.string().optional(),
    text: z.string().optional(),
  }),

  /* ── PR-0 foundation ──────────────────────────────────────────────────── */

  // Creating a shared mailbox is the same transport form as a personal one plus
  // the two things that make it a TEAM address: which catalogue slot it fills and
  // which operating company it belongs to.
  sharedMailbox: z.object({
    catalogue_key: z.string().trim().min(1).max(64).nullable().optional(),
    email_address: z.string().email(),
    display_name: z.string().trim().max(200).optional(),
    department: z.string().trim().max(120).nullable().optional(),
    entity_id: z.string().guid().nullable().optional(),
    imap_host: z.string().trim().max(255).optional(),
    imap_port: z.coerce.number().int().min(1).max(65535).optional(),
    imap_secure: z.coerce.boolean().optional(),
    smtp_host: z.string().trim().max(255).optional(),
    smtp_port: z.coerce.number().int().min(1).max(65535).optional(),
    smtp_secure: z.coerce.boolean().optional(),
    auth_user: z.string().trim().max(320).optional(),
    password: z.string().max(1024).optional(),
    ...SMTP_SIGN_IN,
    preset: CONNECT_CHOICES.preset,
  }).superRefine(connectRefine),

  catalogueEntry: z.object({
    catalogue_key: z.string().trim().min(1).max(64),
    label_en: z.string().trim().min(1).max(200),
    label_fr: z.string().trim().min(1).max(200).optional(),
    suggested_local_part: z.string().trim().max(64).optional(),
    description_en: z.string().trim().max(1000).nullable().optional(),
    description_fr: z.string().trim().max(1000).nullable().optional(),
    department: z.string().trim().max(120).nullable().optional(),
    sort_order: z.coerce.number().int().min(0).max(9999).optional(),
  }),

  catalogueToggle: z.object({ is_enabled: z.coerce.boolean() }),

  // A grant names a person and a level. `role` is a closed set because a typo
  // that silently produced a weaker or stronger grant than intended is exactly
  // the kind of access bug nobody notices until an audit.
  memberGrant: z.object({
    user_id: z.string().guid(),
    member_role: z.enum(["VIEWER", "AGENT", "MANAGER"]).default("AGENT"),
  }),

  handover: z.object({
    catalogue_key: z.string().trim().min(1).max(64).nullable().optional(),
    department: z.string().trim().max(120).nullable().optional(),
  }),

  // NULL is meaningful: it clears the per-mailbox override so the tenant default
  // applies again. `.nullable()` rather than `.optional()` is the whole point.
  mailboxLimits: z.object({
    send_limit_hourly: z.coerce.number().int().min(1).max(100000).nullable().optional(),
    send_limit_daily: z.coerce.number().int().min(1).max(1000000).nullable().optional(),
    sync_depth_days: z.coerce.number().int().min(0).max(3650).nullable().optional(),
  }),

  undoWindow: z.object({
    seconds: z.coerce.number().refine((n) => UNDO_CHOICES.includes(n), {
      message: "seconds must be 0, 5, 10, 20 or 30",
    }),
  }).strict(),

  tenantMailSettings: z.object({
    send_limit_hourly: z.coerce.number().int().min(1).max(100000).optional(),
    send_limit_daily: z.coerce.number().int().min(1).max(1000000).optional(),
    sync_depth_days: z.coerce.number().int().min(0).max(3650).optional(),
    attachment_max_bytes: z.coerce.number().int().min(1024).max(104857600).optional(),
    folder_sync_limit: z.coerce.number().int().min(1).max(500).optional(),
  }),

  /* ── PR-1A: conversations ─────────────────────────────────────────────── */

  // Bulk is one verb over many conversations. The cap is here rather than only in
  // the service because an unbounded id list is a request-size problem before it
  // is a business one.
  threadBulk: z.object({
    ids: z.array(z.string().guid()).min(1).max(500),
    // H-1: `delete` was absent from this list and from the whole module — there
    // was no deletion path anywhere, so Trash accumulated forever and §9.6's
    // "deletion of an archived message is blocked in the service layer" was
    // vacuous. The block is real now; see thread.service.remove.
    op: z.enum(["read", "unread", "star", "unstar", "move", "delete"]),
    folder: z.enum(["INBOX", "SENT", "DRAFTS", "SPAM", "ARCHIVE", "TRASH"]).optional(),
  }).refine((v) => v.op !== "move" || Boolean(v.folder), { message: "Choose a folder to move them to." }),

  threadMove: z.object({
    folder: z.enum(["INBOX", "SENT", "DRAFTS", "SPAM", "ARCHIVE", "TRASH"]),
  }),

  // H-1. Only TRASH and SPAM, enumerated here as well as in the service:
  // "empty INBOX" is not a feature anyone asked for and is precisely the sort
  // of thing that reaches production as a mistyped parameter.
  // Audit M1: one mailbox, named. Without it the folder was emptied in every
  // mailbox the caller could open, shared ones included, while the screen
  // showed one.
  folderEmpty: z.object({
    folder: z.enum(["TRASH", "SPAM"]),
    connection_id: z.string().guid({ message: "Choose the mailbox to empty." }),
  }),

  threadFlag: z.object({ on: z.coerce.boolean().default(true) }),

  threadStream: z.object({ stream: z.enum(["HUMAN", "SYSTEM"]) }),

  /** §5.6.3 "always show images from this sender". Lowercased: one sender, one row. */
  imageTrust: z.object({
    sender: z.string().trim().toLowerCase().email().max(320),
  }),

  /* ── PR-1B: composing ─────────────────────────────────────────────────── */

  /**
   * A TipTap document, checked only for its SHAPE.
   *
   * Validating the node tree strictly here would be a second, competing
   * definition of what the editor may produce, and it would start rejecting real
   * documents the first time TipTap adds a node type. The serializer is the
   * authority: it renders what it recognises, escapes everything, and passes
   * unknown nodes' children through. So what this enforces is that the thing is
   * a document at all, plus a size ceiling — a 20 MB JSON body is a
   * request-size problem before it is a mail problem.
   */
  bodyJson: z.object({
    type: z.literal("doc").optional(),
    content: z.array(z.object({}).passthrough()).max(5000),
  }).passthrough(),

  draft: z.object({
    email_draft_id: z.string().guid().optional(),
    email_connection_id: z.string().guid().nullable().optional(),
    email_thread_id: z.string().guid().nullable().optional(),
    reply_to_message_id: z.string().guid().nullable().optional(),
    kind: z.enum(["NEW", "REPLY", "REPLY_ALL", "FORWARD"]).optional(),
    // Half an address is normal here — the field is being typed into — so these
    // only get the SHAPE parse: a string is split into a list, a cleared field
    // becomes an empty one, and nothing is checked for being an address. A
    // draft that refused what a person had typed so far would be a draft that
    // refused to save.
    to_address: draftAddressList().optional(),
    cc_address: draftAddressList().optional(),
    bcc_address: draftAddressList().optional(),
    subject: z.string().max(998).nullable().optional(),   // RFC 5322 line limit
    body_json: z.object({}).passthrough().nullable().optional(),
    send_point_key: z.string().trim().max(64).nullable().optional(),
    entity_ref: writtenFrom,
  }).strict(),

  /**
   * Recipients are validated as ADDRESSES here, unlike on a draft.
   *
   * A draft is a work in progress and half-typed addresses in it are normal; a
   * send is a commitment. Catching `client@acme` at the API boundary gives the
   * user an error next to the field, rather than a bounce twenty minutes later
   * from a mail server, phrased by the mail server.
   */
  send: z.object({
    connectionId: z.string().guid(),
    email_draft_id: z.string().guid().nullable().optional(),
    email_thread_id: z.string().guid().nullable().optional(),
    reply_to_message_id: z.string().guid().nullable().optional(),
    to: addressList({ min: 1 }),
    // Optional, and `null` is one of the things "optional" has to mean: a Cc
    // row the operator opened and then cleared arrives as null from more than
    // one client, and refusing the send over it taught nobody anything.
    cc: addressList().optional(),
    bcc: addressList().optional(),
    subject: z.string().max(998).nullable().optional(),
    body_json: z.object({}).passthrough().nullable().optional(),
    html: z.string().max(2_000_000).nullable().optional(),
    text: z.string().max(2_000_000).nullable().optional(),
    quoted_html: z.string().max(2_000_000).nullable().optional(),
    quoted_text: z.string().max(2_000_000).nullable().optional(),
    in_reply_to: z.string().max(998).nullable().optional(),
    references: z.array(z.string().max(998)).max(200).optional(),
    sendPoint: z.string().trim().max(64).nullable().optional(),
    entity_ref: writtenFrom,
    // Only the offered values. A typo that produced a 200-second hold would
    // look exactly like sending being broken.
    undo_seconds: z.coerce.number().refine((n) => UNDO_CHOICES.includes(n), {
      message: "undo_seconds must be 0, 5, 10, 20 or 30",
    }).optional(),
    idempotency_key: z.string().trim().max(200).nullable().optional(),
    // The sender's answer to a warning about the outside draft it continues.
    send_anyway: z.boolean().optional(),

    // Scheduled send (§9.3). Two shapes, and deliberately no third:
    //   send_at                   — an instant the operator chose
    //   send_in_recipient_morning — 09:00 on the recipient's clock
    // §9.3 MUST NOT offer "best time to send"; Q32 removed the open data that
    // would need, so there is no third option to accept here and no amount of
    // client-side wishing that can invent one.
    send_at: z.string().datetime({ offset: true }).nullable().optional(),
    send_in_recipient_morning: z.boolean().optional(),

    // §8.8's override. The reason is written to the immutable ledger, so the
    // MAXIMUM matters as much as the minimum: this is a sentence explaining a
    // decision, not somewhere to paste a thread. The 10-character floor lives
    // in `presend.js` next to the block it releases, not here — a validation
    // error on a field the user has not been shown yet reads as a bug, and the
    // block is what puts the field on screen.
    guardrail_override_reason: z.string().trim().max(2000).nullable().optional(),

    // The two language axes the LANGUAGE_MISMATCH warning compares. Named
    // separately (§3.9): the recipient's preference and the language this draft
    // was written in are different facts, and conflating them is how a French
    // client starts receiving English invoices.
    recipient_language: z.enum(["en", "fr"]).nullable().optional(),
    draft_language: z.enum(["en", "fr"]).nullable().optional(),

    // How a message from a SHARED mailbox is signed, chosen per message in the
    // composer. TEAM (the default when absent) names nobody; TEAM_AND_ME adds
    // "Sent by <sender>" under the team label. Ignored for a personal mailbox.
    sign_as: z.enum(["TEAM", "TEAM_AND_ME"]).nullable().optional(),
  }).strict()
    .refine((v) => !(v.send_at && v.send_in_recipient_morning), {
      message: "Choose either an exact time or the recipient's morning, not both.",
      path: ["send_at"],
    }),

  // Multipart fields only. The file itself is req.file, bounded by Multer before
  // this schema runs; accepting data_url here would quietly restore the base64
  // transport and its 33% request inflation.
  attachmentUpload: z.object({
    email_draft_id: z.string().guid(),
    disposition: z.enum(["attachment", "inline"]).optional(),
    content_id: z.string().trim().max(128).nullable().optional(),
  }).strict(),

  runCommand: z.object({
    // The parameters a command declares. Loose on purpose — each command reads
    // the one or two keys it named in its manifest, and a strict schema here
    // would be a second definition of every command's signature, kept in a
    // different file from the command.
    params: z.record(z.string(), z.union([z.string().max(200), z.number()])).optional(),
    lang: z.enum(["en", "fr"]).optional(),
    entity_ref: z.string().trim().max(128).regex(/^[a-z_]+:[A-Za-z0-9-]+$/).nullable().optional(),
    email_thread_id: z.string().guid().nullable().optional(),
  }).strict(),

  attachmentFromVault: z.object({
    email_draft_id: z.string().guid(),
    vault_id: z.string().guid(),
    filename: z.string().trim().max(255).nullable().optional(),
    disposition: z.enum(["attachment", "inline"]).optional(),
  }).strict(),

  /* A draft written outside Praxis, finished here (MAI-33). `anyway` and
     `send_anyway` are the person's answer to a warning: a colleague has it open
     or has sent it, or it was saved again since. `fresh` drops their own copy
     and takes the mailbox's newest save. */
  continueServerDraft: z.object({ anyway: z.boolean().optional(), fresh: z.boolean().optional() }).strict().default({}),
  retrySend: z.object({ send_anyway: z.boolean().optional() }).strict().default({}),

  // Exactly one target. Enforced here as well as in the service so the API says
  // no before a half-formed binding reaches the database.
  sendPointBinding: z.object({
    entity_id: z.string().guid().nullable().optional(),
    email_identity_id: z.string().guid().nullable().optional(),
    email_connection_id: z.string().guid().nullable().optional(),
  }).refine(
    (v) => Boolean(v.email_identity_id) !== Boolean(v.email_connection_id),
    { message: "Choose either a sender identity or a mailbox to send from: one, not both." },
  ),
};

/**
 * The field a person sees, for the fields a person can see.
 *
 * Only the composer's rows are named: the message below is shown IN the
 * composer, so `Cc: "jean dupont" is not an email address` reads as an answer
 * about the field the operator is looking at. Anything not listed keeps its
 * own key, which is the honest thing to show for a body no human typed.
 */
const LABELS = {
  to: "To", cc: "Cc", bcc: "Bcc", subject: "Subject", body_json: "Message",
  // The two fields the mailbox form only shows in "different credentials" mode.
  // Without a label the message reads "smtp_user: required when…", which names a
  // column rather than the control the operator is looking at.
  smtp_user: "SMTP username", smtp_password: "SMTP password",
};

/**
 * "Invalid body" is true of every one of these and useful about none of them.
 *
 * The composer shows `err.message` verbatim, so that string WAS the whole
 * explanation an operator got for a refused send — while `error.fields` carried
 * the real one and nothing rendered it. Naming the first failure costs one line
 * here and turns a mystery into an instruction; `fields` still carries every
 * failure for a client that wants to mark each row.
 */
const firstMessage = (error) => {
  const issue = error.issues && error.issues[0];
  if (!issue) return "Invalid body";
  const key = issue.path.find((seg) => typeof seg === "string");
  const label = key ? (LABELS[key] || key) : null;
  return label ? `${label}: ${issue.message}` : issue.message;
};

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) {
    return next(new AppError("VALIDATION_ERROR", firstMessage(p.error), 422, p.error.flatten().fieldErrors));
  }
  req.body = p.data;
  return next();
};

const attachmentFields = mw("attachmentUpload");
const attachmentUpload = (req, res, next) => {
  if (!req.file || !Buffer.isBuffer(req.file.buffer)) {
    return next(new AppError("BAD_FILE", "Choose a file to attach", 400));
  }
  return attachmentFields(req, res, next);
};

module.exports = {
  connect: mw("connect"), connectPatch: mw("connectPatch"), reply: mw("reply"),
  sender: mw("sender"), senderPatch: mw("senderPatch"), threadLink: mw("threadLink"),
  msWebhook: mw("msWebhook"), ggWebhook: mw("ggWebhook"),
  sharedMailbox: mw("sharedMailbox"), catalogueEntry: mw("catalogueEntry"),
  catalogueToggle: mw("catalogueToggle"), memberGrant: mw("memberGrant"),
  handover: mw("handover"), mailboxLimits: mw("mailboxLimits"),
  tenantMailSettings: mw("tenantMailSettings"), sendPointBinding: mw("sendPointBinding"),
  undoWindow: mw("undoWindow"), UNDO_CHOICES,
  threadBulk: mw("threadBulk"), threadMove: mw("threadMove"), threadFlag: mw("threadFlag"),
  folderEmpty: mw("folderEmpty"),
  threadStream: mw("threadStream"),
  imageTrust: mw("imageTrust"),
  draft: mw("draft"), send: mw("send"), retrySend: mw("retrySend"), continueServerDraft: mw("continueServerDraft"),
  attachmentUpload, attachmentFromVault: mw("attachmentFromVault"),
  runCommand: mw("runCommand"),
  schemas,
};

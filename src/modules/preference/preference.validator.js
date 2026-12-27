/**
 * Zod validator for the per-user appearance body.
 *
 * `.nullable()` is load-bearing: null is the documented way to clear an
 * override and inherit the tenant value, so it must survive validation rather
 * than being rejected as a missing string. `.optional()` alongside it is what
 * makes the PUT a partial update — an absent key is untouched, a null key is
 * deleted, and the two are not the same request.
 */
"use strict";

const { z } = require("zod");

const font = z.string().max(200).nullable().optional();

const appearance = z.object({
  fontDisplay: font,
  fontBody: font,
  fontMono: font,
  // Meeting 5 — a personal interface scale.
  textSize: z.enum(["sm", "md", "lg", "xl"]).nullable().optional(),
});

/**
 * The shell arrangement. `railPins` and `towerPins` are bounded on BOTH axes
 * because they are the fields here a client could grow without limit: the rail
 * is a strip of icons roughly a dozen tall and the Control Tower shortcuts
 * grid is capped at eleven user-chosen cards, so a request carrying two
 * hundred is not a preference, and the row it would write is billed to the
 * tenant's database rather than to whoever sent it. The keys are opaque to the
 * server (the client owns which shortcut a key names), so length is the only
 * check worth making — an allow-list here would mean redeploying the API to
 * add a shortcut.
 *
 * Both pin arrays use the same envelope on purpose: one shape, two audiences,
 * so the client's "absent = untouched, null = cleared" rule reads identically
 * on the two lists.
 */
/**
 * `kpiPins` — the four tiles this user chose for the headline band, in
 * left-to-right order (doc/KPI_BAND_ENGINEERING_GUIDE.md, D2). Capped at FOUR
 * at the edge, unlike its neighbours, because the bound here is the layout
 * promise, not a sanity guard: `xl:grid-cols-4` never reflows, and a fifth id
 * would not make a fifth tile — it would make a preference that silently
 * loses part of itself at render. Rejecting at the edge says so at save time
 * instead. Ids are checked for SHAPE only; the resolver drops anything that is
 * not in the catalog, so a tile retired in a later release degrades to "less
 * band" rather than to a rejected write.
 */
const shell = z.object({
  ribbonPinned: z.boolean().nullable().optional(),
  railPins: z.array(z.string().min(1).max(64)).max(16).nullable().optional(),
  towerPins: z.array(z.string().min(1).max(64)).max(16).nullable().optional(),
  kpiPins: z.array(z.string().regex(/^[a-z0-9][a-z0-9_]{1,39}$/)).max(4).nullable().optional(),
  railHintSeen: z.boolean().nullable().optional(),
  // The quotation worksheet, one row a family or every line (QUO-01).
  quotationView: z.enum(["FAMILY", "LINE"]).nullable().optional(),
  // Banners this person closed, one key each (the client owns what a key names).
  dismissedNotices: z.array(z.string().min(1).max(500)).max(50).nullable().optional(),
});

/** Parse, reject, and strip absent keys — the shape the services rely on. */
function validate(schema) {
  return function validateBody(req, res, next) {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(422).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Invalid request body",
          details: parsed.error.flatten().fieldErrors,
        },
      });
    }
    // The services distinguish "absent" (leave alone) from "null" (delete) by
    // key presence, so guarantee the invariant they rely on rather than
    // inheriting it: any key whose parsed value is undefined is stripped here.
    req.body = Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined));
    return next();
  };
}

/**
 * The call preferences (PR-3). A single nullable boolean, and the nullability
 * is the whole contract — see CALLS_KEYS in the service: null deletes the row
 * and hands the decision back to the tenant's default, which is the difference
 * between "I have not chosen" and "I chose off".
 */
const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const calls = z.object({
  noiseSuppression: z.boolean().nullable().optional(),
  // PR-6: calls never ring this person (audit C6's do-not-disturb).
  doNotDisturb: z.boolean().nullable().optional(),
  // PR-6: call notifications arrive in-app only inside this window, in the
  // company's timezone (audit A11's quiet hours).
  quietHours: z.object({ from: HHMM, to: HHMM }).strict().nullable().optional(),
  // PR-6: colleagues see no "last seen" for this person (audit G4).
  hideLastSeen: z.boolean().nullable().optional(),
});

/** The language of the app and of the mail it sends this person. Null = the company's default. */
const language = z.object({ language: z.enum(["en", "fr"]).nullable().optional() });

/**
 * How this person arranges the mail list (MAI-03), folder by folder: the Inbox
 * by date and Sent by recipient are both ordinary, for the same person.
 */
const MAIL_FOLDERS = ["INBOX", "SENT", "ARCHIVE", "SPAM", "TRASH"];
const arrangement = z.object({
  sort: z.enum(["date", "from", "to", "subject", "attachment"]),
  dir: z.enum(["asc", "desc"]),
}).strict();
const mail = z.object({
  arrange: z.object(Object.fromEntries(MAIL_FOLDERS.map((f) => [f, arrangement.optional()]))).strict().nullable().optional(),
  // Which mailboxes this person folded (true) or opened (false) in the left
  // column (MLB-03), by mailbox. Bounded: nobody has two hundred of them.
  folded: z.record(z.string().guid(), z.boolean()).refine((v) => Object.keys(v).length <= 200).nullable().optional(),
});

const validateAppearance = validate(appearance);
const validateShell = validate(shell);
const validateCalls = validate(calls);
const validateLanguage = validate(language);
const validateMail = validate(mail);

module.exports = { validateAppearance, validateShell, validateCalls, validateLanguage, validateMail };

"use strict";
/**
 * Which categories EMAIL by default — the opt-out exception to the opt-in rule.
 *
 * ── WHY THIS IS A RULE AND NOT A PREFERENCE DEFAULT SCATTERED IN TWO PLACES ──
 *
 * The server needs it to decide the default it hands to the EMAIL preference
 * read (a missing `notification_preference` row means "the default", so the
 * default has to come from somewhere). The client needs it to draw the right
 * checkbox in the Preferences matrix for a user who has never set one. Same
 * question, two callers, one answer — or the matrix shows Email unchecked for
 * a category whose notifications arrive by email anyway, which is a switch
 * nobody believes afterwards.
 *
 * This is the same shape as `notification-interrupt.js`, for the same reason.
 *
 * ── THE DEFAULT, AND WHY IT IS NOT "EVERYTHING" ─────────────────────────────
 *
 * Every other category's email is OPT-IN: an inbox nobody asked to be written
 * to is spam with a product logo on it, so absence of a preference row means
 * no email. `tasks` is the one exception, and it is an exception because the
 * audience is not "everybody" — it is the people already connected to a task
 * (its assignee, its author, its watchers), a set that only grows by explicit
 * acts, and the module's whole promise is that nobody on a task forgets it.
 * A ping, an assignment or a reminder that lands only in a bell somebody does
 * not keep open is a deadline missed, which is precisely the failure the ping
 * exists to prevent.
 *
 * Opt-out, not unconditional: a user who unticks Email for Tasks in
 * Preferences writes the row, the row beats the default, and nothing routes
 * around that — the same precedence every other preference follows.
 */
/*
 * `clients` is the second exception (tenant review of 29 Sep 2026, owner
 * decisions D3 and D7), for the same reason as tasks: its audience is not
 * "everybody" but the people named on a client — its account manager, the
 * CEO-role users and whoever was picked to "Also notify" — a set that only
 * grows by explicit acts. A client's message, document, payment claim or quote
 * request that lands only in a bell is a client waiting, which is precisely
 * what the meeting found: nobody had ticked Email, so nothing arrived.
 * Opt-out per person, exactly like tasks.
 */
/*
 * `approvals` is the third (owner, 23/12/2026), and it makes the rule plain: the
 * categories that email by default are the ones where SOMEBODY IS WAITING ON THE
 * READER. A decision asked of one named person, or the answer to what they asked
 * for, is a truck not loading while it sits in a bell. The news of the same
 * workflow (a costing approved, a request paid) waits on nobody and has its own
 * category, `cash`, which stays opt-in.
 */
/*
 * `files` is the fourth (owner, 24/12/2026: "by the bell and by email"): a file
 * put in your charge, and the late work on it. The same rule holds. Late work
 * waits on the person in charge and on the roles the company ticked to hear of
 * it, and each gets at most one message a scan, two a day.
 */
/*
 * `mentions` is the fifth (owner, 25/12/2026: "bell and phone, email if named").
 * A colleague typed the reader's name in a note and is waiting for them to read
 * it. A note that names nobody is news to the people on the record: `notes`,
 * which stays opt-in.
 */
/*
 * `support` is the sixth (year-end review, MLB-07): Praxis answered a ticket this
 * person raised. They are waiting for it, and nobody else hears of it. It was part
 * of `comms`, which cannot email by default: mail would email about itself.
 */
const EMAIL_DEFAULT_CATEGORIES = new Set(["tasks", "clients", "approvals", "files", "mentions", "support"]);

/**
 * Does this category email by default, absent any preference from the user?
 *
 * `category` is its key from `shared/notifications/categories`.
 */
function emailDefaultFor(category) {
  return EMAIL_DEFAULT_CATEGORIES.has(String(category || "").toLowerCase());
}

exports.EMAIL_DEFAULT_CATEGORIES = EMAIL_DEFAULT_CATEGORIES;
exports.emailDefaultFor = emailDefaultFor;

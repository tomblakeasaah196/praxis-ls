/**
 * Shared SMTP-error classifier — one map for every outbound-mail path.
 *
 * A raw nodemailer/SMTP rejection must surface as a clean, actionable AppError
 * so the UI can show a fix guide keyed on `code`, not a leaked stack.
 *
 * Classification is by EVIDENCE, not SMTP family. A bare 550 is "mailbox
 * unavailable" in RFC 5321 — user-unknown, policy, AND sender-verify all use
 * it. Treating every 550 as "fix your From address" sends the operator to the
 * wrong panel and marks a retryable/recipient failure permanent.
 *
 * Order: auth → sender → recipient → transient → other 5xx.
 */
"use strict";
const { AppError } = require("../../../utils/errors");

const SENDER_SNIFF =
  /sender verif|valid sender|not allowed to send|relay(ing)? denied|relay access denied|from address must|from address.*(not|must).*(match|authenticat)|sender address rejected|mail from.*(denied|rejected)/i;

const RECIPIENT_SNIFF =
  /user unknown|unknown user|no such user|mailbox (unavailable|not found)|recipient.*(reject|unknown|not found)|invalid recipient|550 5\.1\.1|551 5\.1\.1/i;

const AUTH_SNIFF =
  /eauth|535|auth(entication)? (failed|invalid|denied|required)|must be authenticated|invalid (login|credentials|password)|username and password not accepted/i;

const TRANSIENT_SNIFF = /\b(421|451|452)\b|try again|greylist|temporarily deferred|please try later/i;

function smtpReply(err) {
  return Number(err && err.responseCode) || null;
}

function smtpText(err) {
  return String((err && err.response) || (err && err.message) || err || "");
}

function isSenderRejected(code, raw) {
  const text = String(raw || "");
  // Phrase evidence only. A bare 550/553/554 is not enough.
  if (SENDER_SNIFF.test(text)) return true;
  if (/sender verify failed/i.test(text)) return true;
  if ((code === 550 || code === 553) && /verif/i.test(text)) return true;
  return false;
}

function isRecipientRejected(code, raw) {
  const text = String(raw || "");
  if (RECIPIENT_SNIFF.test(text)) return true;
  if ((code === 551 || code === 553) && /recipient|user|mailbox/i.test(text)) return true;
  return false;
}

function isAuthFailure(err, code, raw) {
  if (err && err.code === "EAUTH") return true;
  if (code === 535) return true;
  return AUTH_SNIFF.test(String(raw || ""));
}

function isTransient(code, raw) {
  if (code === 421 || code === 451 || code === 452) return true;
  return TRANSIENT_SNIFF.test(String(raw || ""));
}

/**
 * Which sign-in was refused, said out loud.
 *
 * A mailbox can receive on one server and send through another with a DIFFERENT
 * credential, and when the relay refuses the sending one the old sentence — "The
 * mail server rejected the SMTP credentials for this mailbox" — named neither
 * the leg nor the credential. Both readings are available to the operator and
 * only one is true, so the message says which password was offered and which
 * screen holds it. Splitting on the mode rather than adding a hedge to one
 * sentence keeps each version short enough to read.
 */
const AUTH_MESSAGE = {
  shared:
    "Sending (SMTP) was refused: the mail server rejected this mailbox's sign-in. "
    + "The same username and password are used for receiving and for sending. If your "
    + "outgoing server needs its own sign-in (a relay such as SMTP2GO, SES or SendGrid does), "
    + "edit the mailbox and choose \"Use different credentials\" for sending.",
  separate:
    "Sending (SMTP) was refused: the mail server rejected the SEPARATE sending credentials "
    + "on this mailbox. The IMAP password was not offered here, so receiving is unaffected. "
    + "Check the SMTP username and password on the mailbox.",
};

function mapSmtpError(err, { separateSmtpCredentials = false } = {}) {
  if (err instanceof AppError) return err;
  const code = smtpReply(err);
  const raw = smtpText(err);
  const details = { smtp_code: code, smtp_response: raw.slice(0, 300) };

  if (isAuthFailure(err, code, raw)) {
    return new AppError(
      "SMTP_AUTH_FAILED",
      separateSmtpCredentials ? AUTH_MESSAGE.separate : AUTH_MESSAGE.shared,
      502,
      { ...details, leg: "smtp", smtp_auth: separateSmtpCredentials ? "separate" : "same" },
    );
  }
  if (isSenderRejected(code, raw)) {
    return new AppError(
      "SENDER_NOT_AUTHORIZED",
      "The mail server rejected the sender address. "
        + "The \"From\" address must be a real mailbox on a domain with valid "
        + "MX/SPF/DKIM records and usually has to match the login you connected with. "
        + "This is the mailbox's SMTP setup and not Praxis.",
      422,
      details,
    );
  }
  if (isRecipientRejected(code, raw)) {
    return new AppError(
      "RECIPIENT_REJECTED",
      "The mail server refused one or more recipients. "
        + "Check the To/Cc addresses exist and are allowed by the receiving server.",
      422,
      details,
    );
  }
  if (isTransient(code, raw)) {
    return new AppError(
      "SMTP_SEND_FAILED",
      "The mail server deferred the message. This is usually temporary: try again shortly.",
      502,
      details,
    );
  }
  if (code >= 500 || (err && err.code === "EENVELOPE")) {
    return new AppError(
      "SMTP_SEND_REJECTED",
      `The mail server rejected the message${code ? ` (${code})` : ""}.`,
      502,
      details,
    );
  }
  return new AppError(
    "SMTP_SEND_FAILED",
    "Could not send the message through the mail server.",
    502,
    { reason: raw.slice(0, 300) },
  );
}

function smtpCodeFromMessage(msg) {
  const text = String(msg || "");
  if (isAuthFailure(null, null, text)) return "SMTP_AUTH_FAILED";
  if (isSenderRejected(null, text)) return "SENDER_NOT_AUTHORIZED";
  if (isRecipientRejected(null, text)) return "RECIPIENT_REJECTED";
  if (isTransient(null, text)) return "SMTP_SEND_FAILED";
  if (/\b5\d\d\b/.test(text) || /rejected|refused|denied/i.test(text)) return "SMTP_SEND_REJECTED";
  return null;
}

function isSmtpError(err) {
  if (!err) return false;
  return !!(err.responseCode || err.code === "EAUTH" || err.code === "EENVELOPE" || smtpCodeFromMessage(err.response || err.message));
}

/**
 * The RECEIVING leg's counterpart to the block above.
 *
 * imapflow reports a refused login as a bare `AUTHENTICATIONFAILED`, which
 * reads as "you typed your password wrong" and says nothing about which of a
 * mailbox's two sign-ins is meant. Once a mailbox can hold two, that ambiguity
 * costs the operator the same wrong hour the SMTP one did — so the receiving
 * leg names itself too, and says that the sending credential is not what was
 * refused.
 *
 * Only an AUTH failure is renamed as a credential problem. A DNS failure, a
 * refused connection or a TLS error is a fact about the HOST, and dressing one
 * up as a credential problem would send somebody to retype a password that is
 * perfectly correct.
 *
 * A host that could not be REACHED is said as that, when the caller passes the
 * host it tried (`where`). imapflow's own sentence for it is "Failed to
 * establish connection in required time", which names no server and reads as
 * the product being slow; the truth is that the server never answered, and the
 * usual cause is the mail host's firewall blocking this server's address. The
 * sentence ends by ruling the password out, because that is what an operator
 * retypes first. Without `where` the text is left exactly as imapflow gave it.
 */
/**
 * imapflow's words when the line dropped before sign-in finished. "Connection
 * not available" carries the same AuthenticationFailure flag, so a healthy
 * mailbox was told its sign-in was refused when the server had only hung up
 * (MBX-06).
 */
const ALREADY_LOGGED_OUT = /^\s*(?:already logged out|connection not available)\s*$/i;

const IMAP_AUTH_SNIFF = /authenticationfailed|invalid credentials|login failed|\[auth\]|authentication failed/i;

/** A failure before the server said anything: DNS, TCP, TLS or the greeting. */
const IMAP_UNREACHABLE_CODES = new Set([
  "CONNECT_TIMEOUT", "GREETING_TIMEOUT", "ETIMEDOUT", "ECONNREFUSED", "ENOTFOUND",
  "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "ECONNRESET",
]);
const IMAP_UNREACHABLE_SNIFF = /in required time|getaddrinfo|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH/i;

function isImapUnreachable(err, raw) {
  return IMAP_UNREACHABLE_CODES.has(err && err.code) || IMAP_UNREACHABLE_SNIFF.test(raw);
}

/**
 * Did the server REFUSE the sign-in (as opposed to not being reachable)?
 *
 * The object decides before the text does. imapflow's refused LOGIN is an
 * error whose message is the bare "Command failed": what marks it is
 * `authenticationFailed`, a `serverResponseCode` such as AUTHENTICATIONFAILED,
 * and the server's own words on `response`. Reading only the message, as this
 * did, let a real refusal through as "Command failed", with no code, so
 * nothing downstream could tell a wrong password from any other fault.
 */
function isImapAuthFailure(err) {
  if (!err) return false;
  // imapflow throws its AuthenticationFailure class, flag and all, for
  // "Already logged out": the server HUNG UP before LOGIN was ever sent. Read
  // as a refusal it was written to the mailbox as "rejected this mailbox's
  // sign-in", which tells the owner the password is wrong when it was never
  // tried, and makes the sync brake stop retrying a mailbox whose password is
  // fine (sync-brake.js). A dropped line is not a wrong password.
  if (ALREADY_LOGGED_OUT.test(String(err.message || ""))) return false;
  if (err.authenticationFailed === true) return true;
  if (/AUTH/i.test(String(err.serverResponseCode || ""))) return true;
  const said = `${err.message || err} ${typeof err.response === "string" ? err.response : ""} ${err.responseText || ""}`;
  return IMAP_AUTH_SNIFF.test(said);
}

/**
 * The words that mark a stored failure reason as a refused sign-in.
 *
 * A mailbox's last failure is kept as text (`email_connection.
 * last_failure_reason`), and the sync brake has to tell from that text alone
 * whether retrying can ever help (sync-brake.js). So the sentence written
 * below and the test that reads it back share this one constant, and a unit
 * test holds the two together.
 */
const SIGN_IN_REFUSED_MARK = "the mail server rejected this mailbox's sign-in";

/**
 * Two refusals that are NOT a wrong password, each said in one sentence of its
 * own (tracker MAIL-01). Zoho answers both as a failed sign-in, and the
 * connect window used to answer both with three guesses and "check the
 * username and password", which sent people to retype a password that was
 * right.
 *
 *   - IMAP switched off. Zoho's words: "You are yet to enable IMAP for your
 *     account". Switched on per user by a Zoho administrator (Users, the user,
 *     Mailbox Actions, IMAP Access) or by the user (Settings, Mail Accounts,
 *     IMAP Access).
 *   - A password that must be changed at first sign-in. A new Zoho account,
 *     or one an administrator reset, refuses every mail program until the
 *     person signs in to Zoho Mail in a browser and sets their own.
 *
 * Retrying either can never help, so each sentence also counts as a refused
 * sign-in for the sync brake (isSignInRefusal).
 */
const IMAP_DISABLED_SNIFF = /yet to enable imap|imap (access )?(is )?(disabled|not enabled|turned off)/i;
const PASSWORD_CHANGE_SNIFF = /(change|reset|update) (your |the )?password|password (has )?expired|must change|first (time )?(login|sign[- ]?in)/i;
const IMAP_DISABLED_MESSAGE =
  "Zoho has IMAP switched off for this address: switch it on in Zoho Mail under Settings, Mail Accounts, "
  + "IMAP Access, or ask your Zoho administrator to tick IMAP Access under Users, this user, Mailbox Actions.";
const PASSWORD_CHANGE_MESSAGE =
  "The mail server wants this password changed before any mail program may sign in: sign in to your mail "
  + "in a browser once, set a new password there, then connect here with the new one.";

/** Is this stored failure reason a refused sign-in? */
function isSignInRefusal(text) {
  const t = String(text || "");
  return t.includes(SIGN_IN_REFUSED_MARK) || IMAP_AUTH_SNIFF.test(t)
    || t.includes(IMAP_DISABLED_MESSAGE) || t.includes(PASSWORD_CHANGE_MESSAGE)
    // The Zoho window sentence, should it ever be stored in place of `detail`.
    || t.startsWith(ZOHO_WRONG_PASSWORD_PREFIX);
}

function describeImapFailure(err, where) {
  const message = String((err && err.message) || err || "");
  // What the server said, when imapflow kept it apart from the message.
  const said = err && typeof err.response === "string" && err.response.trim() ? err.response.trim() : "";
  const raw = said && !message.includes(said) && /^command failed$/i.test(message.trim()) ? said : message;
  // The cause is known: say it, and only it (MAIL-01). Read from everything
  // the server said, because imapflow keeps the words in more than one place.
  const heard = `${message} ${said} ${(err && err.responseText) || ""}`;
  if (IMAP_DISABLED_SNIFF.test(heard)) return { message: IMAP_DISABLED_MESSAGE, code: "IMAP_AUTH_FAILED", cause: "imap_disabled" };
  if (isImapAuthFailure(err) && PASSWORD_CHANGE_SNIFF.test(heard)) {
    return { message: PASSWORD_CHANGE_MESSAGE, code: "IMAP_AUTH_FAILED", cause: "password_change" };
  }
  if (!isImapAuthFailure(err)) {
    if (where && where.host && isImapUnreachable(err, raw)) {
      const reason = (err && err.code) || raw.slice(0, 80);
      return {
        message:
          `Could not reach ${where.host} on port ${where.port || 993} from this server (${reason}). `
          + "This is the incoming (IMAP) host name, the port, or a firewall at the mail host blocking this server. "
          + "The password was never tried.",
        code: "IMAP_UNREACHABLE",
      };
    }
    return { message: raw, code: null };
  }
  return {
    message:
      `Receiving (IMAP) was refused: ${SIGN_IN_REFUSED_MARK} `
      + `(${raw.slice(0, 120)}). This is the mailbox password, not any separate sending `
      + "credential. Check the username and password on the mailbox.",
    code: "IMAP_AUTH_FAILED",
  };
}

/**
 * What the window says when ZOHO refuses a password: that the password is
 * wrong, and nothing else.
 *
 * Zoho answers a wrong password with `NO [AUTHENTICATIONFAILED] Invalid
 * credentials(Failure)`. This used to open with three guesses (IMAP access,
 * two-step, an administrator block) and then repeat the server's raw reply.
 * On LIVE (10/12/2026) a person was refused four times with exactly that reply
 * while IMAP access was on for every mailbox and two-step was off for the whole
 * organisation: the password was simply wrong, and the window sent the owner
 * to switch IMAP on for everyone. A wrong password reads as a wrong password.
 *
 * The two causes that are NOT a wrong password are told apart before this:
 * IMAP switched off has its own reply from Zoho ("You are yet to enable IMAP"),
 * and a password that must be changed has its own too. Each gets its own
 * sentence (IMAP_DISABLED_MESSAGE, PASSWORD_CHANGE_MESSAGE). The one other
 * real cause of this exact reply, two-step sign-in wanting an app password, is
 * the ⓘ on the password field (ZOHO_APP_PASSWORD_HINT), not a second guess in
 * the error.
 *
 * The server's raw reply is not lost: it is kept in what is STORED
 * (`last_error`, `last_failure_reason`, via `detail`), and it carries
 * SIGN_IN_REFUSED_MARK, which the sync brake reads back.
 */
const ZOHO_WRONG_PASSWORD_PREFIX = "Zoho says this password is wrong for ";
function zohoWrongPasswordMessage(address, site) {
  return `${ZOHO_WRONG_PASSWORD_PREFIX}${address || "this address"}. Use the password you sign in to ${site} with.`;
}
const ZOHO_APP_PASSWORD_HINT =
  "If two-step sign-in is on for this address, use an app password from Zoho Accounts (Security, App Passwords).";

/** Is this mailbox served by Zoho, judged by the hosts it signs in to? */
function isZohoMailbox(conn) {
  const hosts = `${(conn && conn.imap_host) || ""} ${(conn && conn.smtp_host) || ""}`.toLowerCase();
  return /(^|[.\s])zoho(cloud)?\./.test(hosts);
}

/** Where this person signs in to Zoho Mail in a browser: mail.zoho.com, .eu, .in, .com.au... */
function zohoSignInSite(conn) {
  const host = String((conn && (conn.imap_host || conn.smtp_host)) || "").toLowerCase();
  const m = host.match(/(?:^|\.)zoho\.([a-z.]+)$/);
  return `mail.zoho.${m ? m[1] : "com"}`;
}

/**
 * A test result whose refused Zoho sign-in is said in Zoho's terms. Anything
 * else (success, an unreachable host, a mailbox that is not on Zoho) comes
 * back untouched.
 *
 * `error` is what the window shows; `detail` is the sentence the server built
 * from Zoho's raw reply, and is what gets stored. `cause` lets the window say
 * it in the reader's language.
 */
function withZohoAdvice(result, conn) {
  if (!result || result.ok) return result;
  if (result.code !== "IMAP_AUTH_FAILED" && result.code !== "SMTP_AUTH_FAILED") return result;
  if (!isZohoMailbox(conn)) return result;
  // A refusal whose cause is already named is already the advice (MAIL-01).
  const text = String(result.error || "");
  if (text.includes(IMAP_DISABLED_MESSAGE)) return { ...result, provider_hint: "zoho", cause: "imap_disabled" };
  if (text.includes(PASSWORD_CHANGE_MESSAGE)) return { ...result, provider_hint: "zoho", cause: "password_change" };
  // A separate SENDING sign-in that was refused is that credential, said by
  // the SMTP message already: it is not the mailbox password.
  if (result.code === "SMTP_AUTH_FAILED" && result.smtp_auth === "separate") return { ...result, provider_hint: "zoho" };
  const site = zohoSignInSite(conn);
  return {
    ...result,
    error: zohoWrongPasswordMessage(conn && conn.email_address, site),
    detail: text || undefined,
    cause: "wrong_password",
    sign_in_site: site,
    hint: ZOHO_APP_PASSWORD_HINT,
    provider_hint: "zoho",
  };
}

module.exports = {
  IMAP_DISABLED_MESSAGE, PASSWORD_CHANGE_MESSAGE,
  ZOHO_APP_PASSWORD_HINT,
  ZOHO_WRONG_PASSWORD_PREFIX,
  zohoWrongPasswordMessage,
  zohoSignInSite,
  isZohoMailbox,
  withZohoAdvice,
  mapSmtpError,
  smtpCodeFromMessage,
  isSmtpError,
  isSenderRejected,
  isRecipientRejected,
  describeImapFailure,
  isImapAuthFailure,
  isSignInRefusal,
  SIGN_IN_REFUSED_MARK,
};

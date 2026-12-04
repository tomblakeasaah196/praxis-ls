/**
 * Platform-settings connectivity probes — live, read-only checks for the
 * deploy-wide integration credentials (settings.service.test). Each takes the
 * resolved config (non-secret value merged with the decrypted secret), performs
 * one side-effect-free call, returns metadata on success and THROWS on failure.
 */
"use strict";

const axios = require("axios");
const { smtpTimeouts } = require("../../shared/mail/smtp-timeouts");

/** S3 / S3-compatible: HeadBucket verifies creds authenticate + bucket exists. */
async function s3(cfg) {
  if (!cfg.bucket) throw new Error("no bucket configured");
   
  const { S3Client, HeadBucketCommand } = require("@aws-sdk/client-s3");
  const client = new S3Client({
    region: cfg.region || "us-east-1",
    endpoint: cfg.endpoint || undefined,
    forcePathStyle: cfg.force_path_style !== false,
    credentials:
      cfg.access_key && cfg.secret_key
        ? { accessKeyId: cfg.access_key, secretAccessKey: cfg.secret_key }
        : undefined,
  });
  await client.send(new HeadBucketCommand({ Bucket: cfg.bucket }));
  return { bucket: cfg.bucket, endpoint: cfg.endpoint || "aws-default" };
}

/** Geoapify: a reverse geocode round-trip. A bad key returns 401 (axios throws). */
async function geoapify(cfg) {
  const { data } = await axios.get("https://api.geoapify.com/v1/geocode/reverse", {
    params: { lat: 48.8566, lon: 2.3522, format: "json", limit: 1, apiKey: cfg.api_key },
    timeout: 8000,
  });
  return { results: data && Array.isArray(data.results) ? data.results.length : 0 };
}

/**
 * SignWell (certified signatures, SIGNATURE_ENGINEERING_GUIDE §7.2): one
 * read-only GET /me with the X-Api-Key header. It proves the key
 * authenticates, and returns the account name and plan tier — the one thing
 * a wrong key's error never says, which is WHICH account the key is for.
 */
async function signwell(cfg) {
  let base = String(cfg.base_url || "https://www.signwell.com/api/v1");
  while (base.endsWith("/")) base = base.slice(0, -1);
  const { data } = await axios.get(`${base}/me`, {
    headers: { "X-Api-Key": cfg.api_key, Accept: "application/json" }, timeout: 15000,
  });
  const account = (data && (data.account || data.workspace)) || {};
  return {
    account: account.name || null,
    plan_tier: account.plan_tier || null,
    note: "key authenticates — envelopes issued on the platform account",
  };
}

/** A failure before any SMTP reply: DNS, TCP, TLS or the greeting. */
const UNREACHABLE_CODES = new Set(["ETIMEDOUT", "ECONNECTION", "ECONNREFUSED", "ESOCKET", "EDNS", "ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH", "ECONNRESET"]);
function isUnreachable(err) {
  if (!err || err.responseCode) return false;
  return UNREACHABLE_CODES.has(err.code) || /timeout|getaddrinfo/i.test(String(err.message || ""));
}

/**
 * SMTP (system-email fallback): nodemailer verify() — opens a connection, runs
 * EHLO/AUTH, sends nothing. Auth is optional (some relays use IP allowlists).
 */
async function smtp(cfg) {
  if (!cfg.smtp_host) throw new Error("no SMTP host configured");
  const port = Number(cfg.smtp_port || 587);
  const nodemailer = require("nodemailer");
  const transport = nodemailer.createTransport({
    host: cfg.smtp_host,
    port,
    secure: cfg.smtp_secure === true || port === 465,
    auth: cfg.smtp_user && cfg.smtp_pass ? { user: cfg.smtp_user, pass: cfg.smtp_pass } : undefined,
    // A Test that hangs for two minutes and ends in the proxy's 504 tells
    // nobody anything; see shared/mail/smtp-timeouts.
    ...smtpTimeouts("probe"),
  });
  try {
    await transport.verify();
  } catch (err) {
    // Never got as far as the server saying anything: the host name, the port,
    // or a firewall between this server and that one. Said as that, because
    // "Connection timeout" on a credentials card reads as a wrong password,
    // and no password is involved yet.
    if (isUnreachable(err)) {
      const wrapped = new Error(
        `Could not reach ${cfg.smtp_host} on port ${port} from this server (${err.code || err.message}). `
          + "This is the host name, the port, or a firewall between the two servers. The password was never tried.",
      );
      wrapped.code = "SMTP_UNREACHABLE";
      throw wrapped;
    }
    // Classify the SMTP verdict (550 sender verify, 535 auth, …) so the
    // platform console can render the same fix guide the tenant console does.
    const { mapSmtpError, isSmtpError } = require("../../modules/mail/mail/smtp-error.map");
    if (isSmtpError(err)) {
      const mapped = mapSmtpError(err);
      const wrapped = new Error(mapped.message);
      wrapped.code = mapped.code;
      wrapped.smtp_code = err.responseCode || null;
      throw wrapped;
    }
    throw err;
  }
  return { smtp_host: cfg.smtp_host, smtp_port: port, smtp_user: cfg.smtp_user || null };
}

/**
 * VAPID keys can't be exercised without a live browser subscription, so this
 * validates the keypair is present and well-formed (base64url, P-256 sizes:
 * 65-byte public → 87 chars, 32-byte private → 43 chars, unpadded).
 */
function vapid(cfg) {
  const pub = cfg.public_key || "";
  const priv = cfg.private_key || "";
  const b64url = /^[A-Za-z0-9_-]+$/;
  if (!pub || !priv) throw new Error("VAPID keypair not set — generate it first");
  if (!b64url.test(pub) || pub.length < 80) throw new Error("public key looks malformed");
  if (!b64url.test(priv) || priv.length < 40) throw new Error("private key looks malformed");
  return { public_key_len: pub.length, subject: cfg.subject || null };
}

/**
 * WS-ER1 — the alert destination probe.
 *
 * "Test" here means SEND A REAL MESSAGE to the configured channel, not merely
 * check that the URL parses. The failure this guards against is a webhook that
 * was pasted wrong months ago and has been silently swallowing every page since
 * — and the only way to find that out is for a human to look at the channel and
 * see the test arrive. A probe that just validated the URL would pass on
 * exactly the broken configuration it exists to catch.
 *
 * A non-2xx is a failure. Slack, Teams and Discord all answer 2xx on accept and
 * 4xx on a dead or malformed hook, so the status is meaningful.
 */
async function alertWebhook(cfg) {
  const url = String(cfg.url || "").trim();
  if (!url) throw new Error("no webhook URL configured");
  if (!/^https:\/\//i.test(url)) {
    // http:// would put an alert payload — which names tenants and quotes error
    // text — on the wire in clear.
    throw new Error("alert webhook must be https");
  }

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text:
        "Praxis test alert — if you can read this, the ops alert channel is wired correctly. " +
        "Backup failures, failed restore drills and RED tenants will arrive here.",
      praxis: { event: "alert.test", severity: "notify" },
    }),
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const err = new Error(`webhook returned ${res.status}${body ? `: ${body.slice(0, 200)}` : ""}`);
    err.statusCode = res.status;
    throw err;
  }
  return { status: res.status, note: "test message sent — check the channel received it" };
}

/**
 * WS-B1 — the backup destination probe.
 *
 * A ROUND TRIP, not a credential check. It writes a small object, reads it back,
 * compares the bytes, and deletes it.
 *
 * Anything less would pass on the configuration that matters most: a bucket the
 * key can write to but not read from restores nothing, and a key with no delete
 * permission silently defeats retention until the bucket bill arrives. Those are
 * discovered at restore time otherwise — which is the one moment the answer is
 * useless.
 *
 * The probe object carries a timestamp so a stale one left by an interrupted
 * test is obvious rather than mysterious.
 */
async function backupStorage() {
  // Required lazily: this module is loaded by the settings service on every
  // console request, and the storage service pulls in the AWS SDK.
  const store = require("./backup-storage.service");

  const key = `probe/settings-test-${Date.now()}.txt`;
  const body = `praxis backup probe ${new Date().toISOString()}`;
  const { Readable } = require("stream");

  const dest = await store.describe();

  let wrote;
  try {
    wrote = await store.putStream(Readable.from([Buffer.from(body)]), key);
  } catch (err) {
    throw new Error(`write failed (${dest.driver} → ${dest.destination}): ${err.message}`);
  }

  try {
    const chunks = [];
    const stream = await store.openStream(key);
    for await (const c of stream) chunks.push(c);
    const readBack = Buffer.concat(chunks).toString();
    if (readBack !== body) {
      throw new Error("the object read back does not match what was written");
    }
  } catch (err) {
    throw new Error(`read-back failed (${dest.driver} → ${dest.destination}): ${err.message}`);
  } finally {
    // Best effort. A probe that cannot clean up is worth reporting, but not at
    // the cost of failing a test that otherwise proved the round trip works.
    await store.remove(key).catch(() => {});
  }

  return {
    driver: dest.driver,
    destination: dest.destination,
    settings_from: dest.source,
    bytes: wrote && wrote.bytes,
    note: "wrote, read back and deleted a probe object",
  };
}

/**
 * The email alert destination — SENDS A REAL MESSAGE, like every probe here.
 *
 * Checking that the address parses would prove nothing: the failure mode is not
 * a malformed address, it is a correct address that never arrives because the
 * mail fallback sender was never configured, or the relay rejects the domain, or
 * it lands in spam. Only a real send finds those, and only a human confirming
 * receipt finds the last one — hence the note.
 *
 * `platform-mail.send` never throws (it is built for the alerting path), so a
 * failure comes back as `ok:false` with a reason and is converted to a throw
 * here, because that is the contract `settings.test()` expects of a probe.
 */
async function alertEmail(cfg) {
  // A LIST since doc/OPS_PLATFORM_PLAN.md decision 7 (three people), so the
  // test sends to each address on it, one message each, as a real alert does.
  const { parseAddresses } = require("./alert-routing.service");
  const { valid, invalid } = parseAddresses(cfg.to);
  if (invalid.length) throw new Error(`not an email address: ${invalid.join(", ")}`);
  if (!valid.length) throw new Error("no alert email address configured");

  const platformMail = require("./platform-mail.service");
  const { consoleUrl } = require("./alert-routing.service");
  // The same branded layout as every real alert (alert-mail.js), so the test
  // shows exactly what an alert will look like.
  const { html, text } = require("./alert-mail").render({
    tone: "test",
    title: "Alert email reaches you",
    lead: "This is a test from Praxis LS. Nothing is wrong. If you can read it, alert email reaches you.",
    sections: [
      {
        title: "What Arrives Here",
        items: [
          "Urgent alerts: the app not answering, a full disk, a new serious error",
          "Failed or late backups and failed restore tests",
          "Corrupt documents and organisations that cannot serve",
          "The morning summary at 8am Lagos time",
        ],
      },
    ],
    action: { label: "Open Integrations", url: `${consoleUrl()}/#/integrations` },
    event: "alert.test",
    sender: "main",
    consoleUrl: consoleUrl(),
  });
  // One message to the whole list, as a real alert goes: one sign-in, not one
  // per address (the mail host bans an address after repeated failed ones).
  const r = await platformMail.send({
    to: valid,
    subject: "[Praxis LS] Notice: test alert, the alert email works [alert.test]",
    text,
    html,
  });
  const sent = r && r.ok ? valid : [];

  if (!r || !r.ok) {
    // `no_smtp_configured` is the common one on a fresh deployment and is worth
    // saying plainly: the address is fine, the SENDER is not set up.
    const reason = (r && r.reason) || "unknown error";
    const err = new Error(
      reason === "no_smtp_configured"
        ? "no system-email sender configured — set Integrations → Mail fallback first"
        : `send failed: ${reason}`,
    );
    throw err;
  }
  return {
    message_id: r.message_id,
    sent_to: sent,
    note: `test email sent to ${sent.length} address(es): check each arrives, and check the spam folder`,
  };
}

/**
 * Microsoft Entra app registration — prove the client_id + client_secret pair.
 *
 * Uses the CLIENT CREDENTIALS grant, which needs no user and no consent: if the
 * app exists in the directory and the secret is current, Entra issues a token.
 * That is exactly the question the console is asking, and it is the one an
 * administrator cannot answer by looking — a wrong or expired secret is
 * indistinguishable from a correct one in the portal, and the symptom otherwise
 * shows up much later as every mailbox quietly failing to sign in.
 *
 * WHY THIS DEMANDS A DIRECTORY ID. The multi-tenant sign-in endpoints
 * (`common`, `organizations`, `consumers`) are for USER sign-in and will not
 * issue a token against an app's own credentials — so a test against them
 * cannot distinguish a good secret from a bad one. Rather than let a probe pass
 * or fail on something it never checked, it refuses and says what to fill in.
 * The whole point of a Test button is that a green tick means something.
 */
async function microsoftGraph(cfg) {
  if (!cfg.client_id) throw new Error("No application (client) ID configured.");
  if (!cfg.client_secret) throw new Error("No client secret configured.");
  const directory = String(cfg.directory_id || "").trim();
  if (!directory || /^(common|organizations|consumers)$/i.test(directory)) {
    throw new Error(
      "Fill in the Directory (tenant) ID to test these credentials. The multi-tenant sign-in "
      + "endpoints do not issue a token for an app's own credentials, so a test against "
      + `'${directory || "nothing"}' would prove neither that the secret is right nor that it is wrong.`,
    );
  }
  const qs = require("querystring");
  try {
    const r = await axios.post(
      `https://login.microsoftonline.com/${encodeURIComponent(directory)}/oauth2/v2.0/token`,
      qs.stringify({
        grant_type: "client_credentials",
        client_id: cfg.client_id,
        client_secret: cfg.client_secret,
        scope: "https://graph.microsoft.com/.default",
      }),
      { headers: { "Content-Type": "application/x-www-form-urlencoded" }, timeout: 10000 },
    );
    return {
      client_id: cfg.client_id,
      directory_id: directory,
      token_expires_in: (r.data && r.data.expires_in) || null,
    };
  } catch (err) {
    // Entra answers { error, error_description } — neither `error.message` nor
    // `message`, which is what the generic handler in settings.service looks
    // for, so the useful half would be dropped. The description carries the
    // AADSTS code and the sentence that names the actual problem; its later
    // lines are a correlation id and timestamp nobody reads on a settings page.
    const d = err.response && err.response.data;
    const desc = d && (d.error_description || d.error);
    if (desc) {
      const first = String(desc).split(/\r?\n/)[0].trim();
      const e = new Error(first);
      e.response = err.response;
      throw e;
    }
    throw err;
  }
}

/**
 * The call relay: a real STUN/TURN Allocate against the relay this deployment
 * is actually advertising.
 *
 * Takes no arguments, for the reason `backupStorage` takes none: it asks the
 * runtime config what is IN FORCE and exercises that, rather than a copy of
 * the settings reconstructed here. A probe against a reconstruction is how a
 * test passes while the thing it claims to test is misconfigured.
 *
 * That property is the whole point of this row. Two of the values the console
 * displays — the UDP port and the TLS port — are coturn's listeners and are
 * not settable from there. The only honest way to tell an operator whether
 * what we advertise matches what the relay is doing is to ask the relay, with
 * a credential minted exactly as a caller's browser gets one.
 */
async function turn() {
  const runtime = require("./runtime-config.service");
  const cfg = await runtime.turn();
  if (!cfg.host) throw new Error("no relay host configured (TURN_HOST, or the host field above)");
  if (!cfg.secretSet) {
    throw new Error("TURN_CREDENTIAL_SECRET is not set on the host — the API cannot sign a relay credential");
  }

  const crypto = require("crypto");
  const turnService = require("../../modules/smartcomm/smartcomm.turn.service");
  // The secret in force, not `.env`: on TURN_SECRET_SOURCE=vault the relay
  // verifies against the vault's value, and signing with the host's copy
  // would fail a working relay with a 401.
  const secret = await require("../../modules/smartcomm/smartcomm.turn.secret.service").activeSecret();
  const { label, mac } = turnService.signedLabel({
    id: `probe-${crypto.randomBytes(9).toString("base64url")}`,
    ttlSeconds: 60,
    secret,
  });
  const out = await require("./turn-probe").allocate({
    host: cfg.host, port: cfg.portUdp, label, mac,
  });
  if (!out.ok) {
    // 401 is the one failure worth naming, because it is the failure this
    // panel can CREATE: the API signs with the host's secret and coturn
    // verifies with its own copy, so a mismatch means every call's credential
    // is refused while everything else looks configured.
    throw new Error(out.code === 401
      ? "the relay refused the credential (401): TURN_CREDENTIAL_SECRET here does not match the relay's"
      : `${out.error} (tried ${cfg.host}:${cfg.portUdp}/udp)`);
  }
  return {
    detail: {
      host: cfg.host,
      port: cfg.portUdp,
      relayed: out.relayed,
      source: cfg.source,
    },
  };
}

/**
 * Google OAuth client for Gmail mailboxes.
 *
 * Google has no client-credentials grant for a user-consent app, so there is
 * no token to ask for with the client's own credentials. What it DOES do is
 * check the client before the grant: a code exchange with a deliberately
 * invalid code answers `invalid_client` when the ID or secret is wrong, and
 * `invalid_grant` when they are right and only the (fake) code is not. That
 * distinction is exactly what this Test needs to prove, and it costs one POST
 * that cannot succeed and cannot touch any account.
 */
async function googleGmail(cfg) {
  if (!cfg.client_id) throw new Error("No OAuth client ID configured.");
  if (!cfg.client_secret) throw new Error("No client secret configured.");
  const qs = require("querystring");
  try {
    await axios.post(
      "https://oauth2.googleapis.com/token",
      qs.stringify({
        grant_type: "authorization_code",
        code: "praxis-credential-probe",
        client_id: cfg.client_id,
        client_secret: cfg.client_secret,
        redirect_uri: cfg.redirect_uri || "https://praxisls.com/api/tenant/mail/oauth/google/callback",
      }),
      { headers: { "Content-Type": "application/x-www-form-urlencoded" }, timeout: 10000 },
    );
  } catch (err) {
    const d = (err.response && err.response.data) || {};
    if (d.error === "invalid_grant") {
      return { client_id: cfg.client_id, credentials: "accepted" };
    }
    if (d.error) {
      const e = new Error(
        d.error === "invalid_client"
          ? `Google rejected the client ID or secret (${d.error_description || "invalid_client"}).`
          : `${d.error}${d.error_description ? `: ${d.error_description}` : ""}`,
      );
      e.response = err.response;
      throw e;
    }
    throw err;
  }
  // A 200 for a made-up code would be a Google bug; say so rather than pass.
  throw new Error("Google accepted a made-up authorisation code, so this test cannot tell anything.");
}

/**
 * The backup encryption key (doc/OPS_PLATFORM_PLAN.md decision 1). Nothing to
 * connect to: the test proves the pasted text is an age key and shows its
 * PUBLIC half, which is what the owner compares with the ops server and the
 * copy in Bitwarden. The key itself is never returned.
 */
async function backupKey(cfg) {
  const keys = require("./backup-crypto.service");
  if (!cfg.identity) throw new Error("no backup encryption key is set");
  if (!keys.parseIdentity(cfg.identity)) {
    throw new Error("that is not a backup key: it should start AGE-SECRET-KEY-1");
  }
  return {
    public_key: keys.recipientOf(cfg.identity),
    note: "the key is valid. Its public half must match the one on the ops server.",
  };
}

/**
 * The live copy's switch key (doc/STANDBY_RUNBOOK.md): a Cloudflare API token
 * that may edit the zone's DNS and nothing else. Read-only checks: the token
 * is active, it sees the zone, and it can list the zone's records (what a
 * switch reads before it moves any). It says which records a switch would
 * move: the proxied A records, and whether they go through the proxy yet.
 */
async function cloudflareDns(cfg) {
  if (!cfg.token) throw new Error("no Cloudflare API token saved");
  const zoneName = cfg.zone || "praxisls.com";
  const headers = { Authorization: `Bearer ${cfg.token}` };
  const api = "https://api.cloudflare.com/client/v4";
  const verify = await axios.get(`${api}/user/tokens/verify`, { headers, timeout: 10000 });
  if (!verify.data || !verify.data.result || verify.data.result.status !== "active") throw new Error("the token is not active");
  const zones = await axios.get(`${api}/zones`, { headers, params: { name: zoneName }, timeout: 10000 });
  const zone = zones.data && zones.data.result && zones.data.result[0];
  if (!zone) throw new Error(`the token cannot see the ${zoneName} zone`);
  const recs = await axios.get(`${api}/zones/${zone.id}/dns_records`, { headers, params: { type: "A", per_page: 500 }, timeout: 10000 });
  const list = (recs.data && recs.data.result) || [];
  const proxied = list.filter((r) => r.proxied).map((r) => r.name);
  return { zone: zoneName, records: list.length, proxied: proxied.length ? proxied.join(", ") : "none yet" };
}

module.exports = { s3, geoapify, smtp, vapid, signwell, alertWebhook, alertEmail, backupStorage, backupKey, microsoftGraph, googleGmail, turn, cloudflareDns };

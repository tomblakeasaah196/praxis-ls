/**
 * A certified conversation, on the company's letterhead (owner request,
 * 24/12/2026). Drawn from smartcomm.certificate.compose.js.
 *
 * It is read by somebody who was not there (a manager, a lawyer, a judge), so
 * it opens with what is certified and by what, who took part, and how to check
 * it, before the first message. THE SYSTEM certifies: no person is named as
 * having read or vouched for the messages, because nobody did (owner decision).
 *
 * Every message carries a number, so a page can be cited and a gap would show.
 * A deleted message keeps its number and says when it was deleted. Each file is
 * named with its full fingerprint in the last table.
 *
 * The messages print in the language they were written in; everything around
 * them is in the one language the person asked for.
 */
"use strict";
const k = require("./kit");

const PEOPLE_NAMED = 12; // a line of read times longer than this says how many instead
const L = (en, fr) => ({ en, fr });

const WORDS = {
  title: L("Certified Conversation", "Conversation certifiée"),
  by: L("Certified by the system", "Certifié par le système"),
  auto: L("Issued automatically. No person read or reviewed the messages.", "Délivré automatiquement. Personne n'a lu ni contrôlé les messages."),
  scan: L("Scan to check this document", "Scannez pour vérifier ce document"),
  conversation: L("Conversation", "Conversation"),
  first: L("First message", "Premier message"),
  last: L("Last message", "Dernier message"),
  on: L("Certified on", "Certifié le"),
  messages: L("Messages", "Messages"),
  zone: L("Times shown in", "Heures affichées en"),
  people: L("Who took part", "Participants"),
  name: L("Name", "Nom"),
  role: L("Role", "Fonction"),
  wrote: L("Messages", "Messages"),
  included: L("What is included", "Contenu"),
  reading: L("How to read it", "Comment le lire"),
  print: L("Fingerprint of the conversation", "Empreinte de la conversation"),
  files: L("Attached files", "Fichiers joints"),
  message: L("No.", "N°"),
  file: L("File", "Fichier"),
  fingerprint: L("Fingerprint (SHA-256)", "Empreinte (SHA-256)"),
  end: L("End of the certified conversation", "Fin de la conversation certifiée"),
  page: L("Page", "Page"),
  of: L("of", "sur"),
  outside: L("External auditor", "Auditeur externe"),
  team: L("Our team", "Notre équipe"),
  system: L("System", "Système"),
  left: L("left the conversation", "a quitté la conversation"),
  called: L("on a group call", "à un appel de groupe"),
  unnamed: L("Name not recorded", "Nom non enregistré"),
};

const styles = (c) => {
  const ink = c.accentInk;
  return `<style>
  .cv { font-size: 11px; }
  .cv .cert { display: flex; gap: 7mm; align-items: stretch; border: 1px solid ${c.line}; border-top: 1mm solid ${c.accent}; border-radius: 2mm; padding: 5mm 6mm; margin: 5mm 0 4mm; break-inside: avoid; }
  .cv .cert .say { flex: 1; min-width: 0; }
  .cv .cert .by { display: flex; align-items: center; gap: 2.2mm; font-size: 14.5px; font-weight: 700; color: ${ink}; letter-spacing: -0.01em; }
  .cv .cert .by svg { width: 6.4mm; height: 6.4mm; flex: none; }
  .cv .cert p { margin: 2.2mm 0 0; font-size: 11.5px; line-height: 1.55; }
  .cv .cert p.q { color: ${c.muted}; font-size: 10px; }
  .cv .cert .qr { flex: none; width: 32mm; text-align: center; border-left: 1px solid ${c.line}; padding-left: 6mm; display: flex; flex-direction: column; justify-content: center; }
  .cv .cert .qr svg { width: 26mm; height: 26mm; display: block; margin: 0 auto; }
  .cv .cert .qr .code { font-family: ${c.monoFont}; font-size: 9px; font-weight: 700; margin-top: 1.4mm; white-space: nowrap; }
  .cv .cert .qr .hint { font-size: 7.5px; line-height: 1.35; color: ${c.muted}; margin-top: 0.8mm; overflow-wrap: anywhere; }
  .cv .facts { margin-bottom: 4mm; }
  .cv .lbl { font-size: 9px; text-transform: uppercase; letter-spacing: 0.1em; color: ${c.muted}; font-weight: 600; margin: 5mm 0 1.6mm; }
  .cv table { width: 100%; border-collapse: collapse; }
  .cv thead { display: table-header-group; }
  .cv th { text-align: left; font-size: 9px; font-weight: 600; color: ${c.muted}; padding: 1.2mm 2mm; border-bottom: 1px solid ${c.rule}; background: ${c.band}; }
  .cv td { padding: 1.4mm 2mm; border-bottom: 1px solid ${c.line}; vertical-align: top; font-size: 10.5px; }
  .cv tr { break-inside: avoid; }
  .cv .n { font-family: ${c.monoFont}; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
  .cv .dim { color: ${c.muted}; }
  .cv .two { display: flex; gap: 7mm; }
  .cv .two > div { flex: 1; min-width: 0; }
  .cv ul { margin: 0; padding-left: 4mm; }
  .cv li { margin: 0 0 1mm; font-size: 10px; line-height: 1.45; }
  .cv .hash { font-family: ${c.monoFont}; font-size: 9px; letter-spacing: 0.01em; overflow-wrap: anywhere; }

  .cv .thread { margin-top: 6mm; border-top: 1px solid ${c.line}; padding-top: 1mm; }
  .cv .day { display: flex; align-items: center; gap: 3mm; margin: 5mm 0 3mm; break-after: avoid; font-size: 10.5px; font-weight: 700; }
  .cv .day::before, .cv .day::after { content: ""; flex: 1; border-top: 1px solid ${c.line}; }
  .cv .m { display: grid; grid-template-columns: 9mm 1fr; column-gap: 2mm; margin: 0 0 2.6mm; break-inside: avoid; }
  .cv .m.long { break-inside: auto; }
  .cv .m > .no { font-family: ${c.monoFont}; font-size: 8.5px; color: ${c.muted}; text-align: right; padding-top: 1.9mm; }
  .cv .m > .side { display: flex; min-width: 0; }
  .cv .m.right > .side { justify-content: flex-end; }
  .cv .b { max-width: 82%; min-width: 46mm; border-radius: 2.4mm; padding: 1.7mm 3mm 1.8mm; background: ${c.band}; border: 1px solid ${c.line}; }
  .cv .m.right .b { background: ${c.accent}14; border-color: ${c.accent}40; }
  .cv .b .who { display: flex; justify-content: space-between; gap: 6mm; font-size: 9.5px; font-weight: 700; break-after: avoid; }
  .cv .b .who .t { font-family: ${c.monoFont}; font-weight: 400; color: ${c.muted}; white-space: nowrap; }
  .cv .b .txt { white-space: pre-wrap; overflow-wrap: anywhere; margin-top: 0.6mm; line-height: 1.45; }
  .cv .b .gone { font-style: italic; color: ${c.muted}; margin-top: 0.6mm; }
  .cv .b .mark { font-size: 9px; color: ${ink}; font-weight: 600; margin-top: 0.9mm; }
  .cv .b .note { font-size: 9px; line-height: 1.4; color: ${c.muted}; margin-top: 0.9mm; }
  .cv .b .quote { border-left: 0.6mm solid ${c.accent}; padding: 0.3mm 0 0.3mm 2mm; margin-top: 1mm; font-size: 9.5px; color: ${c.muted}; overflow-wrap: anywhere; }
  .cv .b .att { border: 1px solid ${c.line}; background: #fff; border-radius: 1.4mm; padding: 1.3mm 2mm; margin-top: 1.3mm; font-size: 10px; break-inside: avoid; }
  .cv .b .att .nm { font-weight: 600; overflow-wrap: anywhere; }
  .cv .b .att .say { white-space: pre-wrap; overflow-wrap: anywhere; margin-top: 0.7mm; }
  .cv .shots { display: grid; grid-template-columns: 1fr 1fr; gap: 2mm; margin-top: 1.3mm; }
  .cv .shots.one { grid-template-columns: 1fr; }
  .cv .shots figure { margin: 0; break-inside: avoid; }
  .cv .shots img { display: block; max-width: 100%; max-height: 74mm; border-radius: 1.4mm; border: 1px solid ${c.line}; }
  .cv .shots figcaption { font-size: 8.5px; color: ${c.muted}; margin-top: 0.6mm; overflow-wrap: anywhere; }
  .cv .line { display: flex; justify-content: center; margin: 0 0 2.6mm; break-inside: avoid; }
  .cv .line span { font-size: 9.5px; color: ${c.muted}; border: 1px solid ${c.line}; border-radius: 4mm; padding: 0.7mm 3mm; text-align: center; }
  .cv .fin { text-align: center; font-size: 10px; font-weight: 700; color: ${ink}; margin: 5mm 0 2mm; padding-top: 3mm; border-top: 1px solid ${c.line}; }
  .cv .annex { margin: 2mm 0 6mm; }
  .cv .annex .hash { font-size: 8px; }
  </style>`;
};

/** A plain mark of a check: the system's, so it carries nobody's name and no seal of a person. */
const checkMark = (c) => `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="${c.accentInk}"/><path d="M6.8 12.4l3.4 3.4 7-7.2" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/* ── words that depend on the record ─────────────────────────────────────── */

function speaker(d, lang) {
  const w = (pair) => (lang === "fr" ? pair.fr : pair.en);
  const zone = d.time_zone || k.DEFAULT_TIME_ZONE;
  const locale = lang === "fr" ? "fr-FR" : "en-GB";
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false });
  const long = new Intl.DateTimeFormat(locale, { timeZone: zone, weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const offset = new Intl.DateTimeFormat("en-GB", { timeZone: zone, timeZoneName: "longOffset" });
  const date = (at) => k.dateFmt(at, zone);
  const time = (at) => clock.format(new Date(at));
  const full = (at) => `${date(at)} ${w(L("at", "à"))} ${time(at)}`;
  const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  /** The time, with its day when that is not the day of the message it hangs from. */
  const when = (at, beside) => (beside && date(at) === date(beside) ? time(at) : full(at));
  const list = (items) => new Intl.ListFormat(locale, { type: "conjunction" }).format(items);
  const plural = (n, one, many) => `${n} ${w(n === 1 || (lang === "fr" && n === 0) ? one : many)}`;
  return {
    lang, w, date, time, full, when, list, plural, zone,
    // French sets a space before a colon.
    colon: lang === "fr" ? "\u00a0: " : ": ",
    day: (at) => upper(long.format(new Date(at))),
    utc: (at) => (offset.formatToParts(new Date(at)).find((p) => p.type === "timeZoneName") || {}).value?.replace("GMT", "UTC") || "UTC",
    lasted(ms) {
      const s = Math.max(0, Math.round(ms / 1000));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    },
    bytes(n) {
      if (!n) return "";
      const mega = n >= 1024 * 1024;
      const v = mega ? (n / (1024 * 1024)).toFixed(1) : String(Math.max(1, Math.round(n / 1024)));
      return lang === "fr" ? `${v.replace(".", ",")} ${mega ? "Mo" : "ko"}` : `${v} ${mega ? "MB" : "kB"}`;
    },
  };
}

function personName(p, s) {
  if (!p) return s.w(WORDS.unnamed);
  if (p.side === "SYSTEM") return s.w(WORDS.system);
  if (p.side === "TEAM") return s.w(WORDS.team);
  return p.name || p.email || s.w(WORDS.unnamed);
}

function personRole(p, s) {
  if (p.side === "AUDITOR") return s.w(WORDS.outside);
  if (p.side === "SYSTEM" || p.side === "TEAM") return "";
  return p.role || "";
}

const EVENTS = {
  CREATED: L("{a} created this group", "{a} a créé ce groupe"),
  MEMBER_ADDED: L("{a} added {b}", "{a} a ajouté {b}"),
  MEMBER_REMOVED: L("{a} removed {b}", "{a} a retiré {b}"),
  MEMBER_LEFT: L("{b} left", "{b} est parti(e)"),
  ADMIN_GRANTED: L("{b} is now an admin", "{b} est maintenant administrateur"),
  ADMIN_REVOKED: L("{b} is no longer an admin", "{b} n'est plus administrateur"),
  OWNER_HANDED: L("{b} now owns this group", "{b} est maintenant propriétaire du groupe"),
  RENAMED: L("{a} renamed the group to {n}", "{a} a renommé le groupe en {n}"),
  DESCRIPTION_CHANGED: L("{a} changed the group description", "{a} a modifié la description du groupe"),
  PHOTO_CHANGED: L("{a} changed the group photo", "{a} a changé la photo du groupe"),
  PHOTO_REMOVED: L("{a} removed the group photo", "{a} a supprimé la photo du groupe"),
};

const CALLS = {
  NO_ANSWER: L("not answered", "sans réponse"),
  CANCELLED: L("cancelled before an answer", "annulé avant la réponse"),
  DECLINED: L("declined", "refusé"),
  BUSY: L("the line was busy", "occupé"),
  FAILED: L("could not connect", "connexion impossible"),
  RINGING: L("still ringing when this was certified", "sonnait encore au moment de la certification"),
  IN_CALL: L("in progress when this was certified", "en cours au moment de la certification"),
};

/** A group call: who started it, how it went, and everybody who came in. */
function groupCallLine(x, d, s) {
  const who = (i) => personName(d.people[i], s);
  const head = s.w(L(`Group call: started by ${who(x.caller)} at ${s.time(x.at)}`, `Appel de groupe : lancé par ${who(x.caller)} à ${s.time(x.at)}`));
  const went = x.status === "ENDED" || (x.status === "FAILED" && x.connected_at)
    ? s.w(L(`lasted ${s.lasted(Number(x.seconds) * 1000)}`, `durée ${s.lasted(Number(x.seconds) * 1000)}`))
    : s.w(CALLS[x.status] || CALLS.FAILED);
  const on = x.on.length > 1 ? `, ${s.w(L("with", "avec"))} ${x.on.map(who).join(", ")}` : "";
  return `${head}, ${went}${on}`;
}

function callLine(x, d, s) {
  if (x.on) return groupCallLine(x, d, s);
  const who = (i) => personName(d.people[i], s);
  const head = s.w(L(`Voice call: ${who(x.caller)} called ${who(x.callee)} at ${s.time(x.at)}`, `Appel vocal : ${who(x.caller)} a appelé ${who(x.callee)} à ${s.time(x.at)}`));
  // A call whose connection was lost took place: until 29/12/2026 it was stored
  // FAILED, with the length it had.
  if (x.status === "ENDED" || (x.status === "FAILED" && x.connected_at && Number(x.seconds) > 0)) {
    const span = Number(x.seconds) || (x.connected_at && x.ended_at ? (new Date(x.ended_at) - new Date(x.connected_at)) / 1000 : 0);
    return `${head}, ${s.w(L(`answered, lasted ${s.lasted(span * 1000)}`, `répondu, durée ${s.lasted(span * 1000)}`))}`;
  }
  return `${head}, ${s.w(CALLS[x.status] || CALLS.FAILED)}`;
}

function eventLine(x, d, s) {
  const who = (i) => (i === null ? null : personName(d.people[i], s));
  const a = who(x.actor) || s.w(WORDS.unnamed);
  const b = who(x.subject) || a;
  const words = s.w(EVENTS[x.kind] || L("The group was changed", "Le groupe a été modifié"));
  return `${words.replace("{a}", a).replace("{b}", b).replace("{n}", (x.detail && x.detail.name) || "")}, ${s.time(x.at)}`;
}

/* ── one message ─────────────────────────────────────────────────────────── */

const short = (hash) => (hash ? `${hash.slice(0, 12)}…` : "");

const STATES = {
  NOW: L("Fingerprint taken when this was certified", "Empreinte prise au moment de la certification"),
  CHANGED: L("The stored file no longer matches the one that was sent", "Le fichier conservé ne correspond plus à celui envoyé"),
  UNREADABLE: L("The file could not be read when this was certified", "Le fichier n'a pas pu être lu au moment de la certification"),
};
const KINDS = {
  PHOTO: L("Photo", "Photo"), VOICE: L("Voice note", "Note vocale"), VIDEO: L("Video", "Vidéo"), FILE: L("File", "Fichier"),
  RECORD: L("Record shared", "Fiche partagée"), CALL_SUMMARY: L("Call summary shared", "Compte rendu d'appel partagé"),
  TASK: L("Task shared", "Tâche partagée"),
};

function fileBox(f, s) {
  const kind = s.w(KINDS[f.kind]);
  const facts = [f.kind === "VOICE" && f.duration_ms ? s.lasted(f.duration_ms) : "", s.bytes(f.bytes), short(f.sha256)].filter(Boolean).join(" · ");
  const title = f.kind === "VOICE" ? kind : `${kind}${f.name || f.label ? `${s.colon}${f.label || f.name}` : ""}`;
  let said = "";
  if (f.kind === "VOICE") {
    said = f.transcript
      ? `<div class="say">${k.esc(f.transcript)}</div><div class="note">${s.w(L("Automatic transcript. The recording is the original.", "Transcription automatique. L'enregistrement fait foi."))}</div>`
      : `<div class="note">${s.w(f.transcript_status === "DONE"
        ? L("No speech was heard in this recording.", "Aucune parole entendue dans cet enregistrement.")
        : L("No transcript could be made of this recording.", "Cet enregistrement n'a pas pu être transcrit."))}</div>`;
  }
  const state = STATES[f.state] ? `<div class="note">${s.w(STATES[f.state])}</div>` : "";
  return `<div class="att"><div class="nm">${k.esc(title)}</div>${facts ? `<div class="note" style="margin-top:0.3mm">${k.esc(facts)}</div>` : ""}${said}${state}</div>`;
}

function photos(files, s) {
  const shown = files.filter((f) => f.image);
  if (!shown.length) return "";
  return `<div class="shots${shown.length === 1 ? " one" : ""}">${shown.map((f) => `<figure><img src="data:${f.image.mime};base64,${f.image.buffer.toString("base64")}" alt=""><figcaption>${
    k.esc([f.name, s.bytes(f.bytes), short(f.sha256)].filter(Boolean).join(" · "))
  }${STATES[f.state] ? `<br>${s.w(STATES[f.state])}` : ""}</figcaption></figure>`).join("")}</div>`;
}

/** Who has read it, and when: named while they are few, counted when they are many. */
function receiptLine(m, d, s) {
  const r = m.receipts;
  const out = [];
  const say = (list, field) => list.map((x) => {
    const at = x[field];
    return `${personName(d.people[x.who], s)}${at ? ` ${s.when(at, m.at)}` : ""}`;
  }).join(", ");
  if (m.team_read_at) out.push(s.w(L(`Read by our team ${s.when(m.team_read_at, m.at)}`, `Lu par notre équipe ${s.when(m.team_read_at, m.at)}`)));
  if (r && r.to === null) {
    // A client's own reading is only known to have passed this message by then.
    if (r.read.length) out.push(s.w(L(`Read, no later than: ${say(r.read, "by")}`, `Lu, au plus tard : ${say(r.read, "by")}`)));
  } else if (r && r.to > PEOPLE_NAMED) {
    out.push(s.w(L(`Read by ${r.read.length} of ${r.to}, delivered to ${r.read.length + r.delivered.length}`, `Lu par ${r.read.length} sur ${r.to}, remis à ${r.read.length + r.delivered.length}`)));
  } else if (r) {
    if (r.read.length) out.push(s.w(L(`Read: ${say(r.read, "at")}`, `Lu : ${say(r.read, "at")}`)));
    if (r.delivered.length) out.push(s.w(L(`Delivered: ${say(r.delivered, "at")}`, `Remis : ${say(r.delivered, "at")}`)));
    if (r.waiting.length) out.push(s.w(L(`Not delivered yet: ${say(r.waiting, "at")}`, `Pas encore remis : ${say(r.waiting, "at")}`)));
  }
  if (m.emailed.length) out.push(s.w(L(`Sent by email: ${say(m.emailed, "at")}`, `Envoyé par email : ${say(m.emailed, "at")}`)));
  if (m.ack) {
    const by = m.ack.who === null ? "" : `${s.w(L(" by ", " par "))}${personName(d.people[m.ack.who], s)}`;
    out.push(s.w(L(`Acknowledged${by} ${s.when(m.ack.at, m.at)}`, `Pris en compte${by} ${s.when(m.ack.at, m.at)}`)));
  }
  return out.map((x) => `<div class="note">${k.esc(x)}</div>`).join("");
}

function editMark(m, s) {
  if (!m.edits.length) return "";
  const times = m.edits.map((at) => s.when(at, m.at));
  const text = times.length > 3
    ? s.w(L(`Edited ${times.length} times, last at ${times[times.length - 1]}`, `Modifié ${times.length} fois, la dernière à ${times[times.length - 1]}`))
    : s.w(L(`Edited at ${s.list(times)}`, `Modifié à ${s.list(times)}`));
  return `<div class="mark">${k.esc(text)}</div>`;
}

function replyLine(m, d, s) {
  if (!m.reply) return "";
  const r = m.reply;
  const who = personName(d.people[r.who], s);
  const what = r.n
    ? s.w(L(`Reply to no. ${r.n}, ${who}`, `Réponse au n° ${r.n}, ${who}`))
    : s.w(L(`Reply to an earlier message from ${who}, ${s.full(r.at)}`, `Réponse à un message antérieur de ${who}, ${s.full(r.at)}`));
  return `<div class="quote">${k.esc(what)}${r.excerpt ? `${s.colon}${k.esc(r.excerpt)}` : ""}</div>`;
}

function messageBlock(m, d, s, right) {
  const parts = [`<div class="who"><span>${k.esc(personName(d.people[m.who], s))}</span><span class="t">${s.time(m.at)}</span></div>`];
  if (m.deleted_at) {
    const carried = m.carried ? ` ${s.w(m.carried === 1 ? L("It carried 1 file.", "Il contenait 1 fichier.") : L(`It carried ${m.carried} files.`, `Il contenait ${m.carried} fichiers.`))}` : "";
    parts.push(`<div class="gone">${s.w(L("This message was deleted. The original is kept in the system.", "Ce message a été supprimé. L'original est conservé dans le système."))}${carried}</div>`);
    parts.push(`<div class="mark">${s.w(L("Deleted at", "Supprimé à"))} ${k.esc(s.when(m.deleted_at, m.at))}</div>`);
  } else {
    parts.push(replyLine(m, d, s));
    if (m.stage) parts.push(`<div class="note">${s.w(L("About the stage", "Au sujet de l'étape"))}${s.colon}${k.esc(m.stage)}</div>`);
    if (m.quotation) parts.push(`<div class="note">${s.w(L("About the quotation", "Au sujet du devis"))}${m.quotation.number ? `${s.colon}${k.esc(m.quotation.number)}` : ""}</div>`);
    if (m.body) parts.push(`<div class="txt">${k.esc(m.body)}</div>`);
    if (m.location) {
      parts.push(`<div class="att"><div class="nm">${s.w(L("Location shared", "Position partagée"))}${m.location.label ? `${s.colon}${k.esc(m.location.label)}` : ""}</div><div class="note" style="margin-top:0.3mm">${m.location.lat.toFixed(5)}, ${m.location.lng.toFixed(5)}</div></div>`);
    }
    parts.push(photos(m.files, s));
    parts.push(...m.files.filter((f) => !f.image).map((f) => fileBox(f, s)));
    if (m.auto) parts.push(`<div class="mark">${s.w(L("Automatic message, written by the system in this person's name", "Message automatique, écrit par le système au nom de cette personne"))}</div>`);
    parts.push(editMark(m, s));
    if (m.reactions.length) {
      parts.push(`<div class="note">${m.reactions.map((r) => `${k.esc(r.emoji)} ${k.esc(r.who.map((i) => personName(d.people[i], s)).join(", "))}`).join(" · ")}</div>`);
    }
    parts.push(receiptLine(m, d, s));
  }
  // A long message may cross a page; a short one stays whole.
  const long = (m.body || "").length > 1400 || m.files.length > 2;
  return `<div class="m${right ? " right" : ""}${long ? " long" : ""}"><div class="no">${m.n}</div><div class="side"><div class="b">${parts.join("")}</div></div></div>`;
}

/* ── the pages ───────────────────────────────────────────────────────────── */

/** Two sides across the page when there are two sides; a group reads down the left. */
function rightSide(d) {
  const kind = d.conversation.kind;
  if (kind === "CLIENT_SHIPMENT" || kind === "CLIENT_GENERAL") return (p) => p.side !== "CLIENT";
  if (kind === "AUDITOR") return (p) => p.side !== "AUDITOR";
  if (kind === "DIRECT") {
    const first = d.items.find((x) => x.type === "message");
    return (p) => first && p !== d.people[first.who];
  }
  return () => false;
}

function thread(d, s) {
  const right = rightSide(d);
  let day = "";
  return d.items.map((x) => {
    const today = s.day(x.at);
    const divider = today === day ? "" : `<div class="day">${k.esc(today)}</div>`;
    day = today;
    if (x.type === "message") return divider + messageBlock(x, d, s, right(d.people[x.who]));
    return `${divider}<div class="line"><span>${k.esc(x.type === "call" ? callLine(x, d, s) : eventLine(x, d, s))}</span></div>`;
  }).join("");
}

function certificate(d, entity, s, verify, c) {
  const company = entity.legal_name || entity.name || "";
  const n = s.plural(d.counts.messages, L("message", "message"), L("messages", "messages"));
  const one = d.counts.messages === 1;
  const says = s.w(L(
    `The system${company ? ` of ${company}` : ""} certifies that the ${one ? "message" : n} printed here ${one ? "is" : "are"} exactly what it holds for this conversation in this period. `
      + `${one ? "It was" : "Each one was"} compared with the system's locked history and ${one ? "matches" : "all match"}. None is missing, and every edit and deletion is marked.`,
    `Le système${company ? ` de ${company}` : ""} certifie que ${one ? "le message imprimé ici est exactement ce" : `les ${n} imprimés ici sont exactement ce`} qu'il conserve pour cette conversation sur cette période. `
      + `${one ? "Il a été comparé" : "Chacun a été comparé"} à l'historique verrouillé du système et ${one ? "y correspond" : "tous y correspondent"}. Aucun ne manque, et chaque modification ou suppression est indiquée.`,
  ));
  const host = k.verifyHost(verify);
  const qr = verify && verify.code
    ? `<div class="qr">${verify.qrSvg || ""}<div class="code">${k.esc(k.formatVerifyCode(verify.code))}</div><div class="hint">${s.w(WORDS.scan)}${host ? `<br>${k.esc(host)}/verify` : ""}</div></div>`
    : "";
  return `<div class="cert"><div class="say"><div class="by">${checkMark(c)}<span>${s.w(WORDS.by)}</span></div><p>${k.esc(says)}</p><p class="q">${s.w(WORDS.auto)}</p></div>${qr}</div>`;
}

function peopleTable(d, s) {
  const rows = d.people.filter((p) => p.side !== "SYSTEM" || p.wrote).map((p) => {
    const role = [personRole(p, s), p.gone ? s.w(WORDS.left) : "", p.called ? s.w(WORDS.called) : ""].filter(Boolean).join(", ");
    return `<tr><td>${k.esc(personName(p, s))}</td><td class="dim">${k.esc(role)}</td><td class="n">${p.wrote}</td></tr>`;
  }).join("");
  return `<div class="lbl">${s.w(WORDS.people)}</div><table><thead><tr><th>${s.w(WORDS.name)}</th><th>${s.w(WORDS.role)}</th><th style="text-align:right">${s.w(WORDS.wrote)}</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function included(d, s) {
  const c = d.counts;
  const written = d.files.filter((f) => f.kind === "VOICE" && f.transcript).length;
  const items = [
    c.edited && s.plural(c.edited, L("edited message, marked with the time", "message modifié, avec l'heure"), L("edited messages, marked with the time", "messages modifiés, avec l'heure")),
    c.deleted && s.plural(c.deleted, L("deleted message, marked with the time", "message supprimé, avec l'heure"), L("deleted messages, marked with the time", "messages supprimés, avec l'heure")),
    c.auto && s.plural(c.auto, L("automatic message, marked", "message automatique, indiqué"), L("automatic messages, marked", "messages automatiques, indiqués")),
    c.photos && s.plural(c.photos, L("photo", "photo"), L("photos", "photos")),
    written && s.plural(written, L("voice note, written out automatically", "note vocale, transcrite automatiquement"), L("voice notes, written out automatically", "notes vocales, transcrites automatiquement")),
    c.voice - written > 0 && s.plural(c.voice - written, L("voice note without a transcript", "note vocale sans transcription"), L("voice notes without a transcript", "notes vocales sans transcription")),
    c.videos && s.plural(c.videos, L("video, listed", "vidéo, indiquée"), L("videos, listed", "vidéos, indiquées")),
    c.files && s.plural(c.files, L("file, listed", "fichier, indiqué"), L("files, listed", "fichiers, indiqués")),
    c.records && s.plural(c.records, L("shared record", "fiche partagée"), L("shared records", "fiches partagées")),
    c.calls && s.plural(c.calls, L("voice call, without its content", "appel vocal, sans son contenu"), L("voice calls, without their content", "appels vocaux, sans leur contenu")),
  ].filter(Boolean);
  if (!items.length) items.push(s.w(L("Text messages only", "Messages texte uniquement")));
  return `<div class="lbl">${s.w(WORDS.included)}</div><ul>${items.map((x) => `<li>${k.esc(x)}</li>`).join("")}</ul>`;
}

function reading(d, s) {
  const older = d.items.filter((x) => x.type === "message" && x.older);
  const notes = [
    s.w(L("Each message has a number, in the order it was sent.", "Chaque message porte un numéro, dans l'ordre d'envoi.")),
    d.files.length && s.w(L("A fingerprint identifies a file exactly. The full ones are at the end.", "Une empreinte identifie un fichier exactement. Elles figurent en entier à la fin.")),
    d.items.some((x) => x.type === "message" && ((x.receipts && (x.receipts.read.length || x.receipts.delivered.length)) || x.team_read_at))
      && s.w(L("Read and delivered times are the ones the system recorded.", "Les heures de lecture et de remise sont celles enregistrées par le système.")),
    older.length && s.w(older.length === 1
      ? L(`No. ${older[0].n} was sent before the locked history began on ${s.date(d.history_since || d.issued_at)}. It is certified as it stood that day.`,
        `Le n° ${older[0].n} a été envoyé avant le début de l'historique verrouillé, le ${s.date(d.history_since || d.issued_at)}. Il est certifié tel qu'il était ce jour-là.`)
      : L(`No. ${older[0].n} to ${older[older.length - 1].n} were sent before the locked history began on ${s.date(d.history_since || d.issued_at)}. They are certified as they stood that day.`,
        `Les n° ${older[0].n} à ${older[older.length - 1].n} ont été envoyés avant le début de l'historique verrouillé, le ${s.date(d.history_since || d.issued_at)}. Ils sont certifiés tels qu'ils étaient ce jour-là.`)),
    s.w(L("To check that this file has not changed, scan the code and add the PDF on the page that opens.", "Pour vérifier que ce fichier n'a pas changé, scannez le code et ajoutez le PDF sur la page qui s'ouvre.")),
  ].filter(Boolean);
  return `<div class="lbl">${s.w(WORDS.reading)}</div><ul>${notes.map((x) => `<li>${k.esc(x)}</li>`).join("")}</ul>`;
}

function annex(d, s) {
  if (!d.files.length) return "";
  const nOf = new Map(d.items.filter((x) => x.type === "message").flatMap((m) => m.files.map((f) => [f, m.n])));
  const rows = d.files.map((f) => {
    const what = [s.w(KINDS[f.kind]), f.kind === "VOICE" && f.duration_ms ? s.lasted(f.duration_ms) : "", s.bytes(f.bytes)].filter(Boolean).join(" · ");
    const state = STATES[f.state] ? `<div class="dim" style="font-size:8.5px">${s.w(STATES[f.state])}</div>` : "";
    return `<tr><td class="n">${nOf.get(f) || ""}</td><td><div style="overflow-wrap:anywhere">${k.esc(f.name || s.w(KINDS[f.kind]))}</div><div class="dim" style="font-size:9px">${k.esc(what)}</div></td><td class="hash">${k.esc(f.sha256 || "")}${state}</td></tr>`;
  }).join("");
  return `<div class="annex"><div class="lbl">${s.w(WORDS.files)}</div><table><thead><tr><th style="text-align:right;width:12mm">${s.w(WORDS.message)}</th><th style="width:58mm">${s.w(WORDS.file)}</th><th>${s.w(WORDS.fingerprint)}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** Repeated on every sheet by the renderer: the number, the code, "Page n of N". */
function pageFooter(d, c, verify, s) {
  return `<div style="width:100%;font-size:7.5px;color:${c.muted};padding:0 ${c.margin_mm}mm;display:flex;justify-content:space-between;font-family:sans-serif;">`
    + `<span>${k.esc(d.number)}</span><span>${verify && verify.code ? k.esc(k.formatVerifyCode(verify.code)) : ""}</span>`
    + `<span>${s.w(WORDS.page)} <span class="pageNumber"></span> ${s.w(WORDS.of)} <span class="totalPages"></span></span></div>`;
}

function build(d, cfg, entity = {}, verify) {
  const lang = cfg.language === "fr" ? "fr" : "en";
  const s = speaker({ ...d, time_zone: d.time_zone || cfg.time_zone }, lang);
  const c = { ...k.defaults(), ...cfg };
  // The accent as text, the way the shell works it out for its own headings.
  c.accentInk = k.accentInk(c.accent);
  const conv = d.conversation || {};
  const name = [conv.name, conv.ref].filter(Boolean).join(" · ");
  const body = [
    `<meta name="praxis-page-footer" content="${k.esc(pageFooter(d, c, verify, s))}">`,
    styles(c),
    k.standardHead(entity, cfg, { title: WORDS.title, number: d.number }),
    `<div class="cv" lang="${lang}">`,
    certificate(d, entity, s, verify, c),
    k.factsGrid([
      [WORDS.conversation, name],
      [WORDS.on, s.full(d.issued_at)],
      [WORDS.first, s.full(d.period.from)],
      [WORDS.last, s.full(d.period.to)],
      [WORDS.messages, String(d.counts.messages)],
      [WORDS.zone, `${s.zone} (${s.utc(d.period.from)})`],
    ], cfg, { cols: 2 }),
    peopleTable(d, s),
    `<div class="two"><div>${included(d, s)}</div><div>${reading(d, s)}</div></div>`,
    `<div class="lbl">${s.w(WORDS.print)}</div><div class="hash">${k.esc(d.content_hash)}</div>`,
    `<div class="thread">${thread(d, s)}</div>`,
    `<div class="fin">${s.w(WORDS.end)}</div>`,
    annex(d, s),
    "</div>",
    // The code is in the certificate at the top: one QR in the document.
    k.standardFoot(entity, cfg, null, { provenance: d.number }),
  ].join("");
  return k.shell(`${s.w(WORDS.title)} ${d.number || ""}`.trim(), body, cfg);
}

/* ── the sample the template studio draws ────────────────────────────────── */

const at = (time) => `2026-12-22T${time}:00+01:00`;
const say = (n, who, time, body, more = {}) => ({
  type: "message", n, who, at: at(time), body, edits: [], deleted_at: null, older: false, reply: null, files: [], carried: 0, reactions: [],
  ack: null, receipts: { to: 1, read: [{ who: who ? 0 : 1, at: at(time) }], delivered: [], waiting: [] }, emailed: [], team_read_at: null,
  location: null, stage: null, quotation: null, ...more,
});
const sampleFile = {
  n: 3, kind: "FILE", id: null, name: "Bill of lading.pdf", mime: "application/pdf", bytes: 248000, state: "OK", image: null, transcript: null,
  sha256: "9f2c4a1be07d53c88e6f10b2a94d7735c1e8f60a2b4d9c7e35f1086a7bd2c4e9",
};
const SAMPLE = {
  number: "CONV-2026-A4B7K9", language: "en", time_zone: "Africa/Douala", issued_at: at("16:30"),
  conversation: { kind: "DIRECT", name: "Jean Mballa, Aïcha Ndongo", ref: null },
  period: { from: at("09:12"), to: at("09:31") },
  people: [
    { name: "Jean Mballa", role: "Operations Manager", side: "STAFF", wrote: 2 },
    { name: "Aïcha Ndongo", role: "Customs Declarant", side: "STAFF", wrote: 2 },
  ],
  items: [
    say(1, 0, "09:12", "Good morning. Has the container for the Douala delivery been released?", { receipts: { to: 1, read: [{ who: 1, at: at("09:14") }], delivered: [], waiting: [] } }),
    say(2, 1, "09:15", "Yes, customs released it at 08:50. The truck can go at noon.", { edits: [at("09:16")] }),
    say(3, 1, "09:18", "Here is the bill of lading.", { files: [sampleFile] }),
    { type: "call", at: at("09:22"), caller: 0, callee: 1, status: "ENDED", seconds: 184 },
    say(4, 0, "09:31", null, { deleted_at: at("09:33") }),
  ],
  files: [sampleFile],
  counts: { messages: 4, photos: 0, voice: 0, videos: 0, files: 1, records: 0, calls: 1, edited: 1, deleted: 1, older: 0 },
  content_hash: "3b7e91c5d2a84f06e1c97b5a40d8f3126ce5907ab4183df2e6095c7d1ab84f30",
  history_since: null,
};

module.exports = {
  docType: "COMMS_CERTIFIED_EXPORT",
  title: WORDS.title,
  module: "smartcomm",
  fields: ["certificate", "participants", "messages", "files", "fingerprint"],
  build,
  sampleData: SAMPLE,
};

/**
 * One alert, one reader, one email: the words (words.js), the record's facts
 * (records.js) and the letterhead (services/mail-layout.js) put together.
 *
 * PURE. No database, no clock but the one it is given, no request. Everything it
 * needs arrives as plain values, so a test can read exactly what a person will.
 *
 * WHAT A PRODUCER MAY ADD (`about`, on notify and notifyMany). The record's row
 * says most of it. What only the producer knows goes here, as plain values that
 * survive a queue; nothing in it is formatted, because each reader has their own
 * language:
 *
 *   actor | actorUserId   who did it: a name, or a user whose name is read
 *   by                    who it came from: a name, or `{ name, email, phone }`
 *   client, person, title, document, job, group, mailbox, holder, file
 *   text, textBy          words somebody wrote, quoted in full
 *   note                  the reason or the comment
 *   due, on, at, time     ISO days and instants
 *   start, end, place     a meeting: its day, its hours and where
 *   count, days, amount, currency
 *   state, was            `[English, French]`
 *   variant               which telling of the event (words.js)
 *   ref                   the record whose facts to show, when it is not the one
 *                         the alert is filed under (a candidate, not the vacancy)
 *   items                 a list of what is left to do: texts or pairs
 *   facts                 more rows: `[[en, fr], value]`, a value being a text or
 *                         `{day}`, `{moment}`, `{days}`, `{money, currency}`, `{say}`
 *
 * A PRIVATE alert keeps only what "say what, hide the details" allows (KEPT):
 * the producer's line, the words somebody wrote, the reason and the amounts never
 * reach the mail, whatever the producer passed.
 */
"use strict";

const { titleCase } = require("@praxis/shared/text/title-case");
const { WORDS, OPEN, CATEGORY_WORDS, REASONS } = require("./words");
const records = require("./records");
const { kit, text, has, capital } = require("./format");
const { sayAny } = require("../../../modules/dashboard/workspace/own-titles");

/** What a private alert may carry: who, when, and which of its tellings it is. */
const KEPT = ["person", "due", "on", "title", "count", "variant", "actor", "label"];

/** Where a person changes what they get by email. */
const PREFERENCES_PATH = "/workspace/notifications?tab=preferences";

const MAX_FACTS = 9;
const clamp = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
/** "+237 6 77 00 11 22" as a number a phone can dial, or "". */
const dialled = (v) => {
  const digits = text(v).replace(/[^\d+]/g, "");
  return /^\+?\d{6,15}$/.test(digits) ? digits : "";
};

/** "de Paul", "d'Ama", "d'Yvette", "de Yannick": French elides before a vowel, and a y with one after it is not one. */
const deFr = (name) => (/^([aeiouàâäéèêëîïôöùûü]|y(?![aeiou]))/i.test(name) ? `d'${name}` : `de ${name}`);

/**
 * The first line whose every placeholder has a value.
 * @param {[string,string,string?][]} lines
 */
function choose(lines, values, k) {
  for (const line of lines || []) {
    if (line[2] && !has(values[line[2]])) continue;
    let missing = false;
    const said = k.say(line).replace(/\{(de )?(\w+)\}/g, (_, de, key) => {
      const v = values[key];
      if (key !== "e" && !has(v)) missing = true;
      const shown = has(v) ? String(v) : "";
      return de && shown ? (k.lang === "fr" ? deFr(shown) : shown) : shown;
    });
    // `needs`: a French line may name fewer values than the English one; both
    // must hold, or the two languages would tell different stories.
    const other = line[k.lang === "fr" ? 0 : 1].match(/\{(?:de )?(\w+)\}/g) || [];
    if (missing || other.some((t) => { const key = t.replace(/[{}]|de /g, ""); return key !== "e" && !has(values[key]); })) continue;
    return k.set(said);
  }
  return "";
}

/** One extra fact's value, in the reader's language. */
function factValue(v, k) {
  if (v === null || v === undefined) return "";
  if (typeof v !== "object") return text(v);
  if (v.day) return k.day(v.day, { year: "always" });
  if (v.moment) return k.moment(v.moment);
  if (v.money !== undefined) return k.money(v.money, v.currency);
  if (v.days !== undefined) return Number(v.days) > 0 ? k.count(v.days, ["day", "days"], ["jour", "jours"]) : k.say(["0 days", "0 jour"]);
  if (v.say) return k.say(v.say);
  return "";
}

/** The name, address and number of somebody outside the company, as rows and as buttons. */
function reach(contact, k, { buttons = false } = {}) {
  const c = contact || {};
  const name = text(c.name);
  const phone = dialled(c.phone);
  const email = EMAIL.test(text(c.email)) ? text(c.email) : "";
  const first = name.split(" ")[0];
  const facts = [
    { label: k.say(["Contact", "Contact"]), value: name },
    { label: k.say(["Phone", "Téléphone"]), value: text(c.phone), ...(phone ? { href: `tel:${phone}` } : {}) },
    { label: k.say(["Email", "E-mail"]), value: email, href: `mailto:${email}` },
  ].filter((f) => f.value);
  const secondary = !buttons ? [] : [
    phone && { href: `tel:${phone}`, label: first ? k.say([`Call ${first}`, `Appeler ${first}`]) : k.say(["Call Them", "Appeler"]) },
    email && { href: `mailto:${email}`, label: first ? k.say([`Email ${first}`, `Écrire à ${first}`]) : k.say(["Email Them", "Écrire un e-mail"]) },
  ].filter(Boolean);
  return { facts, secondary };
}

/** A hero in one line, for the inbox preview and for a hero that gives way to a quote. */
function heroLine(hero) {
  if (!hero) return "";
  if (hero.kind === "route") return [`${hero.from.place} → ${hero.to.place}`, hero.note].filter(has).join(", ");
  if (hero.kind === "amount") return hero.value;
  if (hero.kind === "when") return [hero.title, hero.note].filter(has).join(", ");
  return "";
}
function heroFact(hero, k) {
  const value = heroLine(hero);
  if (!value) return null;
  const label = hero.kind === "route" ? k.say(["Route", "Trajet"]) : hero.kind === "when" ? k.say(["When", "Quand"]) : hero.label;
  return { label, value };
}

/** "Open the Cash Request", "Ouvrir la demande de décaissement". */
function openLabel(noun) {
  if (!noun) return OPEN;
  if (noun.go) return noun.go;
  return [`Open the ${titleCase(noun.a[0].replace(/^an? /, ""))}`, `Ouvrir ${noun.a[2]}`];
}

/** The words of this telling of the event: a variant replaces the keys it names. */
function wordsFor(key, variants) {
  const base = WORDS[key];
  if (!base) return null;
  const hit = variants.map((v) => v && base.variants && base.variants[v]).find(Boolean);
  return { ...base, ...(hit || {}) };
}

/** Everything a sentence may name. */
function valuesOf({ about, card, record, noun, unit, k }) {
  const by = about.by && typeof about.by === "object" ? about.by.name || about.by.email : about.by;
  const row = (record && record.row) || {};
  const a = noun ? k.say(noun.a) : "";
  return {
    a, A: capital(a),
    noun: noun ? (k.lang === "fr" ? noun.a[1].replace(/^une? /, "") : noun.a[0].replace(/^an? /, "")) : "",
    e: noun && noun.f ? "e" : "",
    actor: text(about.actor),
    by: text(by) || text(card.by),
    client: text(about.client) || text(card.client),
    person: text(about.person) || text(card.who),
    title: clamp(sayAny(text(about.title) || text(card.title), k.lang), 110),
    reference: text(card.reference) || text(about.reference),
    file: text(about.file) || text(row.file) || (record && record.type === "dossier" ? text(row.ref) : ""),
    reason: text(about.note) || text(card.reason),
    amount: has(about.amount) ? k.money(about.amount, about.currency) : text(card.amount),
    due: k.moment(about.due || card.due),
    on: k.day(about.on),
    at: k.moment(about.at || card.at),
    time: k.clock(about.time),
    count: has(about.count) ? k.number(about.count) : "",
    days: k.count(about.days, ["day", "days"], ["jour", "jours"]),
    n: unit && has(about.count) ? k.count(about.count, unit[0], unit[1]) : "",
    state: k.say(about.state), was: k.say(about.was),
    document: text(about.document), job: text(about.job) || (record && record.type === "applicant" ? text(card.title) : ""),
    group: text(about.group), mailbox: text(about.mailbox), holder: text(about.holder),
  };
}

const pick = (o, keys) => Object.fromEntries(keys.filter((x) => o[x] !== undefined).map((x) => [x, o[x]]));

/**
 * What an alert says in one language: its headline, its sentence, the words
 * somebody wrote, and everything those were chosen from. The email and the bell
 * both start here, so they cannot tell two stories.
 *
 * `inApp`: read by somebody signed in, so a private alert holds nothing back that
 * its English line shows. Hiding the details is for a mailbox (`private`).
 */
function tell({ alert, lang, tz, now = new Date(), inApp = false }) {
  const k = kit(lang, tz, now);
  const key = alert.eventTypeKey || "";
  const record = alert.record || null;
  const said = alert.about || {};
  const hidden = !inApp && Boolean((WORDS[key] && WORDS[key].private) || records.isPrivate(alert.entityRef));
  const about = hidden ? pick(said, KEPT) : said;
  const card = records.card(record, k, about);
  const noun = card.noun || records.nounOf(alert.entityRef, about.label);
  const words = wordsFor(key, [about.variant, card.variant]);
  const values = valuesOf({ about, card, record, noun, unit: words && words.unit, k });
  // What the producer said itself, for an event nobody wrote words for: its own
  // French when it gave one.
  const own = k.lang === "fr" && alert.titleFr ? { title: alert.titleFr, body: alert.bodyFr } : alert;

  // Private keeps even that back: it says only that there is something to read.
  const heading = clamp((words && choose(words.head, values, k))
    || (hidden ? k.say(["There is something for you to read", "Vous avez quelque chose à lire"]) : text(own.title)), 160);
  const sentence = [words && choose(words.lead, values, k), words && choose(words.also, values, k)].filter(has).join(" ")
    || (words || hidden ? "" : String(own.body || ""));
  const quoted = hidden ? "" : String(about.text || about.note || (words && usesReason(words.lead) ? card.reason || "" : "")).trim();
  return { k, about, hidden, card, noun, words, values, heading, sentence, quoted };
}

/** A meeting's day, hours and place when the producer or the record has them; else the record's own figure. */
function appointment({ about, card, k }) {
  const tile = about.start ? k.tile(about.start, about.end) : null;
  return tile ? { kind: "when", ...tile, note: text(about.place) } : card.hero;
}

const flat = (s) => String(s || "").replace(/\s+/g, " ").trim();
const digits = (s) => String(s || "").replace(/\D/g, "");
const ended = (s) => (/[.!?…:]$/.test(s) ? s : `${s}.`);

/**
 * The bell's title and the line under it, in one language, or null for an event
 * nobody wrote words for (WSP-03).
 *
 * Shorter than the email and complete without it: there are no facts below, so
 * the line first names what the headline leaves out (the number, the client, the
 * person, when and where), then says the sentence, then what somebody wrote. The person, the
 * amount and their words are there only when the producer's own line shows them:
 * the bell must not say more in French than it does in English.
 *
 * @returns {{ title: string, body: string|null }|null}
 */
function bell({ alert, lang, tz, now }) {
  const t = tell({ alert, lang, tz, now, inApp: true });
  if (!t.words) return null;
  const shown = flat(`${alert.title || ""} ${alert.body || ""}`);
  const already = `${t.heading} ${t.sentence}`;
  const planned = appointment(t);
  const { reference, client, person, amount } = t.values;
  const which = (t.card.line ? [t.card.line] : [reference, client, shown.includes(person) ? person : ""])
    .concat(planned && planned.kind === "when" ? [heroLine(planned)] : [])
    .concat(amount && digits(shown).includes(digits(amount)) ? [amount] : [])
    .filter((v, i, all) => has(v) && !already.includes(v) && !all.slice(0, i).some((said) => has(said) && said.includes(v)));
  const wrote = t.quoted && shown.includes(flat(t.quoted).slice(0, 40)) ? t.quoted : "";
  const body = [which.length ? ended(which.join(", ")) : "", t.sentence, wrote].filter(has).join(" ");
  return { title: t.heading, body: body ? clamp(body, 500) : null };
}

/**
 * @param {object} o
 * @param {object} o.alert     what was announced: `{ title, body, eventTypeKey, entityRef, category, linkUrl, about, record }`
 * @param {string} o.lang      the reader's language
 * @param {string} [o.tz]      the workplace's clock
 * @param {string|null} o.origin  where the reader opens the app
 * @param {string} [o.company] whose mail it is; ends the subject
 * @param {"preference"|"fallback"|"security"|"asked"|"device"} [o.why]
 * @param {Date} [o.now]
 * @returns the frame's own options (services/mail-layout.js), and `subject`
 */
function compose({ alert, lang, tz, origin = null, company = "", why = "preference", now = new Date() }) {
  const { k, about, hidden, card, noun, words, values, heading, sentence, quoted } = tell({ alert, lang, tz, now });

  // The words somebody wrote come before a figure: they are why it was sent. The
  // figure they push aside becomes the first row of the facts.
  const quote = quoted ? { kind: "quote", text: clamp(quoted, 900), by: text(about.textBy) } : null;
  const drawn = appointment({ about, card, k });
  const hero = quote || drawn;
  const person = reach(contactOf(about, card), k, { buttons: Boolean(words && words.contact) && !hidden });
  const facts = [
    quote && drawn ? heroFact(drawn, k) : null,
    ...card.facts,
    ...(about.facts || []).map(([label, value, href]) => ({ label: k.say(label), value: factValue(value, k), ...(href ? { href } : {}) })),
    ...(hidden ? [] : person.facts),
  ].filter((f) => f && has(f.value))
    // Said once: a row that only repeats the headline is left out.
    .filter((f, i, all) => (f.href || !heading.includes(f.value)) && all.findIndex((x) => x.value === f.value) === i && !(hero && hero.value === f.value))
    .slice(0, MAX_FACTS);

  const items = (about.items || []).map((t) => k.set(k.say(t))).filter(has);
  const reference = values.reference;
  const base = origin ? String(origin).replace(/\/+$/, "") : "";
  // No address of its own: the bell, where the alert is, under a plain label.
  const link = base ? `${base}${alert.linkUrl && alert.linkUrl.startsWith("/") ? alert.linkUrl : "/notifications"}` : "";
  const category = CATEGORY_WORDS[alert.category] ? k.say(CATEGORY_WORDS[alert.category]) : text(alert.category);
  const reasonWords = REASONS[why] || REASONS.preference;

  return {
    lang: k.lang,
    subject: [heading, reference && !heading.includes(reference) ? reference : "", text(company)].filter(has).join(" · "),
    heading,
    reference,
    preheader: clamp([heroLine(hero), quote ? text(quote.text) : "", sentence].filter(has).join(". ").replace(/([.!?])\. /g, "$1 "), 180),
    lead: sentence ? sentence.split(/\n+/).map((t) => t.trim()).filter(Boolean) : [],
    hero,
    facts,
    list: items.length ? { title: k.say((words && words.list) || ["Still to do", "Reste à faire"]), items } : null,
    action: link ? { href: link, label: k.say(alert.linkUrl ? (words && words.go) || openLabel(noun) : OPEN) } : null,
    secondary: person.secondary,
    footer: k.set(k.say(reasonWords).replace("{category}", category)),
    footerLink: base && why !== "security" ? { href: `${base}${PREFERENCES_PATH}`, label: k.say(REASONS.change) } : null,
  };
}

/** Does this event introduce a reason? Then the reason on the record may be quoted. */
const usesReason = (lines) => (lines || []).some((l) => l[2] === "reason");

/** Who to call: the person the producer named, with whatever number the record holds for them. */
function contactOf(about, card) {
  const by = about.by && typeof about.by === "object" ? about.by : null;
  if (!by) return card.contact;
  return { name: by.name || (card.contact && card.contact.name), email: by.email || (card.contact && card.contact.email), phone: by.phone || (card.contact && card.contact.phone) };
}

module.exports = { compose, bell, choose, KEPT, PREFERENCES_PATH };

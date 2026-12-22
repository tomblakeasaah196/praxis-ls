"use strict";
/**
 * What a person asked to answer a questionnaire reads (Feature Feedback,
 * platform migrations 0149 and 0150; owner's decisions, 22/12/2026): the line
 * in the bell and on their phone, and the email.
 *
 * WHY THIS EXISTS. The first questionnaires were announced by the generic
 * notification email: a two-language title, the questionnaire's name, and
 * nothing else. No link, no word on what it was about, how long it takes,
 * until when, or where to answer. The people asked said nothing for days,
 * then asked in a chat whether they were meant to reply to the email. This
 * mail answers every one of those questions before it is asked:
 *
 *   - who asks, about which feature, and why;
 *   - how many questions, how long, and the last day;
 *   - the questions themselves, so nothing behind the button is a surprise;
 *   - one button, with the link written out under it;
 *   - that the answers are given in Praxis, not by replying, and who reads them.
 *
 * ONE LANGUAGE. Each person named is asked in the language picked for them
 * (`feature_survey_recipient.language`), and every word here is in it; a
 * person named before that column existed reads their organisation's default
 * language. Both sides use this file: the console when it sends and reminds,
 * the tenant when an admin forwards.
 *
 * No dashes in anything here (FRONTEND_GUIDE §3.18): a tenant reads all of it.
 */

const pick = (lang) => (lang === "fr" ? "fr" : "en");

const MONTHS = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  fr: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
};

/** A day, day first, in words: "23 December 2026", "1er janvier 2027". */
function dayOf(value, lang) {
  if (!value) return null;
  let y;
  let m;
  let d;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    [y, m, d] = [value.getFullYear(), value.getMonth() + 1, value.getDate()];
  } else {
    const hit = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!hit) return null;
    [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  }
  const L = pick(lang);
  return `${L === "fr" && d === 1 ? "1er" : d} ${MONTHS[L][m - 1]} ${y}`;
}

const firstName = (name) => (name ? String(name).trim().split(/\s+/)[0] : "");

const featureOf = (s, L) => (L === "fr" ? s.feature_title_fr || s.feature_title : s.feature_title) || "";
const titleOf = (s, L) => (L === "fr" ? s.title_fr || s.title_en : s.title_en) || "";
// No fallback to the other language: an intro written only in English is left
// out of a French email, which reads in one language or not at all.
const introOf = (s, L) => String((L === "fr" ? s.intro_fr : s.intro_en) || "").trim();
const textOf = (item, L) => (item ? (L === "fr" && item.fr) || item.en || "" : "");

/** About a minute, or two when a question wants words. */
const minutesFor = (questions) => ((questions || []).some((q) => q.type === "text") ? 2 : 1);

const TEXT = {
  en: {
    count: (n) => (n === 1 ? "1 short question" : `${n} short questions`),
    time: (m) => (m === 1 ? "about a minute" : `about ${m} minutes`),
    hint: {
      rating: () => "a rating from 1 to 5",
      yes_no: () => "yes or no",
      choice: (n) => `one of ${n} answers`,
      text: () => "in your own words",
    },
    optional: "optional",
    hello: (name) => (name ? `Hi ${name},` : "Hello,"),
    praxis: "The Praxis team",
    subject: {
      invite: ({ feature }) => `Your feedback on ${feature}, in a minute or two`,
      remind: ({ feature }) => `A reminder about your feedback on ${feature}`,
      forward: ({ feature, by }) => `${by} asks for your feedback on ${feature}`,
    },
    heading: {
      invite: ({ feature }) => `How is ${feature} working for you?`,
      remind: ({ feature }) => `Still time to tell us about ${feature}`,
      forward: ({ feature }) => `How is ${feature} working for you?`,
    },
    lead: {
      invite: ({ feature, count, time }) =>
        `The Praxis team is improving ${feature} and would like to know how it works for you. There are ${count} below, and answering takes ${time}.`,
      remind: ({ feature, count, time }) =>
        `A short reminder: the Praxis team asked how ${feature} works for you, and your answers have not come in yet. There are ${count} below, and answering takes ${time}.`,
      forward: ({ feature, by, count, time }) =>
        `${by} forwarded you a short questionnaire from the Praxis team about ${feature}: your view will help improve it. There are ${count} below, and answering takes ${time}.`,
    },
    facts: {
      questionnaire: "Questionnaire",
      feature: "About",
      questions: "Questions",
      until: "Open until",
      from: "Asked by",
    },
    fromBy: (by) => `${by}, for the Praxis team`,
    listTitle: "What you will be asked",
    button: "Answer the Questions",
    linkIntro: "If the button does not open, copy this link into your browser:",
    noLink: "To answer, sign in to Praxis and open Support & Feedback: the questionnaire is at the top of the page.",
    where: "You answer in Praxis, not by replying to this email. The button opens the questionnaire on your Support & Feedback page, after you sign in.",
    privacy: "Only the Praxis team reads your answers, with your name, so they can follow up with you. You can change them until the questionnaire closes.",
    footer: {
      invite: ({ feature }) => `You received this because the Praxis team would like your view on ${feature}.`,
      remind: ({ feature }) => `You received this because the Praxis team would like your view on ${feature}, and has not had it yet.`,
      forward: ({ by }) => `You received this because ${by} forwarded the questionnaire to you.`,
    },
    notice: {
      invite: ({ feature }) => `Your feedback on ${feature}, please`,
      remind: ({ feature }) => `Reminder: your feedback on ${feature}`,
      forward: ({ feature, by }) => `${by} shared a questionnaire on ${feature}`,
    },
    noticeBody: ({ title, count, time, until }) =>
      `${title}: ${count}, ${time}.${until ? ` Open until ${until}.` : ""}`,
  },
  fr: {
    count: (n) => (n === 1 ? "1 question courte" : `${n} questions courtes`),
    time: (m) => (m === 1 ? "environ une minute" : `environ ${m} minutes`),
    hint: {
      rating: () => "une note de 1 à 5",
      yes_no: () => "oui ou non",
      choice: (n) => `une réponse parmi ${n}`,
      text: () => "avec vos propres mots",
    },
    optional: "facultatif",
    hello: (name) => (name ? `Bonjour ${name},` : "Bonjour,"),
    praxis: "L'équipe Praxis",
    subject: {
      invite: ({ feature }) => `Votre avis sur ${feature}, en une ou deux minutes`,
      remind: ({ feature }) => `Un petit rappel pour votre avis sur ${feature}`,
      forward: ({ feature, by }) => `${by} vous demande votre avis sur ${feature}`,
    },
    heading: {
      invite: ({ feature }) => `Comment se passe ${feature} pour vous ?`,
      remind: ({ feature }) => `Il est encore temps de nous parler de ${feature}`,
      forward: ({ feature }) => `Comment se passe ${feature} pour vous ?`,
    },
    lead: {
      invite: ({ feature, count, time }) =>
        `L'équipe Praxis améliore ${feature} et aimerait savoir comment cela se passe pour vous. Vous trouverez ci-dessous ${count}, et répondre prend ${time}.`,
      remind: ({ feature, count, time }) =>
        `Petit rappel : l'équipe Praxis vous a demandé votre avis sur ${feature}, et vos réponses ne sont pas encore arrivées. Vous trouverez ci-dessous ${count}, et répondre prend ${time}.`,
      forward: ({ feature, by, count, time }) =>
        `${by} vous transmet un court questionnaire de l'équipe Praxis sur ${feature} : votre avis aidera à l'améliorer. Vous trouverez ci-dessous ${count}, et répondre prend ${time}.`,
    },
    facts: {
      questionnaire: "Questionnaire",
      feature: "Sujet",
      questions: "Questions",
      until: "Ouvert jusqu'au",
      from: "Demandé par",
    },
    fromBy: (by) => `${by}, pour l'équipe Praxis`,
    listTitle: "Ce qui vous sera demandé",
    button: "Répondre aux questions",
    linkIntro: "Si le bouton ne s'ouvre pas, copiez ce lien dans votre navigateur :",
    noLink: "Pour répondre, connectez-vous à Praxis et ouvrez Support & retours : le questionnaire est en haut de la page.",
    where: "Vous répondez dans Praxis, pas en répondant à cet e-mail. Le bouton ouvre le questionnaire sur votre page Support & retours, après connexion.",
    privacy: "Seule l'équipe Praxis lit vos réponses, avec votre nom, pour pouvoir revenir vers vous. Vous pouvez les modifier jusqu'à la clôture du questionnaire.",
    footer: {
      invite: ({ feature }) => `Vous recevez ce message parce que l'équipe Praxis souhaite connaître votre avis sur ${feature}.`,
      remind: ({ feature }) => `Vous recevez ce message parce que l'équipe Praxis souhaite connaître votre avis sur ${feature} et ne l'a pas encore reçu.`,
      forward: ({ by }) => `Vous recevez ce message parce que ${by} vous a transmis le questionnaire.`,
    },
    notice: {
      invite: ({ feature }) => `Votre avis sur ${feature}, s'il vous plaît`,
      remind: ({ feature }) => `Rappel : votre avis sur ${feature}`,
      forward: ({ feature, by }) => `${by} vous transmet un questionnaire sur ${feature}`,
    },
    noticeBody: ({ title, count, time, until }) =>
      `${title} : ${count}, ${time}.${until ? ` Ouvert jusqu'au ${until}.` : ""}`,
  },
};

/**
 * French puts a space before ? ! : ; and a line must never break there: on a
 * phone the "?" of a question otherwise starts a line of its own. English
 * text passes through unchanged.
 */
const typeset = (L) => (text) => (L === "fr" ? String(text).replace(/ ([?!:;])/g, "\u00a0$1") : String(text));

const KINDS = ["invite", "remind", "forward"];
const kindOf = (kind) => (KINDS.includes(kind) ? kind : "invite");

/** One question as the email lists it: its words, then what kind of answer it wants. */
function questionLine(q, L) {
  const t = TEXT[L];
  const hint = (t.hint[q.type] || t.hint.text)((q.options || []).length);
  return `${textOf(q, L)} (${hint}${q.required === false ? `, ${t.optional}` : ""})`;
}

/** The facts every message shares, in one language. */
function factsOf(survey, L) {
  const t = TEXT[L];
  const questions = survey.questions || [];
  return {
    t,
    feature: featureOf(survey, L),
    title: titleOf(survey, L),
    intro: introOf(survey, L),
    count: t.count(questions.length),
    time: t.time(minutesFor(questions)),
    until: dayOf(survey.closes_on, L),
    questions,
  };
}

/**
 * The bell and push line: short, in the person's language, and saying what
 * is asked and how long it takes. `by` is who forwarded it, for a forward.
 */
function noticeFor(kind, { survey, lang, by = null }) {
  const L = pick(lang);
  const k = kindOf(kind);
  const f = factsOf(survey, L);
  const who = by || f.t.praxis;
  const ty = typeset(L);
  return {
    title: ty(f.t.notice[k]({ feature: f.feature, by: who })),
    body: ty(f.t.noticeBody({ title: f.title, count: f.count, time: f.time, until: f.until })),
  };
}

/**
 * The email, as notification.service's `mail` option takes it: the words of
 * services/mail-layout.js's frame, plus the subject and a plain text part.
 * The company's look (logo, colour) is added by the notification pipeline.
 *
 * `link` is the absolute address of the questionnaire on the person's own
 * workspace; without one (an organisation with no address yet) the mail says
 * where to find it instead of showing a button that goes nowhere.
 */
function mailFor(kind, { survey, lang, person = null, link = null, by = null }) {
  const L = pick(lang);
  const k = kindOf(kind);
  const f = factsOf(survey, L);
  const { t } = f;
  const who = by || t.praxis;
  const words = { feature: f.feature, by: who, count: f.count, time: f.time };
  const name = firstName(person && person.full_name);

  const ty = typeset(L);
  const colon = L === "fr" ? "\u00a0: " : ": ";

  const lead = [t.hello(name), t.lead[k](words), ...(f.intro ? [f.intro] : [])].map(ty);
  const facts = [
    { label: t.facts.questionnaire, value: f.title },
    { label: t.facts.feature, value: f.feature },
    { label: t.facts.questions, value: `${f.questions.length}, ${f.time}` },
    ...(f.until ? [{ label: t.facts.until, value: f.until }] : []),
    { label: t.facts.from, value: by ? t.fromBy(by) : t.praxis },
  ].map((x) => ({ label: ty(x.label), value: ty(x.value) }));
  const items = f.questions.map((q) => ty(questionLine(q, L)));
  const action = link ? { href: link, label: t.button } : null;
  const notes = [...(link ? [] : [t.noLink]), t.where, t.privacy].map(ty);
  const footer = ty(t.footer[k](words));

  const text = [
    ...lead,
    facts.map((x) => `${x.label}${colon}${x.value}`).join("\n"),
    `${t.listTitle}${colon.trimEnd()}\n${items.map((q, i) => `${i + 1}. ${q}`).join("\n")}`,
    ...(link ? [`${t.button}${colon}${link}`] : []),
    ...notes,
    footer,
  ].join("\n\n");

  return {
    lang: L,
    subject: ty(t.subject[k](words)),
    heading: ty(t.heading[k](words)),
    preheader: ty(`${f.title}${colon}${f.count}, ${f.time}.`),
    lead,
    facts,
    list: { title: t.listTitle, items },
    action,
    linkIntro: link ? ty(t.linkIntro) : "",
    notes,
    footer,
    text,
  };
}

/**
 * The language a person named before 0150 is asked in: their organisation's
 * default (corporate_entity.default_language), else French, the product's
 * own default for a new organisation.
 */
async function organisationLanguage(client) {
  try {
    const { rows } = await client.query(
      "SELECT default_language FROM corporate_entity ORDER BY is_active DESC, created_at LIMIT 1",
    );
    const lang = rows[0] && String(rows[0].default_language || "").trim().toLowerCase();
    if (lang === "en" || lang === "fr") return lang;
  } catch {
    /* @silent:storage an organisation whose company record cannot be read is
       asked in the product's default language, which is what it would get
       from a fresh company record anyway. */
  }
  return "fr";
}

module.exports = { noticeFor, mailFor, organisationLanguage, dayOf, pick, _internal: { TEXT, questionLine, minutesFor } };

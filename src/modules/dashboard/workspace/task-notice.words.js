/**
 * What a task's direct message says, and what its bell says, in English and in
 * French (LED-09, owner decisions 23/12/2026).
 *
 * SHORT, AND ONLY THE WORDS. The task itself is under the message as a live card
 * (task-card.js): its title, its priority, its date and who has it change there,
 * so they are not repeated here where they would go stale.
 *
 * EACH READS THEIR OWN. A message is kept as a kind and its facts
 * (`comms_message.auto`), and `middleware/reader-steps.js` says it in the
 * language of whoever is looking. The words stored in `body` are the receiver's.
 *
 * A sentence is a list, richest first: the first whose every {blank} has a value
 * is used, so the last one needs only what is always there. `name` always is:
 * a person with no name is greeted without one.
 */
"use strict";

const leadSteps = require("../../sales/lead/lead.step-words");
const { titlesOn } = require("./own-titles");

const PRIORITY = {
  en: { LOW: "Low", NORMAL: "Normal", HIGH: "High", URGENT: "Urgent" },
  fr: { LOW: "Basse", NORMAL: "Normale", HIGH: "Haute", URGENT: "Urgente" },
};

/**
 * By kind: the message (`say`), then the bell (`ring`, and a second line under
 * the task's title, `under`). {from} is who it comes from, {name} who reads it.
 */
const KINDS = {
  ASSIGNED: {
    say: [["Hello {name}, please take care of this task. Thank you.", "Bonjour {name}, merci de vous occuper de cette tâche."]],
    ring: [["{from} gave you a task", "{from} vous a confié une tâche"], ["A task was given to you", "Une tâche vous est confiée"]],
    under: [["Due {due}", "Échéance {due}"]],
  },
  DONE: {
    say: [["Hello {name}, this task is done.\n{note}", "Bonjour {name}, cette tâche est terminée.\n{note}"], ["Hello {name}, this task is done.", "Bonjour {name}, cette tâche est terminée."]],
    ring: [["{from} finished a task", "{from} a terminé une tâche"], ["A task is done", "Une tâche est terminée"]],
    under: [["{note}", "{note}"]],
  },
  CHANGED: {
    say: [
      ["Hello {name}, this task is now due {due} and its priority is {priority}. Thank you.", "Bonjour {name}, l'échéance de cette tâche est maintenant le {due} et sa priorité est {priority}. Merci."],
      ["Hello {name}, this task has no due date any more and its priority is {priority}. Thank you.", "Bonjour {name}, cette tâche n'a plus d'échéance et sa priorité est {priority}. Merci.", "undated"],
      ["Hello {name}, this task is now due {due}. Thank you.", "Bonjour {name}, l'échéance de cette tâche est maintenant le {due}. Merci."],
      ["Hello {name}, this task has no due date any more. Thank you.", "Bonjour {name}, cette tâche n'a plus d'échéance. Merci.", "undated"],
      ["Hello {name}, the priority of this task is now {priority}. Thank you.", "Bonjour {name}, la priorité de cette tâche est maintenant {priority}. Merci."],
    ],
    ring: [["{from} changed your task", "{from} a modifié votre tâche"], ["Your task changed", "Votre tâche a été modifiée"]],
    under: [
      ["Now due {due}. Priority: {priority}", "Nouvelle échéance : {due}. Priorité : {priority}"], ["Now due {due}", "Nouvelle échéance : {due}"],
      ["No due date any more", "Plus d'échéance", "undated"], ["Priority: {priority}", "Priorité : {priority}"],
    ],
  },
  MOVED: {
    say: [["Hello {name}, {other} now takes care of this task. You have nothing more to do on it. Thank you.", "Bonjour {name}, {other} s'occupe maintenant de cette tâche. Vous n'avez plus rien à faire dessus. Merci."], ["Hello {name}, this task is no longer with you. You have nothing more to do on it. Thank you.", "Bonjour {name}, cette tâche ne vous est plus confiée. Vous n'avez plus rien à faire dessus. Merci."]],
    ring: [["{other} now has your task", "{other} a repris votre tâche"], ["A task is no longer with you", "Une tâche ne vous est plus confiée"]],
    under: [],
  },
  OVERDUE: {
    say: [["Hello {name}, this task was due {due} and is still open. Please finish it, or tell me what is holding it up. Thank you.", "Bonjour {name}, cette tâche était à terminer pour le {due} et elle est encore ouverte. Merci de la terminer ou de me dire ce qui la retarde."]],
    ring: [["Your task is overdue", "Votre tâche est en retard"]],
    under: [["It was due {due}", "Elle était à terminer pour le {due}"]],
  },
  // A task a whole team may take (team-task.service.js): to each of them.
  OFFERED: {
    say: [["Hello {name}, please take care of this task. It goes to the first person who presses Take It. Thank you.", "Bonjour {name}, merci de vous occuper de cette tâche. Elle revient à la première personne qui appuie sur «\u00a0Je m'en occupe ». Merci."]],
    ring: [["{from} is asking your team to take a task", "{from} demande à votre équipe de prendre une tâche"], ["A task is waiting for your team", "Une tâche attend votre équipe"]],
    under: [["Due {due}. The first to take it has it", "Échéance {due}. Elle est au premier qui la prend"], ["The first to take it has it", "Elle est au premier qui la prend"]],
  },
  // The same people, once, when the time to answer has passed and nobody has it.
  REMINDER: {
    say: [["Hello {name}, nobody has taken this task yet and it was due {due}. Please take it now. Thank you.", "Bonjour {name}, personne n'a encore pris cette tâche, qui était à terminer pour le {due}. Merci de la prendre maintenant."], ["Hello {name}, nobody has taken this task yet. Please take it now. Thank you.", "Bonjour {name}, personne n'a encore pris cette tâche. Merci de la prendre maintenant."]],
    ring: [["Nobody has taken this task yet", "Personne n'a encore pris cette tâche"]],
    under: [["It was due {due}", "Elle était à terminer pour le {due}"]],
  },
  // The head of the company, once, about a lead: a bell, with no message.
  WAITING: {
    say: [],
    ring: [["{company} is still waiting for an answer", "{company} attend toujours une réponse"], ["A new lead is still waiting for an answer", "Un nouveau prospect attend toujours une réponse"]],
    under: [["It was due {due} and {other} has it", "C'était à faire pour le {due} et {other} s'en occupe"], ["It was due {due} and nobody has taken it yet", "C'était à faire pour le {due} et personne ne l'a encore prise"]],
  },
};

/**
 * The line Praxis leaves on a task it closes itself, by what happened. {by} is
 * who did it and {at} when, on the tenant's clock.
 */
const did = (en, fr) => ({
  say: [[`${en} by {by} on {at}.`, `${fr} par {by} le {at}.`], [`${en} on {at}.`, `${fr} le {at}.`], [`${en}.`, `${fr}.`]],
});
const NOTES = {
  EMAILED: did("Answered by email", "Réponse envoyée par e-mail"),
  CALLED: did("Answered by phone", "Réponse donnée par téléphone"),
  WHATSAPP: did("Answered on WhatsApp", "Réponse donnée sur WhatsApp"),
  VISITED: did("Answered with a visit", "Réponse donnée lors d'une visite"),
  MEETING: did("Meeting booked", "Rendez-vous pris"),
  QUOTED: did("Quotation sent", "Devis envoyé"),
  COSTED: did("Costing requested", "Chiffrage demandé"),
  MOVED_ON: did("The request moved forward. Closed", "La demande a avancé. Tâche close"),
  LEAD_MADE: did("Turned into a lead", "Transformé en prospect"),
  CLOSED: did("Closed", "Tâche close"),
  PAYMENT_CONFIRMED: did("Payment confirmed", "Paiement confirmé"),
  PAYMENT_REFUSED: did("Payment not found. The client was answered", "Paiement introuvable. Réponse donnée au client"),
  DOCUMENT_ACCEPTED: did("Document accepted", "Document accepté"),
  DOCUMENT_RETURNED: did("Document sent back to the client", "Document renvoyé au client"),
  FILE_COMPLETE: did("The file has everything it needs. Completed", "Il ne manque plus rien au dossier. Complété"),
};

const langOf = (lang) => (lang === "fr" ? "fr" : "en");
const BLANK = /\{(\w+)\}/g;

/** "24/12/2026 at 18:00", from the day and the time as they were on the tenant's clock. */
const moment = (due, lang) => (due && due.day ? `${due.day}${due.time ? ` ${lang === "fr" ? "à" : "at"} ${due.time}` : ""}` : "");

function valuesOf(facts, lang) {
  const f = facts || {};
  return {
    ...f,
    due: moment(f.due, lang),
    at: moment(f.at, lang),
    priority: (f.priority && PRIORITY[lang][f.priority]) || "",
  };
}

/** French spacing before a colon must not wrap: the number stays with its words. */
const tight = (text, lang) => (lang === "fr" ? text.replace(/ ([:;?!»])/g, "\u00a0$1") : text);

/** The first line of `lines` that has all it needs, or null. */
function choose(lines, facts, lang) {
  const values = valuesOf(facts, lang);
  for (const [en, fr, needs] of lines || []) {
    if (needs && !values[needs]) continue;
    const line = lang === "fr" ? fr : en;
    const blanks = [...line.matchAll(BLANK)].map((m) => m[1]).filter((b) => b !== "name");
    if (!blanks.every((b) => values[b])) continue;
    return tight(line, lang)
      .replace(BLANK, (_, b) => values[b] || "")
      .replace(/^(Hello|Bonjour) ,/, "$1,")
      .trim();
  }
  return null;
}

/** The message in this language, or null for a kind this version does not know. */
const say = (auto, lang) => {
  const kind = auto && (KINDS[auto.kind] || NOTES[auto.kind]);
  return kind ? choose(kind.say, auto.facts, langOf(lang)) : null;
};

/** The bell: its headline, and the line under the task's title. */
function ring(auto, lang) {
  const kind = KINDS[auto.kind];
  if (!kind) return null;
  const l = langOf(lang);
  return { title: choose(kind.ring, auto.facts, l), under: choose(kind.under, auto.facts, l) };
}

/**
 * For the reader's middleware: any answer with a message the app wrote. `read`
 * says there is something to say; `say` never loses the stored words.
 */
const autoWords = (auto) => ({
  read: () => Boolean(auto && (KINDS[auto.kind] || NOTES[auto.kind])),
  say: (stored, lang) => say(auto, lang) || stored,
});

/** A task's title in this language: the app's own are translated, a person's are theirs. */
function titleIn(task, lang) {
  if (!task || !task.title) return "";
  const words = task.entity_type === "lead" ? leadSteps : titlesOn(task.entity_type);
  return words ? words.say(task.title, langOf(lang)) : task.title;
}

module.exports = { KINDS, NOTES, PRIORITY, say, ring, autoWords, titleIn, moment };

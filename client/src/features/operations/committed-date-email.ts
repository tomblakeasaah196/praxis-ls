/**
 * The "Tell the client" email for a moved delivery date: the wording, and the one
 * place that decides what the assistant is allowed to see.
 *
 * ── WHAT THE ASSISTANT IS TOLD, AND WHAT IT IS NOT ───────────────────────────
 *
 * Owner, 08/12/2026: the assistant receives the file reference, the old date, the
 * new date and, optionally, ONE line of explanation that the person typed for
 * exactly this purpose. It never receives the internal reason for the change
 * (a carrier's mistake, a colleague's name), the client's address, or anything
 * else about the file. `assistBrief` is therefore the only door: it takes those
 * four things and nothing it could read a reason from, so adding the reason to
 * the prompt later means changing this signature, which a test pins.
 *
 * ── WHEN THE ASSISTANT IS OFF OR FAILS ───────────────────────────────────────
 *
 * `fixedEmail` is a polite, editable template in the chosen language. It is what
 * appears when the assistant is switched off, errors, or answers with nothing, so
 * the person is never left with an empty box and a client is never left without
 * the courtesy because a model was down.
 *
 * Dates are written day-first (dd/mm/yyyy) in both languages: the corridor reads
 * them that way, and "03/07" must never be left to a reader's guess.
 */
import { parseMessage } from "@/features/comms/chat/message-format";
import type { EditorDoc } from "@/lib/mail-api";

export type EmailLang = "en" | "fr";

/** dd/mm/yyyy from an ISO calendar day, without a timezone ever touching it. */
export function dayFirst(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** The client's language when it is one we write in, else the reader's own. */
export function emailLang(
  clientLanguage: string | null | undefined,
  readerLanguage: string | null | undefined,
): EmailLang {
  const pick = (v: string | null | undefined): EmailLang | null => {
    const l = String(v ?? "").toLowerCase().slice(0, 2);
    return l === "fr" ? "fr" : l === "en" ? "en" : null;
  };
  return pick(clientLanguage) ?? pick(readerLanguage) ?? "en";
}

export type DateMove = {
  ref: string;
  oldDate: string | null | undefined;
  newDate: string;
};

/** How a client is always greeted (EML-01): formally, never by name. */
const GREETING: Record<EmailLang, string> = {
  en: "Dear Sir or Madam,",
  fr: "Madame, Monsieur,",
};

/** The goods come sooner than the client was told. */
const movedEarlier = (move: DateMove) => !!move.oldDate && move.newDate.slice(0, 10) < move.oldDate.slice(0, 10);

/**
 * The polite fixed wording. Short sentences and everyday words (MST-08): what
 * happens to the shipment first, and an excuse only when the client waits longer.
 */
export function fixedEmail(
  lang: EmailLang,
  move: DateMove,
): { subject: string; body: string } {
  const was = dayFirst(move.oldDate);
  const now = dayFirst(move.newDate);
  const earlier = movedEarlier(move);
  const fr = lang === "fr";
  const news = !was
    ? fr
      ? `Votre expédition, dossier ${move.ref}, sera livrée le ${now}.`
      : `Your shipment, file ${move.ref}, will be delivered on ${now}.`
    : earlier
      ? fr
        ? `Bonne nouvelle\u00a0: votre expédition, dossier ${move.ref}, sera livrée plus tôt, le ${now} au lieu du ${was}.`
        : `Good news: your shipment, file ${move.ref}, will be delivered earlier, on ${now} instead of ${was}.`
      : fr
        ? `Votre expédition, dossier ${move.ref}, sera livrée le ${now} au lieu du ${was}.`
        : `Your shipment, file ${move.ref}, will be delivered on ${now} instead of ${was}.`;
  const sorry = !was || earlier
    ? null
    : fr
      ? "Nous vous prions de nous excuser pour ce changement et vous remercions de votre compréhension."
      : // @french:keep the email is written whole in the language it is sent in
        "We are sorry for this change, and we thank you for your understanding.";
  const subject = was
    ? fr ? `Nouvelle date de livraison, dossier ${move.ref}` : `New delivery date for file ${move.ref}`
    : fr ? `Date de livraison, dossier ${move.ref}` : `Delivery date for file ${move.ref}`;
  return {
    subject,
    body: [
      GREETING[lang],
      news,
      ...(sorry ? [sorry] : []),
      // @french:keep the email is written whole in the language it is sent in
      fr ? "Notre équipe reste à votre disposition pour toute question." : "Our team is here for any question.",
      // @french:keep the email is written whole in the language it is sent in
      fr ? "Cordialement," : "Kind regards,",
    ].join("\n\n"),
  };
}

/**
 * The instruction sent to the assistant. Exactly four inputs, listed in the
 * header: nothing else about the file, the client or the reason can reach it.
 */
export function assistBrief(
  lang: EmailLang,
  move: DateMove,
  note?: string | null,
): string {
  const was = dayFirst(move.oldDate);
  const now = dayFirst(move.newDate);
  const line = String(note ?? "").trim().replace(/\s+/g, " ").slice(0, 300);
  const parts = [
    // @french:keep told to the assistant, read by nobody
    `Write a short, polite email from a logistics company to its client, in ${lang === "fr" ? "French" : "English"}. Use everyday words and at most four short sentences.`,
    // @french:keep told to the assistant, read by nobody
    `It tells the client that their shipment, file ${move.ref}, will be delivered on ${was ? `${now} instead of ${was}` : now}.`,
    `Write both dates exactly as ${was ? `${was} and ${now}` : now}, day first.`,
    `Open with “${GREETING[lang]}” and nothing else: never address the client by name. Speak for the company as ${lang === "fr" ? "“nous”" : "“we”"}.`,
    // @french:keep told to the assistant, read by nobody
    was && !movedEarlier(move) ? "Apologise in one sentence and thank the client for their understanding." : "",
    // @french:keep told to the assistant, read by nobody
    "Do not invent a cause, a promise, a name or any other fact.",
    line ? `The sender asks you to mention: ${line}` : "",
    "Do not sign with a name.",
  ];
  return parts.filter(Boolean).join(" ");
}

/** Plain text, one paragraph per line, as the mail composer's own document shape. */
export function toEditorDoc(body: string): EditorDoc {
  return parseMessage(body) as EditorDoc;
}

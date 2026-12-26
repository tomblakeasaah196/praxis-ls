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

/** The polite fixed wording. */
export function fixedEmail(
  lang: EmailLang,
  move: DateMove,
): { subject: string; body: string } {
  const was = dayFirst(move.oldDate);
  const now = dayFirst(move.newDate);
  if (lang === "fr") {
    const change = was
      ? `est passée du ${was} au ${now}`
      : `est désormais fixée au ${now}`;
    return {
      subject: `Nouvelle date de livraison, dossier ${move.ref}`,
      body: [
        GREETING.fr,
        "",
        `Nous vous informons que la date de livraison prévue pour votre expédition, dossier ${move.ref}, ${change}.`,
        "",
        was
          ? "Nous vous prions de bien vouloir excuser ce changement et vous remercions de votre compréhension. Notre équipe reste à votre entière disposition pour toute question."
          : // @french:keep the email is written whole in the language it is sent in
            "Notre équipe reste à votre entière disposition pour toute question.",
        "",
        "Cordialement,",
      ].join("\n"),
    };
  }
  const change = was
    ? `has changed from ${was} to ${now}`
    : `is now ${now}`;
  return {
    subject: `New delivery date for file ${move.ref}`,
    body: [
      GREETING.en,
      "",
      `We are writing to let you know that the expected delivery date for your shipment, file ${move.ref}, ${change}.`,
      "",
      was
        ? "We apologise for any inconvenience and thank you for your understanding. Our team remains at your disposal for any question."
        : // @french:keep the email is written whole in the language it is sent in
          "Our team remains at your disposal for any question.",
      "",
      "Kind regards,",
    ].join("\n"),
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
    `Write a short, very polite and professional email from a logistics company to its client, in ${lang === "fr" ? "French" : "English"}.`,
    `It tells the client that the expected delivery date for file ${move.ref} ${was ? `has changed from ${was} to ${now}` : `is now ${now}`}.`,
    `Write both dates exactly as ${was ? `${was} and ${now}` : now}, day first.`,
    `Open with “${GREETING[lang]}” and nothing else: never address the client by name. Speak for the company as ${lang === "fr" ? "“nous”" : "“we”"}.`,
    // @french:keep told to the assistant, read by nobody
    was ? "Apologise briefly for the inconvenience and thank the client for their understanding." : "",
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

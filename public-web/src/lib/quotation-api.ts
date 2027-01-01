/**
 * A shared quotation: `/api/tenant/public/quotations/:token`
 * (src/modules/commercial/quotation_public, lean revamp §3.4 "The link").
 *
 * The token in the URL is the ONLY credential: a random value minted when the
 * quotation was sent, stored server side only as a hash. Unknown, revoked,
 * expired-link and draft all answer the same 404. A proposal link from before
 * the revamp is a token too (14542 carried them onto the migrated quotation),
 * so it reads here unchanged.
 *
 * The server draws the PDF's own pages (`/pages`), so this app formats nothing
 * in the document: the page and the download cannot disagree. What it adds is
 * the furniture around it and the two answers.
 */
import { publicApi, publicGet } from "./api";
import type { DocumentPictures } from "@/components/document-pages";
import type { OriginAnswer, OriginAsked } from "./origin";

export type QuotationLang = "EN" | "FR";
export type QuotationStatus = "SENT" | "ACCEPTED" | "CONVERTED" | "REJECTED" | "EXPIRED";
export type SignCard = { preset_code: "STAMP" | "DRAWN"; label: string; blurb: string | null };
export type QuotationSignature = {
  signer_name: string;
  signer_role: string | null;
  signed_at: string;
  mark: string;
  assurance: string;
  verify_code: string | null;
};

export type PublicQuotation = {
  quotation: {
    doc_number: string | null;
    title: string | null;
    status: QuotationStatus;
    output: "FULL" | "EXTRACT";
    version: number;
    currency: string;
    valid_until: string | null;
    sent_at: string | null;
    answered_at: string | null;
    decline_reason: string | null;
    totals: { ht: number; vat: number; ttc: number } | null;
    party: { name: string } | null;
    /** Who the client talks to: the same person the document names. */
    contact: { name: string | null; email: string | null; phone: string | null } | null;
  };
  language: QuotationLang;
  languages: QuotationLang[];
  signature: QuotationSignature | null;
  /** Accepted, and nobody knows where the goods leave from: what to ask (OPS-13). */
  asks_origin?: OriginAsked | null;
  /** SENT and in date: the only state that takes an answer. */
  open: boolean;
  /** `unavailable`: the tenant signs online but this server cannot right now (E2E-04). */
  signing: { available: boolean; unavailable?: boolean; cards: SignCard[] };
  decline_reasons: { reason_code: string; label: string }[];
};

export type SigningStart = {
  signer: { full_name: string; email_masked: string };
  cards: SignCard[];
  otp: unknown;
};

const base = (token: string) => `/public/quotations/${encodeURIComponent(token)}`;
const q = (lang: QuotationLang) => ({ query: { lang } });

/** What the page says around the document (`html=0`: the document's HTML is for a page opened before 22/12/2026). */
export const getQuotation = (token: string, lang: QuotationLang | null) =>
  publicGet<PublicQuotation>(base(token), { query: { ...(lang ? { lang } : {}), html: 0 } });

/** The document's own pages, as the PDF prints them. */
export const getQuotationPages = (token: string, lang: QuotationLang) =>
  publicGet<DocumentPictures>(`${base(token)}/pages`, q(lang));

/** A link, not a fetch: the server streams the PDF with a Content-Disposition,
 *  so an `<a>` is what lets the reader keep the file. */
export const quotationPdfUrl = (token: string, lang: QuotationLang) =>
  `/api/tenant${base(token)}/pdf?lang=${lang}`;

/** Accept, step 1: name and role; the code goes to the address it was sent to. */
export const startAccept = (token: string, lang: QuotationLang, body: { full_name: string; role: string | null }) =>
  publicApi<SigningStart>(`${base(token)}/accept/start`, { method: "POST", body, ...q(lang) });

export const resendCode = (token: string, lang: QuotationLang, full_name: string) =>
  publicApi<{ otp: unknown }>(`${base(token)}/accept/resend`, { method: "POST", body: { full_name }, ...q(lang) });

/** Accept, step 2: the code and the stamp or the drawn mark. */
export const completeAccept = (
  token: string,
  lang: QuotationLang,
  body: { code: string; preset_code: "STAMP" | "DRAWN"; full_name: string; role: string | null; mark_image_b64?: string },
) => publicApi<{ accepted: boolean; signature: QuotationSignature | null }>(`${base(token)}/accept/complete`, { method: "POST", body, ...q(lang) });

/** Accept by name only: where the tenant offers no e-signature. */
export const confirmAccept = (token: string, lang: QuotationLang, body: { full_name: string; role: string | null }) =>
  publicApi<{ accepted: boolean }>(`${base(token)}/accept`, { method: "POST", body, ...q(lang) });

/** Decline, step 1 (SIG-30): a code to whoever refuses, and where it went. Asked again, it is sent again. */
export const startDecline = (token: string, lang: QuotationLang, full_name: string) =>
  publicApi<{ sent_to: string }>(`${base(token)}/decline/start`, { method: "POST", body: { full_name }, ...q(lang) });

export const declineQuotation = (token: string, lang: QuotationLang, body: { reason_code: string; note?: string; full_name: string; code?: string }) =>
  publicApi<{ declined: boolean }>(`${base(token)}/decline`, { method: "POST", body, ...q(lang) });

/** The client's optional shipment answers after accepting (E2E-37): every field may be left out. */
export type ShipmentAnswers = {
  cargo_ready_date?: string;
  pickup_contact_name?: string;
  pickup_contact_phone?: string;
  delivery_contact_name?: string;
  delivery_contact_phone?: string;
} & OriginAnswer;
export const sendShipmentAnswers = (token: string, lang: QuotationLang, body: ShipmentAnswers) =>
  publicApi<{ saved: boolean }>(`${base(token)}/shipment`, { method: "POST", body, ...q(lang) });

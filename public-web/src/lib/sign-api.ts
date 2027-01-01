/**
 * The signing link's API (`signature_public`), read by `/sign/<token>` and
 * nothing else. The token is the signer's credential; every call carries it in
 * the path, and `e=sandbox` from the link when the paper is a test.
 */
import { buildUrl, publicApi, publicGet } from "@/lib/api";
import { postWithProgress } from "@/lib/post-with-progress";
import type { DocumentPictures } from "@/components/document-pages";

export type SignLang = "fr" | "en";

export type SignWay = {
  preset_code: string;
  label: string;
  blurb: string | null;
  assurance_level: string;
  visual_mark: string;
};

export type SignPayload = {
  language: SignLang;
  /** The company writes this paper in one language: the page offers no other (LAN-02). */
  language_fixed?: boolean;
  company: string | null;
  test_environment: boolean;
  /** Where the link stands. Only OPEN shows a form. */
  state: "OPEN" | "SIGNED" | "DECLINED" | "AMENDED" | "CLOSED";
  signed: { name: string; role: string | null; signed_at: string; verify_code: string } | null;
  request: {
    doc_type_label: string;
    doc_number: string | null;
    message: string | null;
    expires_at: string | null;
  };
  /** `listed_only`: only somebody their company named may sign, so the name is asked for before the code (SIG-23). */
  signer: { full_name: string; party_role: string | null; email_masked: string; listed_only?: boolean };
  menu: { cards: SignWay[]; default: string | null };
  /** The paper prints the signer's comments, so the page asks for them. */
  takes_comments?: boolean;
  /** They chose to sign on paper, and the signed copy is not back yet. */
  paper?: boolean;
  /** The copy they sent back (SIG-27): we are checking it, or we could not use it and why. */
  copy?: { state: "RECEIVED" | "REFUSED"; at: string; reason?: string | null } | null;
  decline_reasons: { reason_code: string; label: string }[];
  /** A code sent and still to be typed. One already accepted is known only to the page it was typed on (SIG-35). */
  otp: SignCode | null;
};

/** The code on its way: `sent_to` is masked, and is the address of the person who is signing. */
export type SignCode = { sent_to?: string; expires_at: string; resends_remaining: number };

export type SignDone = { signed?: boolean; paper?: boolean; verify_code?: string };

export type SignLink = { token: string; test: boolean; lang: SignLang | null };

const base = (l: SignLink) => `/public/sign/${encodeURIComponent(l.token)}`;
const from = (l: SignLink) => ({ query: { lang: l.lang, e: l.test ? "sandbox" : undefined } });
const link = (l: SignLink, file: "document" | "print") => `/api/tenant${base(l)}/${file}${l.test ? "?e=sandbox" : ""}`;

export const getSigning = (l: SignLink) => publicGet<SignPayload>(base(l), from(l));
export const getSigningPages = (l: SignLink) => publicGet<DocumentPictures>(`${base(l)}/pages`, from(l));
/** Links, not fetches: the server streams the PDF, and an `<a>` lets the reader keep it. */
export const signingPdfUrl = (l: SignLink) => link(l, "document");
export const printCopyUrl = (l: SignLink) => link(l, "print");

const post = <T>(l: SignLink, path: string, body: unknown) => publicApi<T>(`${base(l)}/${path}`, { method: "POST", body, ...from(l) });

/** The name says who the code is for: where it goes is on the company's own list, never typed here. */
export const sendCode = (l: SignLink, full_name: string, purpose?: "decline" | "copy") => post<SignCode | null>(l, "otp", { full_name, purpose });
export const checkCode = (l: SignLink, code: string) => post<unknown>(l, "verify", { code });
/** With the code, which is what signs (SIG-35). No email in this body, ever: a signer cannot say where their own code goes. */
export const completeSigning = (
  l: SignLink,
  body: { code?: string; preset_code: string; full_name: string; party_role: string; comments?: string; mark_image_b64?: string; mark_source?: "UPLOADED"; lang: SignLang },
) => post<SignDone>(l, "complete", body);
/** To refuse: who, and the code emailed to them for it (SIG-30). */
export const declineSigning = (l: SignLink, body: { reason_code: string; note?: string; full_name: string; code?: string; lang: SignLang }) => post<unknown>(l, "decline", body);
/** The copy they signed by hand: one file at a time, a scan or a photo (SIG-27), with who sends it and the code emailed to them for it (SIG-33). */
export function sendSignedCopy(l: SignLink, who: { full_name: string; code?: string }, file: File, onProgress: (pct: number) => void) {
  const body = new FormData();
  Object.entries(who).forEach(([key, value]) => body.append(key, value));
  body.append("file", file, file.name);
  return postWithProgress<{ received: boolean }>(buildUrl(`${base(l)}/scan`, from(l).query), body, onProgress);
}

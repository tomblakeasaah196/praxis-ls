/**
 * Print and Authenticate: a conversation certified by the system and printed as
 * evidence (owner request, 24/12/2026). One set of calls for a staff chat and
 * for a client's thread; `CertificateSource` says which.
 */
import { conversationCertificate } from "@praxis/shared";
import { tenant, tenantDownload } from "@/lib/api-client";

/** The languages the headings and notes can be printed in, as the API accepts them. */
export const CERTIFICATE_LANGUAGES = conversationCertificate.LANGUAGES;
export type CertificateLanguage = (typeof CERTIFICATE_LANGUAGES)[number];

export type CertificateSource =
  | { kind: "CHAT"; groupId: string }
  | { kind: "CLIENT"; clientId: string; thread: string };

/** One message as the picker lists it. */
export type PickMessage = {
  message_id: string;
  created_at: string;
  author: string | null;
  side: "STAFF" | "CLIENT" | "AUDITOR";
  text: string | null;
  deleted: boolean;
  files: { name: string | null; kind: string }[];
  has_location: boolean;
};

export type DayMessages = {
  messages: PickMessage[];
  /** The day holds more than one page of the picker. */
  more: boolean;
  nearest_before: string | null;
  nearest_after: string | null;
};

export type CertificateSummary = {
  /** Null when the period has more messages than one certificate can hold. */
  counts: {
    messages: number;
    photos: number;
    voice: number;
    videos: number;
    files: number;
    records: number;
    calls: number;
    edited: number;
    deleted: number;
    older: number;
  } | null;
  /** Voice notes nobody has had written out yet: it is done while the PDF is made. */
  voice_to_write: number;
  /** Messages that no longer match their locked history. One is enough to refuse. */
  problems: { message_id: string; at: string; reason: string }[];
  problem_count: number;
  over: { what: "messages" | "photos" | "files" | "bytes"; count: number; limit: number }[];
};

export type Certificate = {
  certificate_id: string;
  number: string;
  conversation_name: string;
  language: CertificateLanguage;
  period_from: string;
  period_to: string;
  message_count: number;
  created_at: string;
  file_name: string;
};

export type CertificateShelf = {
  certificates: Certificate[];
  companies: { entity_id: string; name: string }[];
};

const base = (s: CertificateSource) =>
  s.kind === "CHAT" ? `/smartcomm/channels/${s.groupId}` : "/portal/chat";

function path(s: CertificateSource, tail: string, query: Record<string, string> = {}) {
  const p = new URLSearchParams(s.kind === "CLIENT" ? { client_id: s.clientId, thread: s.thread, ...query } : query);
  const qs = p.toString();
  return `${base(s)}${tail}${qs ? `?${qs}` : ""}`;
}

/** A conversation as one string, for a dependency list. */
export const sourceKey = (s: CertificateSource) =>
  s.kind === "CHAT" ? s.groupId : `${s.clientId}:${s.thread}`;

export const messagesOfDay = (s: CertificateSource, since: string, until: string) =>
  tenant<DayMessages>(path(s, "/certificate/messages", { since, until }));

export const certificateSummary = (s: CertificateSource, from: string, to: string) =>
  tenant<CertificateSummary>(path(s, "/certificate/summary", { from_message_id: from, to_message_id: to }));

export const myCertificates = (s: CertificateSource) => tenant<CertificateShelf>(path(s, "/certificates"));

export const issueCertificate = (s: CertificateSource, body: conversationCertificate.Issue) =>
  tenant<Certificate>(path(s, "/certificates"), { method: "POST", body: conversationCertificate.issue.parse(body) });

/** The PDF kept in the Vault, the same file each time. Only the person who asked for it can have it. */
export const downloadCertificate = (s: CertificateSource, c: Certificate) =>
  tenantDownload(
    `${s.kind === "CHAT" ? "/smartcomm" : "/portal/chat"}/certificates/${c.certificate_id}/file`,
    c.file_name,
  );

/** What a message said before it was edited or deleted (Approve on Chat, in the conversation). */
export type MessageHistory = {
  message_id: string;
  entries: { kind: string; body: string | null; at: string; intact: boolean }[];
};
export const messageHistory = (messageId: string) =>
  tenant<MessageHistory>(`/smartcomm/messages/${messageId}/history`);

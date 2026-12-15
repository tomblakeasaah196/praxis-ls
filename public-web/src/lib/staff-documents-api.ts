/**
 * An employee sending the staff papers HR asked for (15280).
 *
 * The link in their email (or the chat HR pasted it into) carries a token; the
 * token is the whole credential and the server looks it up by its hash
 * (employees.papers.public.js). One file per request, through the same
 * XMLHttpRequest upload as a candidate's documents so the page can show a real
 * percentage on a phone connection.
 */
import { publicGet } from "./api";
import { uploadTo, type UploadReceipt } from "./candidate-documents-api";

export type StaffItem = {
  id: string;
  name: string;
  status: "OPEN" | "SUBMITTED" | "REJECTED";
  note: string | null;
  review_note: string | null;
  due_on: string | null;
  asks_expiry: boolean;
};

export type StaffRequestView = {
  full_name: string;
  employer: string | null;
  language: "en" | "fr";
  items: StaffItem[];
  environment: "live" | "sandbox";
};

export type StaffUploadReceipt = { received: boolean; remaining: number };

const base = (token: string) => `/careers/staff/${encodeURIComponent(token)}`;

export const getStaffRequest = (token: string) => publicGet<StaffRequestView>(base(token));

export const uploadStaffItem = (
  token: string,
  requestId: string,
  body: { data_url: string; filename: string },
  onProgress: (pct: number) => void,
) =>
  uploadTo(`${base(token)}/items/${encodeURIComponent(requestId)}`, body, onProgress) as Promise<
    UploadReceipt & StaffUploadReceipt
  >;

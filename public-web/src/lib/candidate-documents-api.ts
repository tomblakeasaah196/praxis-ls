/**
 * A candidate sending the documents a recruiter asked for (14760).
 *
 * The link in their email carries a token; the token is the whole credential
 * and the server looks it up by its hash (candidate.public.js). One file per
 * request, through an XMLHttpRequest so the page can show a real percentage:
 * `fetch` still reports no upload progress, and a silent button on a phone
 * connection reads as a frozen screen.
 */
import { buildUrl, publicGet } from "./api";
import { postWithProgress } from "./post-with-progress";

export type RequestedItem = {
  id: string;
  label: string;
  received: boolean;
  filename: string | null;
};

export type DocumentRequestView = {
  full_name: string;
  role: string | null;
  message: string | null;
  language: "en" | "fr";
  due_on: string | null;
  items: RequestedItem[];
  environment: "live" | "sandbox";
};

export type UploadReceipt = { received: boolean; complete: boolean };

const base = (token: string) => `/careers/documents/${encodeURIComponent(token)}`;

export const getRequest = (token: string) => publicGet<DocumentRequestView>(base(token));

export function uploadItem(
  token: string,
  itemId: string,
  body: { data_url: string; filename: string },
  onProgress: (pct: number) => void,
): Promise<UploadReceipt> {
  return uploadTo(`${base(token)}/items/${encodeURIComponent(itemId)}`, body, onProgress);
}

/** One file to one public upload path, with a real percentage. Shared by an
 *  employee's papers link (staff-documents-api.ts), which posts the same shape. */
export function uploadTo(
  path: string,
  body: { data_url: string; filename: string },
  onProgress: (pct: number) => void,
): Promise<UploadReceipt> {
  return postWithProgress<UploadReceipt>(buildUrl(path), body, onProgress);
}

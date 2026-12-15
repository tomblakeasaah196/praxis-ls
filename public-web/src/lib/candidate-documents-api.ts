/**
 * A candidate sending the documents a recruiter asked for (14760).
 *
 * The link in their email carries a token; the token is the whole credential
 * and the server looks it up by its hash (candidate.public.js). One file per
 * request, through an XMLHttpRequest so the page can show a real percentage:
 * `fetch` still reports no upload progress, and a silent button on a phone
 * connection reads as a frozen screen.
 */
import { buildUrl, publicGet, PublicApiError, type FieldErrors } from "./api";
import { tStatic } from "./i18n";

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
  return new Promise<UploadReceipt>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", buildUrl(path));
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onerror = () => reject(new PublicApiError("NETWORK_ERROR", tStatic("errors.network"), 0));
    xhr.onload = () => {
      const requestId = xhr.getResponseHeader("X-Request-Id");
      let json: unknown = null;
      if (xhr.responseText) {
        try {
          json = JSON.parse(xhr.responseText);
        } catch {
          reject(new PublicApiError("BAD_RESPONSE", tStatic("errors.badResponse"), xhr.status, undefined, requestId));
          return;
        }
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        const err =
          json && typeof json === "object" && "error" in json
            ? (json as { error?: { code?: string; message?: string; fields?: FieldErrors } }).error
            : undefined;
        reject(new PublicApiError(err?.code || "ERROR", err?.message || xhr.statusText || "Request failed", xhr.status, err?.fields, requestId));
        return;
      }
      onProgress(100);
      resolve(json && typeof json === "object" && "data" in json ? (json as { data: UploadReceipt }).data : (json as UploadReceipt));
    };
    xhr.send(JSON.stringify(body));
  });
}

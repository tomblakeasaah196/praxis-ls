/**
 * A POST that says how far its bytes have gone: 0 to 99 % while they go up, 100
 * only once the SERVER has answered. `fetch` still reports no upload progress.
 * The same envelope and the same errors as `publicApi`. The one request of this
 * kind here: a form (a file as it is) goes as a form, anything else as JSON.
 */
import { PublicApiError, type FieldErrors } from "./api";
import { tStatic } from "./i18n";

export function postWithProgress<T>(
  url: string,
  body: object,
  onProgress: (pct: number) => void,
  headers: Record<string, string> = {},
): Promise<T> {
  const form = body instanceof FormData;
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    if (!form) xhr.setRequestHeader("Content-Type", "application/json");
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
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
      resolve(json && typeof json === "object" && "data" in json ? (json as { data: T }).data : (json as T));
    };
    xhr.send(form ? body : JSON.stringify(body));
  });
}

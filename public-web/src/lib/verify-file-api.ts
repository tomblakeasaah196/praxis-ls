/**
 * Sending a PDF to be compared with the certified copy a printed code names
 * (POST /v/:code/check). An XMLHttpRequest for the same
 * reason post-with-progress.ts uses one: `fetch` reports no upload progress, and a copy with pictures in it
 * takes a while on a phone.
 *
 * The file goes as it is. A PDF saved again is what the check is about, so
 * nothing here may touch its bytes.
 */
import { buildUrl, PublicApiError } from "./api";
import { tStatic } from "./i18n";

export type FileAnswer = { state: "ok" | "warn" | "bad"; title: string; text: string };

type Reply = { data?: FileAnswer; error?: { code?: string; message?: string } };

/** The server's reply, or an empty one for a page that is not ours (a proxy's). */
function replyOf(text: string): Reply {
  try {
    return (JSON.parse(text) as Reply | null) ?? {};
  } catch {
    return {};
  }
}

export function checkCopyFile(
  code: string,
  file: File,
  { lang, onProgress }: { lang: string; onProgress: (percent: number) => void },
): Promise<FileAnswer> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("file", file, file.name);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", buildUrl(`/v/${encodeURIComponent(code)}/check`, { lang }));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onerror = () => reject(new PublicApiError("NETWORK_ERROR", tStatic("errors.network"), 0));
    xhr.onload = () => {
      const body = replyOf(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300 && body.data) resolve(body.data);
      else {
        reject(
          new PublicApiError(
            body.error?.code || "ERROR",
            body.error?.message || "Request failed",
            xhr.status,
            undefined,
            xhr.getResponseHeader("X-Request-Id"),
          ),
        );
      }
    };
    xhr.send(form);
  });
}

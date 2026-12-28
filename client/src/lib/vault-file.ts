/**
 * Vaulted-file plumbing — reading a file off disk on its way IN, and opening a
 * stored one on its way OUT.
 *
 * Both halves existed already, each in one place and nowhere else: `document-
 * view.tsx` could open a vaulted PDF, and the entity dossier could upload one.
 * Neither could do the other, and no other screen could do either — which is why
 * a client or supplier KYC document had no way to receive a scan at all, and why
 * a scan attached to a corporate entity could never be looked at again.
 *
 * The upload itself is `masterdata-api.uploadVaultDocument` (POST /documents,
 * MOD-64). What lives here is everything around it that has no business being
 * re-typed per screen: the browser-side file read, the size/type guard that
 * turns a doomed 25 MB upload into an instant message, and the auth-gated
 * download — a plain `<a href>` cannot carry the bearer token, so the bytes are
 * fetched and handed to the tab as a blob URL.
 */
import { tokenStore } from "./token-store";
import { ApiError, readBody, send } from "./api-client";
import { currentLocale, tr, tv } from "./i18n";
import { serverWords } from "./server-words";

/**
 * What the file picker offers for a scan.
 *
 * A subset of what the vault stores (it also takes csv/txt/docx/xlsx): a scanned
 * certificate is a PDF or a photograph, and widening the picker only invites
 * someone to file a spreadsheet as their tax clearance.
 */
export const SCAN_ACCEPT = "application/pdf,image/png,image/jpeg,image/webp";

/** Mirrors MAX_BYTES in document_vault.service.js. Checked here so a too-large
 *  file is refused before it is base64-inflated and pushed over the wire. */
export const SCAN_MAX_BYTES = 25 * 1024 * 1024;

/** The size in megabytes, for the message when a file is over the limit. */
const mb = (bytes: number) =>
  (bytes / (1024 * 1024)).toLocaleString(currentLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/**
 * Refuse what the vault would refuse, before uploading it. Returns an error
 * message, or null when the file is acceptable.
 */
export function scanFileProblem(file: File): string | null {
  if (file.size === 0) return tr("That file is empty.");
  if (file.size > SCAN_MAX_BYTES) {
    return tv("That file is {{size}} MB and the limit is {{limit}} MB. Scan it at a lower resolution, or split it.", {
      size: mb(file.size),
      limit: mb(SCAN_MAX_BYTES),
    });
  }
  // Some browsers report an empty type for an unknown extension; the API does
  // the authoritative check, so only an outright mismatch is rejected here.
  if (file.type && !SCAN_ACCEPT.split(",").includes(file.type.toLowerCase())) {
    return tr("Attach a PDF or an image (PNG, JPEG or WebP).");
  }
  return null;
}

/**
 * Read a picked file as the base64 data URL the vault upload endpoint expects.
 *
 * Rejects with `ApiError` despite never touching the network: `errMsg` — what
 * every screen renders a caught error through — passes the message of an
 * `ApiError` to the operator and replaces anything else with "Something went
 * wrong." A file the browser could not read has a cause worth naming.
 */
export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () =>
      reject(new ApiError("FILE_READ_FAILED", tr("Could not read that file."), 0));
    reader.readAsDataURL(file);
  });
}

/**
 * Fetch a vaulted document with the session's credentials and open it in a new
 * tab. Used by the document viewer for a signed copy, and by every scan
 * attachment for the file behind it.
 *
 * The blob URL is revoked on a delay rather than immediately: the new tab has to
 * finish loading from it first.
 */
export async function openVaultDoc(id: string): Promise<void> {
  const blob = await fetchVaultDoc(id);
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Fetch a vaulted document with the session's credentials and trigger a real
 * browser download (Save As) under `filename`.
 *
 * Why an anchor click rather than `window.open`: the fetch is awaited first, so
 * the open() call is no longer inside the user's click — pop-up blockers
 * silently swallow it and the download "does nothing". A synthetic `<a
 * download>` click is a plain navigation, not a pop-up, and also lets the file
 * be saved under a useful name instead of whatever the server inline header
 * says. Used wherever the button says "Download", e.g. the document viewer.
 */
export async function downloadVaultDoc(id: string, filename: string, base?: string): Promise<void> {
  saveBlob(await fetchVaultDoc(id, "download", base), filename);
}

/** The heavy PDF behind a lighter one, for the 30 days it is kept (document_vault.originals.js). */
export async function downloadOriginalDoc(id: string, filename: string): Promise<void> {
  saveBlob(await fetchVaultDoc(id, "original"), filename);
}

/** Save As, for bytes already here. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * What the preview window shows for a vaulted document (DOC-05). The server
 * decides, because only it knows what the stored bytes are and only it has
 * LibreOffice (document_vault.preview.js):
 *
 *   file      bytes the browser draws: the stored PDF, image or text, or an
 *             Office file converted to PDF on the server;
 *   html      the light preview of a Word file or a sheet, already sanitised;
 *             shown in a sandboxed frame, its layout approximate;
 *   download  nothing to show; `reason` says why.
 */
/**
 * Where a vaulted file is read from. The vault's own address by default, which
 * takes the Documents grant (MOD-64). A screen whose reader is entitled to the
 * file another way passes its own `base` that serves the same `/preview` and
 * `/download` pair: My HR's Documents tab opens the employee's OWN papers
 * through `/employees/mine/papers/:id`, which checks the paper is theirs and
 * needs no vault grant.
 */
const vaultBase = (id: string) => `/api/tenant/documents/${id}`;

export type VaultPreview =
  | { kind: "file"; blob: Blob; converted: boolean }
  | { kind: "html"; html: string; truncated: boolean }
  | { kind: "download"; reason: string };

export async function fetchVaultPreview(id: string, base?: string): Promise<VaultPreview> {
  const token = tokenStore.getAccess();
  const res = await send(`${base || vaultBase(id)}/preview`, {
    headers: {
      "X-Praxis-Env": tokenStore.getEnv(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!res.ok) {
    let message =
      res.status === 409
        ? tr("This document hasn't been rendered yet.")
        : res.status === 404
          ? tr("That file is no longer in the vault.")
          : tr("The preview could not be opened.");
    // A 422 carries the one sentence the server wrote for it ("This file
    // could not be read.") and a 403 says whose grant it needs.
    if (res.status === 422 || res.status === 403) {
      try {
        const body = await res.json();
        message = serverWords(body?.error?.message) || message;
      } catch {
        /* @silent:parse not JSON: keep the generic sentence */
      }
    }
    throw new ApiError("PREVIEW_FAILED", message, res.status);
  }
  const kind = res.headers.get("X-Praxis-Preview");
  if (kind === "html" || kind === "download") {
    const body = JSON.parse(await readBody(() => res.text())) as { data?: { html?: string; truncated?: boolean; reason?: string } };
    const data = body.data ?? {};
    return kind === "html"
      ? { kind: "html", html: String(data.html ?? ""), truncated: Boolean(data.truncated) }
      : { kind: "download", reason: String(data.reason ?? "type") };
  }
  return { kind: "file", blob: await readBody(() => res.blob()), converted: kind === "pdf" };
}

/**
 * Shared auth-gated fetch of a vaulted document's bytes. `as` tells the
 * library's activity log what the person did: looked at it (every viewer) or
 * pressed Download.
 */
export async function fetchVaultDoc(
  id: string,
  as: "open" | "download" | "original" = "open",
  base?: string,
): Promise<Blob> {
  const token = tokenStore.getAccess();
  const res = await send(`${base || vaultBase(id)}/download?as=${as}`, {
    headers: {
      "X-Praxis-Env": tokenStore.getEnv(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!res.ok) {
    // ApiError so `errMsg` shows these rather than flattening them to
    // "Something went wrong." — a 409 in particular is not a fault to report,
    // it means the file is not there yet.
    const message =
      res.status === 409
        ? tr("This document hasn't been rendered yet.")
        : res.status === 404
          ? tr("That file is no longer in the vault.")
          : tr("Download failed.");
    throw new ApiError("DOWNLOAD_FAILED", message, res.status);
  }
  return readBody(() => res.blob());
}

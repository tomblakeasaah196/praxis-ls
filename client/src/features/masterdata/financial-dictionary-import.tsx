/**
 * Financial dictionary — the bulk Excel import modal.
 *
 * Three steps, and they are separate on purpose:
 *
 *   1. DOWNLOAD a template built from THIS tenant's accounts, tax codes and
 *      service keys, with enum dropdowns. Most of what a naive importer rejects
 *      is a mistyped enum or a guessed account code; a template moves that whole
 *      class of error to the moment of typing.
 *   2. UPLOAD it and see the staging table — exactly what will be created, and
 *      what will not with the reason per row. Nothing is written yet.
 *   3. COMMIT the valid rows. PARTIALLY: 400 good rows are never lost to one
 *      typo, and the rejected rows come back as an .xlsx the user fixes and
 *      re-uploads.
 *
 * WHY STAGING IS ITS OWN STEP. An importer that validates and commits in one
 * call has to pick between all-or-nothing (one bad row destroys the batch) and
 * silent partial success (rows appear that nobody reviewed). Showing the table
 * first makes that the user's decision instead of the implementation's.
 *
 * The table pages at 50 — the same ceiling the server's `page()` helper uses —
 * because a 400-row upload rendered in one DOM tree is the "unpaginated
 * fetch-everything" pattern the audit's F8 is about, just moved client-side.
 */
import * as React from "react";
import { tr, trc, tv, tn } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { CONFIDENCE } from "./posting-confidence";
import { InfoHint } from "@/components/ui/info-hint";
import { useCan } from "@/lib/route-access";
import {
  categoryLabel,
  contextLabel,
  directionLabel,
} from "./financial-dictionary-labels";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Checkbox } from "@/components/ui/checkbox";
import { Segmented } from "@/components/ui/segmented";
import { Callout } from "@/components/ui/callout";
import { Pagination } from "@/components/ui/pagination";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { errMsg } from "@/lib/use-resource";
import { num } from "@/lib/format";
import * as api from "@/lib/masterdata-api";
import { FilePicker } from "@/components/ui/image-upload";
import { UploadProgress } from "@/components/ui/upload-progress";
import { useUpload } from "@/lib/use-upload";
import { fileToDataUrl } from "@/lib/image-compress";

const PAGE_SIZE = 50;
type Filter = "all" | "valid" | "rejected";

type StagedRow = {
  row?: number;
  raw: Record<string, unknown>;
  reasons: string[];
  ok: boolean;
  /** A row the sheet left without a posting: the AI suggested one (F8). */
  ai?: api.ImportAiPosting;
};

const SOURCE_LABEL: Record<string, string> = {
  search: "web search",
  cache: "shared answer",
  near_cache: "shared answer (similar line)",
  local: "without a web search",
};

/** "Sale 4111 → 706": a sheet's posting in the reader's words (FD-15). */
const RAW_CONTEXTS = ["sale", "purchase", "disbursement"] as const;
function rawPosting(raw: Record<string, unknown>): string {
  return (
    RAW_CONTEXTS.filter((c) => raw[`${c}_debit`])
      .map(
        (c) =>
          `${contextLabel(c)} ${String(raw[`${c}_debit`])} → ${String(raw[`${c}_credit`] || "?")}`,
      )
      .join(" · ") || "—"
  );
}

const cell = (v: unknown) =>
  v === null || v === undefined || v === "" ? "—" : String(v);

/** Read a File as the base64 data URL the upload endpoint expects (same shape
 *  the document vault uses, so there is one upload convention in the product). */
export function DictImportModal({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = React.useState<
    null | "template" | "upload" | "commit" | "errors"
  >(null);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<api.ImportValidateResult | null>(
    null,
  );
  const [committed, setCommitted] =
    React.useState<api.ImportCommitResult | null>(null);
  const [filter, setFilter] = React.useState<Filter>("all");
  const [page, setPage] = React.useState(0);
  // Rows whose AI-suggested posting the person accepted (meeting 6, F8).
  // Commit takes a suggested row ONLY when it is in here.
  const [accepted, setAccepted] = React.useState<Set<number>>(new Set());

  const reset = () => {
    setResult(null);
    setCommitted(null);
    setError(null);
    setPage(0);
    setFilter("all");
    setAccepted(new Set());
  };
  const acceptable = (result?.valid || []).filter(
    (v) => v.ai_posting && v.ai_posting.acceptable && v.row != null,
  );
  // What Commit really sends (services audit FD-12): a row with its own
  // posting, or one whose suggested posting a person accepted. A suggested row
  // nobody accepted stays staged rather than being counted and then refused.
  const isReady = (v: api.ImportValidateResult["valid"][number]) =>
    !v.ai_posting || (v.row != null && accepted.has(v.row));
  const ready = (result?.valid || []).filter(isReady);
  // A price opens an expense rate (MOD-10 create). Without it the server
  // imports the rows without their price, and the preview says so first.
  const canPrice = useCan("MOD-05")("create", "MOD-10");
  const priced = ready.filter(
    (v) =>
      v.raw.default_price !== undefined &&
      v.raw.default_price !== null &&
      v.raw.default_price !== "",
  ).length;
  const toggleAccept = (row: number, on: boolean) =>
    setAccepted((prev) => {
      const next = new Set(prev);
      if (on) next.add(row);
      else next.delete(row);
      return next;
    });

  // One list, flagged — so "Rejected" is a filter over the same table rather
  // than a second table the user has to mentally reconcile with the first.
  const staged: StagedRow[] = React.useMemo(() => {
    if (!result) return [];
    const rows: StagedRow[] = [
      ...result.valid.map((v) => ({
        row: v.row,
        raw: v.raw,
        reasons: [],
        ok: true,
        ai: v.ai_posting,
      })),
      ...result.rejected.map((r) => ({
        row: r.row,
        raw: r.raw,
        reasons: r.reasons || [],
        ok: false,
      })),
    ];
    return rows.sort((a, b) => (a.row ?? 0) - (b.row ?? 0));
  }, [result]);

  const filtered = React.useMemo(
    () =>
      filter === "all"
        ? staged
        : staged.filter((r) => (filter === "valid" ? r.ok : !r.ok)),
    [staged, filter],
  );
  const pageRows = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  React.useEffect(() => {
    setPage(0);
  }, [filter]);

  async function downloadTemplate() {
    setBusy("template");
    setError(null);
    try {
      await api.downloadDictImportTemplate();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  /**
   * Through the upload engine for the percentage and the retry. There is no
   * compression to do — an .xlsx is not a raster, so the pipeline passes it
   * through untouched — and no preview, because a spreadsheet has nothing to
   * show. What it does have is size: a filled dictionary template is routinely
   * megabytes, and the wait was previously a spinner.
   */
  const upload = useUpload<api.ImportValidateResult>({
    profile: "document",
    send: async (file, ctx) =>
      api.validateDictImport(
        await fileToDataUrl(file),
        file.name,
        ctx.onProgress,
      ),
    onAllComplete: ([validated]) => {
      if (!validated) return;
      setResult(validated);
      setPage(0);
    },
  });

  const uploadItem = upload.items[0] ?? null;
  const uploading =
    uploadItem?.state === "uploading" || uploadItem?.state === "compressing";

  React.useEffect(() => {
    if (uploadItem?.state !== "error") return;
    setError(uploadItem.error);
    setResult(null);
  }, [uploadItem?.state, uploadItem?.error]);

  function onFile(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    setCommitted(null);
    void upload.pick(files);
  }

  async function commit() {
    if (!result || ready.length === 0) return;
    setBusy("commit");
    setError(null);
    try {
      const out = await api.commitDictImport(
        ready.map((v) => {
          const { ai_posting: ai, ...row } = v;
          if (!ai || v.row == null || !accepted.has(v.row)) return row;
          return {
            ...row,
            accept_posting: {
              rules: ai.rules.map((r) => ({
                applies_context: r.applies_context,
                debit_account: r.debit_account,
                credit_account: r.credit_account,
                tax_code_id: r.tax_code_id ?? null,
                is_disbursement: r.is_disbursement,
              })),
              provenance: {
                source: ai.source,
                model: ai.model,
                cache_entry_id: ai.cache_entry_id,
                confidence: ai.confidence,
                direction: ai.direction,
                suggested_rules: ai.rules.map((r) => ({
                  applies_context: r.applies_context,
                  debit_account: r.debit_account,
                  credit_account: r.credit_account,
                })),
                checked: true,
              },
            },
          };
        }),
      );
      setCommitted(out);
      // The list behind the modal refreshes now, not on close — the requirement
      // is that imported rows appear instantly.
      onImported();
      if (out.summary.created === 0)
        toast.info(tr("Nothing was imported: every row was refused."));
      else
        toast.success(
          tv("{{n}} item(s) created", { n: num(out.summary.created) }),
        );
      // Suggested rows nobody accepted were not sent: they stay staged.
      const waiting = result.valid.filter((v) => !isReady(v));
      // Anything the server rejected at insert joins the staging table, so the
      // user can export the full rejection set in one file.
      if (out.rejected.length) {
        setResult((r) =>
          r
            ? {
                ...r,
                valid: waiting,
                rejected: [...r.rejected, ...out.rejected],
                summary: {
                  ...r.summary,
                  valid: waiting.length,
                  rejected: r.rejected.length + out.rejected.length,
                },
              }
            : r,
        );
        setFilter("rejected");
      } else {
        setResult((r) =>
          r
            ? {
                ...r,
                valid: waiting,
                summary: { ...r.summary, valid: waiting.length },
              }
            : r,
        );
      }
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  async function exportErrors() {
    if (!result || result.rejected.length === 0) return;
    setBusy("errors");
    setError(null);
    try {
      await api.downloadDictImportErrors(result.rejected);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  if (!open) return null;

  return (
    <Modal
      open
      onClose={() => {
        reset();
        onClose();
      }}
      size="lg"
      title={tr("Import Dictionary Items")}
      description={tr(
        "Download the template, fill it in, upload it to review: then commit the valid rows.",
      )}
    >
      <div className="space-y-4">
        {/* Step 1 + 2 */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
          <Button
            type="button"
            variant="outline"
            loading={busy === "template"}
            onClick={downloadTemplate}
          >
            {tr("1 · Download Template")}
          </Button>
          <FilePicker
            variant="inline"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            label={tr("Upload a filled dictionary template")}
            disabled={uploading}
            trigger={
              <span className="inline-flex h-9 items-center rounded-lg border px-3 text-sm no-underline">
                {uploading ? tr("Uploading…") : tr("2 · Upload Filled Sheet")}
              </span>
            }
            onPick={onFile}
          />
          <span className="ml-auto">
            <InfoHint label={tr("About the template")}>
              {tr("Codes and dropdowns are on the template's Reference sheet.")}
            </InfoHint>
          </span>
        </div>

        {uploadItem && uploadItem.state !== "idle" && (
          <UploadProgress
            className="max-w-sm"
            state={uploadItem.state}
            percent={uploadItem.percent}
            error={uploadItem.error}
          />
        )}

        {error && <ErrorState message={error} />}

        {result && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Pill tone="mute">
                  {tv("{{n}} rows read", { n: num(result.summary.total) })}
                </Pill>
                <Pill tone="ok">
                  {tv("{{n}} valid", { n: num(result.summary.valid) })}
                </Pill>
                <Pill tone={result.summary.rejected ? "bad" : "mute"}>
                  {tv("{{n}} rejected", { n: num(result.summary.rejected) })}
                </Pill>
                {(result.summary.sample_skipped ?? 0) > 0 && (
                  <Pill tone="mute">{tr("Example row skipped")}</Pill>
                )}
              </div>
              <Segmented
                label={tr("Row Filter")}
                value={filter}
                onChange={(v) => setFilter(v as Filter)}
                options={[
                  { value: "all", label: trc("All", "row") },
                  { value: "valid", label: tr("Valid") },
                  { value: "rejected", label: trc("Rejected", "row") },
                ]}
              />
            </div>

            {(result.summary.ai_suggested ?? 0) > 0 && (
              <Callout
                tone="info"
                title={tr("AI-suggested postings")}
                action={
                  acceptable.length > 0 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setAccepted(
                          new Set(acceptable.map((v) => v.row as number)),
                        )
                      }
                    >
                      {tr("Accept all")} ({num(acceptable.length)})
                    </Button>
                  ) : undefined
                }
              >
                {tn(
                  result.summary.ai_suggested ?? 0,
                  "{{n}} row had no posting, so one was suggested. A suggested row is imported only once you accept its posting: all at once, or row by row.",
                  "{{n}} rows had no posting, so one was suggested. A suggested row is imported only once you accept its posting: all at once, or row by row.",
                )}
              </Callout>
            )}
            {(result.summary.truncated ?? 0) > 0 && (
              <Callout
                tone="warn"
                title={tv("Only the first {{max}} rows were read", {
                  max: num(result.summary.max_rows ?? 0),
                })}
              >
                {tv(
                  "{{n}} more row(s) were left out. Import them from a second sheet.",
                  { n: num(result.summary.truncated ?? 0) },
                )}
              </Callout>
            )}
            {priced > 0 && !canPrice && (
              <Callout tone="warn" title={tr("Prices will not be imported")}>
                {tv(
                  "{{n}} row(s) carry a standard rate, which needs Expense Rates access. They are imported without it.",
                  { n: num(priced) },
                )}
              </Callout>
            )}
            {result.summary.rejected > 0 && (
              <Callout tone="warn" title={tr("Some rows cannot be imported")}>
                {tr(
                  "The valid rows can still be committed: this import is partial by design. Export the rejected rows, fix them in Excel and upload the corrected file.",
                )}
              </Callout>
            )}

            <div className="max-h-[46vh] overflow-auto rounded-lg border">
              <table className="w-full text-sm">
                <caption className="sr-only">
                  {tr("Rows staged for import, with the reason each rejected row cannot be created")}
                </caption>
                <thead className="sticky top-0 bg-muted">
                  <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                    <th scope="col" className="px-3 py-2">
                      {tr("Row")}
                    </th>
                    <th scope="col" className="px-3 py-2">
                      {tr("Name")}
                    </th>
                    <th scope="col" className="px-3 py-2">
                      {trc("Direction", "line")}
                    </th>
                    <th scope="col" className="px-3 py-2">
                      {tr("Category")}
                    </th>
                    <th scope="col" className="px-3 py-2">
                      OHADA
                    </th>
                    <th scope="col" className="px-3 py-2">
                      {tr("State")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {pageRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-4 micro">
                        {tr("No rows match this filter.")}
                      </td>
                    </tr>
                  ) : (
                    pageRows.map((r, i) => (
                      <tr
                        key={`${r.row}-${i}`}
                        className={r.ok ? "" : "bg-bad/5"}
                      >
                        <td className="px-3 py-1.5 num text-xs">
                          {r.row ?? "—"}
                        </td>
                        <td className="px-3 py-1.5 text-xs">
                          {cell(r.raw.label_fr)}
                          {r.raw.label_en ? (
                            <span className="block text-muted-foreground">
                              {String(r.raw.label_en)}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-1.5 text-xs">
                          {r.raw.direction
                            ? directionLabel(String(r.raw.direction).toUpperCase())
                            : "—"}
                        </td>
                        <td className="px-3 py-1.5 text-xs">
                          {r.raw.category
                            ? categoryLabel(String(r.raw.category).toLowerCase())
                            : "—"}
                        </td>
                        <td className="px-3 py-1.5 num text-xs">
                          {r.ai ? (
                            <div className="space-y-1">
                              <span className="flex flex-wrap items-center gap-1">
                                <Pill tone="blue">
                                  {tr("AI-suggested posting")}
                                </Pill>
                                <Pill tone={CONFIDENCE[r.ai.confidence].tone}>
                                  {tr(CONFIDENCE[r.ai.confidence].label)}
                                </Pill>
                              </span>
                              <span className="block">
                                {r.ai.rules
                                  .map(
                                    (x) =>
                                      `${contextLabel(x.applies_context)} ${x.debit_account ?? "?"} → ${x.credit_account ?? "?"}`,
                                  )
                                  .join(" · ")}
                              </span>
                              <span className="block micro">
                                {tr(SOURCE_LABEL[r.ai.source] ?? r.ai.source)}
                                {r.ai.fallback_reason
                                  ? ` · ${serverWords(r.ai.fallback_reason)}`
                                  : ""}
                              </span>
                              {r.ai.sources.length > 0 && (
                                <span className="block micro">
                                  {r.ai.sources.map((src, k) =>
                                    src.uri ? (
                                      <a
                                        key={k}
                                        href={src.uri}
                                        target="_blank"
                                        rel="noreferrer noopener"
                                        className="mr-2 text-primary-ink underline"
                                      >
                                        {src.title}
                                      </a>
                                    ) : (
                                      <span key={k} className="mr-2">
                                        {src.title}
                                      </span>
                                    ),
                                  )}
                                </span>
                              )}
                              {r.ai.search_suggestion_html && (
                                <iframe
                                  title={tr("Google Search suggestions")}
                                  sandbox="allow-popups allow-popups-to-escape-sandbox"
                                  srcDoc={r.ai.search_suggestion_html}
                                  className="h-12 w-full rounded border-0"
                                />
                              )}
                              {r.ai.acceptable && r.row != null ? (
                                <Checkbox
                                  checked={accepted.has(r.row)}
                                  onCheckedChange={(v) =>
                                    toggleAccept(r.row as number, !!v)
                                  }
                                  label={
                                    <span className="text-xs">
                                      {tr("Accept this posting")}
                                    </span>
                                  }
                                />
                              ) : (
                                <span className="block micro">
                                  {tr(
                                    "An account it names is not in your chart: create the line from New Item instead.",
                                  )}
                                </span>
                              )}
                            </div>
                          ) : (
                            rawPosting(r.raw)
                          )}
                        </td>
                        <td className="px-3 py-1.5">
                          {r.ok ? (
                            <Pill tone="ok">{tr("Valid")}</Pill>
                          ) : (
                            <>
                              <Pill tone="bad">{trc("Rejected", "row")}</Pill>
                              {/* The reason belongs on the row, not in a tooltip:
                                fixing 40 rows means reading 40 reasons. */}
                              <ul className="mt-1 list-none space-y-0.5 p-0 text-xs text-muted-foreground">
                                {r.reasons.map((why, j) => (
                                  <li key={j}>{serverWords(why)}</li>
                                ))}
                              </ul>
                            </>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {filtered.length > PAGE_SIZE && (
              <Pagination
                page={page}
                pageSize={PAGE_SIZE}
                total={filtered.length}
                onPageChange={setPage}
              />
            )}
          </>
        )}

        {committed && (
          <Callout
            tone={
              committed.summary.rejected || committed.summary.created === 0
                ? "warn"
                : "ok"
            }
            title={tr("Import Complete")}
          >
            {committed.summary.rejected
              ? tv(
                  "{{n}} item(s) created, {{r}} rejected. Export them below and upload them again once fixed.",
                  {
                    n: num(committed.summary.created),
                    r: num(committed.summary.rejected),
                  },
                )
              : tv("{{n}} item(s) created.", {
                  n: num(committed.summary.created),
                })}
            {(committed.summary.prices_dropped ?? 0) > 0
              ? ` ${tv("{{n}} imported without their price.", {
                  n: num(committed.summary.prices_dropped ?? 0),
                })}`
              : ""}
          </Callout>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        <div>
          {result && result.rejected.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              loading={busy === "errors"}
              onClick={exportErrors}
            >
              {tr("Export Rejected Rows (.xlsx)")}
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              reset();
              onClose();
            }}
          >
            {tr("Close")}
          </Button>
          <Button
            type="button"
            loading={busy === "commit"}
            disabled={!result || ready.length === 0 || busy !== null}
            onClick={commit}
          >
            {tv("3 · Commit {{n}} Rows", { n: num(ready.length) })}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

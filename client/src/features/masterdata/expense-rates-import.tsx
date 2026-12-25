/**
 * Expense Rates: the bulk Excel import, services audit D7 and ER-03.
 *
 * Built like the Financial Dictionary's import, financial-dictionary-import.tsx,
 * and in the same three steps:
 *
 *   1. DOWNLOAD a template carrying this company's dictionary lines, carriers
 *      and container types on its Reference sheet.
 *   2. UPLOAD it and read the staging table: what will load, and what will not
 *      with its reason. Nothing is written yet.
 *   3. LOAD the valid rows. Partially: one bad row never costs the others.
 *      Each row goes through the same supersede as the grid, oldest first, so
 *      a rate in force for the same scope closes the day before and nothing
 *      overlaps (ER-02).
 *
 * The file is picked through the upload engine (CLAUDE.md, the third rule):
 * a percentage while it travels, and the engine's pass-through for a
 * spreadsheet, which has nothing to compress or preview.
 */
import * as React from "react";
import { tr, tv, trc } from "@/lib/i18n";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { Callout } from "@/components/ui/callout";
import { Pagination } from "@/components/ui/pagination";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { errMsg } from "@/lib/use-resource";
import { serverWords } from "@/lib/server-words";
import { dateFmt, num } from "@/lib/format";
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
};

const cell = (v: unknown) =>
  v === null || v === undefined || v === "" ? "" : String(v);
/** A date cell as a person reads it here: day-first. */
const dayCell = (v: unknown) => {
  const s = cell(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? dateFmt(s.slice(0, 10)) : s;
};

export function ExpenseRateImportModal({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  /** Fires on load, not on close, so the grid shows the new rates at once. */
  onImported: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = React.useState<null | "template" | "commit">(null);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] =
    React.useState<api.RateImportValidateResult | null>(null);
  const [committed, setCommitted] =
    React.useState<api.RateImportCommitResult | null>(null);
  const [filter, setFilter] = React.useState<Filter>("all");
  const [page, setPage] = React.useState(0);

  const reset = () => {
    setResult(null);
    setCommitted(null);
    setError(null);
    setPage(0);
    setFilter("all");
  };

  const staged: StagedRow[] = React.useMemo(() => {
    if (!result) return [];
    return [
      ...result.valid.map((v) => ({ row: v.row, raw: v.raw, reasons: [], ok: true })),
      ...result.rejected.map((r) => ({
        row: r.row,
        raw: r.raw,
        reasons: r.reasons || [],
        ok: false,
      })),
    ].sort((a, b) => (a.row ?? 0) - (b.row ?? 0));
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
      await api.downloadRateImportTemplate();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const upload = useUpload<api.RateImportValidateResult>({
    profile: "document",
    send: async (file, ctx) =>
      api.validateRateImport(await fileToDataUrl(file), file.name, ctx.onProgress),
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
    if (!result || result.valid.length === 0) return;
    setBusy("commit");
    setError(null);
    try {
      const out = await api.commitRateImport(result.valid);
      setCommitted(out);
      onImported();
      toast.success(
        out.summary.created === 1
          ? tr("1 rate loaded")
          : tv("{{n}} rates loaded", { n: out.summary.created }),
      );
      // A row the server refused at load joins the rejected rows, with why.
      setResult((r) =>
        r
          ? {
              ...r,
              valid: [],
              rejected: [...r.rejected, ...out.rejected],
              summary: {
                ...r.summary,
                valid: 0,
                rejected: r.rejected.length + out.rejected.length,
              },
            }
          : r,
      );
      if (out.rejected.length) setFilter("rejected");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  if (!open) return null;
  const close = () => {
    reset();
    onClose();
  };
  const validCount = result ? result.valid.length : 0;

  return (
    <Modal
      open
      onClose={close}
      size="lg"
      title={tr("Import Expense Rates")}
      description={tr(
        "Download the template, fill it in and upload it to check it. Then load the valid rows. Each row closes the rate in force for its scope the day before.",
      )}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
          <Button
            type="button"
            variant="outline"
            loading={busy === "template"}
            onClick={downloadTemplate}
          >
            {tr("Download Template")}
          </Button>
          <FilePicker
            variant="inline"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            label={tr("Upload a filled expense rates template")}
            disabled={uploading}
            trigger={
              <span className="inline-flex h-9 items-center rounded-lg border px-3 text-sm no-underline">
                {uploading ? tr("Uploading…") : tr("Upload Filled Sheet")}
              </span>
            }
            onPick={onFile}
          />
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
                <Pill tone="ok">{tv("{{n}} valid", { n: num(result.summary.valid) })}</Pill>
                <Pill tone={result.summary.rejected ? "bad" : "mute"}>
                  {tv("{{n}} rejected", { n: num(result.summary.rejected) })}
                </Pill>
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

            {result.summary.rejected > 0 && (
              <Callout tone="warn" title={tr("Some rows cannot be loaded")}>
                {tr(
                  "The valid rows can still be loaded. Fix the others in the sheet and upload it again.",
                )}
              </Callout>
            )}

            <div className="max-h-[46vh] overflow-auto rounded-lg border">
              <table className="w-full text-sm">
                <caption className="sr-only">
                  {tr("Rows checked for import, with the reason each rejected row cannot be loaded")}
                </caption>
                <thead className="sticky top-0 bg-muted">
                  <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                    <th scope="col" className="px-3 py-2">{tr("Row")}</th>
                    <th scope="col" className="px-3 py-2">{tr("Dictionary Item")}</th>
                    <th scope="col" className="px-3 py-2">{tr("Carrier or Authority")}</th>
                    <th scope="col" className="px-3 py-2">{tr("Container Type")}</th>
                    <th scope="col" className="px-3 py-2 text-right">{trc("Rate", "price")}</th>
                    <th scope="col" className="px-3 py-2">{tr("Effective From")}</th>
                    <th scope="col" className="px-3 py-2">{tr("State")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {pageRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-4 text-sm text-muted-foreground">
                        {tr("No rows match this filter.")}
                      </td>
                    </tr>
                  ) : (
                    pageRows.map((r, i) => (
                      <tr key={`${r.row}-${i}`} className={r.ok ? "" : "bg-bad/5"}>
                        <td className="px-3 py-1.5 num text-xs">{r.row ?? ""}</td>
                        <td className="px-3 py-1.5 text-xs">{cell(r.raw.dictionary_item)}</td>
                        <td className="px-3 py-1.5 text-xs">{cell(r.raw.rate_provider)}</td>
                        <td className="px-3 py-1.5 text-xs">{cell(r.raw.container_type)}</td>
                        <td className="px-3 py-1.5 num text-right text-xs">
                          {cell(r.raw.rate)} {cell(r.raw.currency)}
                        </td>
                        <td className="px-3 py-1.5 num text-xs">{dayCell(r.raw.effective_from)}</td>
                        <td className="px-3 py-1.5">
                          {r.ok ? (
                            <Pill tone="ok">{tr("Valid")}</Pill>
                          ) : (
                            <>
                              <Pill tone="bad">{trc("Rejected", "row")}</Pill>
                              {/* The reason sits on the row: fixing 40 rows
                                  means reading 40 reasons. */}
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
            tone={committed.summary.rejected ? "warn" : "ok"}
            title={tr("Import Complete")}
          >
            {committed.summary.rejected
              ? tv("{{created}} loaded, {{rejected}} rejected. Fix them in the sheet and upload it again.", {
                  created: num(committed.summary.created),
                  rejected: num(committed.summary.rejected),
                })
              : tv("{{created}} loaded.", { created: num(committed.summary.created) })}
          </Callout>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t pt-4">
        <Button type="button" variant="ghost" onClick={close}>
          {tr("Close")}
        </Button>
        <Button
          type="button"
          loading={busy === "commit"}
          disabled={!result || validCount === 0 || busy !== null}
          onClick={commit}
        >
          {validCount === 1
            ? tr("Load 1 Valid Row")
            : tv("Load {{n}} Valid Rows", { n: num(validCount) })}
        </Button>
      </div>
    </Modal>
  );
}

/**
 * Import Clients / Import Suppliers (D7, 14/12/2026): load a register from the
 * Excel template, after a preview that shows every new record and every field
 * a record on file will gain.
 *
 * The employees' import screen, for the two party registers, kept apart in
 * the same three steps:
 *
 *   1. DOWNLOAD the template (Rules sheet, the data sheet, then the company's
 *      own corporate entities, categories, countries and document types).
 *   2. UPLOAD a filled one. The server compares each row with the register
 *      using the forms' own duplicate check and answers with a plan. NOTHING
 *      is written.
 *   3. LOAD. The file goes up again with the reviewer's choices (which record
 *      a likeness is, "new", or rows to skip) and the server re-plans before
 *      it writes, so it can only ever do what this page showed.
 *
 * A row that matches a record on file only FILLS what that record leaves
 * empty (the owner's rule). What the record already says and the file
 * disagrees with is listed as kept, so the reviewer can correct the record by
 * hand if the file is the right one.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/data-list";
import { HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Pill, type Tone } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { Segmented } from "@/components/ui/segmented";
import { Pagination } from "@/components/ui/pagination";
import { Checkbox } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/modal";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { FilePicker } from "@/components/ui/image-upload";
import { UploadProgress } from "@/components/ui/upload-progress";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useUpload } from "@/lib/use-upload";
import { fileToDataUrl } from "@/lib/image-compress";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";
import { num, enumLabel } from "@/lib/format";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/party-import-api";
import { serverWords } from "@/lib/server-words";

const PAGE_SIZE = 50;
const XLSX = ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

type Filter = "all" | "create" | "fill" | "review" | "problems" | "unchanged";

const OUTCOME: Record<api.PartyImportAction, { label: string; tone: Tone }> = {
  create: { label: "New", tone: "ok" },
  fill: { label: "Fill Empty Fields", tone: "blue" },
  unchanged: { label: "Already on File", tone: "mute" },
  review: { label: "Pick Which", tone: "warn" },
  skip: { label: "Skipped", tone: "mute" },
  blocked: { label: "Not Loaded", tone: "bad" },
};

/** The register's own words, so one screen serves both. */
const WORDS = {
  client: {
    module: "MOD-03",
    title: "Import Clients",
    list: "/master/clients",
    one: "client",
    many: "clients",
    load: "Load Clients",
    goTo: "Go to Clients",
    lacksRight: "Importing needs the right to create and edit clients",
  },
  supplier: {
    module: "MOD-04",
    title: "Import Suppliers",
    list: "/master/suppliers",
    one: "supplier",
    many: "suppliers",
    load: "Load Suppliers",
    goTo: "Go to Suppliers",
    lacksRight: "Importing needs the right to create and edit suppliers",
  },
} as const;

const show = (v: api.PartyImportChange["after"]) =>
  v === null || v === undefined || v === "" ? tr("empty") : String(v);

export function ImportPartiesPage({ kind }: { kind: api.PartyKind }) {
  const w = WORDS[kind];
  const navigate = useNavigate();
  const toast = useToast();
  const can = useCan(w.module);
  const canOpen = useCanOpenRoute();
  const [confirm, confirmEl] = useConfirm();

  const [file, setFile] = React.useState<{ url: string; name: string } | null>(null);
  const [preview, setPreview] = React.useState<api.PartyImportPreview | null>(null);
  const [result, setResult] = React.useState<api.PartyImportResult | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<null | "template" | "load">(null);
  const [filter, setFilter] = React.useState<Filter>("all");
  const [page, setPage] = React.useState(0);
  // Sheet row → a record id, "new" or "skip". Only what the reviewer chose.
  const [decisions, setDecisions] = React.useState<api.PartyImportDecisions>({});

  const upload = useUpload<api.PartyImportPreview>({
    // An .xlsx is not a raster: the document profile passes it through
    // untouched. The engine is here for the percentage.
    profile: "document",
    maxBytes: 1.5 * 1024 * 1024,
    send: async (picked, ctx) => {
      const url = await fileToDataUrl(picked);
      setFile({ url, name: picked.name });
      return api.previewPartyImport(kind, url, picked.name, ctx.onProgress);
    },
    onAllComplete: ([planned]) => {
      if (!planned) return;
      setPreview(planned);
      setDecisions({});
      setFilter(planned.summary.review ? "review" : "all");
      setPage(0);
    },
  });
  const item = upload.items[0] ?? null;
  const uploading = item?.state === "uploading" || item?.state === "compressing";

  React.useEffect(() => {
    if (item?.state !== "error") return;
    setError(item.error);
    setPreview(null);
  }, [item?.state, item?.error]);

  function onPick(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    setResult(null);
    setPreview(null);
    void upload.pick(files);
  }

  async function downloadTemplate() {
    setBusy("template");
    setError(null);
    try {
      await api.downloadPartyImportTemplate(kind);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const rows = React.useMemo(() => preview?.rows ?? [], [preview]);

  /** The outcome a row will have once the reviewer's choices are applied. */
  const outcome = React.useCallback(
    (r: api.PartyImportRow): api.PartyImportAction => {
      const d = decisions[String(r.row)];
      if (d === "skip") return "skip";
      if (r.action !== "review") return r.action;
      if (d === "new") return "create";
      if (d) return "fill";
      return "review";
    },
    [decisions],
  );

  const counts = React.useMemo(() => {
    const c = { create: 0, fill: 0, unchanged: 0, review: 0, skip: 0, blocked: 0, fields: 0 };
    for (const r of rows) {
      const o = outcome(r);
      c[o] += 1;
      if (o === "fill" && r.action === "fill") c.fields += r.changes.length;
    }
    return c;
  }, [rows, outcome]);

  const filtered = React.useMemo(() => {
    if (filter === "all") return rows;
    if (filter === "problems") return rows.filter((r) => r.errors.length || r.warnings.length);
    return rows.filter((r) => outcome(r) === filter);
  }, [rows, filter, outcome]);
  const pageRows = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  React.useEffect(() => setPage(0), [filter]);

  const decide = (row: number, value: string | null) =>
    setDecisions((prev) => {
      const next = { ...prev };
      if (value) next[String(row)] = value;
      else delete next[String(row)];
      return next;
    });

  const toLoad = counts.create + counts.fill;

  async function load() {
    if (!file || !preview || toLoad === 0) return;
    const ok = await confirm({
      title: `${tr("Create")} ${num(counts.create)} ${tr(w.many)} ${tr("and fill")} ${num(counts.fill)}?`,
      body: (
        <div className="space-y-2">
          <p>
            {tr("New records start as Draft. A record already on file only gains the fields it leaves empty; nothing recorded is changed.")}
          </p>
          {counts.review + counts.blocked > 0 && (
            <p>
              {num(counts.review + counts.blocked)}{" "}
              {tr("rows are not loaded. Fix them in the file and upload it again: rows already loaded will then show as already on file.")}
            </p>
          )}
        </div>
      ),
      confirmLabel: tr(w.load),
      cancelLabel: tr("Keep Reviewing"),
    });
    if (!ok) return;
    setBusy("load");
    setError(null);
    try {
      const out = await api.commitPartyImport(kind, file.url, file.name, decisions);
      setResult(out);
      setPreview(null);
      toast.success(`${num(out.summary.created)} ${tr("created")}, ${num(out.summary.filled)} ${tr("filled")}`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  function startOver() {
    setFile(null);
    setPreview(null);
    setResult(null);
    setError(null);
    setDecisions({});
  }

  const allowed = can("create") && can("edit");
  const crumb = <HubCrumb area="Master Data" to={w.list} />;

  if (!allowed) {
    return (
      <PageContainer width="standard">
        <PageHeader eyebrow={crumb} title={tr(w.title)} />
        <EmptyState title={tr(w.lacksRight)} hint={tr("Ask an administrator to add both to your role.")} />
      </PageContainer>
    );
  }

  return (
    <PageContainer width="wide">
      <PageHeader
        eyebrow={crumb}
        title={tr(w.title)}
        description={tr(
          "Load a list from the Excel template. Each row is compared with the records on file using the same duplicate check as the form: a match only gains the fields it leaves empty, anything else starts as a new Draft. Nothing is saved until you press Load.",
        )}
        action={
          can("create") && (
            <Button variant="outline" loading={busy === "template"} onClick={downloadTemplate}>
              {tr("Download Template")}
            </Button>
          )
        }
      />

      {confirmEl}

      <div className="space-y-4">
        {!result && (
          <Panel title={tr("Upload the Filled Template")}>
            <div className="space-y-3">
              <FilePicker
                accept={XLSX}
                label={tr("Drop the filled .xlsx here, or choose it")}
                disabled={uploading || busy === "load"}
                onPick={onPick}
              />
              {item && item.state !== "idle" && (
                <UploadProgress className="max-w-sm" state={item.state} percent={item.percent} error={item.error} />
              )}
            </div>
          </Panel>
        )}

        {error && <ErrorState message={error} />}

        {preview && (
          <>
            {preview.unknown_headers.length > 0 && (
              <Callout tone="warn" title={tr("Some columns were not recognised")}>
                {tr("These headers are not in the template, so their cells were ignored:")}{" "}
                {preview.unknown_headers.join(", ")}
              </Callout>
            )}
            {counts.review > 0 && (
              <Callout tone="warn" title={`${num(counts.review)} ${tr("rows look like a record on file")}`}>
                {tr("The likeness is not certain enough to decide alone. Pick the record in the row, choose to create a new one, or leave the row out.")}
              </Callout>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2" aria-live="polite">
                <Pill tone="ok">{num(counts.create)} {tr("new")}</Pill>
                <Pill tone="blue">
                  {num(counts.fill)} {tr("filled")} ({num(counts.fields)} {tr("fields")})
                </Pill>
                <Pill tone="mute">{num(counts.unchanged)} {tr("already on file")}</Pill>
                {counts.review > 0 && <Pill tone="warn">{num(counts.review)} {tr("to pick")}</Pill>}
                {counts.blocked > 0 && <Pill tone="bad">{num(counts.blocked)} {tr("not loaded")}</Pill>}
                {counts.skip > 0 && <Pill tone="mute">{num(counts.skip)} {tr("skipped")}</Pill>}
              </div>
              <Segmented<Filter>
                label={tr("Show rows")}
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all", label: tr("All") },
                  { value: "create", label: tr("New") },
                  { value: "fill", label: tr("Filled") },
                  { value: "review", label: tr("To Pick") },
                  { value: "problems", label: tr("Problems") },
                  { value: "unchanged", label: tr("On File") },
                ]}
              />
            </div>

            {filtered.length === 0 ? (
              <EmptyState title={tr("No rows here")} hint={tr("Choose another filter above.")} />
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <caption className="sr-only">
                    {tr("Every row of the file, what loading it will do, and the fields it fills")}
                  </caption>
                  <THead>
                    <TR>
                      <TH scope="col">{tr("Row")}</TH>
                      <TH scope="col">{tr("Name")}</TH>
                      <TH scope="col">{tr("Outcome")}</TH>
                      <TH scope="col">{tr("What Happens")}</TH>
                      <TH scope="col">{tr("Load")}</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {pageRows.map((r) => (
                      <PreviewRow
                        key={r.row}
                        r={r}
                        one={w.one}
                        outcome={outcome(r)}
                        decision={decisions[String(r.row)] ?? null}
                        onDecide={(v) => decide(r.row, v)}
                      />
                    ))}
                  </TBody>
                </Table>
              </div>
            )}
            <Pagination page={page} pageSize={PAGE_SIZE} total={filtered.length} onPageChange={setPage} />

            <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
              <Button variant="outline" onClick={startOver} disabled={busy === "load"}>
                {tr("Choose Another File")}
              </Button>
              <Button onClick={load} loading={busy === "load"} disabled={toLoad === 0}>
                {tr("Load")} {num(toLoad)} {tr("Rows")}
              </Button>
            </div>
          </>
        )}

        {result && (
          <ResultPanel
            result={result}
            module={w.module}
            onAgain={startOver}
            goTo={w.goTo}
            onDone={canOpen(w.list) ? () => navigate(w.list) : null}
          />
        )}
      </div>
    </PageContainer>
  );
}

function PreviewRow({
  r,
  one,
  outcome,
  decision,
  onDecide,
}: {
  r: api.PartyImportRow;
  one: string;
  outcome: api.PartyImportAction;
  decision: string | null;
  onDecide: (value: string | null) => void;
}) {
  const o = OUTCOME[outcome];
  const loadable = r.action === "create" || r.action === "fill" || r.action === "review";
  return (
    <TR>
      <TD className="align-top tabular-nums">{r.row}</TD>
      <TD className="align-top">
        <div className="font-medium text-foreground">{r.name || tr("No name")}</div>
        {r.ref && <div className="micro">{r.ref}</div>}
      </TD>
      <TD className="align-top">
        <Pill tone={o.tone}>{tr(o.label)}</Pill>
      </TD>
      <TD className="align-top">
        <div className="space-y-1 text-sm">
          {r.action === "review" && (
            <Select
              aria-label={`${tr("Which record is row")} ${r.row}`}
              value={decision && decision !== "skip" ? decision : ""}
              onChange={(e) => onDecide(e.target.value || null)}
              className="max-w-md"
            >
              <option value="">{tr("Pick which record this is")}</option>
              {r.candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {[c.name, c.ref, c.status ? enumLabel(c.status) : null, c.reasons.join(", ")].filter(Boolean).join(" · ")}
                </option>
              ))}
              <option value="new">{`${tr("A different one: create a new")} ${tr(one)}`}</option>
            </Select>
          )}
          {r.errors.map((m) => (
            <p key={m} className="text-bad">{m}</p>
          ))}
          {r.warnings.map((m) => (
            <p key={m} className="text-warn">{m}</p>
          ))}
          {outcome === "fill" && r.action === "fill" && (
            <ul className="space-y-0.5">
              {r.changes.map((c) => (
                <li key={c.key}>
                  <span className="text-muted-foreground">{c.column}:</span>{" "}
                  <span className="font-medium text-foreground">{show(c.after)}</span>
                </li>
              ))}
            </ul>
          )}
          {outcome === "create" && r.action === "create" && (
            <p className="text-muted-foreground">
              {num(r.changes.length)} {tr("fields filled")}
            </p>
          )}
          {r.kept.length > 0 && (
            <details>
              <summary className="cursor-pointer text-muted-foreground">
                {num(r.kept.length)} {tr("kept as recorded")}
              </summary>
              <ul className="mt-1 space-y-0.5">
                {r.kept.map((k) => (
                  <li key={k.column}>
                    <span className="text-muted-foreground">{k.column}:</span>{" "}
                    <span className="font-medium text-foreground">{show(k.recorded)}</span>{" "}
                    <span className="text-muted-foreground">
                      ({tr("the file says")} {show(k.file)})
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </TD>
      <TD className="align-top">
        {loadable ? (
          <Checkbox
            label={<span className="sr-only">{`${tr("Load row")} ${r.row}`}</span>}
            checked={decision !== "skip"}
            onCheckedChange={(on) => onDecide(on ? null : "skip")}
          />
        ) : null}
      </TD>
    </TR>
  );
}

function ResultPanel({
  result,
  module,
  onAgain,
  goTo,
  onDone,
}: {
  result: api.PartyImportResult;
  module: string;
  onAgain: () => void;
  goTo: string;
  onDone: (() => void) | null;
}) {
  const can = useCan(module);
  const look = result.results.filter(
    (x) => x.status === "failed" || (x.message && (x.status === "created" || x.status === "filled")),
  );
  const s = result.summary;
  return (
    <Panel title={tr("Import Finished")}>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Pill tone="ok">{num(s.created)} {tr("created")}</Pill>
          <Pill tone="blue">{num(s.filled)} {tr("filled")}</Pill>
          <Pill tone="mute">{num(s.unchanged)} {tr("already on file")}</Pill>
          {s.pending > 0 && <Pill tone="warn">{num(s.pending)} {tr("waiting for approval")}</Pill>}
          {s.not_loaded + s.skipped > 0 && <Pill tone="warn">{num(s.not_loaded + s.skipped)} {tr("not loaded")}</Pill>}
          {s.failed > 0 && <Pill tone="bad">{num(s.failed)} {tr("failed")}</Pill>}
        </div>
        {look.length > 0 && (
          <Callout tone={s.failed ? "bad" : "warn"} title={tr("Rows to look at")}>
            <ul className="space-y-1">
              {look.map((x) => (
                <li key={x.row}>
                  {tr("Row")} {x.row}
                  {x.name ? `, ${x.name}` : ""}: {serverWords(x.message)}
                </li>
              ))}
            </ul>
          </Callout>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {can("create") && can("edit") && (
            <Button variant="outline" onClick={onAgain}>
              {tr("Import Another File")}
            </Button>
          )}
          {onDone && <Button onClick={onDone}>{tr(goTo)}</Button>}
        </div>
      </div>
    </Panel>
  );
}

export function ImportClientsPage() {
  return <ImportPartiesPage kind="client" />;
}

export function ImportSuppliersPage() {
  return <ImportPartiesPage kind="supplier" />;
}

export default ImportPartiesPage;

/**
 * Import Employees: load a whole staff list from the Excel template, after a
 * preview that shows every new hire and every changed field.
 *
 * Three steps, kept apart on purpose:
 *
 *   1. DOWNLOAD the template (Rules sheet first, Employees sheet second).
 *   2. UPLOAD a filled one. The server reads it, matches each row to somebody
 *      on file (Matricule first, then the name with case, accents and word
 *      order ignored) and answers with a plan. NOTHING is written.
 *   3. LOAD. The file goes up again with the reviewer's choices (which person
 *      an ambiguous name is, rows to skip) and the server re-plans before it
 *      writes, so it can only ever do what this page showed.
 *
 * An update touches only the cells that are filled AND differ from the record,
 * so the preview is a list of changed fields, not a list of rows. That is the
 * whole point of the screen: HR sends a sheet with a CNPS column filled in and
 * the preview says "CNPS number: 111 → 222" for the people whose number moved,
 * and "Unchanged" for everybody else.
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
import { InfoHint } from "@/components/ui/info-hint";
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
import { num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/hr-api";
import { serverWords } from "@/lib/server-words";

const PAGE_SIZE = 50;
const XLSX =
  ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

type Filter = "all" | "create" | "update" | "review" | "problems" | "unchanged";

const OUTCOME: Record<api.EmployeeImportAction, { label: string; tone: Tone }> = {
  create: { label: "New", tone: "ok" },
  update: { label: "Update", tone: "blue" },
  unchanged: { label: "Unchanged", tone: "mute" },
  review: { label: "Pick Who", tone: "warn" },
  skip: { label: "Skipped", tone: "mute" },
  blocked: { label: "Not Loaded", tone: "bad" },
};

const show = (v: api.EmployeeImportChange["before"]) =>
  v === null || v === undefined || v === "" ? tr("empty") : String(v);

export function ImportEmployeesPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const can = useCan("MOD-02");
  const canOpen = useCanOpenRoute();
  const [confirm, confirmEl] = useConfirm();

  const [file, setFile] = React.useState<{ url: string; name: string } | null>(null);
  const [preview, setPreview] = React.useState<api.EmployeeImportPreview | null>(null);
  const [result, setResult] = React.useState<api.EmployeeImportResult | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<null | "template" | "load">(null);
  const [filter, setFilter] = React.useState<Filter>("all");
  const [page, setPage] = React.useState(0);
  // Sheet row → an employee id, "new" or "skip". Only what the reviewer chose.
  const [decisions, setDecisions] = React.useState<api.EmployeeImportDecisions>({});

  const upload = useUpload<api.EmployeeImportPreview>({
    // An .xlsx is not a raster: the document profile passes it through
    // untouched. The engine is here for the percentage, which matters for a
    // roster of a few hundred rows on a slow line.
    profile: "document",
    maxBytes: 1.5 * 1024 * 1024,
    send: async (picked, ctx) => {
      const url = await fileToDataUrl(picked);
      setFile({ url, name: picked.name });
      return api.previewEmployeeImport(url, picked.name, ctx.onProgress);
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
      await api.downloadEmployeeImportTemplate();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const rows = React.useMemo(() => preview?.rows ?? [], [preview]);

  /** The outcome a row will have once the reviewer's choices are applied. */
  const outcome = React.useCallback(
    (r: api.EmployeeImportRow): api.EmployeeImportAction => {
      const d = decisions[String(r.row)];
      if (d === "skip") return "skip";
      if (r.action !== "review") return r.action;
      if (d === "new") return "create";
      if (d) return "update";
      return "review";
    },
    [decisions],
  );

  const counts = React.useMemo(() => {
    const c = { create: 0, update: 0, unchanged: 0, review: 0, skip: 0, blocked: 0, fields: 0 };
    for (const r of rows) {
      const o = outcome(r);
      c[o] += 1;
      if (o === "update") c.fields += r.changes.length;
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

  const toLoad = counts.create + counts.update;

  async function load() {
    if (!file || !preview || toLoad === 0) return;
    const ok = await confirm({
      title: tv("Load {{created}} new and {{updated}} updated?", {
        created: num(counts.create),
        updated: num(counts.update),
      }),
      body: (
        <div className="space-y-2">
          <p>
            {counts.fields === 1
              ? tr("1 field changes on existing records. Every other field is left as it is.")
              : tv("{{n}} fields change on existing records. Every other field is left as it is.", { n: num(counts.fields) })}
          </p>
          {counts.review + counts.blocked > 0 && (
            <p>
              {counts.review + counts.blocked === 1
                ? tr("1 row is not loaded. Fix it in the file and upload it again: rows already loaded will then show as unchanged.")
                : tv("{{n}} rows are not loaded. Fix them in the file and upload it again: rows already loaded will then show as unchanged.", {
                    n: num(counts.review + counts.blocked),
                  })}
            </p>
          )}
        </div>
      ),
      confirmLabel: tr("Load Employees"),
      cancelLabel: tr("Keep Reviewing"),
    });
    if (!ok) return;
    setBusy("load");
    setError(null);
    try {
      const out = await api.commitEmployeeImport(file.url, file.name, decisions);
      setResult(out);
      setPreview(null);
      toast.success(
        `${num(out.summary.created)} ${tr("created")}, ${num(out.summary.updated)} ${tr("updated")}`,
      );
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

  if (!(can("create") && can("edit"))) {
    return (
      <PageContainer width="standard">
        <PageHeader eyebrow={<HubCrumb area="People & HR" to="/hr" />} title={tr("Import Employees")} />
        <EmptyState
          title={tr("Importing needs the right to create and edit employees")}
          hint={tr("Ask an administrator to add both to your role.")}
        />
      </PageContainer>
    );
  }

  return (
    <PageContainer width="wide">
      <PageHeader
        eyebrow={<HubCrumb area="People & HR" to="/hr" />}
        title={tr("Import Employees")}
        description={tr(
          "Load the whole staff list from the Excel template. Somebody already on file is matched by Matricule, then by name, and only the fields that differ are changed. Nothing is saved until you press Load.",
        )}
        action={
          <Button variant="outline" loading={busy === "template"} onClick={downloadTemplate}>
            {tr("Download Template")}
          </Button>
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
                <UploadProgress
                  className="max-w-sm"
                  state={item.state}
                  percent={item.percent}
                  error={item.error}
                />
              )}
            </div>
          </Panel>
        )}

        {error && <ErrorState message={error} />}

        {preview && (
          <>
            {preview.unknown_headers.length > 0 && (
              <Callout tone="warn" title={tr("Some columns were not recognised")}>
                <span className="mt-0.5 block">
                  {tr("These headers are not in the template, so their cells were ignored:")}{" "}
                  {preview.unknown_headers.join(", ")}
                </span>
              </Callout>
            )}
            {counts.review > 0 && (
              <Callout tone="warn" title={`${num(counts.review)} ${tr("rows need you to pick who they are")}`}>
                <span className="mt-0.5 flex items-center gap-1.5">
                  {tr("Choose in the row, or leave them out.")}
                  <InfoHint label={tr("About rows to pick")}>
                    {tr("Their name fits more than one person, or their Matricule fits nobody while their name fits someone.")}
                  </InfoHint>
                </span>
              </Callout>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2" aria-live="polite">
                <Pill tone="ok">{num(counts.create)} {tr("new")}</Pill>
                <Pill tone="blue">
                  {num(counts.update)} {tr("updated")} ({num(counts.fields)} {tr("fields")})
                </Pill>
                <Pill tone="mute">{num(counts.unchanged)} {tr("unchanged")}</Pill>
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
                  { value: "update", label: tr("Updates") },
                  { value: "review", label: tr("To Pick") },
                  { value: "problems", label: tr("Problems") },
                  { value: "unchanged", label: tr("Unchanged") },
                ]}
              />
            </div>

            {filtered.length === 0 ? (
              <EmptyState title={tr("No rows here")} hint={tr("Choose another filter above.")} />
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <caption className="sr-only">
                    {tr("Every row of the file, what loading it will do, and the fields it changes")}
                  </caption>
                  <THead>
                    <TR>
                      <TH scope="col">{tr("Row")}</TH>
                      <TH scope="col">{tr("Employee")}</TH>
                      <TH scope="col">{tr("Outcome")}</TH>
                      <TH scope="col">{tr("What Changes")}</TH>
                      <TH scope="col">{tr("Load")}</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {pageRows.map((r) => (
                      <PreviewRow
                        key={r.row}
                        r={r}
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
                {toLoad === 1 ? tr("Load 1 Employee") : tv("Load {{n}} Employees", { n: num(toLoad) })}
              </Button>
            </div>
          </>
        )}

        {result && <ResultPanel result={result} onAgain={startOver} onDone={canOpen("/hr/employees") ? () => navigate("/hr/employees") : null} />}
      </div>
    </PageContainer>
  );
}

function PreviewRow({
  r,
  outcome,
  decision,
  onDecide,
}: {
  r: api.EmployeeImportRow;
  outcome: api.EmployeeImportAction;
  decision: string | null;
  onDecide: (value: string | null) => void;
}) {
  const o = OUTCOME[outcome];
  const loadable = r.action === "create" || r.action === "update" || r.action === "review";
  return (
    <TR>
      <TD className="align-top tabular-nums">{r.row}</TD>
      <TD className="align-top">
        <div className="font-medium text-foreground">{r.full_name || tr("No name")}</div>
        {r.staff_no && <div className="micro">{r.staff_no}</div>}
      </TD>
      <TD className="align-top">
        <Pill tone={o.tone}>{tr(o.label)}</Pill>
      </TD>
      <TD className="align-top">
        <div className="space-y-1 text-sm">
          {r.action === "review" && (
            <Select
              aria-label={`${tr("Who is row")} ${r.row}`}
              value={decision && decision !== "skip" ? decision : ""}
              onChange={(e) => onDecide(e.target.value || null)}
              className="max-w-md"
            >
              <option value="">{tr("Pick who this is")}</option>
              {r.candidates.map((c) => (
                <option key={c.employee_id} value={c.employee_id}>
                  {[c.full_name, c.staff_no, c.job_title, c.date_of_birth].filter(Boolean).join(" · ")}
                </option>
              ))}
              <option value="new">{tr("A different person: create them")}</option>
            </Select>
          )}
          {r.errors.map((m) => (
            <p key={m} className="text-bad">{m}</p>
          ))}
          {r.warnings.map((m) => (
            <p key={m} className="text-warn">{m}</p>
          ))}
          {outcome === "update" && r.action === "update" && (
            <ul className="space-y-0.5">
              {r.changes.map((c) => (
                <li key={c.key}>
                  <span className="text-muted-foreground">{c.column}:</span>{" "}
                  {c.masked ? (
                    <span className="text-muted-foreground">{tr("changes (hidden for your role)")}</span>
                  ) : (
                    <>
                      <span className="line-through decoration-muted-foreground">{show(c.before)}</span>{" "}
                      <span aria-hidden="true">→</span>
                      <span className="sr-only">{tr("becomes")}</span>{" "}
                      <span className="font-medium text-foreground">{show(c.after)}</span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          {outcome === "create" && r.action === "create" && (
            <p className="text-muted-foreground">
              {num(r.changes.length)} {tr("fields filled")}
            </p>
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
  onAgain,
  onDone,
}: {
  result: api.EmployeeImportResult;
  onAgain: () => void;
  onDone: (() => void) | null;
}) {
  const s = result.summary;
  // Every row with something to say, by name and reason (PEO-21, PEO-45): the
  // ones that failed, the ones held back or left out, and the ones that were
  // saved with something missing. "3 not loaded" told nobody who.
  const saved = new Set(["created", "updated"]);
  const toRead = result.results.filter((x) => x.status !== "unchanged" && (x.message || !saved.has(x.status)));
  return (
    <Panel title={tr("Import Finished")}>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Pill tone="ok">{num(s.created)} {tr("created")}</Pill>
          <Pill tone="blue">{num(s.updated)} {tr("updated")}</Pill>
          <Pill tone="mute">{num(s.unchanged)} {tr("unchanged")}</Pill>
          {s.not_loaded + s.skipped > 0 && <Pill tone="warn">{num(s.not_loaded + s.skipped)} {tr("not loaded")}</Pill>}
          {s.failed > 0 && <Pill tone="bad">{num(s.failed)} {tr("failed")}</Pill>}
        </div>
        {toRead.length > 0 && (
          <Callout tone={s.failed ? "bad" : "warn"} title={tr("Rows to look at")}>
            <ul className="space-y-1">
              {toRead.map((x) => (
                <li key={x.row}>
                  <span className="font-medium">
                    {tr("Row")} {x.row}
                    {x.full_name ? `, ${x.full_name}` : ""}:
                  </span>{" "}
                  {serverWords(x.message) || tr("Not loaded")}
                </li>
              ))}
            </ul>
          </Callout>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onAgain}>
            {tr("Import Another File")}
          </Button>
          {onDone && <Button onClick={onDone}>{tr("Go to Employees")}</Button>}
        </div>
      </div>
    </Panel>
  );
}

export default ImportEmployeesPage;

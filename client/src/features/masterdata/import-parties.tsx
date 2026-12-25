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
import { num, enumLabel, labelOf } from "@/lib/format";
import { clientCategoryName, countryName, documentTypeName, supplierCategoryName } from "@/lib/names";
import { tr, trc, trx, tv, tn } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import * as api from "@/lib/party-import-api";
import { PAYMENT_METHOD_LABEL } from "./party-labels";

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
    load: "Load Clients",
    goTo: "Go to Clients",
    lacksRight: "Importing needs the right to create and edit clients",
    another: "A different one: create a new client",
    ask: (created: number, filled: number) =>
      tn(created, "Create {{n}} client and fill {{filled}}?", "Create {{n}} clients and fill {{filled}}?", { filled: num(filled) }),
  },
  supplier: {
    module: "MOD-04",
    title: "Import Suppliers",
    list: "/master/suppliers",
    load: "Load Suppliers",
    goTo: "Go to Suppliers",
    lacksRight: "Importing needs the right to create and edit suppliers",
    another: "A different one: create a new supplier",
    ask: (created: number, filled: number) =>
      tn(created, "Create {{n}} supplier and fill {{filled}}?", "Create {{n}} suppliers and fill {{filled}}?", { filled: num(filled) }),
  },
} as const;

const yesNo = (v: string) => (v === "Yes" || v === "No" ? tr(v) : v);

/** The columns whose values are words of ours or codes; every other one holds what the company typed. */
const VALUE: Record<string, (v: string, kind: api.PartyKind) => string> = {
  no_niu: yesNo,
  is_withholding_agent: yesNo,
  is_non_resident: yesNo,
  country: (v) => (/^[A-Z]{2}$/.test(v) ? countryName(v) : v),
  category: (v, kind) => (kind === "client" ? clientCategoryName(v) : supplierCategoryName(v)),
  payment_methods: (v) => v.split(", ").map((m) => (PAYMENT_METHOD_LABEL[m] ? labelOf(PAYMENT_METHOD_LABEL, m) : m)).join(", "),
  // MTN and ORANGE are names; the French template writes AUTRE for the third.
  momo_network: (v) => (v === "OTHER" ? trc(v, "cell") : v),
  doc1_type: documentTypeName,
  doc2_type: documentTypeName,
};

const show = (kind: api.PartyKind, key: string, v: api.PartyImportChange["after"]) =>
  v === null || v === undefined || v === "" ? tr("empty") : (VALUE[key]?.(String(v), kind) ?? String(v));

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
      title: w.ask(counts.create, counts.fill),
      body: (
        <div className="space-y-2">
          <p>
            {tr("New records start as Draft. A record already on file only gains the fields it leaves empty; nothing recorded is changed.")}
          </p>
          {counts.review + counts.blocked > 0 && (
            <p>
              {tn(
                counts.review + counts.blocked,
                "{{n}} row is not loaded. Fix it in the file and upload it again: rows already loaded will then show as already on file.",
                "{{n}} rows are not loaded. Fix them in the file and upload it again: rows already loaded will then show as already on file.",
              )}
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
      toast.success(tv("{{created}} created, {{filled}} filled", { created: num(out.summary.created), filled: num(out.summary.filled) }));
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
              <Callout tone="warn" title={tn(counts.review, "{{n}} row looks like a record on file", "{{n}} rows look like a record on file")}>
                {tr("The likeness is not certain enough to decide alone. Pick the record in the row, choose to create a new one, or leave the row out.")}
              </Callout>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2" aria-live="polite">
                <Pill tone="ok">{trc("{{n}} new", "import", { n: num(counts.create) })}</Pill>
                <Pill tone="blue">
                  {tn(counts.fields, "{{filled}} filled ({{n}} field)", "{{filled}} filled ({{n}} fields)", { filled: num(counts.fill) })}
                </Pill>
                <Pill tone="mute">{tv("{{n}} already on file", { n: num(counts.unchanged) })}</Pill>
                {counts.review > 0 && <Pill tone="warn">{tv("{{n}} to pick", { n: num(counts.review) })}</Pill>}
                {counts.blocked > 0 && <Pill tone="bad">{trc("{{n}} not loaded", "import", { n: num(counts.blocked) })}</Pill>}
                {counts.skip > 0 && <Pill tone="mute">{trc("{{n}} skipped", "import", { n: num(counts.skip) })}</Pill>}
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
                  { value: "unchanged", label: trc("On File", "import") },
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
                        kind={kind}
                        r={r}
                        another={tr(w.another)}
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
                {tn(toLoad, "Load {{n}} Row", "Load {{n}} Rows")}
              </Button>
            </div>
          </>
        )}

        {result && (
          <ResultPanel
            result={result}
            module={w.module}
            onAgain={startOver}
            goTo={tr(w.goTo)}
            onDone={canOpen(w.list) ? () => navigate(w.list) : null}
          />
        )}
      </div>
    </PageContainer>
  );
}

function PreviewRow({
  kind,
  r,
  another,
  outcome,
  decision,
  onDecide,
}: {
  kind: api.PartyKind;
  r: api.PartyImportRow;
  /** "A different one: create a new client". */
  another: string;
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
              aria-label={tv("Which record is row {{n}}", { n: r.row })}
              value={decision && decision !== "skip" ? decision : ""}
              onChange={(e) => onDecide(e.target.value || null)}
              className="max-w-md"
            >
              <option value="">{tr("Pick which record this is")}</option>
              {r.candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {[c.name, c.ref, c.status ? enumLabel(c.status) : null, c.reasons.map(serverWords).join(", ")].filter(Boolean).join(" · ")}
                </option>
              ))}
              <option value="new">{another}</option>
            </Select>
          )}
          {r.errors.map((m) => (
            <p key={m} className="text-bad">{serverWords(m)}</p>
          ))}
          {r.warnings.map((m) => (
            <p key={m} className="text-warn">{serverWords(m)}</p>
          ))}
          {outcome === "fill" && r.action === "fill" && (
            <ul className="space-y-0.5">
              {r.changes.map((c) => (
                <li key={c.key}>
                  {trx("{{label}}: {{value}}", {
                    label: <span className="text-muted-foreground">{tr(c.column)}</span>,
                    value: <span className="font-medium text-foreground">{show(kind, c.key, c.after)}</span>,
                  })}
                </li>
              ))}
            </ul>
          )}
          {outcome === "create" && r.action === "create" && (
            <p className="text-muted-foreground">
              {tn(r.changes.length, "{{n}} field filled", "{{n}} fields filled")}
            </p>
          )}
          {r.kept.length > 0 && (
            <details>
              <summary className="cursor-pointer text-muted-foreground">
                {tv("{{n}} kept as recorded", { n: num(r.kept.length) })}
              </summary>
              <ul className="mt-1 space-y-0.5">
                {r.kept.map((k) => (
                  <li key={k.key}>
                    {trx("{{label}}: {{value}}", {
                      label: <span className="text-muted-foreground">{tr(k.column)}</span>,
                      value: <span className="font-medium text-foreground">{show(kind, k.key, k.recorded)}</span>,
                    })}{" "}
                    <span className="text-muted-foreground">
                      {tv("(the file says {{value}})", { value: show(kind, k.key, k.file) })}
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
            label={<span className="sr-only">{tv("Load row {{n}}", { n: r.row })}</span>}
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
          <Pill tone="ok">{trc("{{n}} created", "import", { n: num(s.created) })}</Pill>
          <Pill tone="blue">{trc("{{n}} filled", "import", { n: num(s.filled) })}</Pill>
          <Pill tone="mute">{tv("{{n}} already on file", { n: num(s.unchanged) })}</Pill>
          {s.pending > 0 && <Pill tone="warn">{tv("{{n}} waiting for approval", { n: num(s.pending) })}</Pill>}
          {s.not_loaded + s.skipped > 0 && <Pill tone="warn">{trc("{{n}} not loaded", "import", { n: num(s.not_loaded + s.skipped) })}</Pill>}
          {s.failed > 0 && <Pill tone="bad">{trc("{{n}} failed", "import", { n: num(s.failed) })}</Pill>}
        </div>
        {look.length > 0 && (
          <Callout tone={s.failed ? "bad" : "warn"} title={tr("Rows to look at")}>
            <ul className="space-y-1">
              {look.map((x) => (
                <li key={x.row}>
                  {x.name
                    ? tv("Row {{n}}, {{name}}: {{message}}", { n: x.row, name: x.name, message: serverWords(x.message ?? "") })
                    : tv("Row {{n}}: {{message}}", { n: x.row, message: serverWords(x.message ?? "") })}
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
          {onDone && <Button onClick={onDone}>{goTo}</Button>}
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

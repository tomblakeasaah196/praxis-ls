/**
 * Library · Documents: the document library (doc/DOCUMENT_LIBRARY.md).
 *
 * The server lists only what this reader may open (the document's own module
 * grant, their own payslip or contract, what they uploaded, MOD-64 approve for
 * the rest of the business documents) and names each row from its record:
 * "Final Invoice FAC-2026-0142 · Dangote Cement". Mail attachments sit apart,
 * under Mail Attachments, for the mailboxes the reader belongs to (and for
 * MOD-64 full, owner decision 10/12/2026).
 *
 * Desktop: tiles, area chips and one search above a split pane, the list on
 * the left and the open document (preview, details, versions) on the right.
 * Phone: the list is the page and a tapped document opens in a sheet. Every
 * filter is the server's, so a page of 25 is always 25 of the matches.
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { useUrlTab } from "@/lib/use-url-tab";
import { pressTab } from "@/lib/pressed-tab";
import { pageShell } from "@/lib/layout";
import i18n, { tr, trc, tv } from "@/lib/i18n";
import { dateFmt, dateTimeFmt, num } from "@/lib/format";
import { tenant } from "@/lib/api-client";
import { useListOrder } from "@/lib/list-order";
import { errMsg, useListPaged, useRefresh, useResource } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { useCan } from "@/lib/route-access";
import { isDesktopNow } from "@/lib/use-media-query";
import {
  ACTIVITY_LABEL,
  statusWord,
  AREAS,
  removeDocuments,
  removableRow,
  REMOVE_MODULES,
  libraryTiles,
  libraryTypes,
  rowName,
  typeName,
  type ActivityAction,
  type ActivityRow,
  type Area,
  type LibraryRow,
} from "@/lib/document-library-api";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Chips } from "@/components/ui/chips";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { SplitPane } from "@/components/ui/split-pane";
import { IndexList, IndexPane } from "@/components/ui/index-pane";
import { IndexRow } from "@/components/ui/index-row";
import { SortControl } from "@/components/list-order";
import { StatusPill, statusTone } from "@/components/ui/pill";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { removeConfirm, removeOutcome } from "@/features/library/remove";
import { SearchSelect, type Row } from "@/components/ui/search-select";
import { EntityPicker } from "@/components/entity-picker";
import { EmployeePicker } from "@/components/employee-picker";
import { OperationsFilePicker, fileLabel } from "@/components/operations/file-picker";
import {
  VaultPreviewDialog,
  type VaultPreviewDocument,
} from "@/components/vault-preview-dialog";
import { DocumentPanel, ExpiryPill } from "./document-panel";
import { DocumentUploadDialog } from "./document-upload";

const PAGE_SIZE = 25;

const VIEW_TABS = ["documents", "recent", "mail", "activity"] as const;
type View = (typeof VIEW_TABS)[number];
const views = () => [
  { value: "documents", label: tr("Documents") },
  { value: "recent", label: tr("Recent") },
  { value: "mail", label: tr("Mail Attachments") },
];
/** The vault administrators' view: who opened, downloaded, uploaded or archived what. */
const activityView = () => ({ value: "activity", label: tr("Activity") });
const actionChips = () => [
  { value: "", label: tr("All") },
  ...(Object.keys(ACTIVITY_LABEL) as ActivityAction[]).map((a) => ({ value: a, label: trc(ACTIVITY_LABEL[a], "document") })),
];
const AREA_LABEL: Record<Area, string> = {
  finance: "Finance",
  sales: "Sales",
  operations: "Operations",
  procurement: "Procurement",
  hr: "HR",
  company: "Company",
};
const areaChips = () => [{ value: "", label: tr("All") }, ...AREAS.map((a) => ({ value: a, label: tr(AREA_LABEL[a]) }))];

type BelongsFilter = "client" | "supplier" | "entity" | "employee" | "dossier";
const BELONGS_LABEL: Record<BelongsFilter, string> = {
  client: "Client",
  supplier: "Supplier",
  entity: "Corporate Entity",
  employee: "Employee",
  dossier: "Operations File",
};

type Filters = {
  doc_type: string;
  belongs_kind: BelongsFilter | "";
  belongs_id: string;
  belongs_label: string;
  mine: boolean;
  from: string;
  to: string;
  status: string;
  format: string;
  signed: boolean;
  expiry: "" | "soon" | "expired";
};
const NO_FILTERS: Filters = {
  doc_type: "",
  belongs_kind: "",
  belongs_id: "",
  belongs_label: "",
  mine: false,
  from: "",
  to: "",
  status: "",
  format: "",
  signed: false,
  expiry: "",
};

/** How many of the More Filters are set, for the button's count. */
const filterCount = (f: Filters) =>
  [f.doc_type, f.belongs_id, f.mine, f.from || f.to, f.status, f.format, f.signed, f.expiry].filter(Boolean).length;

const firstOfMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
};

const areaOf = (r: LibraryRow) =>
  String((i18n.language?.startsWith("fr") ? r.area_label_fr : r.area_label) ?? "");

function DocumentIndexRow({
  r,
  selected,
  onOpen,
  mail,
  ticked,
  onTick,
}: {
  r: LibraryRow;
  selected: boolean;
  onOpen: () => void;
  mail: boolean;
  /** Ticked for Remove; the tick box shows only for someone who may remove. */
  ticked?: boolean;
  onTick?: (on: boolean) => void;
}) {
  // A mail attachment names the client or supplier its sender belongs to
  // (matched on the sender's company domain when it arrived), then the email.
  const sub = mail ? [r.party, r.mail_subject, dateFmt(r.created_at)] : [typeName(r), areaOf(r), dateFmt(r.created_at)];
  const row = (
    <IndexRow selected={selected} onClick={onOpen} changedAt={r.changed_at} className="items-center gap-2">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{rowName(r, tr("Document"))}</span>
        <span className="truncate text-xs text-muted-foreground">{sub.filter(Boolean).join(" · ")}</span>
      </span>
      <ExpiryPill expires={r.expires} />
      {r.status && r.status.toUpperCase() !== "VERIFIED" ? <StatusPill status={statusWord(r.status)} tone={statusTone(r.status)} /> : null}
    </IndexRow>
  );
  if (!onTick) return row;
  // The tick box is the row's SIBLING: the row is a button, and a control
  // inside a button is neither valid nor reachable.
  return (
    <div className="flex items-center gap-1">
      <Checkbox
        className="pl-2"
        checked={!!ticked}
        onCheckedChange={onTick}
        label={<span className="sr-only">{tv("Select {{name}}", { name: rowName(r, tr("Document")) })}</span>}
      />
      <div className="min-w-0 flex-1">{row}</div>
    </div>
  );
}

function MoreFilters({
  open,
  onClose,
  value,
  onChange,
}: {
  open: boolean;
  onClose: () => void;
  value: Filters;
  onChange: (f: Filters) => void;
}) {
  const types = useResource(() => libraryTypes(), []);
  const set = (patch: Partial<Filters>) => onChange({ ...value, ...patch });
  const pick = (id: string | null, label: string) => set({ belongs_id: id || "", belongs_label: label });
  const any = { value: "", label: tr("Any") };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      dirty={false}
      title={tr("More Filters")}
      placement="right"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onChange(NO_FILTERS)}>
            {tr("Clear Filters")}
          </Button>
          <Button onClick={onClose}>{tr("Done")}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label={tr("Document Type")}>
          <Select
            aria-label={tr("Document Type")}
            value={value.doc_type}
            onValueChange={(v) => set({ doc_type: v })}
            options={[any, ...(types.data ?? []).map((t) => ({ value: t.code, label: typeName({ type_label: t.label, type_label_fr: t.label_fr }) }))]}
            placeholder={tr("Any")}
          />
        </Field>
        <Field label={tr("Belongs To")}>
          <Select
            aria-label={tr("Belongs To")}
            value={value.belongs_kind}
            onValueChange={(v) => set({ belongs_kind: v as BelongsFilter | "", belongs_id: "", belongs_label: "" })}
            options={[
              any,
              ...(Object.keys(BELONGS_LABEL) as BelongsFilter[]).map((k) => ({ value: k, label: tr(BELONGS_LABEL[k]) })),
            ]}
            placeholder={tr("Any")}
          />
        </Field>
        {value.belongs_kind === "entity" && (
          <EntityPicker value={value.belongs_id || null} onChange={(id) => pick(id, "")} label={tr("Corporate Entity")} />
        )}
        {(value.belongs_kind === "client" || value.belongs_kind === "supplier") && (
          <SearchSelect
            path={value.belongs_kind === "client" ? "/clients" : "/suppliers"}
            label={tr(BELONGS_LABEL[value.belongs_kind])}
            value={value.belongs_label}
            placeholder={tr("Search by name")}
            getKey={(r: Row) => String(r.client_id ?? r.supplier_id)}
            getLabel={(r: Row) => String(r.name ?? "")}
            onSelect={(r: Row) => pick(String(r.client_id ?? r.supplier_id), String(r.name ?? ""))}
          />
        )}
        {value.belongs_kind === "employee" &&
          (value.belongs_id ? (
            <div className="flex items-center justify-between gap-2 rounded-[10px] border px-3 py-2 text-sm">
              <span className="truncate">{value.belongs_label}</span>
              <Button size="sm" variant="ghost" onClick={() => pick(null, "")}>
                {tr("Change")}
              </Button>
            </div>
          ) : (
            <EmployeePicker label={tr("Employee")} onPick={(e) => pick(e.employee_id, e.full_name || "")} />
          ))}
        {value.belongs_kind === "dossier" && (
          <OperationsFilePicker
            label={tr("Operations File")}
            value={value.belongs_id || null}
            onSelect={(f) => pick(f.dossier_id, fileLabel(f))}
            onClear={() => pick(null, "")}
          />
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr("Added From")}>
            <DateField value={value.from} onChange={(v) => set({ from: v })} max={value.to || undefined} />
          </Field>
          <Field label={tr("Added To")}>
            <DateField value={value.to} onChange={(v) => set({ to: v })} min={value.from || undefined} />
          </Field>
        </div>
        <Field label={tr("Status")}>
          <Select
            aria-label={tr("Status")}
            value={value.status}
            onValueChange={(v) => set({ status: v })}
            options={[
              any,
              { value: "VERIFIED", label: tr("Verified") },
              { value: "PENDING", label: tr("Pending Review") },
              { value: "ARCHIVED", label: tr("Archived") },
            ]}
            placeholder={tr("Any")}
          />
        </Field>
        <Field label={tr("Expiry")}>
          <Select
            aria-label={tr("Expiry")}
            value={value.expiry}
            onValueChange={(v) => set({ expiry: v as Filters["expiry"] })}
            options={[
              { value: "", label: trc("Any", "feminine") },
              { value: "soon", label: tr("Expiring Soon") },
              { value: "expired", label: tr("Expired") },
            ]}
            placeholder={trc("Any", "feminine")}
          />
        </Field>
        <Field label={tr("Format")}>
          <Select
            aria-label={tr("Format")}
            value={value.format}
            onValueChange={(v) => set({ format: v })}
            options={[
              any,
              { value: "pdf", label: "PDF" },
              { value: "image", label: tr("Image") },
              { value: "office", label: tr("Office File") },
              { value: "other", label: tr("Other") },
            ]}
            placeholder={tr("Any")}
          />
        </Field>
        <Checkbox checked={value.mine} onCheckedChange={(v) => set({ mine: v })} label={tr("Added By Me")} />
        <Checkbox checked={value.signed} onCheckedChange={(v) => set({ signed: v })} label={trc("Signed", "count")} />
      </div>
    </Dialog>
  );
}

/** One line of the Activity view: the file, what was done, by whom, when. */
function ActivityIndexRow({ a, selected, onOpen }: { a: ActivityRow; selected: boolean; onOpen: () => void }) {
  return (
    <IndexRow selected={selected} onClick={onOpen} className="items-center gap-2">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{a.doc ? rowName(a.doc, tr("Document")) : a.doc_name || tr("Document")}</span>
        <span className="truncate text-xs text-muted-foreground">
          {[trc(ACTIVITY_LABEL[a.action], "document"), a.user_name, dateTimeFmt(a.created_at)].filter(Boolean).join(" · ")}
        </span>
      </span>
    </IndexRow>
  );
}

export function DocumentsPage() {
  const can = useCan("MOD-64");
  // Remove (10/12/2026): delete on the vault, or on the record a paper belongs
  // to (clients, suppliers, corporate entities, HR). The server marks each row
  // it would let this reader remove (`removable`, Library audit X-03), so a
  // tick box is drawn only where Remove will work; this is the fallback for a
  // row that does not say.
  const canRemove = REMOVE_MODULES.some((m) => can("delete", m));
  const toast = useToast();
  const reload = useRefresh();
  const [confirm, confirmDialog] = useConfirm();
  const [ticked, setTicked] = React.useState<Map<string, LibraryRow>>(new Map());
  const [params, setParams] = useSearchParams();
  const [asked, setView] = useUrlTab<View>(VIEW_TABS, "documents");
  // The Activity view is the vault administrators': a link to it opens the
  // documents for anybody else.
  const view = asked === "activity" && !can("approve") ? "documents" : asked;
  const viewOptions = can("approve") ? [...views(), activityView()] : views();
  // The document open beside one view's list is not in the next one's, however
  // the view was changed: a press, or the back arrow.
  const viewShown = React.useRef(view);
  React.useEffect(() => {
    if (viewShown.current === view) return;
    viewShown.current = view;
    setSelected(null);
  }, [view]);
  const mail = view === "mail";
  const activity = view === "activity";
  const [action, setAction] = React.useState("");
  const [area, setArea] = React.useState("");
  const [filters, setFilters] = React.useState<Filters>(NO_FILTERS);
  const [moreOpen, setMoreOpen] = React.useState(false);
  const [q, setQ] = React.useState("");
  const search = useDebounced(q, 300);
  const [page, setPage] = React.useState(0);
  const [selected, setSelected] = React.useState<LibraryRow | null>(null);
  const [upload, setUpload] = React.useState<{ open: boolean; replaces: LibraryRow | null }>({
    open: false,
    replaces: null,
  });
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => setPage(0), [view, area, filters, search, action]);
  React.useEffect(() => setTicked(new Map()), [view, area, filters, search, page]);

  // Recent is in the order this reader opened them, and stays in it.
  const { sort, ...order } = useListOrder("/documents", "-created_at", {
    also: [{ by: "created_at", label: tr("Added") }],
    restart: () => setPage(0),
  });
  const list = useListPaged<LibraryRow>(activity ? null : "/documents", {
    page,
    pageSize: PAGE_SIZE,
    tab: mail ? "mail" : "documents",
    recent: view === "recent" ? "1" : undefined,
    area: view === "documents" ? area || undefined : undefined,
    q: search,
    doc_type: filters.doc_type || undefined,
    belongs_kind: filters.belongs_id ? filters.belongs_kind : undefined,
    belongs_id: filters.belongs_id || undefined,
    mine: filters.mine ? "1" : undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
    status: filters.status || undefined,
    format: filters.format || undefined,
    signed: filters.signed ? "1" : undefined,
    expiry: filters.expiry || undefined,
    sort: view === "recent" ? undefined : sort,
  });
  // What was just deleted leaves the list at once: the rows are the ones read
  // before, until the list has been read again (PPL-09).
  const [gone, setGone] = React.useState<ReadonlySet<string>>(() => new Set());
  const rows = React.useMemo(
    () => (gone.size && list.rows ? list.rows.filter((r) => !gone.has(r.doc_id)) : list.rows),
    [list.rows, gone],
  );
  const tiles = useResource(() => libraryTiles(mail ? "mail" : "documents"), [mail, rows]);
  // The Activity view pages the log instead (MOD-64 edit; the server checks).
  const lines = useListPaged<ActivityRow>(activity ? "/documents/activity" : null, {
    page,
    pageSize: PAGE_SIZE,
    action: action || undefined,
  });

  /** Open the file an activity line is about, read by id under the same rule. */
  const openDoc = async (docId: string) => {
    try {
      setSelected(await tenant<LibraryRow>(`/documents/${encodeURIComponent(docId)}`));
    } catch (e) {
      setError(errMsg(e));
    }
  };

  // A ⌘K result or a link (`?focus=<doc_id>`) opens that document, on this
  // page of the list or not: the server reads it by id under the same rule.
  // With `&page=`, its reader opens on that page.
  const focusId = params.get("focus");
  const linkPage = Number(params.get("page"));
  const [readAt, setReadAt] = React.useState<{ doc: string; page: number } | null>(null);
  React.useEffect(() => {
    if (!focusId) return;
    let live = true;
    tenant<LibraryRow>(`/documents/${encodeURIComponent(focusId)}`)
      .then((row) => {
        if (!live || !row) return;
        setSelected(row);
        setReadAt(linkPage >= 1 ? { doc: row.doc_id, page: linkPage } : null);
      })
      .catch((e) => {
        if (live) setError(errMsg(e));
      })
      // Only once it has answered: taking it out of the address re-runs this
      // effect, which would drop the answer and open nothing.
      .finally(() => {
        if (!live) return;
        setParams(
          (prev) => {
            const p = new URLSearchParams(prev);
            p.delete("focus");
            p.delete("page");
            return p;
          },
          { replace: true },
        );
      });
    return () => {
      live = false;
    };
  }, [focusId, linkPage, setParams]);

  // On a desktop the first document opens with the list, so the right pane is
  // never an empty frame. On a phone nothing opens until a row is tapped.
  React.useEffect(() => {
    if (activity || selected || focusId || !rows || !rows.length || !isDesktopNow()) return;
    setSelected(rows[0]);
  }, [rows, selected, focusId, activity]);

  // Search by reference (CFG-03): typing a document's number opens it, on a
  // phone too. The server already put the exact match first.
  React.useEffect(() => {
    const ref = search.trim().toLowerCase();
    const top = rows?.[0];
    if (!ref || !top?.number || String(top.number).toLowerCase() !== ref) return;
    setSelected((cur) => (cur?.doc_id === top.doc_id ? cur : top));
  }, [rows, search]);

  const clearAll = () => {
    setArea("");
    setQ("");
    setFilters(NO_FILTERS);
  };

  const tick = (r: LibraryRow, on: boolean) =>
    setTicked((cur) => {
      const next = new Map(cur);
      if (on) next.set(r.doc_id, r);
      else next.delete(r.doc_id);
      return next;
    });

  /**
   * Remove one or several documents to the Trash (10/12/2026). One confirm
   * names how many, and how many are legal records; each goes on its own, so
   * what one refuses does not stop the rest.
   */
  const remove = async (picked: LibraryRow[]) => {
    if (!picked.length) return;
    const words = removeConfirm(picked);
    const ok = await confirm({
      title: words.title,
      body: (
        <div className="space-y-2">
          {words.paragraphs.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
      ),
      confirmLabel: words.confirmLabel,
      destructive: words.destructive,
    });
    if (!ok) return;
    try {
      const out = await removeDocuments(picked.map((r) => r.doc_id));
      const line = removeOutcome(out.removed.length, out.refused.length);
      if (out.refused.length) toast.error(out.refused.length === 1 ? `${line} ${out.refused[0].message}` : line);
      else toast.success(line);
      const removed = new Set(out.removed.map((r) => r.id));
      setGone((cur) => new Set([...cur, ...removed]));
      if (selected && removed.has(selected.doc_id)) {
        // The next one down opens in its place, the one above when it was the last
        // of the page, and nothing when none is left. On a phone the list comes back.
        const shown = rows ?? [];
        const at = shown.findIndex((r) => r.doc_id === selected.doc_id);
        const stays = (r: LibraryRow) => !removed.has(r.doc_id);
        const next = at < 0 ? undefined : (shown.slice(at + 1).find(stays) ?? shown.slice(0, at).reverse().find(stays));
        setSelected((isDesktopNow() && next) || null);
      }
      setTicked(new Map());
      reload();
    } catch (e) {
      setError(errMsg(e));
    }
  };
  const pageRows = (rows ?? []).filter((r) => removableRow(r, canRemove));
  const tickable = pageRows.length > 0 && !activity && view !== "recent";
  const allTicked = pageRows.length > 0 && pageRows.every((r) => ticked.has(r.doc_id));


  const tile = (key: "all" | "this_month" | "pending" | "signed" | "expiring") => num(tiles.data?.[key] ?? 0);
  const monthOn = filters.from === firstOfMonth() && !filters.to;
  const more = filterCount(filters);
  const narrowed = !!search.trim() || !!area || more > 0;

  // A search or filter that leaves nothing in the list closes the document it
  // had open, instead of keeping it beside "No documents match" (Library audit
  // D-05). Only when narrowed: a `?focus=` link may open a file on an empty view.
  React.useEffect(() => {
    if (narrowed && !activity && rows && rows.length === 0) setSelected(null);
  }, [narrowed, activity, rows]);
  const openUpload = () => setUpload({ open: true, replaces: null });

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Library" to="/library" />}
        title={tr("Documents")}
        action={can("create") ? <Button onClick={openUpload}>{tr("Upload Documents")}</Button> : undefined}
      />
      <HubTabs />

      <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Chips
          label={tr("Document View")}
          value={view}
          options={viewOptions}
          onChange={(v) => pressTab(viewOptions, view, v, () => setView(v as View))}
        />
        {activity ? (
          <Chips label={tr("Activity")} value={action} options={actionChips()} onChange={setAction} />
        ) : (
          <div className="flex items-center gap-2">
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={tr("Search name, number or party")}
              aria-label={tr("Search name, number or party")}
              className="lg:w-80"
            />
            <Button variant="outline" onClick={() => setMoreOpen(true)}>
              {more ? tv("More Filters ({{n}})", { n: more }) : tr("More Filters")}
            </Button>
          </div>
        )}
      </div>

      {view === "documents" && (
        <>
          <KpiRow phone="scroll">
            <KpiTile label={tr("All")} value={tile("all")} tone={narrowed ? "accent" : "info"} onClick={clearAll} />
            <KpiTile
              label={tr("Added This Month")}
              value={tile("this_month")}
              tone={monthOn ? "info" : "accent"}
              onClick={() => setFilters({ ...filters, from: monthOn ? "" : firstOfMonth(), to: "" })}
            />
            <KpiTile
              label={tr("Pending Review")}
              value={tile("pending")}
              tone={filters.status === "PENDING" ? "warn" : "accent"}
              onClick={() => setFilters({ ...filters, status: filters.status === "PENDING" ? "" : "PENDING" })}
            />
            <KpiTile
              label={tr("Expiring Soon")}
              value={tile("expiring")}
              tone={filters.expiry === "soon" ? "warn" : "accent"}
              onClick={() => setFilters({ ...filters, expiry: filters.expiry === "soon" ? "" : "soon" })}
            />
            <KpiTile
              label={trc("Signed", "count")}
              value={tile("signed")}
              tone={filters.signed ? "ok" : "accent"}
              onClick={() => setFilters({ ...filters, signed: !filters.signed })}
            />
          </KpiRow>
          <div className="mt-3">
            <Chips label={trc("Area", "document")} value={area} options={areaChips()} onChange={setArea} />
          </div>
        </>
      )}

      {error && (
        <div className="mt-3">
          <ErrorState message={error} />
        </div>
      )}

      <div className="mt-4">
        {(activity ? lines.error : list.error) ? (
          <ErrorState message={(activity ? lines.error : list.error) as string} />
        ) : (
          <SplitPane
            storageKey="vault.documents"
            label={tr("Document list width")}
            defaultSize={380}
            min={260}
            max={560}
            activeKind={tr("Document")}
            active={!!selected}
            recordKey={selected?.doc_id}
            onClose={() => setSelected(null)}
            sheetTitle={selected ? rowName(selected, tr("Document")) : null}
          >
            {activity ? (
              <IndexPane>
                <IndexList>
                  {lines.rows === null ? (
                    <LoadingRow label={tr("Loading…")} />
                  ) : lines.rows.length === 0 ? (
                    <EmptyState title={tr("No activity yet")} />
                  ) : (
                    lines.rows.map((a) => (
                      <ActivityIndexRow
                        key={a.activity_id}
                        a={a}
                        selected={!!selected && selected.doc_id === a.doc_id}
                        onOpen={() => openDoc(a.doc_id)}
                      />
                    ))
                  )}
                </IndexList>
                <Pagination page={page} pageSize={PAGE_SIZE} total={lines.total} onPageChange={setPage} />
              </IndexPane>
            ) : (
              <IndexPane>
                {view !== "recent" && <SortControl order={order} />}
                {tickable && pageRows.length > 0 ? (
                  <div className="flex min-h-9 items-center justify-between gap-2 px-1">
                    <Checkbox
                      className="pl-2"
                      checked={allTicked ? true : ticked.size > 0 ? "indeterminate" : false}
                      onCheckedChange={(on) => setTicked(on ? new Map(pageRows.map((r) => [r.doc_id, r])) : new Map())}
                      label={ticked.size ? tv("{{n}} Selected", { n: ticked.size }) : tr("Select All")}
                    />
                    {ticked.size > 0 && canRemove ? (
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="ghost" onClick={() => setTicked(new Map())}>
                          {tr("Clear")}
                        </Button>
                        <Button size="sm" variant="destructive" onClick={() => remove([...ticked.values()])}>
                          {tv("Remove {{n}}", { n: ticked.size })}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                <IndexList>
                  {rows === null ? (
                    <LoadingRow label={tr("Loading…")} />
                  ) : rows.length === 0 ? (
                    <EmptyState
                      title={
                        narrowed
                          ? tr("No documents match")
                          : mail
                            ? tr("No Mail Attachments")
                            : view === "recent"
                              ? tr("Nothing opened yet")
                              : tr("No documents yet")
                      }
                      action={
                        narrowed ? (
                          <Button variant="outline" onClick={clearAll}>
                            {tr("Clear Filters")}
                          </Button>
                        ) : view === "documents" && can("create") ? (
                          <Button onClick={openUpload}>{tr("Upload Documents")}</Button>
                        ) : undefined
                      }
                    />
                  ) : (
                    rows.map((r) => (
                      <DocumentIndexRow
                        key={r.doc_id}
                        r={r}
                        mail={mail}
                        selected={!!selected && selected.doc_id === r.doc_id}
                        onOpen={() => setSelected(r)}
                        ticked={ticked.has(r.doc_id)}
                        onTick={tickable && removableRow(r, canRemove) ? (on) => tick(r, on) : undefined}
                      />
                    ))
                  )}
                </IndexList>
                <Pagination page={page} pageSize={PAGE_SIZE} total={list.total} onPageChange={setPage} />
              </IndexPane>
            )}
            {selected ? (
              <DocumentPanel
                key={selected.doc_id}
                row={selected}
                readAt={readAt && readAt.doc === selected.doc_id ? readAt.page : null}
                onNewVersion={(row) => setUpload({ open: true, replaces: row })}
                canRemove={removableRow(selected, canRemove)}
                onRemove={(row) => remove([row])}
                onOpenVersion={(id) => {
                  if (id !== selected.doc_id) setPreview({ doc_id: id, title: rowName(selected, tr("Document")) });
                }}
              />
            ) : (
              <EmptyState title={tr("No document open")} />
            )}
          </SplitPane>
        )}
      </div>

      <MoreFilters open={moreOpen} onClose={() => setMoreOpen(false)} value={filters} onChange={setFilters} />

      <DocumentUploadDialog
        open={upload.open}
        replaces={upload.replaces}
        onClose={() => setUpload({ open: false, replaces: null })}
        onSaved={() => {
          setPage(0);
          setSelected(null);
          reload();
        }}
      />

      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
      {confirmDialog}
    </section>
  );
}

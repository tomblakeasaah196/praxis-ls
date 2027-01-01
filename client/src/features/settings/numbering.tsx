/**
 * Settings: Numbering & Signatures. How each document is numbered, and which
 * signature boxes it prints (signature-boxes.tsx, SIG-08, 29/12/2026).
 *
 * Split out of `features/settings/config-pages.tsx` in Phase 4 (audit F7). The
 * preview matters more than it looks: a numbering scheme is effectively
 * immutable once documents exist under it, so seeing the result before saving
 * is the only cheap moment to catch a mistake.
 *
 * Settings & Admin audit, 15/12/2026 (decisions D4 and D5):
 *   - Each company's Document Prefix leads its numbers (SLAS-INV-2026-0042),
 *     so this screen sets Code, Padding, Reset and Separator and has no
 *     Prefix field. It used to show the generic "DOC" and save it over every
 *     company's prefix (DN-02).
 *   - What is typed is sent, "" included: an empty Code or Separator leaves
 *     the part out. Dropping it made the server fall back to its token, and a
 *     padding-only save printed INV-INV-2026-00044 (DN-01).
 *   - Each company's NEXT number is shown, computed from the server's own
 *     counters with the shared formatter (DN-09), and a Super Admin may set a
 *     starting number while a series has issued nothing this year (D5).
 *   - A change to a series that has issued numbers is confirmed with what
 *     changes (DN-08). View-only roles see the scheme, not inputs (DN-13).
 *
 * Launch review, 22/12/2026: the year may print in two digits and be joined to
 * the code (CL26, NUM-01), and client codes already given may be renumbered
 * from More Options (NUM-02, numbering-renumber.tsx).
 */

import { pageShell } from "@/lib/layout";
import { tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { numbering } from "@praxis/shared";
import { errMsg } from "@/lib/use-resource";
import { ApiError, tenant } from "@/lib/api-client";
import { useCan } from "@/lib/route-access";
import { ErrorState } from "@/components/ui/states";
import { PageSkeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { MoreMenu } from "@/components/ui/more-menu";
import { Pill } from "@/components/ui/pill";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { SectionTabs } from "@/components/ui/section-tabs";
import { useUrlTab } from "@/lib/use-url-tab";
import { RenumberDialog } from "./numbering-renumber";
import { SeriesBoxes, SignatureBoxesList } from "./signature-boxes";
import { useSignatureBoxes } from "./use-signature-boxes";

type Reset = "yearly" | "never";

const RESET_LABEL: Record<Reset, string> = {
  yearly: "Every Year",
  never: "Never",
};

export type Scheme = {
  code?: string;
  padding?: number;
  reset?: Reset;
  separator?: string;
  year_digits?: 4 | 2;
  year_joined?: boolean;
};

export type NumberingEntity = {
  entity_id: string;
  code: string;
  name: string;
  prefix: string;
  calendar_year: number;
  next: Record<Reset, number>;
  next_number: string;
  start_seq: number | null;
  issued_this_period: boolean;
  issued_ever: boolean;
};

export type NumberingRead = {
  module_key: string;
  scheme: Scheme;
  default_code: string;
  is_default: boolean;
  /** Codes already given in this series may be renumbered (NUM-02). */
  can_renumber?: boolean;
  preview: string;
  entities: NumberingEntity[];
};

/** The number this company's next document takes under scheme `s`. */
function nextNumberFor(e: NumberingEntity, s: Scheme): string {
  const reset: Reset = s.reset === "never" ? "never" : "yearly";
  return numbering.formatNumber(
    { ...s, prefix: e.prefix },
    { year: reset === "never" ? 0 : e.calendar_year, seq: e.next[reset] },
  );
}

/** What a scheme is made of, as the screen sends it: every part, "" included. */
function schemeOf(s: Scheme) {
  return {
    // What is typed is what is meant: "" leaves the part out (DN-01).
    code: (s.code ?? "").trim(),
    padding: Number(s.padding ?? numbering.DEFAULTS.padding),
    reset: s.reset === "never" ? "never" : "yearly",
    separator: s.separator ?? "",
    year_digits: s.year_digits === 2 ? 2 : 4,
    year_joined: !!s.year_joined,
  } satisfies Scheme;
}

/** The ways the year can print, each named by how it reads: CL-2026, CL26. */
function yearChoices(s: Scheme, year: number) {
  const code = (s.code ?? "").trim();
  const read = (digits: 4 | 2, joined: boolean) => {
    const y = numbering.yearPart({ year_digits: digits }, year);
    return code ? `${code}${joined ? "" : (s.separator ?? "")}${y}` : y;
  };
  const all = [
    { value: "4", digits: 4, joined: false },
    { value: "2", digits: 2, joined: false },
    { value: "4+", digits: 4, joined: true },
    { value: "2+", digits: 2, joined: true },
  ] as const;
  // With no code, or nothing between the parts, joined and apart read the same.
  const apart = !!code && !!(s.separator ?? "");
  return all.filter((c) => apart || !c.joined).map((c) => ({ ...c, label: read(c.digits, c.joined) }));
}

type FieldErrors = Partial<Record<keyof Scheme | "_", string>>;

export function NumberingEditor({
  moduleKey,
  label,
  labelOf = (k) => k,
}: {
  moduleKey: string;
  label: string;
  /** Names another document type in a "code in use" refusal. */
  labelOf?: (moduleKey: string) => string;
}) {
  const can = useCan("MOD-70");
  const mayEdit = can("edit");
  const [confirm, confirmDialog] = useConfirm();
  const [prompt, promptDialog] = usePrompt();
  const [data, setData] = React.useState<NumberingRead | null>(null);
  const [draft, setDraft] = React.useState<Scheme | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});
  const [busy, setBusy] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [renumbering, setRenumbering] = React.useState(false);
  const [renumbered, setRenumbered] = React.useState<number | null>(null);
  const mayEditClients = useCan("MOD-03")("edit");

  const path = `/numbering-schemes/${encodeURIComponent(moduleKey)}`;

  function adopt(d: NumberingRead) {
    // A read with no companies (a server older than D5, or a test double) is a
    // series with nothing to show per company, never a screen that throws.
    const read: NumberingRead = {
      ...d,
      scheme: { ...(d?.scheme ?? {}) } as Scheme,
      entities: Array.isArray(d?.entities) ? d.entities : [],
    };
    setData(read);
    setDraft({ ...read.scheme });
  }

  React.useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    setSaved(false);
    setRenumbered(null);
    setFieldErrors({});
    tenant<NumberingRead>(path)
      .then((d) => live && adopt(d))
      .catch((e) => live && setError(errMsg(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [path]);

  function patch(p: Partial<Scheme>) {
    setDraft((s) => ({ ...(s || {}), ...p }));
    setSaved(false);
    setFieldErrors((f) => {
      const next = { ...f };
      for (const k of Object.keys(p)) delete next[k as keyof Scheme];
      return next;
    });
  }

  function showFailure(e: unknown) {
    if (e instanceof ApiError && e.code === "CODE_IN_USE") {
      const other = (e.details as { module_key?: string } | undefined)?.module_key;
      setFieldErrors({ code: other ? tv("Already used by {{name}}.", { name: labelOf(other) }) : e.message });
      return;
    }
    if (e instanceof ApiError && e.fields) {
      const f: FieldErrors = {};
      for (const [k, v] of Object.entries(e.fields)) {
        const msg = Array.isArray(v) ? v[0] : String(v);
        const key = (["code", "padding", "reset", "separator", "year_digits", "year_joined"].includes(k) ? k : "_") as keyof FieldErrors;
        if (msg) f[key] = msg;
      }
      setFieldErrors(f);
      if (f._ || !Object.keys(f).length) setError(errMsg(e));
      return;
    }
    setError(errMsg(e));
  }

  async function save() {
    if (!draft || !data) return;
    setError(null);
    setFieldErrors({});
    const scheme = schemeOf(draft);

    const changed = data.entities
      .filter((e) => e.issued_ever)
      .map((e) => ({ e, before: nextNumberFor(e, data.scheme), after: nextNumberFor(e, scheme) }))
      .filter((c) => c.before !== c.after);
    if (changed.length) {
      const resetChanged = (data.scheme.reset ?? "yearly") !== scheme.reset;
      const ok = await confirm({
        title: tv("Change how {{name}} numbers read?", { name: label }),
        body: (
          <div className="space-y-2">
            <p>{tr("Numbers already issued keep theirs. The next ones change:")}</p>
            <ul className="space-y-1">
              {changed.map((c) => (
                <li key={c.e.entity_id} className="font-mono text-sm">
                  {c.before} → {c.after}
                </li>
              ))}
            </ul>
            {resetChanged && (
              <p>{tr("The new reset uses its own counter, so it starts again from 1.")}</p>
            )}
          </div>
        ),
        confirmLabel: tr("Change Numbering"),
        cancelLabel: tr("Keep As Is"),
      });
      if (!ok) return;
    }

    setBusy(true);
    try {
      const d = await tenant<NumberingRead>(path, { method: "PUT", body: { scheme } });
      adopt(d);
      setSaved(true);
    } catch (e) {
      showFailure(e);
    } finally {
      setBusy(false);
    }
  }

  async function setStart(e: NumberingEntity) {
    if (!data) return;
    const reset: Reset = data.scheme.reset === "never" ? "never" : "yearly";
    const value = await prompt({
      title: tv("Where should {{company}} {{name}} numbers start?", { company: e.code, name: label }),
      label: tr("Starting Number"),
      type: "number",
      defaultValue: String(e.start_seq ?? e.next[reset]),
      validate: (v) => {
        const n = Number(v);
        return Number.isInteger(n) && n >= 1 && n <= numbering.START_MAX
          ? null
          : tr("Enter a whole number from 1.");
      },
      confirmLabel: tr("Continue"),
    });
    if (value === null) return;
    const start = Number(value);
    const first = numbering.formatNumber(
      { ...data.scheme, prefix: e.prefix },
      { year: reset === "never" ? 0 : e.calendar_year, seq: start },
    );
    const ok = await confirm({
      title: tv("Start at {{number}}?", { number: first }),
      body: tr(
        "The next document takes this number. It can be changed until that document is issued, then it is fixed for the year. The change is written to the audit log.",
      ),
      confirmLabel: tr("Set Starting Number"),
    });
    if (!ok) return;
    setError(null);
    try {
      adopt(await tenant<NumberingRead>(`${path}/start`, { method: "PUT", body: { entity_id: e.entity_id, start } }));
    } catch (err) {
      setError(errMsg(err));
    }
  }

  if (loading) return <PageSkeleton rows={5} cols={3} />;
  if (error && !data) return <ErrorState message={error} />;
  if (!data || !draft) return null;

  const reset: Reset = draft.reset === "never" ? "never" : "yearly";
  const choices = yearChoices(draft, data.entities[0]?.calendar_year ?? new Date().getFullYear());
  const digits = draft.year_digits === 2 ? "2" : "4";
  const yearChoice = choices.find((c) => c.value === (draft.year_joined ? `${digits}+` : digits)) ?? choices.find((c) => c.value === digits);
  const unsaved = JSON.stringify(schemeOf(draft)) !== JSON.stringify(schemeOf(data.scheme));

  return (
    <div className="rounded-lg border bg-muted/30 p-4">
      <div className="mb-3 flex items-center gap-2">
        <span className="text-sm font-medium">{label}</span>
        {data.is_default && <Pill tone="mute">{tr("Default")}</Pill>}
        {data.can_renumber && mayEdit && mayEditClients && (
          <MoreMenu label={tr("More Options")} className="ml-auto">
            <DropdownItem onSelect={() => setRenumbering(true)}>{tr("Renumber Past Codes")}</DropdownItem>
          </MoreMenu>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <Field
          label={tr("Code")}
          about={tr("Printed after the company's Document Prefix. Leave it empty to leave it out.")}
          error={fieldErrors.code}
        >
          <Input
            value={draft.code ?? ""}
            onChange={(e) => patch({ code: e.target.value })}
            placeholder={data.default_code}
            maxLength={numbering.CODE_MAX}
            readOnly={!mayEdit}
          />
        </Field>
        <Field
          label={tr("Year")}
          about={tr("How the year reads after the code: in full or in two digits, apart from the code or joined to it.")}
          error={fieldErrors.year_digits ?? fieldErrors.year_joined}
        >
          {reset === "never" ? (
            <Select value="none" disabled>
              <option value="none">{tr("Not Printed")}</option>
            </Select>
          ) : (
            <Select
              value={yearChoice?.value}
              onChange={(e) => {
                const c = choices.find((o) => o.value === e.target.value);
                if (c) patch({ year_digits: c.digits, year_joined: c.joined });
              }}
              disabled={!mayEdit}
            >
              {choices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={tr("Padding")} about={tr("How many digits the counter shows")} error={fieldErrors.padding}>
          <Input
            type="number"
            min={numbering.PADDING_MIN}
            max={numbering.PADDING_MAX}
            className="num text-right"
            value={draft.padding ?? 4}
            onChange={(e) => patch({ padding: Number(e.target.value) })}
            readOnly={!mayEdit}
          />
        </Field>
        <Field label={trc("Reset", "numbering")} error={fieldErrors.reset}>
          <Select
            value={reset}
            onChange={(e) => patch({ reset: e.target.value as Reset })}
            disabled={!mayEdit}
          >
            {numbering.RESETS.map((o) => (
              <option key={o} value={o}>
                {tr(RESET_LABEL[o])}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={tr("Separator")} error={fieldErrors.separator}>
          <Input
            maxLength={numbering.SEPARATOR_MAX}
            value={draft.separator ?? ""}
            onChange={(e) => patch({ separator: e.target.value })}
            placeholder={tr("None")}
            readOnly={!mayEdit}
          />
        </Field>
      </div>

      <div className="mt-4 overflow-x-auto rounded-md border bg-background">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th className="px-3 py-2 text-left font-medium">{tr("Company")}</th>
              <th className="px-3 py-2 text-left font-medium">{tr("Next Number")}</th>
              <th className="px-3 py-2 text-right font-medium">{tr("Starting Number")}</th>
            </tr>
          </thead>
          <tbody>
            {data.entities.map((e) => (
              <tr key={e.entity_id} className="border-t">
                <td className="px-3 py-2">{e.name}</td>
                <td className="px-3 py-2 font-mono" data-testid={`next-${e.code}`}>
                  {nextNumberFor(e, draft)}
                </td>
                <td className="px-3 py-2 text-right">
                  {mayEdit && !e.issued_this_period && reset === (data.scheme.reset ?? "yearly") ? (
                    <Button size="sm" variant="ghost" onClick={() => setStart(e)}>
                      {e.start_seq ? tv("Starts at {{n}}", { n: e.start_seq }) : tr("Set Starting Number")}
                    </Button>
                  ) : (
                    <span className="num">{e.start_seq ?? ""}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {error && (
        <div className="mt-3">
          <ErrorState message={error} />
        </div>
      )}
      {renumbered !== null && (
        <Callout tone="ok" className="mt-3">
          {renumbered === 1 ? tr("1 client has its new code.") : tv("{{count}} clients have their new code.", { count: renumbered })}
        </Callout>
      )}
      {saved && data.can_renumber && mayEditClients && renumbered === null && (
        <Callout tone="info" className="mt-3">
          {tr("New codes read this way. Past ones stay as they are until you press Renumber Past Codes, in More Options.")}
        </Callout>
      )}
      {mayEdit && (
        <div className="mt-3 flex items-center justify-end gap-3">
          {saved && <span className="text-xs text-ok">{tr("Saved.")}</span>}
          <Button size="sm" onClick={save} loading={busy}>
            {tr("Save Scheme")}
          </Button>
        </div>
      )}
      {confirmDialog}
      {promptDialog}
      {renumbering && (
        <RenumberDialog
          path={path}
          unsaved={unsaved}
          onClose={() => setRenumbering(false)}
          onDone={(read) => {
            adopt(read);
            setRenumbered(read.renumbered);
            setRenumbering(false);
          }}
        />
      )}
    </div>
  );
}

// The document types that actually draw a number from the tenant's numbering
// sequences — the moduleKey each issuer passes to numbering.allocate(). This is
// the canonical list (mirrors scripts/tenant/seed-numbering.js and the
// document_vault doc_type registry); the page is driven by it instead of the
// full module catalogue, which listed every MOD-xx (IAM, WMS, HR…) — none of
// which issue documents — and required IAM-view access just to load.
//
// SET-12 (Configure review 10/12/2026): every key passed to numbering.allocate()
// is listed, Costing first. tests/unit/numbering-page-lists-every-issuer.test.js
// fails when a service starts numbering under a key that is not here.
// The operation file is not listed: its reference is random (DN-10).
const DOC_NUMBER_MODULES: {
  group: string;
  items: { key: string; label: string }[];
}[] = [
  {
    group: "Documents",
    items: [
      { key: "MOD-46", label: "Costing" },
      { key: "MOD-51", label: "Final Invoice" },
      { key: "MOD-51-CN", label: "Credit Note" },
      { key: "MOD-50-DI", label: "Deposit Invoice" },
      { key: "MOD-50", label: "Advance Receipt" },
      { key: "MOD-52", label: "Payment Receipt" },
      { key: "MOD-52-REL", label: "Payment Reminder" },
      { key: "MOD-27", label: "Quotation" },
      { key: "MOD-60", label: "Purchase Order" },
      { key: "MOD-62", label: "Purchase Request" },
      { key: "MOD-61", label: "Supplier Invoice" },
      { key: "MOD-33", label: "Goods Received Note" },
      { key: "MOD-33-WH", label: "Warehouse Receipt" },
      { key: "MOD-30", label: "Transit Order" },
      { key: "MOD-32", label: "Delivery Note" },
      { key: "MOD-36", label: "Outbound Order" },
      { key: "MOD-38", label: "Stock Count Sheet" },
      { key: "MOD-42", label: "Trip Sheet" },
      { key: "MOD-41", label: "Work Order" },
      { key: "MOD-49", label: "Payment Request / Cash Advance" },
      { key: "MOD-09", label: "Bank Reconciliation and Cash Count" },
      { key: "MOD-09-AUT", label: "Bank Letter" },
      { key: "MOD-82", label: "Treasury Transfer" },
      { key: "MOD-53", label: "Loan or Bank Credit" },
      { key: "MOD-20-INTAKE", label: "Quote Request" },
    ],
  },
  {
    group: "People",
    items: [
      { key: "MOD-12", label: "HR Contract" },
      { key: "MOD-17-ADV", label: "Salary Advance Agreement" },
      { key: "MOD-16", label: "Procedure" },
    ],
  },
  {
    group: "Client and Supplier Codes",
    items: [
      { key: "MOD-04", label: "Supplier Code" },
      { key: "MOD-03", label: "Client Code" },
    ],
  },
  {
    group: "Company and Party Documents",
    items: [
      { key: "MOD-01-DOC", label: "Corporate Entity Document" },
      { key: "MOD-04-DOC", label: "Supplier KYC Document" },
      { key: "MOD-03-DOC", label: "Client KYC Document" },
    ],
  },
];

const DOC_MODULE_LABEL: Record<string, string> = Object.fromEntries(
  DOC_NUMBER_MODULES.flatMap((g) => g.items.map((it) => [it.key, it.label])),
);

const TABS = ["numbers", "signatures"] as const;

export function NumberingPage() {
  const [tab, setTab] = useUrlTab(TABS, "numbers");
  const boxes = useSignatureBoxes();
  const [selected, setSelected] = React.useState<string>(
    DOC_NUMBER_MODULES[0].items[0].key,
  );

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area={tr("Settings & Admin")} to="/settings" />}
        title={tr("Numbering & Signatures")}
        description={tr("How each document is numbered, and which signature boxes it prints.")}
      />
      {/* The Settings tab strip on a phone, where the ribbon has none. */}
      <HubTabs />
      <SectionTabs
        className="mb-4"
        label={tr("Numbering & Signatures")}
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "numbers", label: tr("Numbers") },
          { value: "signatures", label: tr("Signatures") },
        ]}
      />

      {tab === "signatures" ? <SignatureBoxesList boxes={boxes} /> : (
      <div className="space-y-4">
        <Field
          label={tr("Document Type")}
          about={tr("How each document type is numbered: the company's Document Prefix, then the code, the year and the counter.")}
        >
          <Select
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
          >
            {DOC_NUMBER_MODULES.map((g) => (
              <optgroup key={g.group} label={trc(g.group, "numbering")}>
                {g.items.map((it) => (
                  <option key={it.key} value={it.key}>
                    {trc(it.label, "numbering")}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </Field>
        <NumberingEditor
          key={selected}
          moduleKey={selected}
          label={trc(DOC_MODULE_LABEL[selected] || selected, "numbering")}
          labelOf={(k) => trc(DOC_MODULE_LABEL[k] || k, "numbering")}
        />
        <SeriesBoxes series={selected} boxes={boxes} />
      </div>
      )}
    </section>
  );
}

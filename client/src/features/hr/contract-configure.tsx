/**
 * Contracts › Configure — `/hr/contracts/configure` (14830).
 *
 * The company's own wording for each kind of contract, in each language, and
 * the defaults the fields fall back to. It lives under Contracts rather than
 * in Settings on purpose: the person who writes contracts is the person who
 * decides how they read, and they should not have to leave the contracts
 * screen to find it.
 *
 * Every kind starts from the standard wording shipped with the product: the
 * BITJOUEL text with the gaps filled (paid leave, notice, disputes through the
 * labour inspector first, personal data), in English and in French. Saving
 * here makes it the company's own; every contract drafted afterwards starts
 * from it. Contracts already drafted keep the wording they were drafted with.
 *
 * The preview on the right is the same page a contract prints, filled with an
 * invented person so every field shows a value.
 */
import * as React from "react";
import { AccessLink } from "@/components/ui/access-link";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/hr-api";
import { useResource, errMsg } from "@/lib/use-resource";
import { pageShell } from "@/lib/layout";
import { dateFmt } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useCan } from "@/lib/route-access";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { ContractPreview } from "./contract-preview";
import { ClauseList } from "./contract-clauses";
import { storedClauses } from "./contract-model";
import { CONTRACT_KINDS, KIND_LABEL } from "./contract-vocab";

type Lang = "en" | "fr";

/* ── the wording ───────────────────────────────────────────────────────────*/

function Wording({ mayChange }: { mayChange: boolean }) {
  const toast = useToast();
  const [confirm, confirmUi] = useConfirm();
  const [kind, setKind] = React.useState<string>("EMPLOYMENT");
  const [language, setLanguage] = React.useState<Lang>("en");
  const list = useResource(() => api.contractTemplates(), []);
  const tpl = useResource(() => api.contractTemplate(kind, language), [kind, language]);

  const [clauses, setClauses] = React.useState<api.ContractClauseState[]>([]);
  const [acceptance, setAcceptance] = React.useState<string | null>(null);
  const [dirty, setDirty] = React.useState(false);
  const [rev, setRev] = React.useState(0);
  const [open, setOpen] = React.useState<string | null>(null);
  const [html, setHtml] = React.useState<string | null>(null);
  const [updating, setUpdating] = React.useState(false);
  const [previewError, setPreviewError] = React.useState<string | null>(null);
  const [review, setReview] = React.useState<api.ContractWarning[]>([]);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  /* Seeded when the kind or language changes and after a save or a restore,
     not on a refetch: the wording here is saved by hand, and a refetch when
     the window regains focus must not put back what is being edited. */
  const seededFor = React.useRef<string | null>(null);
  const reseed = React.useRef(false);
  React.useEffect(() => {
    if (!tpl.data) return;
    const key = `${tpl.data.kind}:${tpl.data.language}`;
    if (seededFor.current === key && !reseed.current) return;
    seededFor.current = key;
    reseed.current = false;
    setClauses(tpl.data.clauses);
    setAcceptance(tpl.data.acceptance);
    setReview(tpl.data.review || []);
    setDirty(false);
    setOpen(null);
    setRev((r) => r + 1);
  }, [tpl.data]);

  const stateRef = React.useRef({ clauses, acceptance });
  stateRef.current = { clauses, acceptance };

  React.useEffect(() => {
    if (!rev) return;
    const ctl = new AbortController();
    const t = window.setTimeout(async () => {
      setUpdating(true);
      try {
        const s = stateRef.current;
        const r = await api.previewContractTemplate(
          kind,
          language,
          { clauses: storedClauses(s.clauses), acceptance: s.acceptance },
          ctl.signal,
        );
        if (ctl.signal.aborted) return;
        setHtml(r.html);
        setReview(r.review || []);
        setPreviewError(null);
      } catch (e) {
        if (!ctl.signal.aborted) setPreviewError(errMsg(e));
      } finally {
        if (!ctl.signal.aborted) setUpdating(false);
      }
    }, 450);
    return () => {
      window.clearTimeout(t);
      ctl.abort();
    };
  }, [rev, kind, language]);

  const change = () => {
    setDirty(true);
    setRev((r) => r + 1);
  };

  /** Moving to another kind or language with unsaved wording asks first. */
  async function leave(): Promise<boolean> {
    if (!dirty) return true;
    return confirm({
      title: tr("Discard the changes to this wording?"),
      body: tr("What was changed since the last save is lost."),
      confirmLabel: tr("Discard Changes"),
      cancelLabel: tr("Keep Editing"),
      destructive: true,
    });
  }

  async function save() {
    setBusy("save");
    setError(null);
    try {
      await api.saveContractTemplate(kind, language, { clauses: storedClauses(clauses), acceptance });
      setDirty(false);
      reseed.current = true;
      await Promise.all([tpl.reload(), list.reload()]);
      toast.success(tr("Saved. New contracts of this kind start from it."));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function restore() {
    const ok = await confirm({
      title: tr("Go back to the standard wording?"),
      body: tr(
        "The company's wording for this kind and language is deleted, and new contracts start from the standard text. Contracts already drafted keep theirs.",
      ),
      confirmLabel: tr("Restore Standard"),
      cancelLabel: tr("Cancel"),
      destructive: true,
    });
    if (!ok) return;
    setBusy("restore");
    setError(null);
    try {
      await api.restoreContractTemplate(kind, language);
      reseed.current = true;
      await Promise.all([tpl.reload(), list.reload()]);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const row = (list.data || []).find((r) => r.kind === kind && r.language === language);
  const errors = review.filter((w) => w.level === "error");

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={tr("Kind")} className="min-w-[14rem] flex-1">
            <Select
              value={kind}
              onChange={async (e) => {
                const next = e.target.value;
                if (await leave()) setKind(next);
              }}
            >
              {CONTRACT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {tr(KIND_LABEL[k])}
                </option>
              ))}
            </Select>
          </Field>
          <Segmented
            label={tr("Wording Language")}
            value={language}
            onChange={async (v) => {
              if (await leave()) setLanguage(v);
            }}
            options={[
              { value: "en", label: "English" },
              { value: "fr", label: "Français" },
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          {row?.customised ? (
            <Pill tone="blue">{tr("Company Wording")}</Pill>
          ) : (
            <Pill tone="mute">{tr("Standard Wording")}</Pill>
          )}
          {row?.customised && row.updated_at && (
            <span className="text-muted-foreground">
              {tv("Version {{v}}, saved {{date}}", { v: row.version || 1, date: dateFmt(row.updated_at) })}
              {row.updated_by_name ? `, ${row.updated_by_name}` : ""}
            </span>
          )}
          {dirty && <Pill tone="warn">{tr("Unsaved")}</Pill>}
          {mayChange && (
            <span className="ml-auto flex flex-wrap gap-2">
              {row?.customised && (
                <Button size="sm" variant="outline" icon={null} loading={busy === "restore"} disabled={!!busy} onClick={() => void restore()}>
                  {tr("Restore Standard")}
                </Button>
              )}
              <Button size="sm" loading={busy === "save"} disabled={!dirty || !!busy} onClick={() => void save()}>
                {tr("Save Wording")}
              </Button>
            </span>
          )}
        </div>

        {error && <ErrorState message={error} />}
        {errors.length > 0 && (
          <Callout tone="warn" title={tr("Check the wording")}>
            <ul className="list-disc pl-4">
              {errors.map((w, i) => (
                <li key={`${w.code}:${i}`}>{w.message}</li>
              ))}
            </ul>
          </Callout>
        )}

        {tpl.error ? (
          <ErrorState message={tpl.error} />
        ) : !tpl.data ? (
          <Skeleton className="h-96 w-full" />
        ) : (
          <>
            <ClauseList
              clauses={clauses}
              onChange={(next) => {
                setClauses(next);
                change();
              }}
              catalog={tpl.data.catalog}
              readOnly={!mayChange}
              open={open}
              onOpen={setOpen}
            />
            {(acceptance !== null || tpl.data.standard_acceptance) && (
              <Field
                label={tr("Acceptance Statement")}
                about={tr("The sentence the person confirms above their signature.")}
              >
                <Textarea
                  rows={3}
                  value={acceptance || ""}
                  disabled={!mayChange}
                  onChange={(e) => {
                    setAcceptance(e.target.value || null);
                    change();
                  }}
                />
              </Field>
            )}
          </>
        )}
      </div>

      <div className="min-w-0 xl:sticky xl:top-4 xl:flex xl:h-[calc(100vh-7rem)] xl:flex-col">
        <ContractPreview html={html} updating={updating} error={previewError} className="h-full" />
      </div>
      {confirmUi}
    </div>
  );
}

/* ── the defaults ──────────────────────────────────────────────────────────*/

const EMPTY: api.ContractConfig = {
  collective_agreement: { en: "", fr: "" },
  signing_place: { en: "", fr: "" },
  employer_cnps: "",
  weekly_hours: null,
  leave_days_per_month: null,
};

function Defaults({ mayChange }: { mayChange: boolean }) {
  const toast = useToast();
  const res = useResource(() => api.contractConfig(), []);
  const [f, setF] = React.useState<api.ContractConfig>(EMPTY);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!res.data) return;
    setF({
      ...EMPTY,
      ...res.data,
      collective_agreement: { ...EMPTY.collective_agreement, ...(res.data.collective_agreement || {}) },
      signing_place: { ...EMPTY.signing_place, ...(res.data.signing_place || {}) },
    });
  }, [res.data]);

  const pair = (k: "collective_agreement" | "signing_place", lang: Lang, v: string) =>
    setF((s) => ({ ...s, [k]: { ...s[k], [lang]: v } }));
  const num = (v: string) => (v === "" ? null : Number(v));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.saveContractConfig(f);
      await res.reload();
      toast.success(tr("Contract defaults saved."));
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  if (res.error) return <ErrorState message={res.error} />;
  if (!res.data) return <Skeleton className="h-72 w-full" />;

  return (
    <form onSubmit={save} className="max-w-3xl space-y-4">
      <Panel title={tr("Collective Agreement")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("In English")}>
            <Input
              value={f.collective_agreement.en}
              disabled={!mayChange}
              maxLength={300}
              placeholder="National Collective Agreement for Commerce"
              onChange={(e) => pair("collective_agreement", "en", e.target.value)}
            />
          </Field>
          <Field label={tr("In French")}>
            <Input
              value={f.collective_agreement.fr}
              disabled={!mayChange}
              maxLength={300}
              placeholder="Convention collective nationale du commerce"
              onChange={(e) => pair("collective_agreement", "fr", e.target.value)}
            />
          </Field>
        </div>
      </Panel>
      <Panel title={tr("Place of Signature")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("In English")}>
            <Input
              value={f.signing_place.en}
              disabled={!mayChange}
              maxLength={300}
              placeholder="Douala"
              onChange={(e) => pair("signing_place", "en", e.target.value)}
            />
          </Field>
          <Field label={tr("In French")}>
            <Input
              value={f.signing_place.fr}
              disabled={!mayChange}
              maxLength={300}
              placeholder="Douala"
              onChange={(e) => pair("signing_place", "fr", e.target.value)}
            />
          </Field>
        </div>
      </Panel>
      <Panel title={tr("Employment Terms")}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={tr("Employer CNPS Number")}>
            <Input
              value={f.employer_cnps}
              disabled={!mayChange}
              maxLength={40}
              onChange={(e) => setF((s) => ({ ...s, employer_cnps: e.target.value }))}
            />
          </Field>
          <Field label={tr("Hours per Week")}>
            <Input
              type="number"
              min="1"
              max="60"
              step="0.5"
              inputMode="decimal"
              className="num text-right"
              placeholder="40"
              value={f.weekly_hours ?? ""}
              disabled={!mayChange}
              onChange={(e) => setF((s) => ({ ...s, weekly_hours: num(e.target.value) }))}
            />
          </Field>
          <Field label={tr("Leave Days per Month")}>
            <Input
              type="number"
              min="0.5"
              max="5"
              step="0.5"
              inputMode="decimal"
              className="num text-right"
              placeholder="1.5"
              value={f.leave_days_per_month ?? ""}
              disabled={!mayChange}
              onChange={(e) => setF((s) => ({ ...s, leave_days_per_month: num(e.target.value) }))}
            />
          </Field>
        </div>
      </Panel>
      {error && <ErrorState message={error} />}
      {mayChange && (
        <div className="flex justify-end">
          <Button type="submit" loading={busy}>
            {tr("Save Defaults")}
          </Button>
        </div>
      )}
    </form>
  );
}

/* ── the page ──────────────────────────────────────────────────────────────*/

export function ContractConfigurePage() {
  const can = useCan("MOD-12");
  const mayChange = can("approve");
  const [tab, setTab] = React.useState("wording");
  return (
    <section className={cn(pageShell.wide, "space-y-4")}>
      <div className="micro">
        <AccessLink to="/hr/employees?view=contracts" className="text-muted-foreground hover:text-foreground">
          ← {tr("Contracts")}
        </AccessLink>
      </div>
      <h1 className="text-xl font-semibold">{tr("Configure Contracts")}</h1>
      {!mayChange && (
        <Callout tone="info" title={tr("Read only")}>
          {tr("Changing the company's contract wording needs the approve right on Contracts.")}
        </Callout>
      )}
      <Tabs
        label={tr("Contract Configuration")}
        value={tab}
        onValueChange={setTab}
        tabs={[
          { value: "wording", label: tr("Wording"), content: <Wording mayChange={mayChange} /> },
          { value: "defaults", label: tr("Company Defaults"), content: <Defaults mayChange={mayChange} /> },
        ]}
      />
    </section>
  );
}

export default ContractConfigurePage;

/**
 * Template Studio (doc/DOCUMENT_TEMPLATES_PLAN.md §2/§9). Settings surface where a
 * tenant beautifies + live-previews each generated document. Left = the
 * document's real pages, printed again as the controls change; right =
 * structured beautify controls, scoped per corporate entity, previewing a real
 * record (or bundled sample).
 * Talks to /document-templates (MOD-70).
 *
 * Settings & Admin audit, 15/12/2026:
 *   · the controls show what PRINTS (`inherited`), not fixed values (DT-08);
 *   · an entity saves only what it changes, and can go back to the default (DT-07);
 *   · Generate PDF downloads the preview and stores nothing (DT-01, DT-09);
 *   · real records are listed only for a role holding the document's module (DT-02);
 *   · the preview names the company whose letterhead it shows (DT-04).
 */
import { pageShell } from "@/lib/layout";
import { screenLang, tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { AccessLink } from "@/components/ui/access-link";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { useResource, useList, errMsg } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { DocumentPreview, SETTLE_MS } from "@/components/document-preview";
import { tenant, tenantBlobPost, tenantDownloadPost } from "@/lib/api-client";
import { usePaperLanguage } from "@/lib/paper-languages";

type Tpl = {
  docType: string;
  title: { fr?: string; en?: string };
  module: string;
  fields: string[];
  report?: boolean;
};
type Entity = { entity_id: string; legal_name?: string };
type Rec = { id: string; label?: string };
type Cfg = Record<string, unknown>;
type Inherited = {
  accent?: string;
  paper?: string;
  margin_mm?: number;
  logo?: { show?: boolean };
  show?: Record<string, boolean>;
};
type ConfigRead = {
  tenant_default: Cfg;
  entity_override: Cfg | null;
  inherited: Inherited | null;
  language_rule: "english_default" | "employee_contract" | "contract_language" | null;
};
type PreviewRead = {
  entity?: { entity_id: string | null; legal_name?: string | null };
  entity_source?: "record" | "picked" | "default";
};

const shell = pageShell.wide;
const label = (t: Tpl["title"]) => (screenLang() === "fr" ? t.fr || t.en : t.en || t.fr) || "";
const MARGIN_MIN = 5;
const MARGIN_MAX = 40;

/** The Language control's note for doc types whose language is decided elsewhere (DT-17). */
const LANGUAGE_RULE: Record<NonNullable<ConfigRead["language_rule"]>, string> = {
  english_default: "Costings print in English unless another language is picked when printing.",
  employee_contract: "Prints in the language of the employee's contract.",
  contract_language: "Prints in the language the contract was drafted in.",
};

/** Which company the preview shows, and why (DT-04). */
function entityLine(pv: PreviewRead | null): string | null {
  const name = pv?.entity?.legal_name;
  if (!name) return null;
  if (pv?.entity_source === "record") return tv("Shows {{name}}, the record's own company.", { name });
  if (pv?.entity_source === "picked") return tv("Shows {{name}}.", { name });
  return tv("Shows {{name}}: with no entity picked, the first company prints.", { name });
}

export function TemplateStudioPage() {
  const templates = useResource(() => tenant<Tpl[]>("/document-templates"), []);
  const { rows: entities } = useList<Entity>("/entities");
  const can = useCan("MOD-70");
  const editable = can("edit");
  const [docType, setDocType] = React.useState<string>("");
  const { only: onlyLanguage } = usePaperLanguage(docType);
  const [entityId, setEntityId] = React.useState<string>(""); // "" = tenant default
  const [recordId, setRecordId] = React.useState<string>("");
  const [records, setRecords] = React.useState<Rec[]>([]);
  const [read, setRead] = React.useState<ConfigRead | null>(null);
  /** The document and entity `cfg` belongs to: the pages wait for the right one. */
  const [scope, setScope] = React.useState("");
  const [cfg, setCfg] = React.useState<Cfg>({});
  const [pv, setPv] = React.useState<PreviewRead | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [reload, setReload] = React.useState(0);
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [dirty, setDirty] = React.useState(false);

  const list = React.useMemo(() => templates.data || [], [templates.data]);
  React.useEffect(() => {
    if (!docType && list.length) setDocType(list[0].docType);
  }, [list, docType]);

  // Load the scope's own saved config + records when the document or entity changes.
  React.useEffect(() => {
    if (!docType) return;
    let live = true;
    setError(null);
    setDirty(false);
    setRecordId("");
    (async () => {
      try {
        const q = entityId ? `?entity_id=${entityId}` : "";
        const c = await tenant<ConfigRead>(`/document-templates/${docType}/config${q}`);
        if (!live) return;
        setRead(c);
        // Only what THIS scope set: an entity edits its own override, the
        // default edits the default. Everything else is shown as inherited.
        setCfg({ ...((entityId ? c.entity_override : c.tenant_default) || {}) });
        setScope(`${docType}|${entityId}`);
        const recs = await tenant<Rec[]>(`/document-templates/${docType}/records`);
        if (live) setRecords(recs || []);
      } catch (e) {
        if (live) setError(errMsg(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [docType, entityId, reload]);

  // Whose letterhead it prints on, and why: asked again when any of it changes.
  React.useEffect(() => {
    if (!docType) return;
    let live = true;
    const id = setTimeout(async () => {
      try {
        const r = await tenant<PreviewRead>(`/document-templates/${docType}/preview?html=0`, {
          method: "POST",
          body: {
            entity_id: entityId || undefined,
            record_id: recordId || undefined,
            config: cfg,
          },
        });
        if (!live) return;
        setPv(r);
        // A later success clears an earlier failure (DT-14).
        setError(null);
      } catch (e) {
        if (live) setError(errMsg(e));
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [docType, entityId, recordId, cfg]);

  const set = (patch: Cfg) => {
    setCfg((c) => {
      const next = { ...c, ...patch };
      for (const [k, v] of Object.entries(patch)) if (v === undefined) delete next[k];
      return next;
    });
    setDirty(true);
  };
  const setNested = (key: string, patch: Cfg) => {
    setCfg((c) => ({ ...c, [key]: { ...(c[key] as Cfg), ...patch } }));
    setDirty(true);
  };
  const inherited = read?.inherited || {};
  const show = (cfg.show as Record<string, boolean>) || {};
  const logo = (cfg.logo as Cfg) || {};
  const sig = (cfg.signature as Cfg) || {};
  const s = (v: unknown, d = "") => (v === undefined || v === null ? d : String(v));
  const shown = (key: string) => show[key] ?? inherited.show?.[key] ?? true;
  const ownOverride = !!entityId && Object.keys(read?.entity_override || {}).length > 0;

  /** Switching away from unsaved edits asks first (DT-14). */
  async function leave(apply: () => void) {
    if (dirty) {
      const ok = await confirm({
        title: tr("Discard unsaved changes?"),
        body: tr("Your edits to this template have not been saved."),
        confirmLabel: tr("Discard Changes"),
        cancelLabel: tr("Keep Editing"),
      });
      if (!ok) return;
    }
    apply();
  }

  async function save() {
    setBusy("save");
    setError(null);
    try {
      await tenant(`/document-templates/${docType}/config`, {
        method: "PUT",
        body: { entity_id: entityId || undefined, config: cfg },
      });
      setDirty(false);
      toast.success(tr("Template saved"));
      setReload((n) => n + 1);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }
  async function useDefault() {
    const ok = await confirm({
      title: tr("Use the default for this entity?"),
      body: tr("This entity's own settings for this document are removed and it prints with the default."),
      confirmLabel: tr("Use the Default"),
      cancelLabel: tr("Keep Them"),
    });
    if (!ok) return;
    setBusy("default");
    setError(null);
    try {
      await tenant(`/document-templates/${docType}/config`, {
        method: "PUT",
        body: { entity_id: entityId, config: {} },
      });
      setDirty(false);
      toast.success(tr("This entity now follows the default"));
      setReload((n) => n + 1);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }
  async function generate() {
    setBusy("gen");
    setError(null);
    try {
      // The preview as a file. Nothing is stored and no record's copy is
      // replaced; a sample comes out marked SAMPLE (DT-01, DT-09).
      await tenantDownloadPost(
        `/document-templates/${docType}/studio-pdf`,
        { entity_id: entityId || undefined, record_id: recordId || undefined, config: cfg },
        `${docType}${recordId ? "" : "-SAMPLE"}.pdf`,
      );
      toast.success(tr("PDF downloaded"));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const margin = cfg.margin_mm;
  const clampMargin = () => {
    if (margin === undefined || margin === null || margin === "") return;
    const n = Math.min(MARGIN_MAX, Math.max(MARGIN_MIN, Number(margin) || MARGIN_MIN));
    if (n !== margin) set({ margin_mm: n });
  };
  const line = entityLine(pv);

  return (
    <section className={shell}>
      {confirmDialog}
      <PageHeader
        eyebrow={<HubCrumb area={tr("Settings & Admin")} to="/settings" />}
        title={tr("Document Templates")}
        description={tr("Beautify and live-preview every generated document, per corporate entity.")}
        action={
          <div className="flex gap-2">
            <Button
              variant="outline"
              loading={busy === "gen"}
              onClick={generate}
              disabled={!docType}
            >
              {tr("Generate PDF")}
            </Button>
            {editable && ownOverride && (
              <Button variant="outline" loading={busy === "default"} onClick={useDefault}>
                {tr("Use the Default")}
              </Button>
            )}
            {editable && (
              <Button loading={busy === "save"} onClick={save} disabled={!docType || !dirty}>
                {dirty ? tr("Save") : tr("Saved")}
              </Button>
            )}
          </div>
        }
      />
      <HubTabs />
      {error && (
        <div className="mb-3">
          <ErrorState message={error} />
        </div>
      )}

      <div className="mb-4 max-w-sm">
        <Field label={tr("Document")}>
          <Select
            value={docType}
            onChange={(e) => {
              const next = e.target.value;
              void leave(() => setDocType(next));
            }}
          >
            {list.map((t) => (
              <option key={t.docType} value={t.docType}>
                {label(t.title)}
                {t.report ? ` · ${tr("report")}` : ""}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        {/* Live preview */}
        <div className="lux-card overflow-hidden p-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="micro">{tr("Entity")}</span>
              <Select
                aria-label={tr("Preview as entity")}
                value={entityId}
                onChange={(e) => {
                  const next = e.target.value;
                  void leave(() => setEntityId(next));
                }}
                className="h-8 w-auto"
              >
                <option value="">{tr("All entities (default)")}</option>
                {(entities || []).map((en) => (
                  <option key={en.entity_id} value={en.entity_id}>
                    {en.legal_name || en.entity_id.slice(0, 8)}
                  </option>
                ))}
              </Select>
              <span className="micro ml-2">{tr("Preview")}</span>
              <Select
                aria-label={tr("Preview with record")}
                value={recordId}
                onChange={(e) => setRecordId(e.target.value)}
                className="h-8 w-auto"
              >
                <option value="">{tr("Sample data")}</option>
                {records.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label || r.id.slice(0, 8)}
                  </option>
                ))}
              </Select>
            </div>
            {line && (
              <span className="text-sm text-muted-foreground" data-testid="preview-entity">
                {line}
              </span>
            )}
          </div>
          <DocumentPreview
            key={docType}
            title={tr("Document Preview")}
            stamp={JSON.stringify([entityId, recordId, cfg])}
            settleMs={SETTLE_MS}
            load={
              docType && scope === `${docType}|${entityId}`
                ? (signal) =>
                    tenantBlobPost(
                      `/document-templates/${docType}/studio-pdf`,
                      { entity_id: entityId || undefined, record_id: recordId || undefined, config: cfg, on_screen: true },
                      signal,
                    )
                : null
            }
            className="h-[78vh] rounded-none border-0"
          />
        </div>

        {/* Beautify controls */}
        <fieldset
          disabled={!editable}
          className="lux-card max-h-[82vh] min-w-0 space-y-4 overflow-auto p-4"
        >
          <div>
            <div className="micro mb-2">{tr("Brand")}</div>
            <div className="space-y-2">
              <Field label={tr("Accent Colour")}>
                <Input
                  type="color"
                  value={s(cfg.accent, inherited.accent || "#000000")}
                  onChange={(e) => set({ accent: e.target.value })}
                  className="h-9 w-full"
                />
              </Field>
              {!onlyLanguage && (
                <Field
                  label={tr("Language")}
                  hint={read?.language_rule ? tr(LANGUAGE_RULE[read.language_rule]) : undefined}
                  about={tr("Documents print in one language per sheet. Leave unset to use the entity's default language.")}
                >
                  <Select
                    value={s(cfg.language, "")}
                    onChange={(e) => set({ language: e.target.value || undefined })}
                  >
                    <option value="">{tr("Entity default")}</option>
                    <option value="fr">{tr("Français")}</option>
                    <option value="en">{tr("English")}</option>
                  </Select>
                </Field>
              )}
              <div className="grid grid-cols-2 gap-2">
                <Field label={tr("Paper")}>
                  <Select
                    value={s(cfg.paper, inherited.paper || "A4")}
                    onChange={(e) => set({ paper: e.target.value })}
                  >
                    <option value="A4">A4</option>
                    <option value="Letter">{tr("Letter")}</option>
                  </Select>
                </Field>
                <Field label={tr("Margin")}>
                  <div className="flex items-center gap-1">
                    {/* The input sits in a row with its unit, so Field names the row, not the
                        input, and a screen reader read the box as its value ("16"). */}
                    <Input
                      aria-label={tr("Margin (mm)")}
                      type="number"
                      inputMode="numeric"
                      min={MARGIN_MIN}
                      max={MARGIN_MAX}
                      value={s(margin)}
                      placeholder={s(inherited.margin_mm, "16")}
                      onChange={(e) =>
                        set({ margin_mm: e.target.value === "" ? undefined : Number(e.target.value) })
                      }
                      onBlur={clampMargin}
                    />
                    <span className="text-sm text-muted-foreground">mm</span>
                  </div>
                </Field>
              </div>
              <Checkbox
                label={tr("Show Logo")}
                checked={(logo.show as boolean | undefined) ?? inherited.logo?.show ?? true}
                onCheckedChange={(v) => setNested("logo", { show: v })}
                disabled={!editable}
              />
            </div>
          </div>

          <div>
            <div className="micro mb-2">{tr("Sections")}</div>
            <div className="space-y-1">
              {(
                [
                  ["notes", "Notes"],
                  ["bank", "Bank Details"],
                  ["terms", "Terms & Conditions"],
                  ["qr", "Verify QR Line"],
                ] as const
              ).map(([key, text]) => (
                <Checkbox
                  key={key}
                  label={tr(text)}
                  checked={shown(key)}
                  onCheckedChange={(v) => setNested("show", { [key]: v })}
                  disabled={!editable}
                />
              ))}
            </div>
            {/* Its own tick was here until SIG-08: one choice per box, for every paper, in one place. */}
            <p className="mt-2 text-sm">
              <AccessLink to="/settings/numbering?tab=signatures">{tr("Choose the Signature Boxes")}</AccessLink>
            </p>
          </div>

          <div>
            <div className="micro mb-2">{tr("Content")}</div>
            <div className="space-y-2">
              <Field label={tr("Footer Text")}>
                <Input
                  value={s(cfg.footer_text)}
                  onChange={(e) => set({ footer_text: e.target.value })}
                  placeholder={tr("Thank you for your business")}
                />
              </Field>
              <Field label={tr("Terms Text")}>
                <Textarea
                  value={s(cfg.terms)}
                  onChange={(e) => set({ terms: e.target.value })}
                  rows={3}
                  placeholder={tr("Payable under 30 days…")}
                />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label={trc("Signatory Name", "print")}>
                  <Input
                    value={s(sig.name)}
                    onChange={(e) => setNested("signature", { name: e.target.value })}
                  />
                </Field>
                <Field label={tr("Signatory Title")}>
                  <Input
                    value={s(sig.title)}
                    onChange={(e) => setNested("signature", { title: e.target.value })}
                  />
                </Field>
              </div>
              {/*
                * THE COMPANY SEAL moved to My Signature (14800). It was a fixed
                * image here, printed on every copy whoever signed; it is now one
                * seal per company, applied by the people given it, with their
                * signature and its proof. The old image was migrated into each
                * company's seal.
                */}
              <div>
                <div className="micro mb-1">{tr("Company Seal")}</div>
                <p className="text-sm">
                  {tr("Each company's seal is kept on My Signature, with who may apply it.")}{" "}
                  <AccessLink to="/workspace/my-signature">{tr("Open My Signature")}</AccessLink>
                </p>
              </div>
              <Field label={tr("Watermark")}>
                <Input
                  value={s(cfg.watermark)}
                  onChange={(e) => set({ watermark: e.target.value })}
                  placeholder={tr("DRAFT / PAID / COPY")}
                />
              </Field>
            </div>
          </div>
        </fieldset>
      </div>
    </section>
  );
}

export default TemplateStudioPage;

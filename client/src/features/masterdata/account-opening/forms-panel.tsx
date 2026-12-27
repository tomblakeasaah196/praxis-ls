/**
 * Clients › ⋮ › Account Opening Form: each company's link, shared by email
 * from the Praxis composer, printed blank for whoever insists on paper; what
 * its form asks (`form-editor.tsx`); and its settings (who is told, the
 * declaration, the payment line).
 *
 * One form per company (corporate entity): the client it creates is that
 * company's client, and its letterhead heads the printed and signed copies.
 */
import * as React from "react";
import { tr, tv, trc } from "@/lib/i18n";
import { Modal, Field } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Pill } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { Segmented } from "@/components/ui/segmented";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Select } from "@/components/ui/select";
import { ErrorState, LoadingRow, EmptyState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useResource, errMsg } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { NewMessageDialog } from "@/features/comms/inbox/composer/new-message";
import { listDocuments, type SiteDocument } from "@/lib/site-brand-api";
import { clientApplication } from "@shared";
import * as api from "@/lib/client-applications-api";
import { usePaperLanguage } from "@/lib/paper-languages";
import { EmployeePicker } from "@/components/employee-picker";
import { XIcon } from "@/components/ui/icons";
import { FormEditor } from "./form-editor";
import { LANG_LABEL } from "./form-words";
import { openPdf } from "./open-pdf";

const langOptions = api.FORM_LANGUAGES.map((l) => ({ value: l, label: LANG_LABEL[l] }));

const companyName = (c: api.CompanyForm) => c.trading_name || c.legal_name;

export function AccountOpeningFormsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const forms = useResource(() => (open ? api.listForms() : Promise.resolve([] as api.CompanyForm[])), [open]);
  const [entityId, setEntityId] = React.useState<string | null>(null);
  const rows = forms.data || [];
  const current = rows.find((r) => r.entity_id === entityId) || rows[0] || null;

  // Changes to a form that are not published yet: leaving them asks first.
  const [confirm, confirmNode] = useConfirm();
  const [dirty, setDirty] = React.useState(false);
  const leave = async () =>
    !dirty ||
    (await confirm({
      title: tr("Leave without publishing?"),
      body: tr("The changes to this form are not published yet. Leaving discards them."),
      confirmLabel: tr("Discard Changes"),
      cancelLabel: tr("Keep Editing"),
      destructive: true,
    }));

  return (
    <Modal
      open={open}
      onClose={async () => {
        if (await leave()) onClose();
      }}
      title={tr("Account Opening Form")}
      description={tr("Send the link to a company that wants to open an account. What they sign arrives in To Review.")}
      size="xl"
    >
      {forms.error ? (
        <ErrorState message={forms.error} action={<Button size="sm" variant="outline" onClick={forms.reload}>{tr("Try Again")}</Button>} />
      ) : forms.loading && !forms.data ? (
        <LoadingRow label={tr("Loading…")} />
      ) : !current ? (
        <EmptyState title={tr("No company to open accounts for")} hint={tr("Add your company under Corporate Entities first.")} />
      ) : (
        <div className="space-y-5">
          {confirmNode}
          {rows.length > 1 ? (
            <Field label={tr("Company")}>
              <Select
                value={current.entity_id}
                onValueChange={async (id) => {
                  if (await leave()) setEntityId(id);
                }}
                options={rows.map((r) => ({ value: r.entity_id, label: companyName(r) }))}
                aria-label={tr("Company")}
              />
            </Field>
          ) : null}
          <CompanyFormPanel
            key={current.entity_id}
            form={current}
            others={rows.filter((r) => r.entity_id !== current.entity_id && r.customised)}
            onChanged={forms.reload}
            onDirty={setDirty}
          />
        </div>
      )}
    </Modal>
  );
}

function CompanyFormPanel({
  form,
  others,
  onChanged,
  onDirty,
}: {
  form: api.CompanyForm;
  others: api.CompanyForm[];
  onChanged: () => void;
  onDirty: (dirty: boolean) => void;
}) {
  const can = useCan("MOD-03");
  const canShare = can("create") || can("edit");
  const canEdit = can("edit");
  const toast = useToast();
  const [confirm, confirmNode] = useConfirm();
  const [tab, setTab] = React.useState<"link" | "form" | "settings">("link");
  const [editing, setEditing] = React.useState(false);
  const dirtied = React.useCallback(
    (d: boolean) => {
      setEditing(d);
      onDirty(d);
    },
    [onDirty],
  );
  // One language for the company's business papers: nothing to pick (LAN-01).
  const { only } = usePaperLanguage("ACCOUNT_OPENING");
  const [picked, setLanguage] = React.useState<api.FormLanguage>(
    (api.FORM_LANGUAGES as string[]).includes(form.default_language || "") ? (form.default_language as api.FormLanguage) : "en",
  );
  const language = only ?? picked;
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [mail, setMail] = React.useState<api.ShareMail | null>(null);

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const create = () => run("create", async () => {
    await api.createForm(form.entity_id);
    onChanged();
  });

  const copy = () => run("copy", async () => {
    if (!form.link_url) return;
    await navigator.clipboard.writeText(form.link_url);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  });

  const share = () => run("share", async () => setMail(await api.shareMail(form.entity_id, language)));

  const printBlank = () => run("print", () => openPdf(() => api.blankFormUrl(form.entity_id, language), `account-opening-${language}.pdf`));

  const toggle = (next: boolean) => run("toggle", async () => {
    await api.saveForm(form.entity_id, { is_enabled: next });
    onChanged();
  });

  async function rotate() {
    const ok = await confirm({
      title: tr("Replace this link?"),
      body: tr("The current link stops working at once. Anyone you sent it to needs the new one. Applications already started are not affected."),
      confirmLabel: tr("Replace Link"),
      cancelLabel: tr("Keep Link"),
      destructive: true,
    });
    if (!ok) return;
    await run("rotate", async () => {
      await api.rotateLink(form.entity_id);
      toast.success(tr("A new link is ready"));
      onChanged();
    });
  }

  if (!form.has_form) {
    return (
      <div className="space-y-3">
        {error ? <Callout tone="bad">{error}</Callout> : null}
        <Callout
          tone="info"
          title={tr("No link yet")}
          action={
            canShare ? (
              <Button size="sm" onClick={create} disabled={busy === "create"}>
                {tr("Create Link")}
              </Button>
            ) : undefined
          }
        >
          {tv("Create {{company}}'s link to start receiving applications.", { company: companyName(form) })}
        </Callout>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {confirmNode}
      <SectionTabs
        label={tr("Account Opening Form")}
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "link", label: trc("Link", "noun") },
          ...(canEdit ? [{ value: "form" as const, label: tr("Form") }, { value: "settings" as const, label: tr("Settings") }] : []),
        ]}
      />
      {error ? <Callout tone="bad">{error}</Callout> : null}
      {/* Kept while another tab is open: changes not published yet live in it. */}
      {canEdit && (tab === "form" || editing) ? (
        <div hidden={tab !== "form"}>
          <FormEditor
            form={form}
            others={others}
            onPublished={onChanged}
            onDirty={dirtied}
          />
        </div>
      ) : null}
      {tab === "form" && canEdit ? null : tab === "settings" && canEdit ? (
        <FormSettingsEditor form={form} onSaved={onChanged} />
      ) : (
        <div className="space-y-4">
          {form.link_url ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2">
              <Pill tone={form.is_enabled ? "ok" : "warn"}>{form.is_enabled ? trc("Live", "online") : tr("Paused")}</Pill>
              <code className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{form.link_url}</code>
              <Button size="sm" variant="outline" onClick={copy}>
                {copied ? tr("Copied") : tr("Copy Link")}
              </Button>
              {form.is_enabled ? (
                <a href={form.link_url} target="_blank" rel="noreferrer" className="px-1 text-xs font-semibold text-primary-ink hover:underline">
                  {tr("Open Form")}
                </a>
              ) : null}
            </div>
          ) : (
            <Callout tone="warn" title={tr("No website address")}>
              {tr("This workspace has no public website address yet, so the form has no link to send. You can still print it.")}
            </Callout>
          )}

          <div className="flex flex-wrap items-end gap-3">
            {!only && (
              <Field label={tr("Language")}>
                <Segmented value={language} onChange={setLanguage} options={langOptions} label={tr("Language")} />
              </Field>
            )}
            <div className="flex flex-wrap gap-2">
              {canShare && form.link_url ? (
                <Button onClick={share} disabled={busy === "share" || !form.is_enabled}>
                  {tr("Share by Email")}
                </Button>
              ) : null}
              <Button variant="outline" onClick={printBlank} disabled={busy === "print"}>
                {tr("Print Blank Form")}
              </Button>
            </div>
          </div>
          {!only && (
            <div className="flex items-center gap-1.5">
              <p className="micro">{tr("The email and the printed form are in the language picked.")}</p>
              <InfoHint label={tr("About the language")}>
                {tr("The company can still switch between English, French and German on the form itself.")}
              </InfoHint>
            </div>
          )}

          {canEdit ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              <label className="flex items-center gap-3">
                <Switch checked={!!form.is_enabled} onChange={toggle} busy={busy === "toggle"} label={tr("Accepting applications")} />
                <span className="text-sm">{tr("Accepting applications")}</span>
              </label>
              <Button variant="ghost" size="sm" onClick={rotate} disabled={busy === "rotate"}>
                {tr("Replace Link")}
              </Button>
            </div>
          ) : null}
        </div>
      )}
      {mail ? (
        <NewMessageDialog
          open
          title={tr("Share the Account Opening Form")}
          subject={mail.subject}
          bodyHtml={mail.html}
          bodyText={mail.text}
          entityRef={`corporate_entity:${form.entity_id}`}
          onClose={() => setMail(null)}
          onSent={() => {
            setMail(null);
            toast.success(tr("Link sent"));
          }}
        />
      ) : null}
    </div>
  );
}

/* ── Settings ─────────────────────────────────────────────────────────────── */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function FormSettingsEditor({ form, onSaved }: { form: api.CompanyForm; onSaved: () => void }) {
  const toast = useToast();
  const s = form.settings;
  const { only } = usePaperLanguage("ACCOUNT_OPENING");
  const [picked, setLang] = React.useState<api.FormLanguage>("en");
  const lang = only ?? picked;
  const [people, setPeople] = React.useState(form.notify_people || []);
  const [notify, setNotify] = React.useState((s?.notify_emails || []).join(", "));
  const [sepa, setSepa] = React.useState(s?.sepa_creditor_id || "");
  const [terms, setTerms] = React.useState(s?.terms_doc_key || "");
  // The wording opens on what the company signs today, its own or the
  // standard one, so editing it starts from the real text.
  const withDefaults = (own: api.LangText | undefined, std: Required<api.LangText>): api.LangText =>
    Object.fromEntries(api.FORM_LANGUAGES.map((l) => [l, own?.[l] || std[l]]));
  const [paymentNote, setPaymentNote] = React.useState(() => withDefaults(s?.payment_note, clientApplication.DEFAULT_PAYMENT_NOTE));
  const [declEu, setDeclEu] = React.useState(() => withDefaults(s?.declaration_eu, clientApplication.DEFAULT_DECLARATION_EU));
  const [declOther, setDeclOther] = React.useState(() => withDefaults(s?.declaration_other, clientApplication.DEFAULT_DECLARATION_OTHER));
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [error, setError] = React.useState<string | null>(null);
  const docs = useResource(() => listDocuments().catch(() => [] as SiteDocument[]), []);

  const emails = notify.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean);

  async function save() {
    const bad = emails.filter((e) => !EMAIL.test(e));
    if (bad.length) {
      setErrors({ notify: tv("Check {{emails}}", { emails: bad.join(", ") }) });
      return;
    }
    setErrors({});
    setError(null);
    setBusy(true);
    try {
      await api.saveForm(form.entity_id, {
        notify_emails: emails,
        notify_user_ids: people.map((p) => p.user_id),
        sepa_creditor_id: sepa.trim() || null,
        terms_doc_key: terms || null,
        payment_note: paymentNote,
        declaration_eu: declEu,
        declaration_other: declOther,
      });
      toast.success(tr("Settings saved"));
      onSaved();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const NONE = "__none";
  const termOptions = [
    { value: NONE, label: trc("None", "feminine") },
    ...(docs.data || []).map((d) => ({ value: d.doc_key, label: d.title_en || d.doc_key })),
  ];

  return (
    <div className="space-y-4">
      {error ? <Callout tone="bad">{error}</Callout> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <span>{tr("Colleagues Told")}</span>
            <InfoHint label={tr("About Colleagues Told")}>
              {tr("Told in the app, on their phone and by email: a new application, its decision, one started and not signed after a day, and one waiting more than two days. Whoever approves is told either way.")}
            </InfoHint>
          </p>
          {people.length ? (
            <ul className="flex flex-wrap gap-1.5" aria-label={tr("Colleagues Told")}>
              {people.map((p) => (
                <li key={p.user_id} className="flex items-center gap-1 rounded-full border bg-muted py-0.5 pl-2.5 pr-1 text-xs text-foreground">
                  <span>{p.name || tr("Unnamed")}</span>
                  {p.reachable ? null : <Pill tone="bad">{tr("No active login")}</Pill>}
                  <button
                    type="button"
                    className="grid h-5 w-5 place-items-center rounded-full text-muted-foreground hover:text-foreground"
                    aria-label={tv("Stop telling {{name}}", { name: p.name || tr("this person") })}
                    onClick={() => setPeople(people.filter((x) => x.user_id !== p.user_id))}
                  >
                    <XIcon width={12} height={12} />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {people.length < 30 ? (
            <EmployeePicker
              id={`account-opening-told-${form.entity_id}`}
              label={tr("Colleagues Told")}
              hideLabel
              placeholder={tr("Search by name or job title…")}
              requireAccount
              source="/clients/account-manager-candidates"
              onPick={(hit) => {
                const id = hit.account_user_id;
                if (!id || people.some((p) => p.user_id === id)) return;
                setPeople([...people, { user_id: id, name: hit.full_name || null, job_title: hit.job_title, reachable: true }]);
              }}
            />
          ) : null}
        </div>
        <Field
          label={tr("Other Addresses")}
          error={errors.notify}
          about={tr("Each signed application is also emailed to these addresses, for a shared mailbox or somebody outside Praxis.")}
        >
          <Input value={notify} onChange={(e) => setNotify(e.target.value)} placeholder="info@example.com, sales@example.com" /* @french:keep sample addresses */ />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={tr("SEPA Creditor ID")}
          about={tr("With a creditor ID, the form offers SEPA direct debit and the mandate is signed with it. Without one, it is not offered.")}
        >
          <Input value={sepa} onChange={(e) => setSepa(e.target.value.toUpperCase())} placeholder="DE98ZZZ09999999999" />
        </Field>
        <Field label={tr("Terms")} about={tr("The website legal page the declaration's terms link to.")}>
          <Select value={terms || NONE} onValueChange={(v) => setTerms(v === NONE ? "" : v)} options={termOptions} aria-label={tr("Terms")} />
        </Field>
      </div>

      <div className="space-y-3 border-t pt-4">
        {!only && <Segmented value={lang} onChange={setLang} options={langOptions} label={tr("Wording language")} />}
        <Field
          label={tr("Payment Terms Line")}
          about={tr("Shown under the payment terms a company asks for. Emptied, the standard line is used.")}
        >
          <Textarea
            rows={3}
            value={paymentNote[lang] || ""}
            onChange={(e) => setPaymentNote({ ...paymentNote, [lang]: e.target.value })}
          />
        </Field>
        <Field
          label={tr("Declaration, EU Companies")}
          about={tr("What the signatory declares above the signature, for a company registered in the EU. Emptied, the standard wording is used.")}
        >
          <Textarea rows={5} value={declEu[lang] || ""} onChange={(e) => setDeclEu({ ...declEu, [lang]: e.target.value })} />
        </Field>
        <Field label={tr("Declaration, Other Companies")}>
          <Textarea rows={5} value={declOther[lang] || ""} onChange={(e) => setDeclOther({ ...declOther, [lang]: e.target.value })} />
        </Field>
      </div>
      <div className="flex justify-end">
        <Button onClick={save} disabled={busy}>
          {tr("Save Settings")}
        </Button>
      </div>
    </div>
  );
}

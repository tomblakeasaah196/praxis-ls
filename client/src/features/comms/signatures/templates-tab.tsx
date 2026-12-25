/**
 * Setup → Company Mail → Signatures. The company's signature: one layout and
 * one motto.
 *
 * ── ONE ROW, WHERE THERE WAS A LIST OF EIGHT ────────────────────────────────
 *
 * This section used to list every signature template: three company layouts,
 * four department copies of the classic one, and Formal / legal for Finance,
 * each with its own Motto button and some with Make Default. The tenant's
 * question on 17 Nov 2026 was "what are all of these? What do we need it for?",
 * and the honest answer was that two of the things on that screen did something
 * a company needs: choosing the layout, and writing the motto.
 *
 * So that is the screen. The layout is one dropdown. The motto is one line and
 * one Edit button, and it belongs to the company rather than to a template: the
 * server carries it across when the layout changes.
 *
 * ── WHAT IS NOT OFFERED, AND WHY ────────────────────────────────────────────
 *
 * The four "Classic — <department>" rows are not layouts. They are copies of
 * the classic layout that existed to give a department its own default, and a
 * department no longer chooses a signature (see `defaultTemplate` in
 * signature.repo.js). Offering them would be four entries that all draw the
 * same card. Formal / legal IS offered: it is a different layout, and a company
 * that wants its registration lines on every signature can choose it.
 *
 * ── NOTICES AND ADDRESSES ──────────────────────────────────────────────────
 *
 * The notices (a change of domain, the confidentiality notice) are the
 * company's words, like the motto, and print as text under the card. The
 * addresses are the entity's own rows: this screen only chooses which ones the
 * signature shows and what each is called on it, so the signature can never
 * disagree with the company record.
 *
 * ── COLOURS ARE NOT HERE ────────────────────────────────────────────────────
 *
 * The card takes its colours from Appearance: one brand, set once. Which brand
 * colour paints which part of the card is `<AccentRoles>`, opened from this
 * section's menu as Card Colours.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { ErrorState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { useConfirm } from "@/components/ui/use-confirm";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Segmented } from "@/components/ui/segmented";
import { useDeepLinkEdit, useFieldHighlight } from "@/lib/use-url-tab";
import { useToast } from "@/components/ui/toast";
import { screenLang, tr, trc, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import * as api from "@/lib/mail-api";
import { errMsg, useResource } from "@/lib/use-resource";
import { companyLayout, companyLayouts } from "./layouts";

/**
 * THE MOTTO / SLOGAN EDITOR.
 *
 * WHY IT HAD TO EXIST BEFORE THE DEEP LINK COULD. The card renders a motto — the
 * script-face line across the bottom — and the signature already reported a
 * missing one as a gap pointing at this tab. There was nothing here to type it
 * into: the field existed in the seed data, in the renderer and in the gap
 * list, and in no screen. So the link was honest about the destination and the
 * destination could not help, which is the failure this whole change is about.
 *
 * PER LANGUAGE, because the card is bilingual and a French motto is not a
 * translation the product may invent. Blank clears it — "no motto" is a value.
 */
function MottoModal({
  template,
  onClose,
  onSaved,
}: {
  template: api.SignatureTemplate;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [en, setEn] = React.useState("");
  const [fr, setFr] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [loaded, setLoaded] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    api
      .getSignatureMotto(template.signature_template_id)
      .then((m) => {
        if (!live) return;
        setEn(m.en);
        setFr(m.fr);
        setLoaded(true);
      })
      .catch((e) => live && setError(errMsg(e)));
    return () => {
      live = false;
    };
  }, [template.signature_template_id]);

  // Runs once the inputs are actually in the document, so `?field=motto`
  // focuses the English box rather than finding nothing.
  useFieldHighlight([loaded]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.saveSignatureMotto(template.signature_template_id, { en, fr });
      toast.success(tr("Motto saved"));
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Edit Motto")}
      description={tr(
        "The line in the script face across the bottom of the card. Leave a language blank to show no motto there.",
      )}
    >
      <form className="space-y-4" onSubmit={save}>
        {error && <Callout tone="bad" title={tr("Could not save")}>{error}</Callout>}
        <Field label={tr("English")} data-field="motto">
          <Input
            value={en}
            onChange={(e) => setEn(e.target.value)}
            maxLength={120}
            placeholder="Moving cargo. Moving Africa."
          />
        </Field>
        <Field label={tr("French")} data-field="motto_fr">
          <Input
            value={fr}
            onChange={(e) => setFr(e.target.value)}
            maxLength={120}
            placeholder="Faire bouger le fret. Faire bouger l'Afrique."
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={busy}>
            {tr("Save Motto")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

type Lang = "en" | "fr";

/** The two notices under the card, one language at a time. */
function NoticesModal({
  template,
  onClose,
  onSaved,
}: {
  template: api.SignatureTemplate;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [lang, setLang] = React.useState<Lang>(screenLang);
  const [form, setForm] = React.useState<api.SignatureNotices | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let live = true;
    api
      .getSignatureNotices(template.signature_template_id)
      .then((n) => live && setForm(n))
      .catch((e) => live && setError(errMsg(e)));
    return () => {
      live = false;
    };
  }, [template.signature_template_id]);

  const set = (key: "notice" | "confidentiality", value: string) =>
    setForm((f) => (f ? { ...f, [key]: { ...f[key], [lang]: value } } : f));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      await api.saveSignatureNotices(template.signature_template_id, {
        notice: form.notice,
        confidentiality: form.confidentiality,
      });
      toast.success(tr("Notices saved"));
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Edit Notices")}
      description={tr(
        "Printed as text under the card. Start with a label and a colon to set it in bold. A language left blank uses the other one.",
      )}
    >
      <form className="space-y-4" onSubmit={save}>
        {error && <Callout tone="bad" title={tr("Could not save")}>{error}</Callout>}
        <Segmented
          label={tr("Language")}
          value={lang}
          onChange={(v) => setLang(v)}
          options={[
            { value: "en", label: tr("English") },
            { value: "fr", label: tr("French") },
          ]}
        />
        <Field label={trc("Notice", "signature")}>
          <Textarea
            rows={3}
            maxLength={400}
            disabled={!form}
            value={form ? form.notice[lang] : ""}
            onChange={(e) => set("notice", e.target.value)}
            placeholder={tr("New domain: we have moved to example.com.")}
          />
        </Field>
        <Field label={tr("Confidentiality Notice")}>
          <Textarea
            rows={4}
            maxLength={800}
            disabled={!form}
            value={form ? form.confidentiality[lang] : ""}
            onChange={(e) => set("confidentiality", e.target.value)}
            placeholder={tr("CONFIDENTIALITY NOTICE: This email is confidential.")}
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={busy || !form}>
            {tr("Save Notices")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Which of the company's addresses the signature shows, and their labels. */
function AddressesModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [data, setData] = React.useState<api.SignatureAddresses | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let live = true;
    api
      .getSignatureAddresses()
      .then((d) => live && setData(d))
      .catch((e) => live && setError(errMsg(e)));
    return () => {
      live = false;
    };
  }, []);

  const rows = data ? data.addresses : [];
  const shown = rows.filter((a) => a.on_signature).length;
  const patch = (id: string, change: Partial<api.SignatureAddress>) =>
    setData((d) =>
      d
        ? { ...d, addresses: d.addresses.map((a) => (a.address_id === id ? { ...a, ...change } : a)) }
        : d,
    );

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!data) return;
    setBusy(true);
    setError(null);
    try {
      await api.saveSignatureAddresses({
        entity_id: data.entity.entity_id,
        addresses: data.addresses.map(({ address_id, on_signature, label_en, label_fr }) => ({
          address_id,
          on_signature,
          label_en,
          label_fr,
        })),
      });
      toast.success(tr("Addresses saved"));
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Choose Addresses")}
      description={tr(
        "From the company's addresses in Master Data. Labels show only when the signature carries more than one. A blank label on the registered office reads Head Office.",
      )}
    >
      <form className="space-y-4" onSubmit={save}>
        {error && <Callout tone="bad" title={tr("Could not save")}>{error}</Callout>}
        {data === null && !error && <SkeletonTable />}
        {data && rows.length === 0 && (
          <Callout tone="info" title={tr("No addresses on the company record")}>
            {tr("Add them to the company in Master Data first.")}
          </Callout>
        )}
        {rows.map((a) => (
          <div key={a.address_id} className="space-y-2 rounded-md border p-3">
            <Checkbox
              checked={a.on_signature}
              label={a.text || tr("Address with no street line")}
              onCheckedChange={(v) => patch(a.address_id, { on_signature: v })}
            />
            {a.on_signature && shown > 1 && (
              <div className="grid gap-2 pl-6 sm:grid-cols-2">
                <Field label={tr("Label (EN)")}>
                  <Input
                    value={a.label_en}
                    maxLength={60}
                    placeholder={a.type === "REGISTERED" ? "Head Office" : "European Office"}
                    onChange={(e) => patch(a.address_id, { label_en: e.target.value })}
                  />
                </Field>
                <Field label={tr("Label (FR)")}>
                  <Input
                    value={a.label_fr}
                    maxLength={60}
                    placeholder={a.type === "REGISTERED" ? "Siège social" : "Bureau européen"}
                    onChange={(e) => patch(a.address_id, { label_fr: e.target.value })}
                  />
                </Field>
              </div>
            )}
          </div>
        ))}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={busy || !data || rows.length === 0}>
            {tr("Save Addresses")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function TemplatesTab() {
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = React.useState(false);
  // The layout, motto, notices and addresses are company settings: every
  // write under `/mail/signature/templates` and `/addresses` is MOD-70 `edit`.
  const can = useCan("MOD-70");
  const mayEdit = can("edit");
  const { data, error, reload } = useResource(() => api.listSignatureTemplates(), []);
  const templates = React.useMemo(() => (Array.isArray(data) ? data : []), [data]);
  const layouts = React.useMemo(() => companyLayouts(templates), [templates]);
  const current = React.useMemo(() => companyLayout(templates), [templates]);

  // `?edit=motto&row=<templateId>` — where a "no motto" signature gap lands.
  // The row it names is the template that drew that person's signature, which
  // is the company layout now, so it opens the same motto either way.
  const [motto, setMotto] = React.useState<api.SignatureTemplate | null>(null);
  const [notices, setNotices] = React.useState<api.SignatureTemplate | null>(null);
  const [addresses, setAddresses] = React.useState(false);
  const deepEdit = useDeepLinkEdit("motto");
  React.useEffect(() => {
    if (!deepEdit.open || !templates.length || !mayEdit) return;
    const found =
      templates.find((t) => t.signature_template_id === deepEdit.row) || current;
    if (!found) return;
    setMotto(found);
    deepEdit.clear();
  }, [deepEdit, templates, current, mayEdit]);

  async function choose(id: string) {
    const tpl = layouts.find((t) => t.signature_template_id === id);
    if (!tpl || tpl.signature_template_id === current?.signature_template_id) return;
    const ok = await confirm({
      title: tv("Use “{{name}}” for every signature?", { name: tpl.name }),
      body: tr("Everyone's signature changes to this layout on their next email. The motto carries over."),
      confirmLabel: tr("Use This Layout"),
      cancelLabel: tr("Keep the Current One"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.updateSignatureTemplate(tpl.signature_template_id, { is_default: true });
      toast.success(tr("Signature layout updated"));
      reload();
    } catch (err) {
      // Said once (audit S16): it was this toast AND the shell's banner.
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  if (error) return <ErrorState message={error} />;
  if (data === null) return <SkeletonTable />;

  const mottoText =
    (current && typeof current.copy_en?.motto === "string" && current.copy_en.motto) ||
    (current && typeof current.copy_fr?.motto === "string" && current.copy_fr.motto) ||
    "";
  const noticeText =
    (current && typeof current.copy_en?.notice === "string" && current.copy_en.notice) ||
    (current && typeof current.copy_fr?.notice === "string" && current.copy_fr.notice) ||
    "";

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label={tr("Layout")}>
        <Select
          value={current?.signature_template_id ?? ""}
          disabled={busy || layouts.length === 0 || !mayEdit}
          onChange={(e) => void choose(e.target.value)}
        >
          {/* Only when nothing is in force, which is a company with no default
              at all: say so in the control rather than show a layout as chosen
              that is not. */}
          {!current && <option value="">{tr("Choose a layout")}</option>}
          {layouts.map((t) => (
            <option key={t.signature_template_id} value={t.signature_template_id}>
              {t.is_system ? trc(t.name, "signature") : t.name}
            </option>
          ))}
        </Select>
      </Field>

      <Field label={tr("Motto")}>
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm" title={mottoText || undefined}>
            {mottoText || <span className="text-muted-foreground">{tr("No motto")}</span>}
          </span>
          {mayEdit && (
            <Button
              size="sm"
              variant="outline"
              disabled={!current}
              onClick={() => current && setMotto(current)}
            >
              {tr("Edit Motto")}
            </Button>
          )}
        </div>
      </Field>

      <Field label={trc("Notices", "signature")}>
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm" title={noticeText || undefined}>
            {noticeText || <span className="text-muted-foreground">{tr("No notice")}</span>}
          </span>
          {mayEdit && (
            <Button
              size="sm"
              variant="outline"
              disabled={!current}
              onClick={() => current && setNotices(current)}
            >
              {tr("Edit Notices")}
            </Button>
          )}
        </div>
      </Field>

      <Field label={tr("Addresses")}>
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 text-sm text-muted-foreground">
            {tr("From the company record")}
          </span>
          {mayEdit && (
            <Button size="sm" variant="outline" onClick={() => setAddresses(true)}>
              {tr("Choose Addresses")}
            </Button>
          )}
        </div>
      </Field>

      {notices && (
        <NoticesModal template={notices} onClose={() => setNotices(null)} onSaved={reload} />
      )}
      {addresses && <AddressesModal onClose={() => setAddresses(false)} onSaved={reload} />}

      {motto && (
        <MottoModal
          template={motto}
          onClose={() => setMotto(null)}
          onSaved={reload}
        />
      )}
      {confirmDialog}
    </div>
  );
}

export default TemplatesTab;

/**
 * The tenant's own wording for recruitment emails.
 *
 * Each template exists in English and French. A template nobody has edited is
 * the default shipped with the product; saving makes it the tenant's own, and
 * Restore Default deletes that and goes back. Fields such as {{first_name}}
 * are filled in for each candidate when the email is opened in the composer.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Pill } from "@/components/ui/pill";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useResource, errMsg } from "@/lib/use-resource";
import { dateFmt } from "@/lib/format";
import * as api from "@/lib/candidate-api";
import { RichEditor, type RichEditorHandle } from "./rich-text";

export function TemplateEditor({ onClose }: { onClose: () => void }) {
  const data = useResource(() => api.listTemplates(), []);
  const [key, setKey] = React.useState("acknowledgement");
  const [lang, setLang] = React.useState<"en" | "fr">("en");
  const [subject, setSubject] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const ref = React.useRef<RichEditorHandle>(null);
  const [confirm, confirmDialog] = useConfirm();
  const toast = useToast();

  const tpl = (data.data?.templates || []).find((t) => t.key === key) || null;
  const body = tpl ? tpl[lang] : null;
  // Remount the editor on every template or language switch, so it opens on
  // that template's own body rather than the last one typed.
  const editorKey = `${key}:${lang}:${body?.updated_at || "default"}:${data.data ? "1" : "0"}`;
  React.useEffect(() => setSubject(body?.subject || ""), [body?.subject, editorKey]);

  async function save() {
    setBusy(true);
    try {
      await api.saveTemplate(key, lang, { subject: subject.trim(), body_html: ref.current?.getHtml() || "" });
      toast.success(tr("Template saved."));
      data.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    const ok = await confirm({
      title: tr("Restore the default wording?"),
      body: tr("Your edits to this template, in this language, are replaced by the wording the product ships with."),
      confirmLabel: tr("Restore Default"),
      cancelLabel: tr("Keep Mine"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.resetTemplate(key, lang);
      toast.success(tr("Default restored."));
      data.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  function insertField(field: string) {
    ref.current?.insert(`{{${field}}}`);
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="wide"
      title={tr("Email Templates")}
      description={tr("The wording recruiters start from when they email a candidate. Fields in double braces are filled in for each candidate, and every email is still opened in the composer to be checked before it is sent.")}
      footer={
        <>
          {body?.customised && (
            <Button variant="ghost" disabled={busy} onClick={() => void reset()}>
              {tr("Restore Default")}
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            {tr("Close")}
          </Button>
          <Button loading={busy} disabled={busy || !subject.trim()} onClick={() => void save()}>
            {tr("Save Template")}
          </Button>
        </>
      }
    >
      {confirmDialog}
      {data.loading && <LoadingRow />}
      {data.error && <ErrorState message={data.error} />}
      {tpl && body && (
        <div className="space-y-4" data-saved-in-place>
          <div className="flex flex-wrap items-end gap-3">
            <Field label={tr("Template")} htmlFor="tpl-key" className="min-w-0 flex-1">
              <Select id="tpl-key" value={key} onChange={(e) => setKey(e.target.value)}>
                {(data.data?.templates || []).map((t) => (
                  <option key={t.key} value={t.key}>
                    {lang === "fr" ? t.label.fr : tr(t.label.en)}
                  </option>
                ))}
              </Select>
            </Field>
            <Segmented
              label={tr("Language")}
              value={lang}
              onChange={setLang}
              options={[
                { value: "en", label: "English" },
                { value: "fr", label: "Français" },
              ]}
            />
            {body.customised ? (
              <Pill tone="blue">
                {body.updated_at
                  ? tv("Edited {{date}}", { date: dateFmt(body.updated_at) })
                  : tr("Edited")}
              </Pill>
            ) : (
              <Pill tone="mute">{tr("Default")}</Pill>
            )}
          </div>
          <Field label={tr("Subject")} htmlFor="tpl-subject">
            <Input id="tpl-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </Field>
          <div className="space-y-1.5">
            <span className="text-sm font-medium text-foreground">{tr("Body")}</span>
            <RichEditor key={editorKey} ref={ref} ariaLabel={tr("Template body")} initialHtml={body.body_html} minHeight="14rem" />
          </div>
          <div>
            <div className="micro mb-1">{tr("Insert a Field")}</div>
            <div className="flex flex-wrap gap-1.5">
              {(data.data?.fields || []).map((f) => (
                <button
                  key={f.key}
                  type="button"
                  className="chip"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertField(f.key)}
                  title={`{{${f.key}}}`}
                >
                  {lang === "fr" ? f.fr : tr(f.en)}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}

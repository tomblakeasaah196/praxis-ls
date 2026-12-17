/**
 * Request Costing (ENG-04): Sales asks Operations to price one of the
 * company's open requests, before any operations file exists.
 *
 * What it asks: which request, by when (two working days at 17:00 by default),
 * who prices it (Operations as a team, or one officer), who else is told, a
 * note, and the file fields the request's service requires. Those fields are
 * asked HERE, once, because the file the win opens is made from them: nothing
 * is typed twice, and Operations price what the file will carry.
 *
 * Every payload is parsed with the API's own `@shared` costingRequest shape.
 */
import * as React from "react";
import { tr, currentLocale } from "@/lib/i18n";
import { errMsg, useResource } from "@/lib/use-resource";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select as NativeSelect } from "@/components/ui/modal";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { DateTimeField } from "@/components/ui/datetime-field";
import { SearchSelect } from "@/components/ui/search-select";
import { DetailFieldGroups, missingRequired, type DetailValues } from "@/features/operations/detail-fields";
import type { RequestCard } from "@/lib/lead-api";
import {
  costingFileForm,
  costingOfficers,
  defaultDeadline,
  requestCosting,
  type CostingRequest,
} from "@/lib/costing-request-api";
import { ApiError } from "@/lib/api-client";

const requestText = (r: RequestCard) => [r.public_ref, r.title].filter(Boolean).join(" · ") || tr("Request");

export function RequestCostingDialog({
  open,
  requests,
  initialRequestId,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** The company's open requests with no live costing ask. */
  requests: RequestCard[];
  initialRequestId?: string | null;
  onClose: () => void;
  onSaved: (row: CostingRequest) => void;
}) {
  const [requestId, setRequestId] = React.useState("");
  const [dueAt, setDueAt] = React.useState("");
  const [assignedTo, setAssignedTo] = React.useState("");
  const [watchers, setWatchers] = React.useState<{ id: string; name: string }[]>([]);
  const [note, setNote] = React.useState("");
  const [values, setValues] = React.useState<DetailValues>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]> | null>(null);
  const lang = currentLocale().startsWith("fr") ? "fr" : "en";

  React.useEffect(() => {
    if (!open) return;
    const first = initialRequestId && requests.some((r) => r.quote_request_id === initialRequestId)
      ? initialRequestId
      : requests.length === 1
        ? requests[0].quote_request_id
        : "";
    setRequestId(first);
    setDueAt(defaultDeadline());
    setAssignedTo("");
    setWatchers([]);
    setNote("");
    setError(null);
    setFieldErrors(null);
  }, [open, initialRequestId, requests]);

  const officers = useResource(() => (open ? costingOfficers() : Promise.resolve([])), [open]);
  const form = useResource(
    () => (open && requestId ? costingFileForm(requestId, lang) : Promise.resolve(null)),
    [open, requestId, lang],
  );
  React.useEffect(() => {
    setValues(form.data?.values || {});
  }, [form.data]);

  const missing = missingRequired(form.data?.form || null, values);

  async function save() {
    if (!requestId) return setError(tr("Pick the request to price."));
    if (missing.length) {
      setError(`${tr("Fill in the required file fields")}: ${missing.map((f) => f.label).join(", ")}`);
      return;
    }
    setBusy(true);
    setError(null);
    setFieldErrors(null);
    try {
      const row = await requestCosting({
        quote_request_id: requestId,
        due_at: dueAt,
        assigned_to: assignedTo || null,
        watcher_ids: watchers.map((w) => w.id),
        note: note.trim() || undefined,
        file_details: values,
      });
      onSaved(row);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fields) setFieldErrors(e.fields as Record<string, string[]>);
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={tr("Request Costing")}
      description={tr("Operations price the request in the Costing editor and send it back to you.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={busy || !requestId}>
            {tr("Send to Operations")}
          </Button>
        </div>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr("Request")} required className="sm:col-span-2">
          <NativeSelect value={requestId} onChange={(e) => setRequestId(e.target.value)}>
            {requests.length !== 1 ? <option value="">{tr("Pick a request")}</option> : null}
            {requests.map((r) => (
              <option key={r.quote_request_id} value={r.quote_request_id}>
                {requestText(r)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={tr("Needed By")} required>
          <DateTimeField value={dueAt} onChange={setDueAt} required />
        </Field>
        <Field label={tr("Send To")} about={tr("Operations as a team: anyone who prices costings can take it.")}>
          <NativeSelect value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} disabled={officers.loading}>
            <option value="">{tr("Operations")}</option>
            {(officers.data || []).map((o) => (
              <option key={o.user_id} value={o.user_id}>
                {o.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={tr("Also Tell")} className="sm:col-span-2" about={tr("They are told when the costing is ready.")}>
          <div className="space-y-2">
            <SearchSelect
              path="/users"
              label={tr("Also Tell")}
              value={null}
              placeholder={tr("Add a colleague")}
              getKey={(u) => String(u.user_id)}
              getLabel={(u) => String(u.full_name || u.email || "")}
              filter={(u) => !watchers.some((w) => w.id === String(u.user_id))}
              onSelect={(u) =>
                setWatchers((list) =>
                  list.length >= 20 ? list : [...list, { id: String(u.user_id), name: String(u.full_name || u.email || "") }],
                )
              }
            />
            {watchers.length ? (
              <ul className="flex flex-wrap gap-2">
                {watchers.map((w) => (
                  <li key={w.id}>
                    <Pill tone="mute">
                      {w.name}
                      <button
                        type="button"
                        className="ml-1 text-muted-foreground hover:text-foreground"
                        aria-label={`${tr("Remove")} ${w.name}`}
                        onClick={() => setWatchers((list) => list.filter((x) => x.id !== w.id))}
                      >
                        ×
                      </button>
                    </Pill>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </Field>
        <Field label={tr("Note")} className="sm:col-span-2">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={3} />
        </Field>
      </div>

      {requestId ? (
        <section className="mt-5 space-y-3" aria-label={tr("File Details")}>
          <p className="text-sm font-semibold text-foreground">{tr("File Details")}</p>
          {form.loading ? (
            <LoadingRow label={tr("Loading…")} />
          ) : form.error ? (
            <ErrorState message={form.error} />
          ) : form.data?.form && form.data.form.groups.length ? (
            <DetailFieldGroups
              groups={form.data.form.groups}
              values={values}
              errors={fieldErrors}
              onChange={(key, value) => setValues((v) => ({ ...v, [key]: value }))}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{tr("This service asks for no file details.")}</p>
          )}
        </section>
      ) : null}
      {error ? <ErrorState message={error} /> : null}
    </Dialog>
  );
}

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
 * WHAT IS TYPED STAYS (CST-01). The form is seeded once per opening, never by
 * the list the lead page rebuilds on every background refresh, and a file
 * field typed here is kept over a refreshed copy of the request.
 *
 * IT NEVER GOES TO NOBODY (CST-03). When nobody on the Operations team can
 * price, the form says so before it is sent and asks for a person; the API
 * refuses the same request.
 *
 * Every payload is parsed with the API's own `@shared` costingRequest shape.
 */
import * as React from "react";
import { tr, tv, currentLocale } from "@/lib/i18n";
import { errMsg, useResource } from "@/lib/use-resource";
import { useSeedOnOpen } from "@/lib/use-seed-on-open";
import { useRevealInvalid } from "@/lib/use-reveal-invalid";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/modal";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Pill } from "@/components/ui/pill";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { DateTimeField } from "@/components/ui/datetime-field";
import { SearchSelect } from "@/components/ui/search-select";
import { DetailFieldGroups, missingRequired, type DetailValues } from "@/features/operations/detail-fields";
import type { RequestCard } from "@/lib/lead-api";
import {
  costingFileForm,
  defaultDeadline,
  requestCosting,
  whoCanPrice,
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
  /** The request as it was picked: it stays named if a refresh drops it from the list. */
  const [picked, setPicked] = React.useState<RequestCard | null>(null);
  const [dueAt, setDueAt] = React.useState("");
  const [assignedTo, setAssignedTo] = React.useState("");
  const [watchers, setWatchers] = React.useState<{ id: string; name: string }[]>([]);
  const [note, setNote] = React.useState("");
  /** File fields typed here, by request: laid over what the request already holds. */
  const [typed, setTyped] = React.useState<Record<string, DetailValues>>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const { formRef, reveal } = useRevealInvalid<HTMLDivElement>();
  const lang = currentLocale().startsWith("fr") ? "fr" : "en";

  function pickRequest(id: string) {
    setRequestId(id);
    setPicked(requests.find((r) => r.quote_request_id === id) || null);
    setFieldErrors({});
    setError(null);
  }

  useSeedOnOpen(open, initialRequestId, () => {
    const wanted = requests.find((r) => r.quote_request_id === initialRequestId);
    pickRequest((wanted || (requests.length === 1 ? requests[0] : null))?.quote_request_id || "");
    setDueAt(defaultDeadline());
    setAssignedTo("");
    setWatchers([]);
    setNote("");
    setTyped({});
  });

  const pricing = useResource(() => (open ? whoCanPrice() : Promise.resolve(null)), [open]);
  const people = pricing.data?.officers || [];
  // Only once the answer is in: while it loads, or if it failed, the API decides.
  const teamEmpty = pricing.data?.team_empty === true;
  const admins = (pricing.data?.can_grant || []).slice(0, 3).map((g) => g.name).join(", ");

  const form = useResource(
    () => (open && requestId ? costingFileForm(requestId, lang) : Promise.resolve(null)),
    [open, requestId, lang],
  );
  const values: DetailValues = { ...(form.data?.values || {}), ...(typed[requestId] || {}) };
  const options = picked && !requests.some((r) => r.quote_request_id === picked.quote_request_id) ? [...requests, picked] : requests;

  /**
   * A field that is being answered is no longer marked. Once the last one is,
   * the line beside Send goes too: it asked for nothing any more (CST-05).
   */
  const clear = (key: string) => {
    if (!fieldErrors[key]) return;
    const left = Object.fromEntries(Object.entries(fieldErrors).filter(([k]) => k !== key));
    setFieldErrors(left);
    if (!Object.keys(left).length) setError(null);
  };
  const refuse = (errors: Record<string, string[]>, message: string) => {
    setFieldErrors(errors);
    setError(message);
    reveal();
  };

  /** What stops this from being sent, field by field, in the order they are shown. */
  function check(): Record<string, string[]> {
    const found: Record<string, string[]> = {};
    if (!requestId) found.quote_request_id = [tr("Pick the request to price.")];
    if (!dueAt) found.due_at = [tr("Give a date and time.")];
    if (teamEmpty && !assignedTo) {
      found.assigned_to = [people.length ? tr("Pick the person who prices it.") : tr("Nobody can price a costing yet.")];
    }
    for (const f of missingRequired(form.data?.form || null, values)) {
      found[f.key] = [tv("{{field}} is required.", { field: f.label })];
    }
    return found;
  }

  async function save() {
    const found = check();
    if (Object.keys(found).length) return refuse(found, tr("Fill in the marked fields."));
    setBusy(true);
    setError(null);
    setFieldErrors({});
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
      refuse(e instanceof ApiError && e.fields ? (e.fields as Record<string, string[]>) : {}, errMsg(e));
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
        // The reason sits beside the button: at the foot of a long form it was
        // out of sight, and Send looked dead (CST-06).
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          {error ? (
            <p role="alert" className="mr-auto min-w-0 flex-1 basis-56 text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={busy || (Boolean(requestId) && form.loading)}>
            {tr("Send to Operations")}
          </Button>
        </div>
      }
    >
      <div ref={formRef}>
        {teamEmpty ? (
          <Callout
            tone="warn"
            className="mb-4"
            title={people.length ? tr("Nobody on the Operations team can price costings yet.") : tr("Nobody can price a costing yet.")}
          >
            {people.length
              ? admins
                ? tv("Pick a person under Send To, or ask {{names}} to give someone that right.", { names: admins })
                : tr("Pick a person under Send To.")
              : admins
                ? tv("Ask {{names}} to give someone that right.", { names: admins })
                : tr("Ask the person who manages access to give someone that right.")}
          </Callout>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Request")} required error={fieldErrors.quote_request_id?.[0]} className="sm:col-span-2">
            <Select value={requestId} onChange={(e) => pickRequest(e.target.value)}>
              {options.length !== 1 || !requestId ? <option value="">{tr("Pick a request")}</option> : null}
              {options.map((r) => (
                <option key={r.quote_request_id} value={r.quote_request_id}>
                  {requestText(r)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Needed By")} required error={fieldErrors.due_at?.[0]}>
            <DateTimeField
              value={dueAt}
              onChange={(v) => {
                setDueAt(v);
                if (v) clear("due_at");
              }}
              required
            />
          </Field>
          <Field
            label={tr("Send To")}
            required={teamEmpty}
            about={tr("Operations as a team: anyone who prices costings can take it.")}
            error={fieldErrors.assigned_to?.[0]}
          >
            <Select
              value={assignedTo}
              onChange={(e) => {
                setAssignedTo(e.target.value);
                clear("assigned_to");
              }}
              disabled={pricing.loading}
            >
              <option value="">{teamEmpty ? tr("Pick a person") : tr("Operations")}</option>
              {people.map((o) => (
                <option key={o.user_id} value={o.user_id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Also Tell")} className="sm:col-span-2" about={tr("They are told now and again when the costing is ready, by notification and by chat.")}>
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
                clientId={form.data.client_id}
                onChange={(key, value) => {
                  setTyped((t) => ({ ...t, [requestId]: { ...(t[requestId] || {}), [key]: value } }));
                  clear(key);
                }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">{tr("This service asks for no file details.")}</p>
            )}
          </section>
        ) : null}
      </div>
    </Dialog>
  );
}

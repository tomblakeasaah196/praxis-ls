/**
 * TURNING AN EMAIL INTO A RECORD (§7.7).
 *
 * "This is a new enquiry" → a lead, a quote request, a ticket, a task, a
 * purchase requisition. Six targets, each owned by a different module.
 *
 * ── THIS DIALOG PREVIEWS. IT DOES NOT CREATE. ───────────────────────────────
 *
 * Q23 = B: always confirm. `POST /threads/:id/convert` returns a PREFILL and a
 * duplicate list and writes nothing. The record is created by the target module,
 * under its own rights, from a form the operator reviewed. `target_module` comes
 * back so this dialog can say whose rights govern — a warehouse operator who
 * cannot create a supplier requisition should learn that here, not after
 * filling in a form.
 *
 * ── DUPLICATES LEAD, AND ATTACHING IS THE PRIMARY ACTION ────────────────────
 *
 * §7.7: when something already matches, the dialog "leads with 'already a lead
 * — attach this email to it?' and makes Create new the SECONDARY action."
 *
 * The reason is that the failure this prevents is silent. Nobody notices they
 * created the fourth record for Camrail; they notice six weeks later when the
 * pipeline is wrong and three salespeople have been calling the same company.
 * By then the merge is manual. So the button order is the control, and the
 * server decides it — `primary_action` is read here, not inferred from
 * `duplicates.length`, because the rule about which signals count as "the same
 * company" belongs to Master Data's detector rather than to this file.
 */
import * as React from "react";
import { Link } from "react-router-dom";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { Select } from "@/components/ui/modal";
import { LoadingRow, ErrorState } from "@/components/ui/states";
import { reportActionError } from "@/lib/action-error";
import { columnLabel } from "@/lib/field-names";
import { percentFmt, smartCell } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { useCan } from "@/lib/route-access";
import { moduleName } from "@/lib/access-api";
import * as api from "@/lib/mail-api";

/**
 * The six targets, each with the module whose `create` the record is made
 * under: the same map as `convert.service.TARGETS`, which is what the server
 * reports back as `target_module`. Here so the list offers only what this
 * person may create, BEFORE a preview is asked for (audit M5). A ticket needs
 * no grant: every signed-in person may raise one.
 *
 * `area` names where it is made when no module does.
 */
const TARGETS: { value: api.ConvertTarget; label: string; module: string | null; area?: string }[] = [
  { value: "lead", label: "A New Lead", module: "MOD-20" },
  { value: "quote_request", label: "A Quote Request", module: "MOD-20" },
  { value: "enquiry", label: "An Enquiry", module: "MOD-25" },
  { value: "ticket", label: "A Support Ticket", module: null, area: "Support" },
  { value: "task", label: "A Task", module: "MOD-00A" },
  { value: "purchase_requisition", label: "A Purchase Request", module: "MOD-62" },
];

/** Where the operator lands to actually create it, carrying the prefill. */
function createHref(threadId: string, preview: api.ConvertPreview): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(preview.prefill || {})) {
    if (v === null || v === undefined || v === "") continue;
    q.set(k, String(v));
  }
  q.set("from_mail", "1");
  // The thread the record comes from: the create page posts it back to
  // `recordConverted` after saving, which is what tells the thread what it
  // became. Without it the record exists but the email never learns.
  q.set("mail_thread", threadId);
  const sep = preview.target_route.includes("?") ? "&" : "?";
  return `${preview.target_route}${sep}${q.toString()}`;
}

export function ConvertDialog({
  threadId,
  onClose,
  onConverted,
}: {
  threadId: string;
  onClose: () => void;
  /** Fires after the thread has been told what it became, so the chip refreshes. */
  onConverted: () => void;
}) {
  // Attaching records what the thread became: POST /mail/threads/:id/converted,
  // MOD-72 `edit`. A new record is created in the module the preview names,
  // under that module's `create`.
  const can = useCan("MOD-72");
  // Only what this person may create (audit M5). Every option used to be
  // offered, and the refusal came on the form's Save.
  const offered = TARGETS.filter((t) => t.module === null || can("create", t.module));
  const [target, setTarget] = React.useState<api.ConvertTarget>(offered[0]?.value ?? "ticket");
  const [preview, setPreview] = React.useState<api.ConvertPreview | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const chosen = TARGETS.find((t) => t.value === target);
  const where = chosen?.module ? moduleName(chosen.module, chosen.module) : tr(chosen?.area || "Support");

  React.useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    api
      .convertPreview(threadId, target)
      .then((p) => { if (live) setPreview(p); })
      .catch((err) => { if (live) setError((err as { message?: string })?.message || tr("Could not preview that.")); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [threadId, target]);

  async function attach(id: string) {
    try {
      await api.recordConverted(threadId, `${target}:${id}`);
      onConverted();
      onClose();
    } catch (err) {
      reportActionError(err);
    }
  }

  const attachFirst = preview?.primary_action === "ATTACH_EXISTING";
  // A malformed preview must degrade to "no duplicates", never to the error
  // boundary: `.map` on a non-array is what used to throw "Something went
  // wrong" over this whole dialog.
  const dups = Array.isArray(preview?.duplicates) ? preview.duplicates : [];

  // The thread learns what it became when the target module reports back.
  // Recording it optimistically here would leave a thread claiming a lead that
  // the operator abandoned on the next screen.
  const createButton = preview && (preview.target_module === null || can("create", preview.target_module)) ? (
    <Link to={createHref(threadId, preview)} onClick={onClose}>
      <Button size="sm" variant={attachFirst ? "outline" : "default"}>
        {tr("Create a New One")}
      </Button>
    </Link>
  ) : null;

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      /* The same name as the menu item that opens it (audit M14). Where it is
         made is named, not keyed, and sits behind the ⓘ (M5, M16). */
      title={tr("Turn Into a Record")}
      description={tv("This opens {{module}} with the details filled in. Nothing is created until you save it there.", { module: where })}
    >
      <div className="space-y-3">
        <Select
          value={target}
          onChange={(e) => setTarget(e.target.value as api.ConvertTarget)}
          aria-label={tr("What this should become")}
        >
          {offered.map((t) => (
            <option key={t.value} value={t.value}>{tr(t.label)}</option>
          ))}
        </Select>

        {loading && <LoadingRow label={tr("Reading the thread…")} />}
        {error && <ErrorState message={error} />}

        {preview && !loading && (
          <>
            {/* Duplicates FIRST when the server says so. The order is the
                control — see the header. */}
            {attachFirst && dups.length > 0 && (
              <Callout tone="warn" title={tr("This may already exist.")}>
                {serverWords(preview.hint) || tr("Attach this email to the existing record instead of making another.")}
              </Callout>
            )}

            {dups.length > 0 && (
              <ul className="space-y-1">
                {dups.map((d) => (
                  <li
                    key={d.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card/40 px-3 py-2"
                  >
                    <span className="flex items-center gap-2 text-sm">
                      {d.name || (typeof d.ref === "string" && d.ref) || d.id}
                      {typeof d.score === "number" && (
                        <Pill tone={d.score >= 85 ? "ok" : "warn"}>{tv("{{percent}} match", { percent: percentFmt(Math.round(d.score)) })}</Pill>
                      )}
                    </span>
                    {can("edit") && (
                      <Button
                        size="sm"
                        variant={attachFirst ? "default" : "outline"}
                        onClick={() => attach(d.id)}
                      >
                        {tr("Attach to This")}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}

            <div className="rounded-lg border border-border px-3 py-2">
              <p className="mb-1 text-xs font-medium text-muted-foreground">
                {tr("What will be filled in")}
              </p>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                {Object.entries(preview.prefill || {})
                  .filter(([, v]) => v !== null && v !== undefined && v !== "")
                  .map(([k, v]) => (
                    <React.Fragment key={k}>
                      <dt className="text-muted-foreground">{columnLabel(k)}</dt>
                      <dd className="num text-right">{k === "source" ? tr("Email") : smartCell(v)}</dd>
                    </React.Fragment>
                  ))}
              </dl>
            </div>

            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={onClose}>{tr("Cancel")}</Button>
              {createButton}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

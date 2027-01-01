/**
 * Writes a purchase request: a new one, or a draft written again, before it is
 * sent or after it came back refused. Procurement, My Requests and a mail turned
 * into a request all use it; `save` says where it goes.
 */
import * as React from "react";
import { DictionaryItemSelect } from "@/components/catalogue-select";
import { DepartmentSelect, type DepartmentValue } from "@/components/department-select";
import { Button } from "@/components/ui/button";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/procurement-api";
import { errMsg } from "@/lib/use-resource";

type PrLine = {
  dictionary_item_id: string;
  label: string;
  qty: string;
  unit_price: string;
};
/** A line somebody started: anything typed on it, so nothing they wrote is
 *  dropped in silence when they save. The quantity opens at 1 and says nothing. */
const started = (l: PrLine) => !!l.dictionary_item_id || l.unit_price !== "" || (l.qty !== "1" && l.qty !== "");
const blankPrLine = (): PrLine => ({
  dictionary_item_id: "",
  label: "",
  qty: "1",
  unit_price: "",
});

/** A draft as the form takes it: Procurement reads its figures as numbers, My Requests as the database writes them. */
type Draft = Pick<api.PurchaseRequest, "pr_id" | "scope_id" | "department" | "justification"> & {
  lines?: { dictionary_item_id: string | null; label?: string | null; qty?: number | string | null; unit_price?: number | string | null }[];
};
type Body = Omit<api.PurchaseRequestInput, "requested_by">;
const held = (l: NonNullable<Draft["lines"]>[number]): PrLine => ({
  dictionary_item_id: l.dictionary_item_id || "",
  label: l.label || "",
  qty: String(Number(l.qty ?? 1)),
  unit_price: Number(l.unit_price) ? String(Number(l.unit_price)) : "",
});

export function PrForm({
  onClose,
  onSaved,
  initial,
  request,
  save = (body) => (request ? api.updatePurchaseRequest(request.pr_id, body) : api.createPurchaseRequest(body)),
}: {
  onClose: () => void;
  /** Receives the request's id, so callers can link back to one just made. */
  onSaved: (id?: string | null) => void;
  /** Seed for the justification (mail conversion). */
  initial?: { justification?: string | null } | null;
  /** The draft written again. Left out for a new one. */
  request?: Draft | null;
  /** Where the request goes: Procurement's register (the default), or My
   *  Requests, which raises it in the signed-in person's own name (TRX-70). */
  save?: (body: Body) => Promise<api.PurchaseRequest>;
}) {
  // Department is a scope (0490) — carries both the reference and the display
  // snapshot the API stores beside it.
  const [dept, setDept] = React.useState<DepartmentValue>({
    scope_id: request?.scope_id || null,
    department: request?.department || null,
  });
  // The form mounts fresh on every open, so initial state is the seed.
  const [justification, setJustification] = React.useState(request?.justification || initial?.justification || "");
  const [lines, setLines] = React.useState<PrLine[]>(() => (request?.lines?.length ? request.lines.map(held) : [blankPrLine()]));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // What is missing is said on the form, once the person has tried to save: a
  // request for nothing, or with no reason, leaves its approver nothing to
  // decide on.
  const [tried, setTried] = React.useState(false);
  const noReason = !justification.trim();
  const itemsProblem = !lines.some((l) => l.dictionary_item_id)
    ? tr("Choose at least one item to buy.")
    : lines.some((l) => started(l) && !l.dictionary_item_id)
      ? tr("Choose the item on every line, or remove the line.")
      : lines.some((l) => l.dictionary_item_id && !(Number(l.qty) > 0))
        ? tr("Enter a quantity above zero on every line.")
        : null;
  const setLine = (i: number, patch: Partial<PrLine>) =>
    setLines((s) => s.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    if (noReason || itemsProblem) return;
    setBusy(true);
    setError(null);
    try {
      const cleaned = lines
        .filter((l) => l.dictionary_item_id)
        .map((l) => ({
          dictionary_item_id: l.dictionary_item_id,
          label: l.label,
          qty: Number(l.qty) || 1,
          unit_price: Number(l.unit_price) || 0,
        }));
      const saved = await save({
        // Emptied on one that had a department, it has none any more.
        scope_id: dept.scope_id || (request ? null : undefined),
        department: dept.department || (request ? "" : undefined),
        justification: justification.trim(),
        lines: cleaned,
      });
      onSaved(saved?.pr_id || null);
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
      title={request ? tr("Edit Purchase Request") : tr("New Purchase Request")}
      description={tr("Say what to buy and why. Your approvers decide, then Procurement orders it.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field
          label={tr("Department")}
          hint={tr("From your organisation chart: People & HR › Organisation.")}
          htmlFor="pr-department"
        >
          <DepartmentSelect id="pr-department" value={dept} onChange={setDept} />
        </Field>
        <Field
          label={tr("Justification")}
          required
          error={tried && noReason ? tr("Say why this is needed.") : undefined}
        >
          <Input
            value={justification}
            onChange={(e) => setJustification(e.target.value)}
            placeholder={tr("Why this is needed")}
          />
        </Field>
        <div className="space-y-2">
          <div className="micro">{trc("Items", "purchase")}</div>
          {lines.map((l, i) => (
            <div
              key={i}
              className="grid grid-cols-[1fr_70px_110px_auto] items-center gap-2"
            >
              <DictionaryItemSelect
                value={l.dictionary_item_id}
                valueLabel={l.label}
                onPick={(id, label) =>
                  setLine(i, { dictionary_item_id: id, label })
                }
              />
              <Input
                type="number"
                min="0"
                step="any"
                className="num text-right"
                value={l.qty}
                onChange={(e) => setLine(i, { qty: e.target.value })}
                placeholder={tr("Qty")}
                aria-label={tv("Quantity, line {{n}}", { n: i + 1 })}
              />
              <Input
                type="number"
                min="0"
                step="any"
                className="num text-right"
                value={l.unit_price}
                onChange={(e) => setLine(i, { unit_price: e.target.value })}
                placeholder={tr("Unit (XAF)")}
                aria-label={tv("Unit price in XAF, line {{n}}", { n: i + 1 })}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={tv("Remove line {{n}}", { n: i + 1 })}
                onClick={() =>
                  setLines((s) =>
                    s.length > 1 ? s.filter((_, idx) => idx !== i) : s,
                  )
                }
              >
                ✕
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setLines((s) => [...s, blankPrLine()])}
          >
            {tr("Add item")}
          </Button>
          {tried && itemsProblem && (
            <p role="alert" className="text-sm text-[rgb(var(--bad))]">
              {itemsProblem}
            </p>
          )}
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy}
          onCancel={onClose}
          saveLabel={request ? tr("Save Changes") : tr("Create request")}
        />
      </form>
    </Modal>
  );
}

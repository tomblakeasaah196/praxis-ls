/**
 * Add or edit an authorised signatory on a treasury account.
 *
 * TD-08 (15/12/2026): a wrong date or limit used to mean Remove and Add again;
 * `editing` opens the same form on the row. TF-07: Effective From defaults to
 * the LOCAL day (`todayISO`), not `toISOString`'s UTC day, which in Douala is
 * yesterday until 01:00; and Effective To cannot be before it (the server
 * refuses it too).
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/ui/date-field";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { errMsg } from "@/lib/use-resource";
import { todayISO } from "@/lib/format";
import * as api from "@/lib/treasury-api";

/** Effective To before Effective From, both ISO days. */
export function datesOutOfOrder(from: string, to: string): boolean {
  return !!from && !!to && to < from;
}

export function SignatoryModal({
  open,
  onClose,
  accountId,
  currency,
  editing = null,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  accountId: string;
  currency: string;
  /** The row being corrected; null adds a new signatory. */
  editing?: api.TreasurySignatory | null;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [fullName, setFullName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [roleTitle, setRoleTitle] = React.useState("");
  const [sigType, setSigType] = React.useState<"PRIMARY" | "JOINT">("PRIMARY");
  const [ruleType, setRuleType] = React.useState<"SINGLE_SIGNATURE" | "JOINT_REQUIRED">("SINGLE_SIGNATURE");
  const [limit, setLimit] = React.useState("");
  const [effectiveFrom, setEffectiveFrom] = React.useState(todayISO());
  const [effectiveTo, setEffectiveTo] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setFullName(editing?.full_name ?? "");
    setEmail(editing?.email ?? "");
    setPhone(editing?.phone ?? "");
    setRoleTitle(editing?.role_title ?? "");
    setSigType(editing?.signatory_type ?? "PRIMARY");
    setRuleType(editing?.rule_type ?? "SINGLE_SIGNATURE");
    setLimit(editing?.limit_amount === null || editing?.limit_amount === undefined ? "" : String(editing.limit_amount));
    setEffectiveFrom(editing?.effective_from ? String(editing.effective_from).slice(0, 10) : todayISO());
    setEffectiveTo(editing?.effective_to ? String(editing.effective_to).slice(0, 10) : "");
    setNotes(editing?.notes ?? "");
    setError(null);
  }, [open, editing]);

  const badDates = datesOutOfOrder(effectiveFrom, effectiveTo);
  const missing = !fullName.trim() ? tr("Enter the Full Name.") : !effectiveFrom ? tr("Enter the Effective From date.") : null;

  async function submit() {
    setBusy(true);
    setError(null);
    const body = {
      full_name: fullName.trim(),
      email: email.trim() || null,
      phone: phone.trim() || null,
      role_title: roleTitle.trim() || null,
      signatory_type: sigType,
      rule_type: ruleType,
      limit_amount: limit ? Number(limit) : null,
      currency,
      effective_from: effectiveFrom,
      effective_to: effectiveTo || null,
      notes: notes.trim() || null,
    };
    try {
      if (editing) {
        await api.updateSignatory(accountId, editing.signatory_id, body);
        toast.success(tv("{{name}} updated", { name: body.full_name }));
      } else {
        await api.addSignatory(accountId, body);
        toast.success(tv("{{name}} added to the signatories", { name: body.full_name }));
      }
      onSaved();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? tr("Edit Authorised Signatory") : tr("Add Authorised Signatory")}
      description={tr("A person who may sign for this account at the bank, and the rule and limit they sign under.")}
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Full Name")} required>
            <Input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Jane Doe" />
          </Field>
          <Field label={tr("Role or Title")}>
            <Input value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} placeholder={tr("Managing Director")} />
          </Field>
          <Field label={tr("Email")}>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="jane@example.com" />
          </Field>
          <Field label={tr("Phone")}>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+237 6..." />
          </Field>
          <Field label={tr("Signatory Type")} required>
            <Select value={sigType} onChange={(e) => setSigType(e.target.value as "PRIMARY" | "JOINT")}>
              <option value="PRIMARY">{tr("Primary Signatory")}</option>
              <option value="JOINT">{tr("Joint Signatory")}</option>
            </Select>
          </Field>
          <Field label={tr("Signing Rule")} required>
            <Select value={ruleType} onChange={(e) => setRuleType(e.target.value as "SINGLE_SIGNATURE" | "JOINT_REQUIRED")}>
              <option value="SINGLE_SIGNATURE">{tr("Single Signature")}</option>
              <option value="JOINT_REQUIRED">{tr("Joint Signature Required")}</option>
            </Select>
          </Field>
          <Field label={tv("Spending Limit ({{currency}})", { currency })}>
            <Input type="number" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder={tr("Blank for no limit")} />
          </Field>
          <Field label={tr("Effective From")} required>
            <DateField value={effectiveFrom} onChange={setEffectiveFrom} />
          </Field>
          <Field label={tr("Effective To")} error={badDates ? tr("Effective To cannot be before Effective From.") : undefined}>
            <DateField value={effectiveTo} onChange={setEffectiveTo} min={effectiveFrom || undefined} />
          </Field>
          <Field label={tr("Notes")}>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          {missing && <span className="micro text-muted-foreground">{missing}</span>}
          <Button variant="outline" onClick={onClose} disabled={busy}>{tr("Cancel")}</Button>
          <Button onClick={submit} loading={busy} disabled={!!missing || badDates || busy}>
            {editing ? tr("Save Changes") : tr("Save Signatory")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * New or Edit treasury category: the dialog that lets a treasurer add a type
 * of account beyond the five built-in ones (Bank, Cash, Petty Cash, MTN MoMo,
 * Orange Money). Called from the account form's category picker ("Airtel
 * SmartCash arrives, add it") and from the Treasury page's category bar.
 *
 * Money audit of 15/12/2026 (TF-06, owner decision D8):
 *  - the heading account is PICKED from the class 5 heading accounts the chart
 *    holds (GET /treasury-categories/parents), not typed from memory;
 *  - the hints are plain words behind the ⓘ;
 *  - a save says so (toast);
 *  - `editing` opens the same form on a category the company added. Its code
 *    and kind stay as they are, and the server refuses to change its field
 *    groups or heading account once accounts use it (CATEGORY_LOCKED).
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/treasury-api";

type Kind = "BANK" | "CASH" | "MOMO";

/** The code the server accepts: capitals, digits, underscores, a letter first. */
export const codeOf = (typed: string) =>
  typed.trim().toUpperCase().replace(/[\s-]+/g, "_").replace(/[^A-Z0-9_]/g, "");

export function NewCategoryModal({
  open,
  onClose,
  onCreated,
  presetKind,
  editing = null,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (saved: api.TreasuryCategory) => void;
  /** When invoked from the account form ("Add MTN-like network"), pre-seed the
   *  kind and pre-check MoMo identity so the treasurer types only the code,
   *  label and heading account. */
  presetKind?: Kind;
  /** A category the company added, to rename or adjust. */
  editing?: api.TreasuryCategory | null;
}) {
  const isEdit = editing !== null && editing !== undefined;
  const toast = useToast();
  const [code, setCode] = React.useState("");
  const [label, setLabel] = React.useState("");
  const [legacyKind, setLegacyKind] = React.useState<Kind>(presetKind ?? "MOMO");
  const [parent, setParent] = React.useState("");
  const [reqCust, setReqCust] = React.useState(false);
  const [bankIdentity, setBankIdentity] = React.useState(false);
  const [momoIdentity, setMomoIdentity] = React.useState(presetKind === "MOMO");
  const [parents, setParents] = React.useState<api.CoaParent[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setCode(editing?.code ?? "");
    setLabel(editing?.label ?? "");
    setParent(editing?.coa_parent_code ?? "");
    setLegacyKind(editing?.legacy_kind ?? presetKind ?? "MOMO");
    setReqCust(editing?.requires_custodian ?? false);
    setBankIdentity(editing ? editing.is_bank_identity : presetKind === "BANK");
    setMomoIdentity(editing ? editing.is_momo_identity : (presetKind ?? "MOMO") === "MOMO");
    setError(null);
    let cancelled = false;
    api
      .listCategoryParents()
      .then((rows) => {
        if (!cancelled) setParents(rows);
      })
      .catch((e) => {
        if (!cancelled) {
          setParents([]);
          setError(errMsg(e));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, presetKind, editing]);

  // When the kind changes on a NEW category, prime the field groups to what
  // most categories of that kind carry; the treasurer can untick them.
  function pickKind(k: Kind) {
    setLegacyKind(k);
    setBankIdentity(k === "BANK");
    setMomoIdentity(k === "MOMO");
    if (k !== "CASH") setReqCust(false);
  }

  const missing = [
    !isEdit && !codeOf(code) ? tr("Code") : null,
    !label.trim() ? tr("Label") : null,
    !parent ? tr("Heading Account") : null,
  ].filter(Boolean) as string[];
  const canSubmit = missing.length === 0 && !busy;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const saved = isEdit
        ? await api.updateCategory(editing!.treasury_category_id, {
            label: label.trim(),
            coa_parent_code: parent,
            requires_custodian: reqCust,
            is_bank_identity: bankIdentity,
            is_momo_identity: momoIdentity,
          })
        : await api.createCategory({
            code: codeOf(code),
            label: label.trim(),
            legacy_kind: legacyKind,
            coa_parent_code: parent,
            requires_custodian: reqCust,
            is_bank_identity: bankIdentity,
            is_momo_identity: momoIdentity,
          });
      toast.success(
        isEdit
          ? tv("{{label}} saved", { label: saved.label || label.trim() })
          : tv("{{label}} category created", { label: saved.label || label.trim() }),
      );
      onCreated(saved);
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  // The current heading account stays choosable even if the chart no longer lists it.
  const parentRows = React.useMemo(() => {
    const rows = parents || [];
    if (parent && !rows.some((r) => r.code === parent)) return [{ code: parent, label_en: null, label_fr: null }, ...rows];
    return rows;
  }, [parents, parent]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEdit ? tr("Edit Treasury Category") : tr("New Treasury Category")}
      description={tr("A type of treasury account, such as Airtel SmartCash or a trust account. Each account of this type gets its own ledger account under the heading account chosen here.")}
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tr("Code")}
            required={!isEdit}
            about={tr("A short name the system keeps: capital letters, digits and underscores. It cannot change later.")}
          >
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onBlur={() => setCode((c) => codeOf(c))}
              placeholder="AIRTEL_SMART_CASH"
              disabled={isEdit}
            />
          </Field>
          <Field label={tr("Label")} required>
            <Input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Airtel SmartCash"
            />
          </Field>
          <Field
            label={tr("Kind")}
            required
            about={tr("Whether accounts of this type hold money at a bank, in cash, or on a Mobile Money wallet.")}
          >
            <Select
              value={legacyKind}
              onChange={(e) => pickKind(e.target.value as Kind)}
              disabled={isEdit}
            >
              <option value="BANK">{tr("Bank")}</option>
              <option value="CASH">{tr("Cash")}</option>
              <option value="MOMO">{tr("Mobile Money")}</option>
            </Select>
          </Field>
          <Field
            label={tr("Heading Account")}
            required
            htmlFor="treasury-category-parent"
            about={tr("The class 5 account of the chart that this type's ledger accounts sit under, for example 521 Banks or 571 Cash.")}
          >
            <Select
              id="treasury-category-parent"
              value={parent}
              onChange={(e) => setParent(e.target.value)}
              disabled={parents === null}
            >
              <option value="">{parents === null ? tr("Loading…") : tr("Choose a heading account")}</option>
              {parentRows.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.label_en || p.label_fr ? `${p.code} · ${p.label_en || p.label_fr}` : p.code}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <fieldset className="space-y-2 rounded-lg border p-3">
          <legend className="px-1 text-sm font-medium">{tr("Fields the Account Form Shows")}</legend>
          <Checkbox
            checked={bankIdentity}
            onCheckedChange={(v) => setBankIdentity(v === true)}
            label={tr("Bank details: bank name, branch, account number, IBAN, SWIFT")}
          />
          <Checkbox
            checked={momoIdentity}
            onCheckedChange={(v) => setMomoIdentity(v === true)}
            label={tr("Mobile Money details: network, number, till, agent")}
          />
          <Checkbox
            checked={reqCust}
            onCheckedChange={(v) => setReqCust(v === true)}
            disabled={legacyKind !== "CASH"}
            label={tr("A custodian who answers for the cash")}
          />
        </fieldset>
        {error && <ErrorState message={error} />}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          {missing.length > 0 && !busy && (
            <span className="micro text-muted-foreground" id="treasury-category-missing">
              {tv("Fill in {{fields}} first.", { fields: missing.join(", ") })}
            </span>
          )}
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button
            onClick={submit}
            loading={busy}
            disabled={!canSubmit}
            aria-describedby={missing.length > 0 ? "treasury-category-missing" : undefined}
          >
            {isEdit ? tr("Save Changes") : tr("Create Category")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

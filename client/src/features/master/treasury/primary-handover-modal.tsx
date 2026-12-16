/**
 * Deactivate the PRIMARY account (owner decision D1 of 15/12/2026, audit TD-01).
 *
 * The server refuses to deactivate the primary account of a category unless it
 * is told which active account takes over, or that there will be none
 * (`replacement_account_id` / `force_clear_primary`). The screen used to send
 * neither, so the button always failed. This asks the one question and sends
 * the answer.
 *
 * The candidates are the other ACTIVE accounts of the same category, which is
 * exactly what the server accepts.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/treasury-api";

/** The `<Select>` value that means "leave the category with no primary". */
export const NO_PRIMARY = "__none__";

export type Handover = { replacement_account_id?: string | null; force_clear_primary?: boolean };

export function PrimaryHandoverModal({
  open,
  account,
  onClose,
  onConfirm,
}: {
  open: boolean;
  account: Pick<api.TreasuryAccountRich, "treasury_account_id" | "label" | "category_id" | "category_label">;
  onClose: () => void;
  /** Sends the deactivation; the parent says what happened. */
  onConfirm: (handover: Handover) => Promise<void>;
}) {
  const [candidates, setCandidates] = React.useState<api.TreasuryAccountRich[] | null>(null);
  const [choice, setChoice] = React.useState<string>("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setChoice("");
    setError(null);
    setCandidates(null);
    api
      .listAccounts({ category_id: account.category_id || undefined, is_active: true, limit: 100 })
      .then((rows) => {
        if (cancelled) return;
        const others = (rows || []).filter(
          (r) => r.treasury_account_id !== account.treasury_account_id && r.is_active !== false,
        );
        setCandidates(others);
        if (others.length === 0) setChoice(NO_PRIMARY);
      })
      .catch((e) => {
        if (!cancelled) {
          setError(errMsg(e));
          setCandidates([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, account.category_id, account.treasury_account_id]);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(
        choice === NO_PRIMARY
          ? { force_clear_primary: true }
          : { replacement_account_id: choice },
      );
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
      title={tr("Deactivate the Primary Account")}
      description={tv(
        "{{label}} is the primary account of its category. Choose the account that takes over, or confirm that there will be none.",
        { label: account.label },
      )}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Keep It Active")}
          </Button>
          <Button variant="destructive" onClick={() => void submit()} loading={busy} disabled={!choice}>
            {tr("Deactivate Account")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <ErrorState message={error} />}
        {candidates === null ? (
          <LoadingRow />
        ) : (
          <Field label={tr("New Primary Account")} htmlFor="treasury-handover" required>
            <Select id="treasury-handover" value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="" disabled>
                {tr("Choose an account")}
              </option>
              {candidates.map((c) => (
                <option key={c.treasury_account_id} value={c.treasury_account_id}>
                  {c.label}
                </option>
              ))}
              <option value={NO_PRIMARY}>{tr("No primary account")}</option>
            </Select>
          </Field>
        )}
      </div>
    </Modal>
  );
}

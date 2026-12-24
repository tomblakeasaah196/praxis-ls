/**
 * Give a file to somebody: the small window behind "Person in Charge" on the
 * file itself, so handing a file over is not a trip through its whole form.
 */
import * as React from "react";
import { useAuth } from "@/app/auth/auth-context";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { errMsg } from "@/lib/use-resource";
import { aboutInCharge, InChargeSelect, type PickedPerson } from "./file-form-parts";

type InCharge = Pick<api.Dossier, "dossier_id" | "owner_ops_id" | "in_charge_name">;

export function InChargeDialog({ file, onClose, onSaved }: { file: InCharge; onClose: () => void; onSaved: () => void }) {
  const { user } = useAuth();
  const held = file.owner_ops_id ?? null;
  // Nobody yet: the reader's own name is suggested, as when a file is opened.
  const [person, setPerson] = React.useState<PickedPerson>(
    held
      ? { id: held, name: file.in_charge_name || "" }
      : user?.user_id
        ? { id: user.user_id, name: user.display_name || user.email }
        : null,
  );
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function save() {
    const next = person?.id ?? null;
    if (next === held) return onClose();
    setBusy(true);
    setError(null);
    try {
      await api.updateDossier(file.dossier_id, { owner_ops_id: next });
      onSaved();
      onClose();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open
      busy={busy}
      onClose={onClose}
      onConfirm={() => void save()}
      title={tr("Who Is in Charge of This File?")}
      confirmLabel={tr("Save")}
      body={
        <div className="space-y-3">
          <Field label={tr("Person in Charge")} about={aboutInCharge()}>
            <InChargeSelect value={person} onChange={setPerson} disabled={busy} />
          </Field>
          {error ? <ErrorState message={error} /> : null}
        </div>
      }
    />
  );
}

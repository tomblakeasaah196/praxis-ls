/**
 * Opening a file's form from the file itself: its Edit button, and the places
 * that say what the file still needs. The form starts from the file as it is now
 * rather than from what the page loaded.
 */
import * as React from "react";
import * as api from "@/lib/operations-api";
import { errMsg } from "@/lib/use-resource";
import { DossierForm } from "./dossier-form";

export function useFileEdit(header: api.DossierOverview["dossier"], onSaved: () => void) {
  const [editing, setEditing] = React.useState<api.Dossier | null>(null);
  const [opening, setOpening] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function edit() {
    setOpening(true);
    setError(null);
    try {
      // The names are the page's: the file itself holds only their ids.
      const { client_name, service_key, service_name_en, service_name_fr, in_charge_name } = header;
      setEditing({ client_name, service_key, service_name_en, service_name_fr, in_charge_name, ...(await api.getDossier(header.dossier_id)) });
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setOpening(false);
    }
  }

  const form = editing && <DossierForm row={editing} onClose={() => setEditing(null)} onSaved={onSaved} />;
  return { edit, opening, error, form };
}

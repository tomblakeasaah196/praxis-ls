import * as React from "react";
import type { paperBoxes } from "@praxis/shared";
import { errMsg, useResource } from "@/lib/use-resource";
import { listSignatureBoxes, setSignatureBox, type PaperBoxesRow } from "@/lib/signature-boxes-api";

/** The papers with their ticks, and the one way to change a tick. */
export function useSignatureBoxes() {
  const list = useResource(listSignatureBoxes, []);
  const [changed, setChanged] = React.useState<Record<string, PaperBoxesRow>>({});
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState<string | null>(null);

  async function tick(row: PaperBoxesRow, side: paperBoxes.Side, on: boolean) {
    setBusy(row.doc_type);
    setError(null);
    setSaved(null);
    try {
      const now = await setSignatureBox(row.doc_type, side, on);
      setChanged((all) => ({ ...all, [row.doc_type]: now }));
      setSaved(row.doc_type);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }
  const rows = (Array.isArray(list.data) ? list.data : []).map((r) => changed[r.doc_type] ?? r);
  return { rows, loading: list.loading, failed: list.error, error, busy, saved, tick };
}
export type SignatureBoxes = ReturnType<typeof useSignatureBoxes>;

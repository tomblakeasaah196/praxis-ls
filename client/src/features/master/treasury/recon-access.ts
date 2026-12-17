/**
 * Who may act in reconciliation (MOD-83, Transact restructure §7.3).
 *
 * The engine moved its gate from Treasury master data (MOD-09) to its own
 * module, and its screen to Treasury › Reconciliation. The account 360 keeps
 * the same panes as a read-only history: inside `ReconReadOnly`, every write
 * control answers no, whatever the reader holds, and the 360 points at the
 * workspace instead ("Reconcile in Treasury").
 */
import * as React from "react";
import { useCan } from "@/lib/route-access";
import type { GrantAction } from "@/lib/nav-access";

export const RECON_MODULE = "MOD-83";

/** True where the panes are a history to read, not a place to work. */
export const ReconReadOnly = React.createContext(false);

/** `useCan(MOD-83)`, but nothing beyond reading inside a read-only history. */
export function useReconCan(): (action: GrantAction) => boolean {
  const readOnly = React.useContext(ReconReadOnly);
  const can = useCan(RECON_MODULE);
  return React.useCallback(
    (action: GrantAction) => (readOnly ? false : can(action)),
    [readOnly, can],
  );
}

/** Where the saved simulations of extra charges are, and how one is named. */
import type { SavedSimulation } from "@/lib/extra-charges";
import { tr } from "@/lib/i18n";

export const SIMULATIONS_PATH = "/sales/extra-charge-simulation";

/** It has no number: the shipping line it was counted for, and its file when it has one. */
export const simulationName = (s: Pick<SavedSimulation, "shipping_line" | "dossier_ref">): string =>
  [s.shipping_line || tr("Any shipping line"), s.dossier_ref].filter(Boolean).join(" · ");

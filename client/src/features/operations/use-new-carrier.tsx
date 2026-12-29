/**
 * "Add carrier …" inside a file: which field asked, and the window that answers
 * it. The new carrier is chosen on that field straight away.
 *
 * Whoever fills in files (MOD-29) adds a carrier by its name and its kind. The
 * register itself is a list of Operating Standards (MOD-84), and whoever keeps it is asked for
 * its country and trade code as well.
 */
import * as React from "react";
import { useCan } from "@/lib/route-access";
import { CarrierQuickAdd } from "./carrier-quick-add";

type Ask = { key: string; term: string; kinds: string[] };

export function useNewCarrier(
  onPicked: (key: string, id: string, name: string) => void,
): [((key: string, term: string, kinds: string[]) => void) | undefined, React.ReactNode] {
  const keepsRegister = useCan("MOD-84")("create");
  const onFiles = useCan("MOD-29");
  const [ask, setAsk] = React.useState<Ask | null>(null);
  const window_ = ask ? (
    <CarrierQuickAdd
      initialName={ask.term}
      kinds={ask.kinds}
      full={keepsRegister}
      onClose={() => setAsk(null)}
      onCreated={(row) => onPicked(ask.key, row.rate_provider_id, row.name)}
    />
  ) : null;
  const may = keepsRegister || onFiles("create") || onFiles("edit");
  return [may ? (key, term, kinds) => setAsk({ key, term, kinds }) : undefined, window_];
}

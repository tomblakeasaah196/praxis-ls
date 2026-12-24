/**
 * "Add carrier …" inside a file's form: which field asked, and the window that
 * answers it. The new carrier is chosen on that field straight away.
 *
 * Carriers are MOD-10. Offered only to somebody who may add one: a button that
 * always fails is worse than no button.
 */
import * as React from "react";
import { useCan } from "@/lib/route-access";
import { CarrierQuickAdd } from "./carrier-quick-add";

type Ask = { key: string; term: string; kinds: string[] };

export function useNewCarrier(
  onPicked: (key: string, id: string, name: string) => void,
): [((key: string, term: string, kinds: string[]) => void) | undefined, React.ReactNode] {
  const can = useCan("MOD-10");
  const [ask, setAsk] = React.useState<Ask | null>(null);
  const window_ = ask ? (
    <CarrierQuickAdd
      initialName={ask.term}
      kinds={ask.kinds}
      onClose={() => setAsk(null)}
      onCreated={(row) => onPicked(ask.key, row.rate_provider_id, row.name)}
    />
  ) : null;
  return [can("create") ? (key, term, kinds) => setAsk({ key, term, kinds }) : undefined, window_];
}

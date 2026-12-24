/**
 * Choosing a carrier, wherever a file asks for one: on its form, and on each leg
 * of its route.
 *
 * THE KINDS ARE ASKED OF THE SERVER. The list is read twenty at a time and by
 * kind, airlines first, so sorting the kinds out here made the hauliers fall off
 * the end of it.
 *
 * ONE THAT IS NOT THERE IS ADDED ON THE SPOT, by anybody who can fill the file in:
 * `useNewCarrier` gives `onCreate`.
 */
import * as React from "react";
import { SearchSelect, type Row } from "@/components/ui/search-select";
import { tr, tv } from "@/lib/i18n";
import type { RateProviderKind } from "@/lib/masterdata-api";

const keyOf = (r: Row) => String(r.rate_provider_id);
const nameOf = (r: Row) => [r.name, r.carrier_code].filter(Boolean).join(" · ");

export function CarrierSelect({
  kinds = [],
  placeholder,
  ...rest
}: Omit<React.ComponentProps<typeof SearchSelect>, "path" | "getKey" | "getLabel" | "createLabel"> & {
  /** The kinds it takes. None takes any. */
  kinds?: RateProviderKind[];
}) {
  return (
    <SearchSelect
      {...rest}
      path={`/rate-providers?active=true${kinds.length ? `&kind=${encodeURIComponent(kinds.join(","))}` : ""}`}
      placeholder={placeholder || tr("Search a carrier…")}
      getKey={keyOf}
      getLabel={nameOf}
      createLabel={(term) => tv("Add carrier “{{name}}”", { name: term })}
    />
  );
}

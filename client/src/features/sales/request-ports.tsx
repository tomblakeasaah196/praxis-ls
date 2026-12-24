/**
 * A port to confirm, on a quote request (PRT-05).
 *
 * The visitor's port was not in the list, so the request holds their own words
 * and no place. Sales read what was typed and pick the port here; a port the
 * list does not have is searched worldwide or added by hand in the same field.
 * Once it is picked the request, the quotation and the operations file all read
 * one verified place, and this panel is gone.
 */
import * as React from "react";
import { Callout } from "@/components/ui/callout";
import { ErrorState } from "@/components/ui/states";
import { Field } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { PlacePicker } from "@/components/operations/place-picker";
import { tenant } from "@/lib/api-client";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { useCanUseModule } from "@/lib/route-access";
import type { RequestRow } from "@/lib/lead-api";
import type { GeoPlace } from "@/lib/operations-api";
import { endLabel, portToConfirmLabel, type PortKind, type RouteEnd } from "./request-port-labels";

export function PortsToConfirm({
  request,
  canEdit,
  onChanged,
}: {
  request: RequestRow;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const canCreate = useCanUseModule("MOD-29");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const kind = request.port_kind as PortKind | null | undefined;
  const ends = (request.ports_to_confirm || []) as RouteEnd[];
  if (!kind || !ends.length) return null;

  async function confirm(end: RouteEnd, place: GeoPlace) {
    setBusy(true);
    setError(null);
    try {
      await tenant(`/quote-requests/${request.quote_request_id}`, {
        method: "PATCH",
        body: { [`${end}_place`]: { geo_place_id: place.geo_place_id } },
      });
      toast.success(tv("{{port}} is confirmed.", { port: place.name }));
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Callout tone="warn" title={portToConfirmLabel(kind, ends.length)}>
      <div className="space-y-3">
        {ends.map((end) => {
          const typed = String(request[`${end}_location`] || "");
          return (
            <div key={end} className="space-y-1.5">
              <p className="text-sm">{tv("The request says “{{text}}”.", { text: typed })}</p>
              {canEdit ? (
                <Field label={endLabel(kind, end)}>
                  <PlacePicker
                    label={endLabel(kind, end)}
                    placeholder={kind === "AIRPORT" ? tr("Search the airport") : tr("Search the port")}
                    kinds={[kind]}
                    place={null}
                    disabled={busy}
                    canCreate={canCreate}
                    onSelect={({ place }) => void confirm(end, place)}
                  />
                </Field>
              ) : null}
            </div>
          );
        })}
        {error ? <ErrorState message={error} /> : null}
      </div>
    </Callout>
  );
}

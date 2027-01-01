/** "Place on the Map": click the spot, name it. For a yard, a gate or a site no map search knows. */
import * as React from "react";
import { doorPlaceSchemas } from "@shared";
import { PinMap, type Spot } from "@/components/geo-map/pin-map";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { pinDoor, type Door } from "@/lib/door-places-api";
import { tr } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";

export function DoorPinDialog({
  name: first,
  door,
  clientId,
  tileUrl,
  onClose,
  onPinned,
}: {
  /** The words typed in the field: what the place is called, until somebody says better. */
  name: string;
  /** The place whose pin is being moved. Without it, a new one is put. */
  door?: Door | null;
  clientId?: string | null;
  tileUrl: string | null;
  onClose: () => void;
  onPinned: (door: Door) => void;
}) {
  const at = door?.point;
  const [name, setName] = React.useState(first);
  const [spot, setSpot] = React.useState<Spot | null>(at ? { lat: at.latitude, lng: at.longitude } : null);
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function save() {
    const body = { name: name.trim(), latitude: spot?.lat, longitude: spot?.lng, client_id: clientId || null, moves: at?.geo_place_id ?? null };
    // The server's own rule: what it would refuse is said beside the field instead.
    if (!spot || !doorPlaceSchemas.pin.safeParse(body).success) {
      setTried(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onPinned(await pinDoor({ ...body, latitude: spot.lat, longitude: spot.lng }));
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={at ? tr("Move the Pin") : tr("Place on the Map")}
      description={at ? tr("Drag the pin to the exact gate, or click the spot.") : tr("Click the spot on the map, then give it a name.")}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="button" onClick={() => void save()} loading={busy}>
            {tr("Save This Place")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error ? <ErrorState message={error} /> : null}
        <Field label={tr("Name of the Place")} required error={tried && !name.trim() ? tr("Name this place.") : undefined}>
          <Input autoComplete="off" value={name} maxLength={120} disabled={busy} onChange={(e) => setName(e.target.value)} placeholder={tr("e.g. Timber yard, Ndobo")} />
        </Field>
        <div className="space-y-1.5">
          <PinMap spot={spot} onMove={setSpot} tileUrl={tileUrl} label={tr("Map to place the pin on")} className="h-[clamp(260px,48vh,440px)]" />
          {tried && !spot ? (
            <p role="alert" className="text-xs text-destructive">
              {tr("Click the map where the place is.")}
            </p>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

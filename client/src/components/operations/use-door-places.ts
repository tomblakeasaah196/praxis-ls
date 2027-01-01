/** What the forms know of a client's places, and of who the driver asks for at each. */
import * as React from "react";
import { doorPlace } from "@shared";
import { knownDoors, saveFileContacts, type DoorContact, type KnownDoors } from "@/lib/door-places-api";
import type { DetailGroupDef } from "@/lib/operations-api";
import { placeKey } from "./place-meta";

const NOTHING_KNOWN: KnownDoors = { client_id: null, places: [], file_contacts: {}, tile_url: null };

/** The client's places, and the file's answers for the driver. Nothing until they arrive, and nothing when they cannot. */
export function useKnownDoors({ clientId, dossierId }: { clientId?: string | null; dossierId?: string | null }) {
  const [known, setKnown] = React.useState<KnownDoors>(NOTHING_KNOWN);
  const [turn, setTurn] = React.useState(0);
  React.useEffect(() => {
    if (!clientId && !dossierId) {
      setKnown(NOTHING_KNOWN);
      return undefined;
    }
    let live = true;
    knownDoors({ clientId, dossierId })
      .then((k) => live && setKnown({ ...NOTHING_KNOWN, ...k, places: Array.isArray(k?.places) ? k.places : [], file_contacts: k?.file_contacts || {} }))
      // class D, best-effort: without them the map search and the typed words still answer.
      .catch(() => live && setKnown(NOTHING_KNOWN));
    return () => {
      live = false;
    };
  }, [clientId, dossierId, turn]);
  const reload = React.useCallback(() => setTurn((n) => n + 1), []);
  return { known, reload };
}

type Edit = { contact: DoorContact; forClient: boolean };

/** The driver's details of one file's places, as its form holds them until it is saved. */
export function useDoorContacts({ clientId, dossierId }: { clientId?: string | null; dossierId?: string | null }) {
  const { known } = useKnownDoors({ clientId, dossierId });
  const [edits, setEdits] = React.useState<Record<string, Edit>>({});

  const keptOf = (name: string) => {
    const at = known.places.find((p) => p.key === placeKey(name));
    return doorPlace.contactOf(at?.contact);
  };
  const of = (name: string): Edit => {
    const key = placeKey(name);
    return edits[key] || { contact: doorPlace.contactOf(known.file_contacts[key] || keptOf(name)), forClient: false };
  };
  const edit = (name: string, patch: Partial<Edit>) => setEdits((all) => ({ ...all, [placeKey(name)]: { ...of(name), ...patch } }));

  /** Save what was typed for the places the form still names. Nothing typed, nothing sent. */
  const save = async (fileId: string, names: unknown[]) => {
    const places = [...new Set(names.map((n) => String(n || "").trim()).filter(Boolean))]
      .filter((name) => edits[placeKey(name)])
      .map((name) => {
        const { contact, forClient } = edits[placeKey(name)];
        return { name, ...doorPlace.contactOf(contact), ...(forClient ? { save_for_client: true } : {}) };
      });
    if (places.length) await saveFileContacts(fileId, places);
  };

  return { clientId, dossierId, of, keptOf, edit, save, dirty: Object.keys(edits).length > 0 };
}
export type DoorContacts = ReturnType<typeof useDoorContacts>;

/** The places of collection and delivery a file's form names. */
export const doorNames = (groups: DetailGroupDef[] | undefined, values: Record<string, unknown>): unknown[] =>
  (groups || [])
    .flatMap((g) => g.fields)
    .filter((f) => f.data_type === "GEO_PLACE" && doorPlace.isDoorField(f))
    .map((f) => values[f.key]);

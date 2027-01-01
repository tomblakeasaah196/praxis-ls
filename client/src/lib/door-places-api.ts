/**
 * Places of collection and delivery (/door-places): the client's own, the map
 * search, a spot pinned by hand, and who the driver asks for there.
 */
import type { doorPlace } from "@shared";
import { tenant } from "./api-client";

export type DoorContact = ReturnType<typeof doorPlace.contactOf>;

/** Where a place is on the map. Null on a place kept in words alone. */
export type DoorPoint = {
  geo_place_id: string;
  formatted: string | null;
  region: string | null;
  country: string | null;
  kind: string;
  source: string;
  latitude: number;
  longitude: number;
};
export type Door = { key: string; name: string; point: DoorPoint | null };
export type KnownDoor = Door & { last_used_at?: string | null; contact: DoorContact };
export type KnownDoors = {
  client_id: string | null;
  places: KnownDoor[];
  /** What this file says of its places, by key. */
  file_contacts: Record<string, DoorContact>;
  tile_url: string | null;
};
export type DoorCandidate = {
  provider_place_id: string;
  name: string;
  formatted: string | null;
  country: string | null;
  latitude: number;
  longitude: number;
};
export type DoorSearch = {
  places: Door[];
  tile_url: string | null;
  map: { status: string; message: string | null; results: DoorCandidate[] };
};

const query = (params: Record<string, string | undefined>) => {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  return qs.toString();
};

/** The two fields of one form, and its two halves, ask for the same list at once. */
const HELD_MS = 30_000;
const held = new Map<string, { at: number; answer: Promise<KnownDoors> }>();

export function knownDoors({ clientId, dossierId }: { clientId?: string | null; dossierId?: string | null }): Promise<KnownDoors> {
  const key = query({ client_id: clientId || undefined, dossier_id: dossierId || undefined });
  const at = held.get(key);
  if (at && Date.now() - at.at < HELD_MS) return at.answer;
  const answer = tenant<KnownDoors>(`/door-places?${key}`);
  held.set(key, { at: Date.now(), answer });
  answer.catch(() => held.delete(key));
  return answer;
}

/** After a place or its contact was saved: what is held no longer says it. */
export const forgetDoors = () => held.clear();

export const searchDoors = (q: string, { map }: { map: boolean }) =>
  tenant<DoorSearch>(`/door-places/search?${query({ q, provider: map ? "true" : undefined })}`);

export const confirmDoor = (body: { query: string; provider_place_id: string }) =>
  tenant<Door>("/door-places/confirm", { method: "POST", body });

export async function pinDoor(body: { name: string; latitude: number; longitude: number; client_id?: string | null; moves?: string | null }) {
  const door = await tenant<Door>("/door-places/pin", { method: "POST", body });
  forgetDoors();
  return door;
}

export type FileContact = { name: string; save_for_client?: boolean } & Partial<DoorContact>;

export async function saveFileContacts(dossierId: string, places: FileContact[]) {
  const saved = await tenant<{ file_contacts: KnownDoors["file_contacts"] }>(`/door-places/files/${dossierId}`, { method: "PUT", body: { places } });
  forgetDoors();
  return saved;
}

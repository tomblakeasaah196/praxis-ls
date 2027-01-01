/** A place of collection or delivery: a door, never a port. See door-place.js. */

export type DoorContact = {
  contact_name: string | null;
  contact_phone: string | null;
  gate_note: string | null;
};

export declare const DOOR_COLUMNS: ReadonlyArray<string>;
export declare const DOOR_ROLES: ReadonlyArray<string>;
export declare const DOOR_KINDS: ReadonlyArray<string>;
export declare const PORT_KINDS: ReadonlyArray<string>;
export declare const CONTACT_FIELDS: ReadonlyArray<keyof DoorContact>;
export declare const CONTACT_MAX: Readonly<Record<keyof DoorContact, number>>;
export declare function isDoorField(
  field: { column_name?: string | null; facet_role?: string | null; ref_kind?: string | null } | null | undefined,
): boolean;
export declare function isPort(
  place: { name?: string | null; kind?: string | null; result_type?: string | null } | null | undefined,
): boolean;
export declare function contactOf(row: Partial<DoorContact> | null | undefined): DoorContact;
export declare function hasContact(row: Partial<DoorContact> | null | undefined): boolean;
export declare function sameContact(a: Partial<DoorContact> | null | undefined, b: Partial<DoorContact> | null | undefined): boolean;

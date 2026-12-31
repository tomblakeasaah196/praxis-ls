/**
 * Lean access (4 Dec 2026; SmartLS tracker I-01): the calls behind the role
 * page and the person page. The levels themselves come from `@praxis/shared`
 * (access), so a family that reads "Work" here is the same set of ticks the
 * server writes for "Work" and `requirePermission` reads back.
 */
import { access, moduleNames, type AccessFamily, type AccessLevel, type AccessFlags } from "@praxis/shared";
import { currentLocale, tr, trc, tv } from "./i18n";
import { tenant } from "./api-client";
import { FAMILY_LABEL } from "@/app/layout/ribbon-model";
import { fetchModules, fetchPermissions, type Grant, type Module } from "./rbac";

export type { AccessFamily, AccessLevel };
export type LevelOrCustom = AccessLevel | "custom";

/** Which modules a write covers: exactly one of these. */
export type AccessTarget =
  | { modules: string[] }
  | { family: AccessFamily }
  | { all: true };

/** The six families, in the ribbon's order, under the ribbon's own names. Draw
 *  one with `navT(t, label)`, as the ribbon does. */
const FAMILY_ORDER: AccessFamily[] = ["monitor", "engage", "fulfill", "transact", "empower", "configure"];
export const FAMILIES: { key: AccessFamily; label: string }[] = FAMILY_ORDER.map((key) => ({
  key,
  label: FAMILY_LABEL[key],
}));

export const LEVELS = access.LEVELS;
/** The ladder, and Pay beside it: what the Modules view offers where money leaves. */
export const CHOICES = access.CHOICES;
export const canPayOn = access.canPayOn;
export const LEVEL_LABEL = access.LEVEL_LABEL;
/** A level as the reader names it: "Work" is a kind of access here, not a job. */
export const accessLevelName = (l: keyof typeof LEVEL_LABEL): string => trc(LEVEL_LABEL[l], "access");
export const LEVEL_ABOUT = access.LEVEL_ABOUT;
export const levelOf = (g: Partial<AccessFlags> | null | undefined): LevelOrCustom => access.levelOf(g);

/** One module as an access editor draws it. */
export type AccessRow = {
  module_key: string;
  group_key: string;
  name: string;
  /** The level being edited: the role's own, or the person's extras. */
  level: LevelOrCustom;
  /** The ticks behind `level`, for a Custom row's ⓘ. */
  flags?: Partial<AccessFlags> | null;
  /** On a person: what their roles already give. */
  fromRoles?: LevelOrCustom;
  /** On a person: roles and extras together, which is what they can do. */
  effective?: LevelOrCustom;
};

/** The words for the nine ticks, for a Custom row. */
export const FLAG_WORD: Record<keyof AccessFlags, string> = {
  can_read: "Read",
  can_create: "Create",
  can_update: "Edit",
  can_delete: "Delete",
  can_approve: "Approve",
  can_validate: "Validate",
  can_disburse: "Disburse",
  can_export: "Export",
  can_test: "Test",
};

export function flagWords(flags: Partial<AccessFlags> | null | undefined): string {
  if (!flags) return "";
  return access.FLAGS.filter((f) => flags[f] === true)
    .map((f) => trc(FLAG_WORD[f], "action"))
    .join(", ");
}

/** A role's rows: the catalogue, with the role's grants read as levels. */
export async function fetchRoleRows(roleId: string): Promise<AccessRow[]> {
  const [modules, grants] = await Promise.all([fetchModules(), fetchPermissions()]);
  const mine = new Map<string, Grant>();
  for (const g of grants) {
    if (g.role_id === roleId) mine.set(String(g.module_key).toUpperCase(), g);
  }
  return modules.map((m: Module) => {
    const g = mine.get(String(m.module_key).toUpperCase());
    return {
      module_key: m.module_key,
      group_key: m.group_key,
      name: m.name,
      level: levelOf(g),
      flags: g ?? null,
    };
  });
}

export const setRoleLevel = (roleId: string, target: AccessTarget, level: AccessLevel) =>
  tenant<{ modules: number }>("/permissions/level", {
    method: "PUT",
    body: { role_id: roleId, level, ...target },
  });

export const copyRoleAccess = (fromRoleId: string, toRoleId: string) =>
  tenant<{ modules: number }>("/permissions/copy", {
    method: "POST",
    body: { from_role_id: fromRoleId, to_role_id: toRoleId },
  });

export type PersonModule = {
  module_key: string;
  group_key: string;
  name: string;
  from_roles: LevelOrCustom;
  extra: LevelOrCustom;
  effective: LevelOrCustom;
  from_roles_flags: AccessFlags;
  extra_flags: AccessFlags;
  effective_flags: AccessFlags;
};

export type PersonAccess = {
  user: { user_id: string; full_name: string; email: string; status: string };
  is_ceo: boolean;
  roles: { role_id: string; name: string; is_system: boolean }[];
  personal_role_id: string | null;
  modules: PersonModule[];
  capabilities: {
    capability_id: string;
    code: string;
    name: string;
    document_type: string | null;
    min_amount_xaf: string | null;
    max_amount_xaf: string | null;
  }[];
  scopes: { scope_id: string; name: string; code: string }[];
};

export const fetchPersonAccess = (userId: string) =>
  tenant<PersonAccess>(`/users/${userId}/access`);

export function personRows(p: PersonAccess): AccessRow[] {
  return p.modules.map((m) => ({
    module_key: m.module_key,
    group_key: m.group_key,
    name: m.name,
    level: m.extra,
    flags: m.extra_flags,
    fromRoles: m.from_roles,
    effective: m.effective,
  }));
}

export const setPersonExtras = (userId: string, target: AccessTarget, level: AccessLevel) =>
  tenant<{ modules: number }>(`/users/${userId}/extras`, {
    method: "PUT",
    body: { level, ...target },
  });

export const copyPersonAccess = (userId: string, fromUserId: string) =>
  tenant<{ roles: number; extras: number }>(`/users/${userId}/copy-access`, {
    method: "POST",
    body: { from_user_id: fromUserId },
  });

/**
 * What a family reads as: its one level when every module in it agrees, or
 * "mixed". An empty family reads as No Access.
 */
export function familyLevel(rows: AccessRow[], pick: (r: AccessRow) => LevelOrCustom = (r) => r.level): LevelOrCustom | "mixed" {
  if (!rows.length) return "none";
  const first = pick(rows[0]);
  return rows.every((r) => pick(r) === first) ? first : "mixed";
}

/**
 * What a permission is called, in the reader's language: the name the menu
 * gives the screen it opens ("Smart Comms: Chat"). The words live in
 * `@praxis/shared` (moduleNames), which the server also lays over the
 * catalogue, so the editor and the API cannot name a row two ways. A key the
 * shared list does not know shows the server's own name.
 */
export function moduleName(key: string, fallback: string): string {
  const text = moduleNames.moduleText(key);
  if (!text) return fallback;
  return currentLocale().startsWith("fr") ? text.name_fr : text.name;
}

/**
 * The ⓘ on a permission row: one sentence on what it opens, then what each
 * level allows on it. A level the row says nothing special about reads the
 * product-wide meaning (`LEVEL_ABOUT`), translated like every other string.
 */
export function moduleAbout(key: string): string {
  const text = moduleNames.moduleText(key);
  const fr = currentLocale().startsWith("fr");
  const opens = text ? (fr ? text.about_fr : text.about) : "";
  const lines = LEVELS.filter((l) => l !== "none").map((l) => {
    const own = text?.levels[l];
    const words = own ? (fr ? own.fr : own.en) : tr(LEVEL_ABOUT[l]);
    return tv("{{label}}: {{value}}", { label: accessLevelName(l), value: words });
  });
  return [opens, ...lines].filter(Boolean).join(" ");
}

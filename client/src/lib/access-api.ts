/**
 * Lean access (4 Dec 2026; SmartLS tracker I-01): the calls behind the role
 * page and the person page. The levels themselves come from `@praxis/shared`
 * (access), so a family that reads "Work" here is the same set of ticks the
 * server writes for "Work" and `requirePermission` reads back.
 */
import { access, type AccessFamily, type AccessLevel, type AccessFlags } from "@praxis/shared";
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

/** The six families, in the ribbon's order, under the ribbon's own names
 *  (which the ribbon does not translate, so neither does this). */
const FAMILY_ORDER: AccessFamily[] = ["monitor", "engage", "fulfill", "transact", "empower", "configure"];
export const FAMILIES: { key: AccessFamily; label: string }[] = FAMILY_ORDER.map((key) => ({
  key,
  label: FAMILY_LABEL[key],
}));

export const LEVELS = access.LEVELS;
export const LEVEL_LABEL = access.LEVEL_LABEL;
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
    .map((f) => FLAG_WORD[f])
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

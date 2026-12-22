/**
 * A folder's icon, on both tabs of the Help Center: a family's and a module's
 * own, as the top bar draws them. Getting Started and Topics are neither, and
 * have the guide's book and the grid of modules.
 */
import type * as React from "react";
import { TOPICS } from "@praxis/shared/guide/folders";
import { AREAS } from "@/app/layout/areas";
import { GridIcon, type IP } from "@/app/layout/nav-icons";
import { FAMILY_ICON, iconForArea } from "@/app/layout/ribbon-model";

type Icon = (p: IP) => React.JSX.Element;

export function familyIcon(f: { key: string; label: string; flat: boolean }): Icon {
  if (f.key === TOPICS) return GridIcon;
  return f.flat ? iconForArea("Help Center") : (FAMILY_ICON[f.key] ?? iconForArea(f.label));
}

/** By its key: the ribbon keeps its icons by an area's English name, and a folder may be read in French. */
export const moduleIcon = (key: string): Icon => iconForArea(AREAS.find((a) => a.key === key)?.label ?? key);

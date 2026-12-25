/**
 * Module catalogue (`/settings/catalogue`): every module the platform knows,
 * with its family and whether it is on for this company (decision D3,
 * 15/12/2026). Only Praxis switches a module, in its console, so the screen is
 * read-only by design. An off module is gone from the ribbon, links, ⌘K, the
 * Control Tower, Praxis AI and the Help Center; this is where a company sees
 * which ones.
 *
 * BE: `GET /catalogue/status`, gated MOD-70 view: the key the tab is
 * registered under, so the tab and its data agree (audit MC-06). The roles
 * editor keeps its own `GET /catalogue/modules` (MOD-67).
 */
import { AccessLink } from "@/components/ui/access-link";
import { pageShell } from "@/lib/layout";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { currentLocale, navT, tr, trc } from "@/lib/i18n";
import { tenant } from "@/lib/api-client";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DataList, PageHeader, type Column } from "@/components/data-list";
import { errMsg } from "@/lib/use-resource";
import { Chips } from "@/components/ui/chips";
import { Pill } from "@/components/ui/pill";
import { Stat } from "@/components/ui/stat";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { FAMILY_LABEL } from "@/app/layout/ribbon-model";

/** One row of `GET /catalogue/status`. */
type ModuleStatus = {
  module_key: string;
  group_key: string;
  name: string;
  name_fr?: string | null;
  state: "on" | "off";
};

const fetchModuleStatus = () => tenant<ModuleStatus[]>("/catalogue/status");

/** A family under the menu's own name ("Fulfil", not "Fulfill"), in the reader's language. */
function groupLabel(key: string, t: TFunction): string {
  const k = String(key || "").trim();
  if (!k) return "";
  return navT(t, FAMILY_LABEL[k] ?? k.charAt(0).toUpperCase() + k.slice(1).replace(/[_-]+/g, " "));
}

/** The module's name in the reader's language. */
function moduleName(row: ModuleStatus): string {
  return currentLocale().startsWith("fr") && row.name_fr ? row.name_fr : row.name;
}

export function ModuleCataloguePage() {
  const { t } = useTranslation();
  const [rows, setRows] = React.useState<ModuleStatus[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [q, setQ] = React.useState("");
  const [group, setGroup] = React.useState("");

  React.useEffect(() => {
    let live = true;
    fetchModuleStatus()
      .then((d) => live && setRows(Array.isArray(d) ? d : []))
      .catch((e) => live && setError(errMsg(e)));
    return () => {
      live = false;
    };
  }, []);

  const groups = React.useMemo(() => {
    const seen = new Set((rows || []).map((r) => String(r.group_key || "")));
    return [
      { value: "", label: navT(t, "All Groups") },
      ...Array.from(seen)
        .filter(Boolean)
        .sort()
        .map((g) => ({ value: g, label: groupLabel(g, t) })),
    ];
  }, [rows, t]);

  // The server sends the catalogue's own order; this only filters it.
  const shown = React.useMemo(() => {
    const term = q.trim().toLowerCase();
    return (rows || [])
      .filter((r) => (group ? String(r.group_key) === group : true))
      .filter((r) =>
        term
          ? [r.module_key, r.name, r.name_fr, groupLabel(r.group_key, t)].some((v) =>
              String(v ?? "")
                .toLowerCase()
                .includes(term),
            )
          : true,
      );
  }, [rows, q, group, t]);

  const offCount = (rows || []).filter((r) => r.state === "off").length;

  const columns: Column<ModuleStatus>[] = [
    {
      key: "module_key",
      label: tr("Module"),
      className: "num font-medium text-foreground",
      render: (r) => r.module_key,
    },
    { key: "name", label: tr("Name"), render: (r) => moduleName(r) },
    {
      key: "group_key",
      label: tr("Group"),
      render: (r) => groupLabel(String(r.group_key), t),
    },
    {
      key: "state",
      label: tr("Status"),
      render: (r) => (
        <Pill tone={r.state === "off" ? "mute" : "ok"}>{r.state === "off" ? tr("Off") : tr("On")}</Pill>
      ),
    },
  ];

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area={tr("Settings & Admin")} to="/settings" />}
        title={tr("Module Catalogue")}
        description={tr("Every module, and whether it is on for your company. Only Praxis switches a module on or off.")}
        action={
          <AccessLink to="/control/roles">
            <Button variant="outline">{tr("Roles")}</Button>
          </AccessLink>
        }
      />
      <HubTabs />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat
          label={tr("Modules")}
          value={rows === null ? "…" : String(rows.length)}
          tone="accent"
        />
        <Stat
          label={trc("On", "modules")}
          value={rows === null ? "…" : String(rows.length - offCount)}
        />
        <Stat label={trc("Off", "modules")} value={rows === null ? "…" : String(offCount)} />
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Chips
          label={tr("Filter by module group")}
          value={group}
          options={groups}
          onChange={setGroup}
        />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={tr("Search code, name or group…")}
          aria-label={tr("Search modules")}
          className="max-w-xs"
        />
      </div>

      <DataList<ModuleStatus>
        columns={columns}
        rows={shown}
        error={error}
        loading={rows === null && !error}
        rowKey={(r) => String(r.module_key)}
        empty={{
          title: rows && rows.length ? tr("No modules match") : tr("No modules"),
          hint:
            rows && rows.length
              ? tr("Try another group or search term.")
              : tr("The catalogue came back empty."),
        }}
      />
    </section>
  );
}

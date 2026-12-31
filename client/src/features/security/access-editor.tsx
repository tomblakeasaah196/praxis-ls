/**
 * The access editor: one control for a role's access and for a person's
 * extras (owner decisions of 4 Dec 2026; SmartLS tracker I-01).
 *
 * TWO VIEWS, ONE TOGGLE. The owner chose two views over one busy screen:
 *
 *   Families  six rows, one level each. Choosing a level writes it on every
 *             module of that family in one request. A family whose modules
 *             disagree reads "Mixed" and is changed in the Modules view.
 *   Modules   every module, grouped by family, each with a tick. Tick several,
 *             from any family, and set one level on all the ticked ones.
 *
 * Give All and Withdraw All sit above both, behind a confirm, because each
 * changes every module at once.
 *
 * The levels are `@praxis/shared` access: a level is a named set of the nine
 * ticks the server checks. A module whose ticks match no level reads "Custom"
 * and keeps its ticks until someone sets a level on it, so opening this screen
 * changes nothing. The ⓘ on a Custom module names its ticks.
 *
 * This only ASKS. Every write goes to an API route that checks MOD-67
 * `approve` itself; `readOnly` just stops offering what would be refused.
 */
import * as React from "react";
import { useTranslation } from "react-i18next";
import { navT, tn, tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fuzzyMatches } from "@/lib/fuzzy-match";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/modal";
import { Checkbox } from "@/components/ui/checkbox";
import { Pill, type Tone } from "@/components/ui/pill";
import { InfoHint } from "@/components/ui/info-hint";
import { EmptyState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { errMsg } from "@/lib/use-resource";
import { cn } from "@/lib/cn";
import {
  CHOICES,
  FAMILIES,
  LEVELS,
  accessLevelName,
  LEVEL_ABOUT,
  canPayOn,
  familyLevel,
  flagWords,
  moduleAbout,
  moduleName,
  type AccessLevel,
  type AccessRow,
  type AccessTarget,
  type LevelOrCustom,
} from "@/lib/access-api";

const TONE: Record<LevelOrCustom | "mixed", Tone> = {
  none: "mute",
  view: "blue",
  work: "ok",
  pay: "warn",
  approve: "warn",
  full: "orange",
  custom: "mute",
  mixed: "mute",
};

/**
 * What one person was given ON TOP of their roles is nothing for most modules.
 * "No Access" said that they could not open them, beside "Can now: Mixed".
 */
const levelWords = (level: AccessLevel | "custom", extra?: boolean): string =>
  extra && level === "none" ? tr("Nothing Added") : accessLevelName(level);

export function LevelPill({ level, extra }: { level: LevelOrCustom | "mixed"; extra?: boolean }) {
  return (
    <Pill tone={TONE[level]}>
      {level === "mixed" ? tr("Mixed") : levelWords(level, extra)}
    </Pill>
  );
}

/** The level picker. "" stands for a family that reads Mixed or Custom. */
function LevelSelect({
  value,
  onChange,
  disabled,
  label,
  extra,
  pays,
}: {
  value: LevelOrCustom | "mixed";
  onChange: (level: AccessLevel) => void;
  disabled?: boolean;
  label: string;
  /** The level is what a person was given on top of their roles. */
  extra?: boolean;
  /** Offer Pay: every module it would be written on pays money out. */
  pays?: boolean;
}) {
  const offered = pays ? CHOICES : LEVELS;
  const known = (offered as readonly string[]).includes(value);
  return (
    <Select
      aria-label={label}
      value={known ? value : ""}
      disabled={disabled}
      onChange={(e) => e.target.value && onChange(e.target.value as AccessLevel)}
      className="h-9 w-40"
    >
      {!known && (
        <option value="" disabled>
          {value === "mixed" ? tr("Mixed") : levelWords(value as AccessLevel | "custom", extra)}
        </option>
      )}
      {offered.map((l) => (
        <option key={l} value={l}>
          {levelWords(l, extra)}
        </option>
      ))}
    </Select>
  );
}

export function AccessEditor({
  rows,
  onSet,
  readOnly = false,
  subject,
  person = false,
}: {
  rows: AccessRow[];
  /** Write a level on a target. Resolves when the server has answered. */
  onSet: (target: AccessTarget, level: AccessLevel) => Promise<unknown>;
  readOnly?: boolean;
  /** Whose access this is, for confirms and accessible names: "Finance", "Awa Ndiaye". */
  subject: string;
  /** On a person, the level edited is their extras and each row also shows
   *  what their roles give. */
  person?: boolean;
}) {
  const [view, setView] = React.useState<"families" | "modules">("families");
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [chosen, setBulk] = React.useState<AccessLevel>("view");
  // Pay is given only where money leaves: with another module ticked beside
  // it, the choice falls back to what both can have.
  const pays = canPayOn([...picked]);
  const bulk: AccessLevel = chosen === "pay" && !pays ? "work" : chosen;
  const [busy, setBusy] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [confirm, confirmDialog] = useConfirm();
  const toast = useToast();
  const { t } = useTranslation();

  const byFamily = React.useMemo(
    () =>
      FAMILIES.map((f) => ({ ...f, name: navT(t, f.label), rows: rows.filter((r) => r.group_key === f.key) })),
    [rows, t],
  );

  // The Modules view, narrowed by the search: a module is found by its name
  // (shown and catalogue), its family, or the words behind its ⓘ, with a typo
  // forgiven at 80% alike. A family with nothing left is not drawn.
  const shown = React.useMemo(
    () =>
      byFamily
        .map((f) => ({
          ...f,
          rows: f.rows.filter((r) =>
            fuzzyMatches(query, [moduleName(r.module_key, r.name), r.name, f.name, f.label, moduleAbout(r.module_key)]),
          ),
        }))
        .filter((f) => f.rows.length),
    [byFamily, query],
  );

  const search = (text: string) => {
    setQuery(text);
    if (text.trim()) setView("modules");
  };

  async function write(target: AccessTarget, level: AccessLevel, done: string) {
    setBusy(true);
    try {
      await onSet(target, level);
      toast.success(done);
      setPicked(new Set());
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function giveAll() {
    const ok = await confirm({
      title: person ? tr("Give this person Full access to everything?") : tr("Give this role Full access to everything?"),
      body: person
        ? tr("Every module, every action, on top of their roles, including delete and paying out cash.")
        : tr("Everyone who holds this role can then do everything, including delete and paying out cash."),
      confirmLabel: tr("Give All"),
    });
    if (ok) await write({ all: true }, "full", tr("Full access given."));
  }

  async function withdrawAll() {
    const ok = await confirm({
      title: person ? tr("Withdraw every extra from this person?") : tr("Withdraw all access from this role?"),
      body: person
        ? tr("What their roles give stays. Only the access given to them alone is removed.")
        : tr("Everyone who holds this role loses what it gives at once, unless another of their roles gives it."),
      confirmLabel: tr("Withdraw All"),
      destructive: true,
    });
    if (ok) await write({ all: true }, "none", tr("Access withdrawn."));
  }

  const toggle = (key: string, on: boolean) =>
    setPicked((s) => {
      const n = new Set(s);
      if (on) n.add(key);
      else n.delete(key);
      return n;
    });

  return (
    <div className="space-y-4">
      {confirmDialog}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label={tr("Access view")}
            value={view}
            onChange={setView}
            options={[
              { value: "families", label: tr("Families") },
              { value: "modules", label: tr("Modules") },
            ]}
          />
          <Input
            type="search"
            aria-label={tr("Search modules")}
            placeholder={tr("Search modules")}
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                search("");
              }
            }}
            className="w-full sm:w-64"
          />
        </div>
        {!readOnly && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={withdrawAll} disabled={busy}>
              {tr("Withdraw All")}
            </Button>
            <Button size="sm" onClick={giveAll} disabled={busy}>
              {tr("Give All")}
            </Button>
          </div>
        )}
      </div>

      {view === "families" ? (
        <ul className="divide-y rounded-xl border" aria-label={tv("{{label}}: {{value}}", { label: subject, value: tr("Families") })}>
          {byFamily.map((f) => {
            const level = familyLevel(f.rows);
            const effective = person ? familyLevel(f.rows, (r) => r.effective ?? "none") : null;
            return (
              <li key={f.key} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="font-medium">{f.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {tn(f.rows.length, "{{n}} module", "{{n}} modules")}
                    {person && effective && effective !== "none" && (
                      <>
                        {" · "}
                        {tv("Can now: {{level}}", { level: effective === "mixed" ? tr("Mixed") : accessLevelName(effective) })}
                      </>
                    )}
                  </div>
                </div>
                {readOnly ? (
                  <LevelPill level={level} extra={person} />
                ) : (
                  <LevelSelect
                    extra={person}
                    value={level}
                    disabled={busy || !f.rows.length}
                    label={tv("{{label}}: {{value}}", { label: f.name, value: person ? tr("Extra Access") : tr("Access") })}
                    onChange={(l) =>
                      write({ family: f.key }, l, tv("{{label}}: {{value}}", { label: f.name, value: levelWords(l, person) }))
                    }
                  />
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="space-y-4">
          {!readOnly && (
            <div
              className={cn(
                "sticky top-[var(--strip-top,0px)] z-10 flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3",
                !picked.size && "opacity-70",
              )}
            >
              <span className="text-sm font-medium">
                {tv("{{n}} selected", { n: picked.size })}
              </span>
              <LevelSelect extra={person} pays={pays} value={bulk} onChange={setBulk} label={tr("Level for the selected modules")} />
              <Button
                size="sm"
                disabled={!picked.size || busy}
                onClick={() =>
                  write({ modules: [...picked] }, bulk, tv("{{label}}: {{value}}", { label: tn(picked.size, "{{n}} module", "{{n}} modules"), value: levelWords(bulk, person) }))
                }
              >
                {tr("Set Selected")}
              </Button>
              <InfoHint label={tr("About levels")}>
                {CHOICES.map((l) => tv("{{label}}: {{value}}", { label: accessLevelName(l), value: tr(LEVEL_ABOUT[l]) })).join(" ")}
              </InfoHint>
            </div>
          )}
          {!shown.length && (
            <EmptyState
              title={tr("No module matches this search.")}
              action={
                <Button variant="outline" size="sm" onClick={() => search("")}>
                  {tr("Clear Search")}
                </Button>
              }
            />
          )}
          {shown.map((f) => {
              const all = f.rows.every((r) => picked.has(r.module_key));
              const some = f.rows.some((r) => picked.has(r.module_key));
              return (
                <section key={f.key} className="rounded-xl border">
                  <div className="flex items-center justify-between border-b bg-muted/40 px-4 py-2">
                    {readOnly ? (
                      <span className="text-sm font-semibold">{f.name}</span>
                    ) : (
                      <Checkbox
                        checked={all ? true : some ? "indeterminate" : false}
                        onCheckedChange={(on) =>
                          setPicked((s) => {
                            const n = new Set(s);
                            for (const r of f.rows) {
                              if (on) n.add(r.module_key);
                              else n.delete(r.module_key);
                            }
                            return n;
                          })
                        }
                        label={<span className="font-semibold">{f.name}</span>}
                      />
                    )}
                    <span className="text-xs text-muted-foreground">
                      {tn(f.rows.length, "{{n}} module", "{{n}} modules")}
                    </span>
                  </div>
                  <ul className="divide-y">
                    {f.rows.map((r) => {
                      const name = moduleName(r.module_key, r.name);
                      return (
                      <li key={r.module_key} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
                        {/* The ⓘ is a SIBLING of the label, never inside it
                            (rule five): inside, its name would join the
                            checkbox's and read "Smart Comms: Chat About…". */}
                        <span className="flex items-center gap-1.5">
                          {readOnly ? (
                            <span className="text-sm">{name}</span>
                          ) : (
                            <Checkbox
                              checked={picked.has(r.module_key)}
                              onCheckedChange={(on) => toggle(r.module_key, on)}
                              label={name}
                            />
                          )}
                          <InfoHint label={tv("About {{name}}", { name })}>{moduleAbout(r.module_key)}</InfoHint>
                        </span>
                        <span className="flex items-center gap-2">
                          {person && r.fromRoles && r.fromRoles !== "none" && (
                            <span className="text-xs text-muted-foreground">
                              {tv("{{label}}: {{value}}", { label: tr("Roles"), value: accessLevelName(r.fromRoles) })}
                            </span>
                          )}
                          <LevelPill level={r.level} extra={person} />
                          {r.level === "custom" && (
                            <InfoHint label={tv("{{label}}: {{value}}", { label: tr("Custom"), value: name })}>{flagWords(r.flags)}</InfoHint>
                          )}
                        </span>
                      </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
        </div>
      )}
    </div>
  );
}

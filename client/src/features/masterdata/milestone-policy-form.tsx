/**
 * Milestone scheduling & SLA policy — the ⚙ modal.
 *
 * WHY THIS IS CONFIGURATION AND NOT CODE. Two of the engine's decisions are
 * business judgement, not physics, and they differ by service:
 *
 *   1. When work finishes EARLY, does the promise move forward with it? Holding
 *      it keeps a commitment stable and honest; pulling it forward passes the
 *      gain to the client. A forwarder with a fixed weekly sailing wants one;
 *      an on-demand haulier wants the other.
 *   2. When the promised date passes before the work is finished, does the system
 *      hold the date and shout, or move it with the work?
 *
 * Neither has a right answer the product can pick, so both are settings, with a
 * per-service override on top of a tenant default. The engine resolves them in
 * three layers (milestone.service resolvePolicy).
 *
 * Every choice offered here changes something. Two that the engine never acted on
 * were taken away, and one of them saved before reads as the choice it followed.
 *
 * THE COMPANY'S OWN, never a service's: what the client's portal shows, who is told
 * ("Also Tell", owner, 24/12/2026) and the reminders of an empty container. Each is
 * read once for everybody, so a service could tick them and change nothing.
 *
 * Stored in the ONE setting `operations.milestone_policy`: tenant-wide keys at
 * the top, per-service under `by_service.<service_type_id>`.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Checkbox } from "@/components/ui/checkbox";
import { Callout } from "@/components/ui/callout";
import { ErrorState } from "@/components/ui/states";
import { errMsg, useResource } from "@/lib/use-resource";
import { tenant } from "@/lib/api-client";
import { tr, tv } from "@/lib/i18n";
import { roleName } from "@/lib/names";
import { lateMilestones } from "@shared";

/** Mirrors DEFAULT_POLICY in milestone.schedule.js. */
export type MilestonePolicy = {
  earlyCompletion?: "HOLD" | "PULL_ALWAYS";
  onFloorReached?: "HOLD_AND_ALERT" | "AUTO_RELEASE";
  dueHours?: number;
  /** Days an empty container is given after a delivery in the country, when nobody typed any. */
  emptyReturnDays?: number;
  /** Company-wide only, as are the two under it. */
  showForecastToClient?: boolean;
  /** Days before the last free day of an empty container on which somebody is told. */
  emptyReminders?: number[];
  /** Role codes told of every late milestone. Company-wide only. */
  alsoTell?: string[];
};

type Stored = MilestonePolicy & {
  by_service?: Record<string, MilestonePolicy>;
};

const DEFAULTS = {
  earlyCompletion: "HOLD",
  onFloorReached: "HOLD_AND_ALERT",
  dueHours: 19,
  emptyReturnDays: 1,
  emptyReminders: [2, 1, 0],
} satisfies MilestonePolicy;

const EARLY_OPTIONS: {
  value: NonNullable<MilestonePolicy["earlyCompletion"]>;
  label: string;
  means: string;
}[] = [
  {
    value: "HOLD",
    label: "Hold the promise",
    means: "The forecast improves; the date the client was given does not move.",
  },
  {
    value: "PULL_ALWAYS",
    label: "Always pull the promise forward",
    means: "The commitment tracks the forecast in both directions.",
  },
];

const FLOOR_OPTIONS: {
  value: NonNullable<MilestonePolicy["onFloorReached"]>;
  label: string;
  means: string;
}[] = [
  {
    value: "HOLD_AND_ALERT",
    label: "Hold the date and raise the breach",
    means: "The promised date stands, and the person in charge and the CEO are told it will be missed.",
  },
  {
    value: "AUTO_RELEASE",
    label: "Release the lock and move the date",
    means: "The promised date moves with the work, and the person in charge and the CEO are told.",
  },
];

/** A company that never saved a policy has none on the server: it follows the
 *  shipped one, and that is what the window opens on. */
const readPolicy = () =>
  tenant<{ value?: Stored } | Stored>("/settings/operations/milestone_policy").catch((e: { status?: number }) => {
    if (e?.status === 404) return {} as Stored;
    throw e;
  });
const writePolicy = (value: Stored) =>
  tenant("/settings/operations/milestone_policy", {
    method: "PUT",
    body: { value },
  });

/** The company's roles, and how many people hold each. */
type AlertRole = { code: string; name: string; people: number };
const readRoles = () => tenant<AlertRole[]>("/milestones/alert-roles");
const heldBy = (n: number) => (n === 1 ? tr("1 person") : tv("{{n}} people", { n }));

/**
 * Who hears of every late milestone, besides the person in charge of its file.
 * The company's own roles: two companies rarely have the same departments.
 */
function AlsoTell({ value, onChange }: { value: string[]; onChange: (codes: string[]) => void }) {
  const roles = useResource(readRoles, []);
  const ticked = new Set(value);
  const tick = (code: string, on: boolean) => onChange(on ? [...value, code] : value.filter((c) => c !== code));
  return (
    <Field
      label={tr("Also Tell")}
      about={tr("The person in charge of a file is told of its late milestones, and the CEO of a promised date that will be missed. The roles ticked here are told too, for every file, and again the day the containers of a sea import start to cost extra at the port. Late work comes in one message in the morning and one in the evening, at most, by the bell and by email.")}
    >
      {roles.error ? (
        <ErrorState message={roles.error} />
      ) : (
        <div role="group" className="grid gap-2 sm:grid-cols-2">
          {(roles.data || []).map((r) => (
            <Checkbox
              key={r.code}
              checked={ticked.has(r.code.toUpperCase())}
              onCheckedChange={(on) => tick(r.code.toUpperCase(), on)}
              label={
                <>
                  {roleName(r.name)} <span className="micro">{heldBy(r.people)}</span>
                </>
              }
            />
          ))}
        </div>
      )}
    </Field>
  );
}

/** The mornings on which the person in charge is told that an empty container is due back. */
function EmptyReminders({ value, onChange }: { value: number[]; onChange: (days: number[]) => void }) {
  const days: [number, string][] = [
    [3, tr("3 Days Before")],
    [2, tr("2 Days Before")],
    [1, tr("The Day Before")],
    [0, tr("The Same Day")],
  ];
  return (
    <Field
      label={tr("Remind of an Empty Container")}
      about={tr("Before the last free day the shipping line gave, the person in charge of the file is told, by the bell and by email. After that day the shipping line charges. With none ticked, nobody is reminded.")}
    >
      <div role="group" className="grid gap-2 sm:grid-cols-2">
        {days.map(([n, label]) => (
          <Checkbox
            key={n}
            checked={value.includes(n)}
            onCheckedChange={(on) => onChange((on ? [...value, n] : value.filter((v) => v !== n)).sort((a, b) => b - a))}
            label={label}
          />
        ))}
      </div>
    </Field>
  );
}

/** The stored shape has moved around; accept either envelope. */
function unwrap(raw: unknown): Stored {
  if (!raw || typeof raw !== "object") return {};
  const r = raw as Record<string, unknown>;
  const v =
    r.value && typeof r.value === "object"
      ? (r.value as Stored)
      : (r as Stored);
  return v || {};
}

/**
 * What each choice of a select means, for the ⓘ beside it (ST-17). These were
 * printed under each select as a grey paragraph that changed with the choice;
 * the ⓘ now carries all three, so a person comparing them reads them together.
 */
const optionsAbout = (
  lead: string,
  options: { label: string; means: string }[],
) => [lead, ...options.map((o) => tv("{{label}}: {{value}}", { label: tr(o.label), value: tr(o.means) }))].join(" ");

export function MilestonePolicyForm({
  serviceTypeId,
  serviceTypeName,
  onClose,
  onSaved,
}: {
  /** Omit to edit the tenant-wide default; pass an id to edit that service's override. */
  serviceTypeId?: string;
  serviceTypeName?: string;
  onClose: () => void;
  /** After a save, so the screen behind can refresh what it shows (X-03). */
  onSaved?: () => void;
}) {
  const stored = useResource(() => readPolicy(), []);
  const [form, setForm] = React.useState<MilestonePolicy | null>(null);
  const [overriding, setOverriding] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const all = React.useMemo(() => unwrap(stored.data), [stored.data]);
  const tenantWide: MilestonePolicy = React.useMemo(() => {
    const { by_service: _omit, ...rest } = all;
    return { ...DEFAULTS, ...rest, alsoTell: lateMilestones.alsoTold(rest) };
  }, [all]);

  React.useEffect(() => {
    if (form || !stored.data) return;
    if (!serviceTypeId) {
      setForm(tenantWide);
      return;
    }
    const override = all.by_service?.[serviceTypeId];
    setOverriding(!!override);
    setForm({ ...tenantWide, ...(override || {}) });
  }, [stored.data, form, serviceTypeId, all, tenantWide]);

  const set = (patch: MilestonePolicy) =>
    setForm((f) => ({ ...(f || {}), ...patch }));

  async function save() {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      const next: Stored = { ...all };
      if (!serviceTypeId) {
        Object.assign(next, form);
      } else {
        const by = { ...(all.by_service || {}) };
        // Clearing the override is a real action, not "save the same values" —
        // otherwise a service silently keeps a frozen copy of whatever the
        // tenant default happened to be on the day it was set.
        const { alsoTell: _told, emptyReminders: _reminded, showForecastToClient: _shown, ...own } = form;
        if (overriding) by[serviceTypeId] = own;
        else delete by[serviceTypeId];
        next.by_service = by;
      }
      await writePolicy(next);
      onSaved?.();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const scoped = !!serviceTypeId;
  const disabled = scoped && !overriding;

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={
        scoped
          ? tv("Scheduling Policy: {{name}}", { name: serviceTypeName || tr("this service") })
          : tr("Scheduling Policy: Every Service")
      }
      description={
        scoped
          ? tr("How this service schedules its files and what happens when a promised date can no longer be met. It follows the company's policy until you give it its own. Checked twice a day.")
          : tr("How every service schedules unless it has a policy of its own, what happens when a promised date can no longer be met, and who is told that work is late. Checked twice a day.")
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button onClick={save} loading={busy} disabled={busy || !form}>
            {tr("Save Policy")}
          </Button>
        </>
      }
    >
      {stored.error ? (
        <p className="text-sm text-[rgb(var(--bad))]">{stored.error}</p>
      ) : !form ? (
        <p className="micro">{tr("Loading the current policy…")}</p>
      ) : (
        <div className="space-y-4">
          {scoped && (
            <Checkbox
              checked={overriding}
              onCheckedChange={setOverriding}
              label={tr("Give this service a policy of its own")}
              about={tr("Off means this service follows the company's policy, including future changes to it.")}
            />
          )}

          <Field
            label={tr("When a Stage Finishes Early")}
            about={optionsAbout(tr("Delays always push the schedule out. This is only about the other direction."), EARLY_OPTIONS)}
          >
            <Select
              value={form.earlyCompletion === "PULL_ALWAYS" ? "PULL_ALWAYS" : "HOLD"}
              onChange={(e) =>
                set({
                  earlyCompletion: e.target
                    .value as MilestonePolicy["earlyCompletion"],
                })
              }
              disabled={disabled}
            >
              {EARLY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {tr(o.label)}
                </option>
              ))}
            </Select>
          </Field>

          <Field
            label={tr("When a Promised Date Can No Longer Be Met")}
            about={optionsAbout(tr("This happens when the promised date passes before the work is finished."), FLOOR_OPTIONS)}
          >
            <Select
              value={form.onFloorReached === "AUTO_RELEASE" ? "AUTO_RELEASE" : "HOLD_AND_ALERT"}
              onChange={(e) =>
                set({
                  onFloorReached: e.target
                    .value as MilestonePolicy["onFloorReached"],
                })
              }
              disabled={disabled}
            >
              {FLOOR_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {tr(o.label)}
                </option>
              ))}
            </Select>
          </Field>

          {form.onFloorReached === "AUTO_RELEASE" && (
            <Callout
              tone="warn"
              title={tr("Releasing the lock moves the client's date")}
            >
              {tr("Every move is recorded, and the person in charge and the CEO are told. But a date that moves whenever it is inconvenient stops being a promise. Prefer holding it and acting on the alert.")}
            </Callout>
          )}

          <Field
            label={tr("Due Soon Within (Working Hours)")}
            about={tr("19 hours are two days from 07:30 to 17:00. At Risk is another thing: a milestone before it is late.")}
          >
            <Input
              value={String(form.dueHours ?? DEFAULTS.dueHours)}
              onChange={(e) =>
                set({
                  dueHours:
                    Number(e.target.value.replace(/[^0-9]/g, "")) || 0,
                })
              }
              className="num"
              inputMode="numeric"
              disabled={disabled}
            />
          </Field>

          <Field
            label={tr("Empty Container Back After (Days)")}
            about={tr("Counted from a delivery in the country, until the days agreed with the shipping line are typed on the file. Those always win. For a delivery abroad there is no date until they are typed.")}
          >
            <Input
              value={String(form.emptyReturnDays ?? DEFAULTS.emptyReturnDays)}
              onChange={(e) => set({ emptyReturnDays: Number(e.target.value.replace(/[^0-9]/g, "")) || 0 })}
              className="num"
              inputMode="numeric"
              disabled={disabled}
            />
          </Field>

          {!scoped && <EmptyReminders value={form.emptyReminders || DEFAULTS.emptyReminders} onChange={(emptyReminders) => set({ emptyReminders })} />}

          {!scoped && (
            // Off until somebody ticks it, as the portal reads it (portal.service clientChain).
            <Checkbox
              checked={form.showForecastToClient === true}
              onCheckedChange={(v) => set({ showForecastToClient: v })}
              label={tr("Show the client our estimated dates too")}
              about={tr("Off, the client portal shows no date until somebody enters the delivery date. On, every stage to come also shows the date the app expects, marked Estimated.")}
            />
          )}

          {!scoped && <AlsoTell value={form.alsoTell || []} onChange={(alsoTell) => set({ alsoTell })} />}

          {error && <p className="text-sm text-[rgb(var(--bad))]">{error}</p>}
        </div>
      )}
    </Modal>
  );
}

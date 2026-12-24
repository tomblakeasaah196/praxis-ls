/**
 * Working calendar — the hours this entity actually operates in.
 *
 * WHY IT IS ON THE ENTITY. The milestone engine schedules in WORKING time, not
 * elapsed time: "eight hours of customs clearance" means eight hours of a day
 * when the counter is open. Which days those are is a property of the office
 * doing the work — a Douala branch and an N'Djamena branch keep different hours
 * and observe different days — so it lives here rather than in a global setting.
 *
 * INHERITANCE IS SHOWN, NOT HIDDEN. Until someone gives an entity its own
 * calendar it follows the tenant default (seeded at 9090). The banner says so
 * plainly, because presenting borrowed hours as if they had been chosen is how
 * a tenant ends up surprised that changing one branch changed nothing.
 *
 * THE MOVABLE FEASTS CARRY A WARNING. Easter and the two Eids move each year and
 * the Islamic dates are fixed locally by moon sighting, so the seeded values are
 * estimates with a real year attached. They must be confirmed annually — a
 * holiday the calendar believes in but the port does not is a due date that is
 * wrong in the expensive direction.
 */
import * as React from "react";
import { localName, tn, tr, trc, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Checkbox } from "@/components/ui/checkbox";
import { Callout } from "@/components/ui/callout";
import { TimezonePicker } from "@/components/timezone-picker";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { errMsg, useResource } from "@/lib/use-resource";
import { dateDmy } from "@/lib/format";
import { tenant } from "@/lib/api-client";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { ResponsiveList, RecordCard } from "@/components/ui/responsive-list";
import { minutesOf } from "./entity-labels";

type Day = { weekday: number; opens_at: string; closes_at: string };
type Holiday = {
  working_calendar_holiday_id?: string;
  holiday_date: string;
  is_recurring?: boolean;
  name_fr: string;
  name_en?: string | null;
  is_system?: boolean;
};
type Calendar = {
  working_calendar_id?: string;
  inherited: boolean;
  name?: string | null;
  timezone: string;
  days: Day[];
  holidays: Holiday[];
};

/** 0 = Sunday, matching working_calendar_day.weekday and JS getDay(). */
const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const getCalendar = (entityId: string) =>
  tenant<Calendar>(`/entities/${entityId}/working-calendar`);
const putCalendar = (entityId: string, body: Omit<Calendar, "inherited">) =>
  tenant<Calendar>(`/entities/${entityId}/working-calendar`, {
    method: "PUT",
    body,
  });
const resetCalendar = (entityId: string) =>
  tenant<Calendar>(`/entities/${entityId}/working-calendar/reset`, {
    method: "POST",
    body: {},
  });

/** "07:30:00" → "07:30" — a time column comes back with seconds. */
const hhmm = (v: string) => String(v || "").slice(0, 5);

const closesAfterOpening = (d: Day) => minutesOf(d.closes_at) > minutesOf(d.opens_at);

export function WorkingCalendarTab({
  entityId,
  canEdit = false,
}: {
  entityId: string;
  /** PR-01: MOD-01 edit. Without it the calendar renders read-only — checkboxes,
   *  time inputs, holiday rows, timezone and name all disable, and the Save /
   *  Follow-default / Add-holiday controls disappear. */
  canEdit?: boolean;
}) {
  const loaded = useResource<Calendar>(() => getCalendar(entityId), [entityId]);
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [draft, setDraft] = React.useState<Calendar | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!loaded.data) return;
    setDraft({
      ...loaded.data,
      days: loaded.data.days.map((d) => ({
        ...d,
        opens_at: hhmm(d.opens_at),
        closes_at: hhmm(d.closes_at),
      })),
      holidays: loaded.data.holidays.map((h) => ({
        ...h,
        holiday_date: String(h.holiday_date).slice(0, 10),
      })),
    });
  }, [loaded.data]);

  if (loaded.error) return <ErrorState message={loaded.error} />;
  if (!draft) return <p className="micro">{tr("Loading the calendar…")}</p>;

  const openOn = (weekday: number) =>
    draft.days.find((d) => d.weekday === weekday);

  const toggleDay = (weekday: number, on: boolean) =>
    setDraft((c) => {
      if (!c) return c;
      const days = on
        ? [...c.days, { weekday, opens_at: "07:30", closes_at: "17:00" }].sort(
            (a, b) => a.weekday - b.weekday,
          )
        : c.days.filter((d) => d.weekday !== weekday);
      return { ...c, days };
    });

  const setHours = (weekday: number, patch: Partial<Day>) =>
    setDraft((c) =>
      c
        ? {
            ...c,
            days: c.days.map((d) =>
              d.weekday === weekday ? { ...d, ...patch } : d,
            ),
          }
        : c,
    );

  const addHoliday = () =>
    setDraft((c) =>
      c
        ? {
            ...c,
            holidays: [
              ...c.holidays,
              { holiday_date: "", name_fr: "", is_recurring: true },
            ],
          }
        : c,
    );
  const setHoliday = (i: number, patch: Partial<Holiday>) =>
    setDraft((c) =>
      c
        ? {
            ...c,
            holidays: c.holidays.map((h, ix) =>
              ix === i ? { ...h, ...patch } : h,
            ),
          }
        : c,
    );
  const removeHoliday = (i: number) =>
    setDraft((c) =>
      c ? { ...c, holidays: c.holidays.filter((_, ix) => ix !== i) } : c,
    );

  const invalidDay = draft.days.find((d) => !closesAfterOpening(d));
  const canSave =
    canEdit &&
    draft.days.length > 0 &&
    !invalidDay &&
    draft.holidays.every((h) => h.holiday_date && h.name_fr.trim()) &&
    !busy;

  async function save() {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      await putCalendar(entityId, {
        timezone: draft.timezone,
        name: draft.name,
        days: draft.days,
        holidays: draft.holidays.map((h) => ({
          holiday_date: h.holiday_date,
          is_recurring: !!h.is_recurring,
          name_fr: h.name_fr,
          name_en: h.name_en || null,
          is_system: !!h.is_system,
        })),
      });
      toast.success(tr("Working calendar saved."));
      loaded.reload();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  /**
   * E-10: this deletes the entity's own hours and holidays, and it went on
   * the first click. Asked first, naming what goes.
   */
  async function followDefault() {
    const ok = await confirm({
      title: tr("Follow the tenant default?"),
      body: tr(
        "This entity's own opening hours and holidays are deleted, and it is scheduled against the tenant-wide calendar from now on.",
      ),
      confirmLabel: tr("Use Tenant Default"),
      cancelLabel: tr("Keep Own Calendar"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await resetCalendar(entityId);
      toast.success(tr("This entity now follows the tenant default."));
      loaded.reload();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const movable = draft.holidays.filter((h) => !h.is_recurring);

  const holidayDate = (h: Holiday, i: number) => (
    <>
      <DateField
        value={h.holiday_date}
        onChange={(iso) => setHoliday(i, { holiday_date: iso })}
        className="w-40"
        aria-label={tv("Date of holiday {{n}}", { n: i + 1 })}
        disabled={!canEdit}
      />
      {h.is_recurring && h.holiday_date && (
        <span className="micro block">
          {tv("every {{date}}", { date: dateDmy(h.holiday_date).slice(0, 5) })}
        </span>
      )}
    </>
  );
  const holidayName = (h: Holiday, i: number, lang: "fr" | "en") => (
    <Input
      value={lang === "fr" ? h.name_fr : h.name_en || ""}
      onChange={(e) =>
        setHoliday(i, lang === "fr" ? { name_fr: e.target.value } : { name_en: e.target.value })
      }
      aria-label={lang === "fr" ? tv("French name of holiday {{n}}", { n: i + 1 }) : tv("English name of holiday {{n}}", { n: i + 1 })}
      disabled={!canEdit}
    />
  );
  const holidayRepeats = (h: Holiday, i: number) => (
    <Checkbox
      checked={!!h.is_recurring}
      disabled={!canEdit}
      onCheckedChange={(v) => setHoliday(i, { is_recurring: v })}
      label={h.is_recurring ? tr("Fixed date") : tr("Moves each year")}
    />
  );
  const holidayRemove = (h: Holiday, i: number) =>
    canEdit ? (
      <button
        type="button"
        onClick={() => removeHoliday(i)}
        aria-label={tv("Remove {{name}}", { name: localName(h.name_en, h.name_fr) || tv("holiday {{n}}", { n: i + 1 }) })}
        className="px-2 text-muted-foreground hover:text-foreground"
      >
        ×
      </button>
    ) : null;


  return (
    <div className="space-y-4">
      {draft.inherited ? (
        <Callout tone="info" title={tr("Following the tenant default")}>
          {tr("This entity has no calendar of its own, so the milestone engine schedules it against the tenant-wide hours below. Saving here gives it its own. The default is left alone for everyone still following it.")}
        </Callout>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone="ok">{tr("Own Calendar")}</Pill>
          {canEdit && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void followDefault()}
              loading={busy}
            >
              {tr("Follow the Tenant Default Instead")}
            </Button>
          )}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label={tr("Timezone")}
          about={tr("Opening hours below are wall-clock time in this zone.")}
        >
          <TimezonePicker
            value={draft.timezone}
            onChange={(timezone) => setDraft({ ...draft, timezone })}
            label={tr("Timezone")}
            allowEmpty={false}
            disabled={!canEdit}
          />
        </Field>
        <Field label={tr("Calendar Name")}>
          <Input
            value={draft.name || ""}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            placeholder={tr("Douala branch")}
            disabled={!canEdit}
          />
        </Field>
      </div>

      <section className="space-y-2">
        <h3 className="text-sm font-medium text-foreground">{tr("Opening Hours")}</h3>
        <div className="space-y-1">
          {WEEKDAYS.map((label, weekday) => {
            const day = openOn(weekday);
            return (
              <div
                key={weekday}
                className="grid items-center gap-2 sm:grid-cols-[10rem_auto_auto_1fr]"
              >
                <Checkbox
                  checked={!!day}
                  disabled={!canEdit}
                  onCheckedChange={(on) => toggleDay(weekday, on)}
                  label={tr(label)}
                />
                {day ? (
                  <>
                    {/* E-10: a time control rather than a free box, so
                        "7h30" and "730" cannot be typed. A 24-hour HH:mm value
                        is what the API stores whatever the control shows. */}
                    <Input
                      type="time"
                      step={300}
                      value={day.opens_at}
                      onChange={(e) =>
                        setHours(weekday, { opens_at: e.target.value })
                      }
                      className="num w-32"
                      aria-label={tv("{{day}} opening time", { day: tr(label) })}
                      disabled={!canEdit}
                    />
                    <Input
                      type="time"
                      step={300}
                      value={day.closes_at}
                      onChange={(e) =>
                        setHours(weekday, { closes_at: e.target.value })
                      }
                      className="num w-32"
                      aria-label={tv("{{day}} closing time", { day: tr(label) })}
                      disabled={!canEdit}
                    />
                    {!closesAfterOpening(day) && (
                      <span className="text-sm text-[rgb(var(--bad))]">
                        {tr("Closing must be after opening.")}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="micro sm:col-span-3">{trc("Closed", "hours")}</span>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium text-foreground">
            {tr("Public Holidays")}
          </h3>
          {canEdit && (
            <Button size="sm" variant="outline" onClick={addHoliday}>
              {tr("Add a Holiday")}
            </Button>
          )}
        </div>

        {movable.length > 0 && (
          <Callout tone="warn" title={tr("Confirm the movable feasts each year")}>
            {tn(
              movable.length,
              "{{n}} date moves with the lunar or Easter calendar, and the Islamic feasts are fixed locally by moon sighting. The dates shipped are published estimates: count a holiday the port does not keep, and a due date falls too late.",
              "{{n}} dates move with the lunar or Easter calendar, and the Islamic feasts are fixed locally by moon sighting. The dates shipped are published estimates: count a holiday the port does not keep, and a due date falls too late.",
            )}
          </Callout>
        )}

        {draft.holidays.length === 0 ? (
          <EmptyState
            title={tr("No holidays")}
            hint={tr("Without them the engine will schedule work on 20 May.")}
          />
        ) : (
          <ResponsiveList
            items={draft.holidays}
            renderItem={(h, i) => (
              <RecordCard
                title={localName(h.name_en, h.name_fr) || tv("Holiday {{n}}", { n: i + 1 })}
                actions={holidayRemove(h, i)}
              >
                <div className="mt-2 space-y-2">
                  {holidayDate(h, i)}
                  {holidayName(h, i, "fr")}
                  {holidayName(h, i, "en")}
                  {holidayRepeats(h, i)}
                </div>
              </RecordCard>
            )}
          >
          <Table>
            <THead>
              <TR>
                <TH>{tr("Date")}</TH>
                <TH>{tr("Name (French)")}</TH>
                <TH>{tr("Name (English)")}</TH>
                <TH>{tr("Repeats Yearly")}</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {draft.holidays.map((h, i) => (
                <TR key={h.working_calendar_holiday_id || i}>
                  <TD>{holidayDate(h, i)}</TD>
                  <TD>{holidayName(h, i, "fr")}</TD>
                  <TD>{holidayName(h, i, "en")}</TD>
                  <TD>{holidayRepeats(h, i)}</TD>
                  <TD>{holidayRemove(h, i)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
          </ResponsiveList>
        )}
      </section>

      {error && <p className="text-sm text-[rgb(var(--bad))]">{error}</p>}

      {canEdit && (
        <div className="flex justify-end gap-2">
          <Button onClick={save} loading={busy} disabled={!canSave}>
            {draft.inherited
              ? tr("Give This Entity Its Own Calendar")
              : tr("Save Calendar")}
          </Button>
        </div>
      )}
      {confirmDialog}
    </div>
  );
}

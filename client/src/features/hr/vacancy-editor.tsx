/**
 * The vacancy editor — where a draft is read before anybody sees it.
 *
 * ── WHY THIS EXISTS ────────────────────────────────────────────────────────
 *
 * The drafting interview (0526) ends by SAVING a DRAFT vacancy, which means a
 * model has just written an advert under the company's name that nothing in the
 * admin could open. The kanban shows a title, a department and a pipeline; the
 * description — the part a candidate actually reads, and the part the model
 * wrote — had no surface at all. So the wizard lands here, and the same screen
 * is reachable afterwards from the vacancy header, because "review before you
 * publish" is not a one-time step in a funnel.
 *
 * ── WHO WROTE IT IS SHOWN, ALWAYS ──────────────────────────────────────────
 *
 * The drafting path never fails: when no model is reachable it falls back to a
 * deterministic template built from the recruiter's own answers, and the row
 * records `ai_provider: "template"`. That distinction is worth a line at the top
 * of this editor, because the failure it prevents is somebody publishing
 * boilerplate believing an AI wrote it (see the 0526 migration).
 *
 * ── EDIT THE TEXT, NOT A FORM OF IT ────────────────────────────────────────
 *
 * The description is one formatted text, edited the way an email is, rather than a
 * pile of "responsibilities" / "requirements" fields stitched back together on
 * save. The model writes an advert; the recruiter edits an advert.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Select } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { ErrorState } from "@/components/ui/states";
import { Markdown } from "@/components/markdown";
import { FormattedText } from "./formatted-text";
import { DateField } from "@/components/ui/date-field";
import {
  DepartmentSelect,
  type DepartmentValue,
} from "@/components/department-select";
import { ImageUpload } from "@/components/ui/image-upload";
import { useConfirm } from "@/components/ui/use-confirm";
import { NativeSelect } from "@/components/ui/select";
import { fetchObjectUrl } from "@/lib/api-client";
import { fileToDataUrl } from "@/lib/image-compress";
import { errMsg, useResource } from "@/lib/use-resource";
import * as api from "@/lib/hr-api";
import { useCan } from "@/lib/route-access";
import { VACANCY_CLEARABLE } from "./clear-on-edit";
import { withClears } from "@/lib/clear-on-edit";

const EMPLOYMENT = [
  "Full-time",
  "Part-time",
  "Contract",
  "Internship",
  "Temporary",
];

/** Numbers arrive from the API as strings (numeric columns) — an empty box and
 *  a zero are different answers, so blank stays blank rather than becoming 0. */
const num = (v: number | string | null | undefined) =>
  v === null || v === undefined || v === "" ? "" : String(v);
/** The reverse: a cleared box is an explicit null, not "leave it alone". */
const maybeNum = (v: string) => (v.trim() === "" ? null : Number(v));

const WORK_MODES = ["On-site", "Hybrid", "Remote"];

/**
 * The careers photograph (14720).
 *
 * Optional. With one, the careers list draws the role as a photo card with the
 * title over it, the role's own page opens on it, and a shared link shows it.
 * Without one, all three look exactly as they did.
 *
 * Uploaded THE MOMENT IT IS PICKED, like every other website image, rather than
 * on Save: the bytes go through the website-media pipeline (derivatives, the
 * replaced picture archived) and a half-finished upload riding on a text Save
 * is how a recruiter ends up believing a picture saved that did not.
 *
 * The thumbnail is read through the staff route, because the public one only
 * answers once the role is open and published, and a recruiter dressing a
 * draft still has to see what they chose.
 */
function CoverPhoto({
  vacancyId,
  coverId,
  onChanged,
}: {
  vacancyId: string;
  coverId: string | null;
  onChanged: (coverId: string | null) => void;
}) {
  const [provenance, setProvenance] = React.useState<api.CoverProvenance>("owned");
  const [thumb, setThumb] = React.useState<string | null>(null);
  const [thumbFailed, setThumbFailed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const [confirm, confirmEl] = useConfirm();
  const provId = React.useId();
  // Uploading and removing the photo are `edit` on recruitment (MOD-11):
  // POST and DELETE /vacancies/:id/cover.
  const can = useCan("MOD-11");

  React.useEffect(() => {
    setThumb(null);
    setThumbFailed(false);
    if (!coverId) return undefined;
    const ctl = new AbortController();
    let url: string | null = null;
    fetchObjectUrl(api.vacancyCoverPath(vacancyId, coverId), ctl.signal)
      .then((u) => {
        url = u;
        setThumb(u);
      })
      // A degraded read: the picture is still on the role, only this preview
      // failed, and the frame says so rather than claiming there is none.
      .catch(() => {
        if (!ctl.signal.aborted) setThumbFailed(true);
      });
    return () => {
      ctl.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [vacancyId, coverId]);

  async function remove() {
    const ok = await confirm({
      title: tr("Remove the Careers Photo?"),
      body: tr("The role goes back to a plain row on the careers page. The file is archived, not deleted."),
      confirmLabel: tr("Remove Photo"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    setErr(null);
    try {
      await api.removeVacancyCover(vacancyId);
      onChanged(null);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const mb = Math.round(api.VACANCY_COVER_LIMITS.maxBytes / (1024 * 1024));

  return (
    <fieldset className="grid gap-4 rounded-[10px] border p-3 sm:grid-cols-[220px_1fr]">
      <legend className="px-1 text-sm font-medium text-foreground">
        {tr("Careers Photo")}
      </legend>
      <div className="space-y-2">
        <div className="aspect-video w-full overflow-hidden rounded-md border border-[var(--border)] bg-[var(--muted)]">
          {thumb ? (
            <img
              src={thumb}
              alt={tr("Current careers photo")}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full items-center justify-center px-2 text-center text-xs text-muted-foreground">
              {!coverId
                ? tr("No photo")
                : thumbFailed
                  ? tr("Could not load the preview")
                  : tr("Loading")}
            </div>
          )}
        </div>
        {coverId && can("edit") && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void remove()}
          >
            {tr("Remove Photo")}
          </Button>
        )}
      </div>

      {can("edit") && (
        <div className="min-w-0 space-y-3">
          <Field
            label={tr("Where This Photo Came From")}
            htmlFor={provId}
            about={tr("Shown behind the role's title on the careers page, on the role's own page and when its link is shared. Nothing is public until the role is open and published.")}
          >
            <NativeSelect
              id={provId}
              value={provenance}
              disabled={busy}
              onChange={(e) => setProvenance(e.target.value as api.CoverProvenance)}
            >
              <option value="owned">{tr("Ours: we took it")}</option>
              <option value="licensed">{tr("Licensed: we have the right to use it")}</option>
              <option value="generated">{tr("Generated: an illustration of the scene")}</option>
            </NativeSelect>
          </Field>
          <ImageUpload<{ cover_vault_id: string }>
            profile="photo"
            accept="image/png,image/jpeg,image/webp"
            maxBytes={api.VACANCY_COVER_LIMITS.maxBytes}
            disabled={busy}
            label={coverId ? tr("Replace Photo") : tr("Upload Photo")}
            hint={tv("JPEG, PNG or WebP, 16:9, {{w}} px wide or more, up to {{mb}} MB", { w: String(api.VACANCY_COVER_LIMITS.minWidth), mb: String(mb) })}
            send={async (file, ctx) =>
              api.uploadVacancyCover(
                vacancyId,
                {
                  provenance,
                  data_url: await fileToDataUrl(file),
                  original_name: file.name,
                },
                ctx.onProgress,
              )
            }
            onAllComplete={(done) => {
              const last = done[done.length - 1];
              if (last) onChanged(last.cover_vault_id);
            }}
          />
          {err && <ErrorState message={err} />}
        </div>
      )}
      {confirmEl}
    </fieldset>
  );
}

/**
 * Find the city, fill the three fields.
 *
 * The same Geoapify search the worksite picker uses, through the recruitment
 * module's own route. It FILLS the boxes below rather than replacing them, for
 * two reasons: the provider can be unconfigured or rate-limited (in which case
 * this says so, and the boxes still work), and a recruiter who wants
 * "Lekki (Lagos)" rather than the provider's spelling should be able to type it.
 *
 * NOT a combobox: `SearchSelect` expects an endpoint that returns a bare array,
 * and place-search returns `{ status, results }` — the envelope exists so the
 * screen can say WHY a search came back empty instead of implying the city does
 * not exist. Keeping that meant a small control rather than bending the shared
 * one.
 */
function CityFinder({
  onPick,
}: {
  onPick: (p: { city: string; state: string; country: string }) => void;
}) {
  const [term, setTerm] = React.useState("");
  const [hits, setHits] = React.useState<api.PlaceHit[]>([]);
  const [status, setStatus] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  // The provider's own minimum is 3 characters; below it there is nothing to
  // spend a request on.
  React.useEffect(() => {
    const q = term.trim();
    if (q.length < 3) {
      setHits([]);
      setStatus(null);
      return;
    }
    let live = true;
    setBusy(true);
    const h = setTimeout(() => {
      api
        .vacancyPlaceSearch(q)
        .then((r) => {
          if (!live) return;
          setHits(r.results || []);
          setStatus(r.status);
        })
        .catch(() => live && setStatus("PROVIDER_ERROR"))
        .finally(() => live && setBusy(false));
    }, 300);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [term]);

  /** Geoapify gives the country as an ISO code; an advert wants the word. The
   *  formatted line ends with the country name, which is the cheapest honest
   *  source for it. */
  const countryOf = (hit: api.PlaceHit) => {
    const tail = String(hit.formatted || "")
      .split(",")
      .pop();
    return (tail || "").trim() || hit.country || "";
  };

  // The label is written out rather than delegated to `Field`: this control is a
  // box with a results list under it, so `Field` would clone its id onto the
  // wrapping div and the input a person types into would end up unnamed.
  const inputId = React.useId();

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <label
          htmlFor={inputId}
          className="block text-sm font-medium text-foreground"
        >
          {tr("Find a City")}
        </label>
        <InfoHint label={tr("About Find a City")} textId={`${inputId}-hint`}>
          {tr("Fills the three fields below. You can also type them by hand.")}
        </InfoHint>
      </div>
      <div className="space-y-2">
        <Input
          id={inputId}
          aria-describedby={`${inputId}-hint`}
          value={term}
          placeholder={tr("Douala, Lagos, Abidjan…")}
          onChange={(e) => setTerm(e.target.value)}
        />
        {busy && <p className="micro">{tr("Searching…")}</p>}
        {!busy && status && status !== "OK" && (
          <p className="micro">
            {api.PLACE_SEARCH_MESSAGE[status] || tr("Couldn't search for that.")}
          </p>
        )}
        {!busy && status === "OK" && hits.length === 0 && (
          <p className="micro">{tr("Nothing matched. Type the fields by hand.")}</p>
        )}
        {hits.length > 0 && (
          <ul className="divide-y rounded-[10px] border">
            {hits.map((hit, i) => (
              <li
                key={
                  hit.provider_place_id ||
                  `${hit.latitude},${hit.longitude},${i}`
                }
              >
                <button
                  type="button"
                  className="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => {
                    onPick({
                      city: hit.name || "",
                      state: hit.region || "",
                      country: countryOf(hit),
                    });
                    // The list has done its job; leaving it open invites a
                    // second click that silently overwrites the first.
                    setHits([]);
                    setTerm("");
                    setStatus(null);
                  }}
                >
                  {hit.formatted || hit.name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <span id={`${inputId}-hint`} className="sr-only">
        {tr("Fills the three fields below. You can also type them by hand.")}
      </span>
    </div>
  );
}

export function VacancyEditor({
  vacancy,
  readOnly = false,
  onClose,
  onSaved,
}: {
  vacancy: api.Vacancy;
  /** A role that may read vacancies and not edit them: every field is shown
   *  and nothing can be changed or saved. */
  readOnly?: boolean;
  onClose: () => void;
  onSaved: (v: api.Vacancy) => void;
}) {
  const [f, setF] = React.useState({
    title: vacancy.title || "",
    employment_type: vacancy.employment_type || "",
    location: vacancy.location || "",
    headcount: num(vacancy.headcount ?? 1),
    experience_years_min: num(vacancy.experience_years_min),
    salary_min: num(vacancy.salary_min),
    salary_max: num(vacancy.salary_max),
    skills: (vacancy.skills_required || []).join(", "),
    closes_on: vacancy.closes_on || "",
    // 0684 — the working pattern and the address a candidate actually asks about.
    work_mode: vacancy.work_mode || "",
    working_hours: vacancy.working_hours || "",
    days_on_site: num(vacancy.days_on_site),
    days_off_site: num(vacancy.days_off_site),
    days_off: num(vacancy.days_off),
    probation_months: num(vacancy.probation_months),
    location_city: vacancy.location_city || "",
    location_state: vacancy.location_state || "",
    location_country: vacancy.location_country || "",
    target_start_date: vacancy.target_start_date || "",
    description: vacancy.description || "",
  });
  const [salaryHidden, setSalaryHidden] = React.useState(
    Boolean(vacancy.salary_hidden),
  );
  const [apply, setApply] = React.useState({
    require_cover_letter: Boolean(vacancy.apply_config?.require_cover_letter),
    require_portfolio: Boolean(vacancy.apply_config?.require_portfolio),
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  /**
   * Seeded from the ROW, not from null.
   *
   * `scope_id` is the department reference (0490) and it is what record-level
   * access filters on and what carries onto the employee at hire. Starting it
   * at null meant every save through this editor sent `scope_id: null` and
   * silently unassigned the vacancy from its part of the organigramme — for
   * anybody who edited a salary and never touched the department control.
   */
  const [dept, setDept] = React.useState<DepartmentValue>({
    scope_id: vacancy.scope_id || null,
    department: vacancy.department || null,
  });
  // The photograph saves itself on pick (see CoverPhoto), so it is tracked
  // apart from the form and the list is told at once.
  // The company hiring (HIR-15): the short form could leave it empty and nothing
  // could put it right afterwards.
  const companies = useResource(() => api.hiringEntities(), []);
  const choices = companies.data || [];
  const [entityId, setEntityId] = React.useState(vacancy.entity_id || "");
  const [coverId, setCoverId] = React.useState<string | null>(
    vacancy.cover_vault_id || null,
  );
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const drafted = vacancy.ai_provider;
  const bandInverted =
    f.salary_min !== "" &&
    f.salary_max !== "" &&
    Number(f.salary_max) < Number(f.salary_min);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      onSaved(
        // The older fields below still go absent when blank; withClears turns
        // an emptied one into null so it is cleared rather than kept.
        await api.updateVacancy(vacancy.vacancy_id, withClears({
          title: f.title,
          ...(entityId && entityId !== vacancy.entity_id ? { entity_id: entityId } : {}),
          scope_id: dept.scope_id,
          department: dept.department || undefined,
          description: f.description || undefined,
          employment_type: f.employment_type || undefined,
          location: f.location || undefined,
          headcount: f.headcount === "" ? undefined : Number(f.headcount),
          experience_years_min:
            f.experience_years_min === ""
              ? undefined
              : Number(f.experience_years_min),
          salary_min: f.salary_min === "" ? undefined : Number(f.salary_min),
          salary_max: f.salary_max === "" ? undefined : Number(f.salary_max),
          skills_required: f.skills
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          closes_on: f.closes_on || undefined,
          // Null rather than undefined: emptying a box has to CLEAR the column,
          // and undefined would quietly leave the old value on the advert.
          work_mode: f.work_mode || null,
          working_hours: f.working_hours || null,
          days_on_site: maybeNum(f.days_on_site),
          days_off_site: maybeNum(f.days_off_site),
          days_off: maybeNum(f.days_off),
          probation_months: maybeNum(f.probation_months),
          location_city: f.location_city || null,
          location_state: f.location_state || null,
          location_country: f.location_country || null,
          target_start_date: f.target_start_date || null,
          salary_hidden: salaryHidden,
          apply_config: apply,
        }, vacancy, VACANCY_CLEARABLE)),
      );
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={readOnly ? tr("Vacancy Advert") : drafted ? tr("Review Draft") : tr("Edit Vacancy")}
      description={tr("Nothing is public until you open the role and publish it to the careers page.")}
      size="xl"
      headerRight={
        drafted ? (
          <Pill tone={drafted === "template" ? "warn" : "ok"}>
            {drafted === "template"
              ? tr("Written without AI")
              : tr("Drafted by Praxis AI")}
          </Pill>
        ) : undefined
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Close")}
          </Button>
          {!readOnly && (
            <Button
              loading={busy}
              disabled={!f.title.trim() || bandInverted || busy}
              onClick={() => void save()}
            >
              {tr("Save")}
            </Button>
          )}
        </>
      }
    >
      {/* `disabled` on the fieldset freezes every field inside it for a reader. */}
      <fieldset disabled={readOnly} className="min-w-0 space-y-4">
        {/* A template draft is real, editable content — but it says less than a
            model would, and the person reading it should know which they have. */}
        {drafted === "template" && (
          <Callout
            tone="warn"
            title={tr("No AI wrote this")}
            action={
              <InfoHint label={tr("About a draft written without AI")}>
                {tr("No provider was reachable, so the draft was built from your answers alone. It says less than a model would.")}
              </InfoHint>
            }
          >
            {tr("Read it closely before you publish.")}
          </Callout>
        )}

        <Field label={tr("Title")} required>
          <Input
            value={f.title}
            onChange={(e) => set("title", e.target.value)}
          />
        </Field>

        {(choices.length > 1 || (choices.length === 1 && !vacancy.entity_id)) && (
          <Field label={tr("Company")} about={tr("Which company is hiring. Its name is in every email to the candidates, and it sets the currency of the salary.")}>
            <Select
              value={entityId}
              onValueChange={setEntityId}
              placeholder={tr("Choose the hiring company…")}
              options={choices.map((c) => ({ value: c.entity_id, label: c.name }))}
            />
          </Field>
        )}

        <CoverPhoto
          vacancyId={vacancy.vacancy_id}
          coverId={coverId}
          onChanged={(id) => {
            setCoverId(id);
            onSaved({ ...vacancy, cover_vault_id: id });
          }}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tr("Department")}
            about={tr("From your organisation chart: People & HR › Organisation.")}
            htmlFor="vacancy-department"
          >
            <DepartmentSelect id="vacancy-department" value={dept} onChange={setDept} placeholder={tr("None")} />
          </Field>
          <Field label={tr("Employment Type")}>
            <Input
              list="vacancy-employment-types"
              value={f.employment_type}
              onChange={(e) => set("employment_type", e.target.value)}
            />
          </Field>
        </div>
        {/* A datalist rather than a select: the column is free text, the model
            can return something outside the list, and a select would silently
            drop it. */}
        <datalist id="vacancy-employment-types">
          {EMPLOYMENT.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={tr("Work Mode")}>
            <Select
              value={f.work_mode}
              onValueChange={(v) => set("work_mode", v)}
              placeholder={tr("Not set")}
              options={WORK_MODES.map((m) => ({ value: m, label: tr(m) }))}
            />
          </Field>
          <Field label={tr("Working Hours")}>
            <Input
              placeholder="9am to 5pm, Mon to Fri"
              value={f.working_hours}
              onChange={(e) => set("working_hours", e.target.value)}
            />
          </Field>
          <Field label={tr("Probation")} about={tr("In months. Blank if there is none.")}>
            <Input
              type="number"
              min={0}
              max={24}
              inputMode="numeric"
              placeholder={tr("Months")}
              value={f.probation_months}
              onChange={(e) => set("probation_months", e.target.value)}
            />
          </Field>
        </div>

        {/* The week, as a candidate weighs it up. Three separate numbers rather
            than a computed split: a four-day week with one day off-site and two
            days off is a real shape, and inferring any of them from the others
            would state something the recruiter did not. */}
        <div className="grid gap-4 sm:grid-cols-3">
          {(
            [
              ["days_on_site", "Days On-Site"],
              ["days_off_site", "Days Off-Site"],
              ["days_off", "Days Off"],
            ] as const
          ).map(([key, label]) => (
            <Field key={key} label={tr(label)}>
              <Input
                type="number"
                min={0}
                max={7}
                inputMode="numeric"
                value={f[key]}
                onChange={(e) => set(key, e.target.value)}
              />
            </Field>
          ))}
        </div>

        <CityFinder
          onPick={(place) =>
            setF((s) => ({
              ...s,
              location_city: place.city,
              location_state: place.state,
              location_country: place.country,
            }))
          }
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={tr("City")}>
            <Input
              value={f.location_city}
              onChange={(e) => set("location_city", e.target.value)}
            />
          </Field>
          <Field label={tr("State / Region")}>
            <Input
              value={f.location_state}
              onChange={(e) => set("location_state", e.target.value)}
            />
          </Field>
          <Field label={tr("Country")}>
            <Input
              value={f.location_country}
              onChange={(e) => set("location_country", e.target.value)}
            />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            label={tr("Location Line")}
            about={tr("Optional. Overrides the three fields above on the careers page.")}
          >
            <Input
              value={f.location}
              onChange={(e) => set("location", e.target.value)}
            />
          </Field>
          <Field label={tr("Positions")}>
            <Input
              type="number"
              min={1}
              inputMode="numeric"
              value={f.headcount}
              onChange={(e) => set("headcount", e.target.value)}
            />
          </Field>
          <Field label={tr("Minimum Experience")}>
            <Input
              type="number"
              min={0}
              inputMode="numeric"
              placeholder={tr("Years")}
              value={f.experience_years_min}
              onChange={(e) => set("experience_years_min", e.target.value)}
            />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={vacancy.salary_currency ? tv("Salary From ({{currency}} per month)", { currency: vacancy.salary_currency }) : tr("Salary From")}
          >
            <Input
              type="number"
              min={0}
              inputMode="numeric"
              value={f.salary_min}
              onChange={(e) => set("salary_min", e.target.value)}
            />
          </Field>
          <Field
            label={vacancy.salary_currency ? tv("Salary To ({{currency}} per month)", { currency: vacancy.salary_currency }) : tr("Salary To")}
            error={
              bandInverted
                ? tr("The highest salary cannot be below the lowest.")
                : undefined
            }
          >
            <Input
              type="number"
              min={0}
              inputMode="numeric"
              value={f.salary_max}
              onChange={(e) => set("salary_max", e.target.value)}
            />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={tr("Target Start Date")}
            >
              <DateField
                value={f.target_start_date}
                onChange={(iso) => set("target_start_date", iso)}
              />
            </Field>
            <div className="space-y-2 pt-6">
              <Checkbox
                checked={salaryHidden}
                onCheckedChange={setSalaryHidden}
                label={tr("Keep the salary confidential")}
                about={tr("The band stays on the record for payroll and AI scoring. The careers page omits it entirely.")}
              />
            </div>
          </div>

          {/* What the public form REFUSES to submit without. Enforced server-side
            in careers.service — a toggle a curl can walk past would be a lie
            told to whoever set it. */}
          <fieldset className="space-y-2 rounded-[10px] border p-3">
            <legend className="px-1 text-sm font-medium text-foreground">
              {tr("Require from Applicants")}
            </legend>
            <Checkbox
              checked={apply.require_cover_letter}
              onCheckedChange={(v) =>
                setApply((a) => ({ ...a, require_cover_letter: v }))
              }
              label={tr("A covering note")}
            />
            <Checkbox
              checked={apply.require_portfolio}
              onCheckedChange={(v) =>
                setApply((a) => ({ ...a, require_portfolio: v }))
              }
              label={tr("A portfolio link")}
            />
          </fieldset>

          <Field
            label={tr("Skills")}
            about={tr("These are what the AI scores applicants against.")}
          >
            <Input
              placeholder={tr("Comma separated")}
              value={f.skills}
              onChange={(e) => set("skills", e.target.value)}
            />
          </Field>
          <Field label={tr("Closing Date")} about={tr("Shown on the careers page.")}>
            <DateField
              value={f.closes_on}
              onChange={(iso) => set("closes_on", iso)}
            />
          </Field>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="block text-sm font-medium text-foreground">
                {tr("Advert")}
              </span>
              <InfoHint label={tr("About the advert")}>
                {tr("What candidates read on the careers page. It looks there as it looks here.")}
              </InfoHint>
            </div>
          </div>
          {readOnly ? (
            <div className="rounded-[10px] border bg-muted/20 p-4">
              {f.description.trim() ? (
                <Markdown text={f.description} />
              ) : (
                <p className="micro">{tr("Nothing written yet.")}</p>
              )}
            </div>
          ) : (
            <FormattedText
              initialMd={vacancy.description}
              onChange={(md) => set("description", md)}
              ariaLabel={tr("Advert text")}
              placeholder={tr("Write the advert here.")}
              className="max-h-[60vh]"
            />
          )}
        </div>

        {error && <ErrorState message={error} />}
      </fieldset>
    </Modal>
  );
}

export default VacancyEditor;

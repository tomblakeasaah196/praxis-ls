/**
 * HR — the talent pool (a view of Recruitment) and succession plans (a
 * section of Appraisals). One page until 4 Dec 2026.
 *
 * Split out of `features/hr/pages.tsx` in Phase 4 (audit F7).
 */

import * as React from "react";
import { tr } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Pill } from "@/components/ui/pill";
import { DataList, type Column } from "@/components/data-list";
import { useListPaged, errMsg } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { Pagination } from "@/components/ui/pagination";
import { tenant } from "@/lib/api-client";
import { dateFmt } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { READINESS, readinessMeta } from "./sops";
import { EmployeePicker } from "@/components/employee-picker";
import { ConsiderDialog, type ConsiderSource } from "./consider-dialog";
import { useCan, useCanUseModule } from "@/lib/route-access";
import { PagedView } from "./my-hr-paged";
import { PAGE_SIZE, useRefreshPaths } from "./my-hr-paged-state";

type Talent = {
  talent_pool_id: string;
  full_name?: string | null;
  skills?: string | null;
  notes?: string | null;
  created_at?: string | null;
  /** When somebody last put them in front of a role (0703). */
  last_considered_at?: string | null;
};

function TalentForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = React.useState({ full_name: "", skills: "", notes: "" });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await tenant("/talent-pool", {
        method: "POST",
        body: {
          full_name: f.full_name,
          skills: f.skills || undefined,
          notes: f.notes || undefined,
        },
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Add to Talent Pool"
      description="Keep a candidate on file for future roles."
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Full Name")} required>
          <Input
            value={f.full_name}
            onChange={(e) => set("full_name", e.target.value)}
          />
        </Field>
        <Field label={tr("Skills")}>
          <Input
            value={f.skills}
            onChange={(e) => set("skills", e.target.value)}
            placeholder="Customs, French, forklift…"
          />
        </Field>
        <Field label={tr("Notes")}>
          <Input
            value={f.notes}
            onChange={(e) => set("notes", e.target.value)}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={!f.full_name || busy}>
            Add
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ── Succession plans — role → incumbent/successor with a readiness horizon ── */
type Succession = {
  succession_plan_id: string;
  role_title?: string | null;
  incumbent_id?: string | null;
  successor_id?: string | null;
  incumbent_name?: string | null;
  successor_name?: string | null;
  readiness?: string | null;
  notes?: string | null;
};

function SuccessionForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = React.useState({
    role_title: "",
    incumbent_id: "",
    successor_id: "",
    readiness: "1_2_years",
    notes: "",
  });
  // The names behind the two ids, so the form can show who is chosen without
  // holding a roster of the whole company to look them up.
  const [names, setNames] = React.useState({ incumbent: "", successor: "" });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await tenant("/succession", {
        method: "POST",
        body: {
          role_title: f.role_title,
          incumbent_id: f.incumbent_id || undefined,
          successor_id: f.successor_id || undefined,
          readiness: f.readiness || undefined,
          notes: f.notes || undefined,
        },
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="New Succession Plan"
      description="Name a role's successor and how ready they are."
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Role")} required>
          <Input
            value={f.role_title}
            onChange={(e) => set("role_title", e.target.value)}
            placeholder="Head of Operations"
          />
        </Field>
        {/* Was a pair of <Select>s built from an unpaginated `/employees` call,
            which the API caps at 50 rows: on any tenant with more than fifty
            staff the fifty-first person onwards could not be named as a
            successor AT ALL, and nothing on screen said so. Same defect, same
            fix as the training roster. */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <EmployeePicker
              id="succession-incumbent"
              label={names.incumbent ? `Incumbent: ${names.incumbent}` : "Incumbent"}
              placeholder="Search for the current holder…"
              onPick={(e) => {
                set("incumbent_id", e.employee_id);
                setNames((n) => ({ ...n, incumbent: e.full_name || e.employee_id }));
              }}
            />
          </div>
          <div>
            <EmployeePicker
              id="succession-successor"
              label={names.successor ? `Successor: ${names.successor}` : "Successor"}
              placeholder="Search for the successor…"
              onPick={(e) => {
                set("successor_id", e.employee_id);
                setNames((n) => ({ ...n, successor: e.full_name || e.employee_id }));
              }}
            />
          </div>
        </div>
        <Field label="Readiness">
          <Select
            value={f.readiness}
            onChange={(e) => set("readiness", e.target.value)}
          >
            {READINESS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={tr("Notes")}>
          <Input
            value={f.notes}
            onChange={(e) => set("notes", e.target.value)}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={!f.role_title || busy}>
            Add plan
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ── Past applicants (0525) ──────────────────────────────────────────────────
 *
 * The bench above is HAND-ENTERED contacts — people somebody met and typed in.
 * This is everyone who actually applied and was not hired, across every vacancy,
 * and it is the more valuable of the two by a distance: their CV is on file,
 * they have been scored, and the vacancy they came through is recorded. A
 * candidate who was right but late is the cheapest hire available next quarter,
 * and until this panel there was no way to find them again.
 *
 * Deliberately NOT copied into `talent_pool`: doing so would have flattened all
 * of that into a name and a comma-separated skills string, which is precisely
 * the information that makes going back to somebody worthwhile.
 */
function PastApplicants() {
  const [term, setTerm] = React.useState("");
  const [page, setPage] = React.useState(0);
  const [considering, setConsidering] = React.useState<ConsiderSource | null>(null);
  // The query scans applicants across every vacancy, so it waits for a pause in
  // the typing, and it is read twenty-five at a time: it used to stop at a
  // hundred and say nothing about the rest.
  const q = useDebounced(term.trim(), 400);
  React.useEffect(() => setPage(0), [q]);
  const pool = useListPaged<api.Applicant>("/vacancies/talent-pool", { page, pageSize: PAGE_SIZE, q });

  const cols: Column<api.Applicant>[] = [
    {
      key: "name",
      label: "Name",
      render: (r) => (
        <span className="font-medium text-foreground">{r.full_name}</span>
      ),
    },
    {
      key: "skills",
      label: "Skills",
      render: (r) =>
        (r.skills || []).length ? (
          <span className="flex flex-wrap gap-1">
            {(r.skills || []).slice(0, 6).map((s) => (
              <Pill key={s} tone="mute">
                {s}
              </Pill>
            ))}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: "from",
      label: "Applied For",
      /*
       * An OPEN application has no vacancy (13792): `vacancy_id` is NULL and the
       * status is TALENT_POOL from the moment it arrives, so `searchPool`'s LEFT
       * JOIN returns a null title and this cell used to read "—".
       *
       * That em-dash is the same glyph the Skills and AI-match columns use for
       * "nothing recorded", which made a CV somebody deliberately sent on spec
       * indistinguishable from an application whose vacancy row had been
       * deleted. It is the opposite reading: the first is a person who wrote in
       * cold, the second is a gap in the data.
       *
       * Keyed on `source` rather than on `vacancy_title` being null, because
       * only `source` can tell those two apart — the careers page stamps
       * `careers_open`, and nothing else writes it.
       */
      render: (r) =>
        r.source === "careers_open" ? (
          <Pill tone="mute">Open application</Pill>
        ) : (
          <span className="text-muted-foreground">{r.vacancy_title || "—"}</span>
        ),
    },
    {
      key: "score",
      label: "AI Match",
      // The provisional marker survives into this table for the same reason it
      // survives onto the pipeline card: the number means two different things
      // and this is a list somebody skims.
      render: (r) =>
        typeof r.ai_score === "number" ? (
          <Pill tone={r.ai_provisional === false ? "ok" : "mute"}>
            {r.ai_provisional === false ? "" : "~"}
            {r.ai_score}
          </Pill>
        ) : (
          <span className="micro">—</span>
        ),
    },
    {
      key: "when",
      label: "Applied",
      render: (r) => (
        <span className="num text-muted-foreground">
          {dateFmt(r.applied_at)}
        </span>
      ),
    },
    {
      // THE action this table has been missing since 0525. Finding somebody was
      // never the hard part; going back to them was.
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setConsidering({
                kind: "applicant",
                id: r.applicant_id,
                name: r.full_name,
                // Same distinction as the column above: "considered from an
                // open application" is a different provenance from "considered
                // from a vacancy nobody can name any more".
                from:
                  r.source === "careers_open"
                    ? "Open application"
                    : r.vacancy_title,
              })
            }
          >
            Consider
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <div className="sec">
        <h2>Past applicants</h2>
        <span className="ln" />
      </div>
      <div className="mb-3">
        <Input
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder="Search by name, skill or assessment…"
          aria-label="Search past applicants"
        />
      </div>
      <DataList
        columns={cols}
        rows={pool.rows}
        error={pool.error}
        loading={pool.loading}
        rowKey={(r) => r.applicant_id}
        empty={{
          title: q ? "Nobody matched" : "No past applicants yet",
          hint: q
            ? "Try a different skill or spelling."
            : "Candidates you reject or move to the pool appear here for future roles.",
        }}
      />
      <Pagination page={pool.page} pageSize={pool.pageSize} total={pool.total} onPageChange={setPage} />
      {considering && (
        <ConsiderDialog
          source={considering}
          onClose={() => setConsidering(null)}
          onDone={() => pool.reload()}
        />
      )}
    </>
  );
}

/**
 * Recruitment › Talent Pool (`/hr/recruitment?view=pool`).
 *
 * Its own tab until the lean round of 4 Dec 2026, when the owner asked for it
 * under Vacancies (now Recruitment): it is where recruiters go BACK to people,
 * so it belongs beside the board they came from. Two lists: past applicants
 * (applications moved to the pool, and open applications from the careers
 * page) and the people HR added by hand. Succession plans, which used to share
 * the page, are about current staff and moved to Appraisals.
 */
export function TalentPoolView() {
  const can = useCan("MOD-19");
  const [term, setTerm] = React.useState("");
  const [page, setPage] = React.useState(0);
  const q = useDebounced(term.trim(), 400);
  React.useEffect(() => setPage(0), [q]);
  const { rows, error, loading, reload, ...paging } = useListPaged<Talent>("/talent-pool", {
    page,
    pageSize: PAGE_SIZE,
    q,
  });
  const [creating, setCreating] = React.useState(false);
  const [considering, setConsidering] = React.useState<ConsiderSource | null>(null);
  const cols: Column<Talent>[] = [
    {
      key: "full_name",
      label: "Name",
      render: (r) => (
        <span className="font-medium text-foreground">
          {r.full_name || "—"}
        </span>
      ),
    },
    {
      key: "skills",
      label: "Skills",
      render: (r) =>
        (r.skills || "").trim() ? (
          <span className="flex flex-wrap gap-1">
            {r
              .skills!.split(/[,;]/)
              .map((s) => s.trim())
              .filter(Boolean)
              .map((s) => (
                <span
                  key={s}
                  className="rounded-md bg-[rgb(var(--ink)/0.06)] px-1.5 py-0.5 text-xs text-muted-foreground"
                >
                  {s}
                </span>
              ))}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: "created_at",
      label: "Added",
      render: (r) => (
        <span className="num text-muted-foreground">
          {dateFmt(r.created_at)}
        </span>
      ),
    },
    {
      key: "last",
      label: "Last Approached",
      // Stops two recruiters ringing the same person about two roles in the
      // same week — the thing that makes a company look disorganised to exactly
      // the people it wants to hire.
      render: (r) =>
        r.last_considered_at ? (
          <span className="num text-muted-foreground">
            {dateFmt(r.last_considered_at)}
          </span>
        ) : (
          <span className="micro">—</span>
        ),
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setConsidering({
                kind: "bench",
                id: r.talent_pool_id,
                name: r.full_name || "this candidate",
              })
            }
          >
            Consider
          </Button>
        </div>
      ),
    },
  ];
  return (
    <>
      <PastApplicants />
      <div className="sec">
        <h2>{tr("Added by Hand")}</h2>
        <span className="ln" />
        {can("create") && (
          <button className="text-primary-ink" onClick={() => setCreating(true)}>
            Add candidate
          </button>
        )}
      </div>
      <div className="mb-3">
        <Input
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder="Search by name or skill…"
          aria-label="Search added by hand"
        />
      </div>
      <DataList
        columns={cols}
        rows={rows}
        error={error}
        loading={loading}
        rowKey={(r) => r.talent_pool_id}
        empty={{
          title: q ? "Nobody matched" : "Nobody added by hand",
          hint: q
            ? "Try a different skill or spelling."
            : "Add promising candidates you met outside a vacancy.",
        }}
      />
      <Pagination page={paging.page} pageSize={paging.pageSize} total={paging.total} onPageChange={setPage} />
      {creating && (
        <TalentForm onClose={() => setCreating(false)} onSaved={reload} />
      )}
      {considering && (
        <ConsiderDialog
          source={considering}
          onClose={() => setConsidering(null)}
          onDone={reload}
        />
      )}
    </>
  );
}

/**
 * Appraisals › Succession Plans: who replaces whom, and how ready they are.
 * Moved here from the talent pool page on 4 Dec 2026, because a successor is a
 * member of staff, not an applicant. MOD-19 grants it, so a reader without it
 * sees nothing rather than a refusal.
 */
export function SuccessionPanel() {
  const open = useCanUseModule("MOD-19");
  const can = useCan("MOD-19");
  const refresh = useRefreshPaths();
  const [planning, setPlanning] = React.useState(false);
  const [readiness, setReadiness] = React.useState("");
  if (!open) return null;
  return (
    <>
      <PagedView<Succession>
        path="/succession"
        searchLabel={tr("Search succession plans")}
        extra={{ readiness: readiness || undefined }}
        empty={tr("No succession plans yet")}
        emptyFiltered={tr("No plan matches that.")}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label={tr("Readiness")}
              value={readiness}
              onChange={(e) => setReadiness(e.target.value)}
              className="w-auto"
            >
              <option value="">{tr("All Readiness")}</option>
              {READINESS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </Select>
            {can("create") && <Button onClick={() => setPlanning(true)}>{tr("New Plan")}</Button>}
          </div>
        }
      >
        {(planList) => (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {planList.map((p) => {
              const rm = readinessMeta(p.readiness);
              return (
                <div key={p.succession_plan_id} className="lux-card p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-medium text-foreground">{p.role_title || "—"}</div>
                    {rm && <Pill tone={rm.tone}>{rm.label}</Pill>}
                  </div>
                  <div className="mt-3 space-y-1 text-sm">
                    <div className="flex justify-between gap-2">
                      <span className="micro">Incumbent</span>
                      <span className="text-muted-foreground">{p.incumbent_name || "—"}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="micro">Successor</span>
                      <span className="font-medium text-foreground">{p.successor_name || "—"}</span>
                    </div>
                  </div>
                  {p.notes && <p className="mt-2 text-xs text-muted-foreground">{p.notes}</p>}
                </div>
              );
            })}
          </div>
        )}
      </PagedView>
      {planning && (
        <SuccessionForm
          onClose={() => setPlanning(false)}
          onSaved={() => refresh("/succession")}
        />
      )}
    </>
  );
}

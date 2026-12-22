/**
 * HR: the talent pool, a view of Recruitment. Succession plans, which shared
 * the page until 4 Dec 2026, are in succession.tsx.
 *
 * Split out of `features/hr/pages.tsx` in Phase 4 (audit F7).
 */

import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Pill } from "@/components/ui/pill";
import { DataList, type Column } from "@/components/data-list";
import { useListPaged, errMsg } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { Pagination } from "@/components/ui/pagination";
import { tenant } from "@/lib/api-client";
import { dateFmt } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { ConsiderDialog, type ConsiderSource } from "./consider-dialog";
import { useCan } from "@/lib/route-access";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { PAGE_SIZE } from "./my-hr-paged-state";

type Talent = {
  talent_pool_id: string;
  full_name?: string | null;
  email?: string | null;
  phone?: string | null;
  job_title?: string | null;
  skills?: string | null;
  notes?: string | null;
  created_at?: string | null;
  /** When somebody last put them in front of a role (0703). */
  last_considered_at?: string | null;
};

function TalentForm({
  entry,
  onClose,
  onSaved,
}: {
  /** The person being corrected; absent when one is added. */
  entry?: Talent;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = React.useState({
    full_name: entry?.full_name || "",
    email: entry?.email || "",
    phone: entry?.phone || "",
    job_title: entry?.job_title || "",
    skills: entry?.skills || "",
    notes: entry?.notes || "",
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await tenant(entry ? `/talent-pool/${encodeURIComponent(entry.talent_pool_id)}` : "/talent-pool", {
        method: entry ? "PATCH" : "POST",
        body: {
          full_name: f.full_name.trim(),
          email: f.email.trim() || null,
          phone: f.phone.trim() || null,
          job_title: f.job_title.trim() || null,
          skills: f.skills.trim() || null,
          notes: f.notes.trim() || null,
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
      title={entry ? tr("Edit Entry") : tr("Add to Talent Pool")}
      description={entry ? undefined : tr("Keep a candidate on file for future roles.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Full Name")} required>
          <Input
            value={f.full_name}
            onChange={(e) => set("full_name", e.target.value)}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Email")} htmlFor="tp-email" about={tr("It goes with them when you put them forward for a role, so you can write to them from their page.")}>
            <Input id="tp-email" type="email" value={f.email} onChange={(e) => set("email", e.target.value)} />
          </Field>
          <Field label={tr("Phone")} htmlFor="tp-phone">
            <Input id="tp-phone" type="tel" value={f.phone} maxLength={40} onChange={(e) => set("phone", e.target.value)} />
          </Field>
        </div>
        <Field label={tr("Current Job Title")} htmlFor="tp-title">
          <Input id="tp-title" value={f.job_title} maxLength={200} onChange={(e) => set("job_title", e.target.value)} />
        </Field>
        <Field label={tr("Skills")}>
          <Input
            value={f.skills}
            onChange={(e) => set("skills", e.target.value)}
            placeholder={tr("Customs, French, forklift…")}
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
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!f.full_name.trim() || busy}>
            {entry ? tr("Save") : tr("Add")}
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
  // Putting somebody forward adds a candidate to a role: `edit` on Recruitment,
  // not on the pool (HIR-21).
  const canConsider = useCan("MOD-11")("edit");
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
      label: tr("Name"),
      render: (r) => (
        <span className="font-medium text-foreground">{r.full_name}</span>
      ),
    },
    {
      key: "skills",
      label: tr("Skills"),
      render: (r) =>
        (r.skills || []).length ? (
          <span className="flex flex-wrap gap-1">
            {(r.skills || []).slice(0, 6).map((s) => (
              <Pill key={s} tone="mute">
                {s}
              </Pill>
            ))}
          </span>
        ) : null,
    },
    {
      key: "from",
      label: tr("Applied For"),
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
          <Pill tone="mute">{tr("Open application")}</Pill>
        ) : (
          <span className="text-muted-foreground">{r.vacancy_title || ""}</span>
        ),
    },
    {
      key: "score",
      label: tr("AI Match"),
      // The provisional marker survives into this table for the same reason it
      // survives onto the pipeline card: the number means two different things
      // and this is a list somebody skims.
      render: (r) =>
        typeof r.ai_score === "number" ? (
          <Pill tone={r.ai_provisional === false ? "ok" : "mute"}>
            {r.ai_provisional === false ? "" : "~"}
            {r.ai_score}
          </Pill>
        ) : null,
    },
    {
      key: "when",
      label: tr("Applied"),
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
      render: (r) => canConsider && (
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
                    ? tr("Open application")
                    : r.vacancy_title,
              })
            }
          >
            {tr("Consider")}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <div className="sec">
        <h2>{tr("Past Applicants")}</h2>
        <span className="ln" />
      </div>
      <div className="mb-3">
        <Input
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={tr("Search by name, skill or assessment…")}
          aria-label={tr("Search past applicants")}
        />
      </div>
      <DataList
        columns={cols}
        rows={pool.rows}
        error={pool.error}
        loading={pool.loading}
        rowKey={(r) => r.applicant_id}
        empty={{
          title: q ? tr("Nobody matched") : tr("No past applicants yet"),
          hint: q ? tr("Try a different skill or spelling.") : undefined,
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
  const canConsider = useCan("MOD-11")("edit");
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [editing, setEditing] = React.useState<Talent | null>(null);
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
      label: tr("Name"),
      render: (r) => (
        <span className="font-medium text-foreground">
          {r.full_name || ""}
        </span>
      ),
    },
    {
      key: "contact",
      label: tr("Contact"),
      render: (r) => (
        <span className="block min-w-0 text-muted-foreground">
          {r.job_title && <span className="block truncate text-foreground">{r.job_title}</span>}
          {[r.email, r.phone].filter(Boolean).join(" · ")}
        </span>
      ),
    },
    {
      key: "skills",
      label: tr("Skills"),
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
        ) : null,
    },
    {
      key: "created_at",
      label: tr("Added"),
      render: (r) => (
        <span className="num text-muted-foreground">
          {dateFmt(r.created_at)}
        </span>
      ),
    },
    {
      key: "last",
      label: tr("Last Approached"),
      // Stops two recruiters ringing the same person about two roles in the
      // same week — the thing that makes a company look disorganised to exactly
      // the people it wants to hire.
      render: (r) =>
        r.last_considered_at ? (
          <span className="num text-muted-foreground">
            {dateFmt(r.last_considered_at)}
          </span>
        ) : null,
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex justify-end gap-1">
          {canConsider && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setConsidering({
                  kind: "bench",
                  id: r.talent_pool_id,
                  name: r.full_name || tr("this candidate"),
                })
              }
            >
              {tr("Consider")}
            </Button>
          )}
          {can("edit") && (
            <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
              {tr("Edit")}
            </Button>
          )}
          {can("delete") && (
            <Button size="sm" variant="ghost" onClick={() => void remove(r)}>
              {tr("Remove")}
            </Button>
          )}
        </div>
      ),
    },
  ];
  async function remove(r: Talent) {
    const ok = await confirm({
      title: tv("Remove {{name}} from the talent pool?", { name: r.full_name || tr("this candidate") }),
      body: tr("They leave this list. Any role they were already put forward for keeps them."),
      confirmLabel: tr("Remove from Pool"),
      cancelLabel: tr("Keep on File"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await tenant(`/talent-pool/${encodeURIComponent(r.talent_pool_id)}`, { method: "DELETE" });
      toast.success(tr("Removed from the talent pool."));
      reload();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }
  return (
    <>
      {confirmDialog}
      {editing && <TalentForm entry={editing} onClose={() => setEditing(null)} onSaved={reload} />}
      <PastApplicants />
      <div className="sec">
        <h2>{tr("Added by Hand")}</h2>
        <span className="ln" />
        {can("create") && (
          <button className="text-primary-ink" onClick={() => setCreating(true)}>
            {tr("Add Candidate")}
          </button>
        )}
      </div>
      <div className="mb-3">
        <Input
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={tr("Search by name or skill…")}
          aria-label={tr("Search added by hand")}
        />
      </div>
      <DataList
        columns={cols}
        rows={rows}
        error={error}
        loading={loading}
        rowKey={(r) => r.talent_pool_id}
        empty={{
          title: q ? tr("Nobody matched") : tr("Nobody added by hand"),
          hint: q ? tr("Try a different skill or spelling.") : undefined,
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

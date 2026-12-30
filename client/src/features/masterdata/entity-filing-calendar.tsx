/**
 * The entity's Filing Calendar, on Tax & Jurisdiction (audit E-06, decision D8
 * of 14/12/2026).
 *
 * It used to be a read-only table, although the API has always offered four
 * writes on it (corporate_entity.routes.js, all MOD-01 `edit`):
 *
 *   Generate Now   POST /entities/:id/tax-obligations/generate
 *                  The scheduler runs it nightly, so a tax registration added
 *                  this morning showed no filings until tomorrow. Idempotent on
 *                  the server, which is what makes it safe as a button.
 *   Mark Done      POST …/:obligationId/status { status: "DONE" }
 *   Waive          POST …/:obligationId/status { status: "WAIVED", reason }
 *                  A waiver means the filing is never chased again, so the
 *                  reason is asked for at the point of commit.
 *   Reopen         POST …/:obligationId/status { status: "PENDING" }
 *   Assign         POST …/:obligationId/assign { responsible_user_id }
 *
 * The rows come from the /360 bundle; every write reloads it through
 * `onChanged`, so the KPI band and this table cannot disagree.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { tenant } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { ResponsiveList, RecordCard } from "@/components/ui/responsive-list";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { usePrompt } from "@/components/ui/use-prompt";
import { useCan } from "@/lib/route-access";
import { useList, errMsg } from "@/lib/use-resource";
import { dateDmy, labelOf } from "@/lib/format";
import { countryName } from "@/lib/names";
import type * as api from "@/lib/masterdata-api";
import { obligationLabel, periodLabel } from "./entity-labels";

const generateObligations = (entityId: string) =>
  tenant<{ created?: number }>(
    `/entities/${entityId}/tax-obligations/generate`,
    { method: "POST", body: {} },
  );
const setObligationStatus = (
  entityId: string,
  obligationId: string,
  status: "PENDING" | "DONE" | "WAIVED",
  reason?: string,
) =>
  tenant<api.TaxObligation>(
    `/entities/${entityId}/tax-obligations/${obligationId}/status`,
    { method: "POST", body: reason ? { status, reason } : { status } },
  );
const assignObligation = (
  entityId: string,
  obligationId: string,
  responsibleUserId: string | null,
) =>
  tenant<api.TaxObligation>(
    `/entities/${entityId}/tax-obligations/${obligationId}/assign`,
    { method: "POST", body: { responsible_user_id: responsibleUserId } },
  );

const STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending",
  DONE: "Done",
  LATE: "Late",
  WAIVED: "Waived",
  SUPERSEDED: "Superseded",
};

const statusTone = (s: string) =>
  s === "DONE"
    ? "ok"
    : s === "LATE"
      ? "bad"
      : s === "PENDING"
        ? "warn"
        : "mute";

type Action = { key: string; label: string; run: () => void };

function AssignDialog({
  obligation,
  onClose,
  onSave,
}: {
  obligation: api.TaxObligation;
  onClose: () => void;
  onSave: (userId: string | null) => Promise<void>;
}) {
  const users = useList<{
    user_id: string;
    full_name?: string | null;
    email?: string | null;
  }>("/users?limit=200");
  // The route is MOD-01 `edit` (corporate_entity.routes.js). The dialog only
  // opens for an editor; asked again here so the button says so itself.
  const can = useCan("MOD-01");
  const [userId, setUserId] = React.useState(
    obligation.responsible_user_id ?? "",
  );
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Assign Filing")}
      description={`${obligationLabel(obligation.obligation)} · ${periodLabel(obligation.period_code)}`}
    >
      <div className="space-y-3">
        <Field
          label={tr("Responsible")}
          about={tr(
            "Who files this one. It overrides the person named on the tax registration, for this filing only.",
          )}
        >
          <Select value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">{tr("Nobody")}</option>
            {(users.rows || []).map((u) => (
              <option key={u.user_id} value={u.user_id}>
                {u.full_name || u.email || u.user_id}
              </option>
            ))}
          </Select>
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          {can("edit") && (
            <Button
              loading={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await onSave(userId || null);
                  onClose();
                } catch (e) {
                  setError(errMsg(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {tr("Assign")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function FilingCalendar({
  entityId,
  obligations,
  canEdit,
  onChanged,
}: {
  entityId: string;
  obligations: api.TaxObligation[];
  /** MOD-01 edit: the grant all four writes ask for. */
  canEdit: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [prompt, promptDialog] = usePrompt();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [assigning, setAssigning] = React.useState<api.TaxObligation | null>(
    null,
  );

  async function run<T>(
    key: string,
    fn: () => Promise<T>,
    done: string | ((r: T) => string),
  ) {
    setBusy(key);
    setError(null);
    try {
      const r = await fn();
      toast.success(typeof done === "function" ? done(r) : done);
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function waive(o: api.TaxObligation) {
    const reason = await prompt({
      title: tv("Waive {{what}}?", {
        what: `${obligationLabel(o.obligation)} ${periodLabel(o.period_code)}`.trim(),
      }),
      description: tr(
        "A waived filing is never chased again. The reason is kept on the audit trail.",
      ),
      label: tr("Reason"),
      multiline: true,
      confirmLabel: tr("Waive Filing"),
      validate: (v) => (v.trim().length < 3 ? tr("Give a reason.") : null),
    });
    if (reason == null) return;
    await run(
      o.tax_calendar_id,
      () => setObligationStatus(entityId, o.tax_calendar_id, "WAIVED", reason),
      tr("Filing waived."),
    );
  }

  const actionsFor = (o: api.TaxObligation): Action[] => {
    if (!canEdit || o.status === "SUPERSEDED") return [];
    const out: Action[] = [];
    if (o.status === "PENDING" || o.status === "LATE") {
      out.push({
        key: "done",
        label: tr("Mark Done"),
        run: () =>
          void run(
            o.tax_calendar_id,
            () => setObligationStatus(entityId, o.tax_calendar_id, "DONE"),
            tr("Filing marked done."),
          ),
      });
      out.push({ key: "waive", label: trc("Waive", "filing"), run: () => void waive(o) });
    } else {
      out.push({
        key: "reopen",
        label: tr("Reopen"),
        run: () =>
          void run(
            o.tax_calendar_id,
            () => setObligationStatus(entityId, o.tax_calendar_id, "PENDING"),
            tr("Filing reopened."),
          ),
      });
    }
    out.push({
      key: "assign",
      label: tr("Assign"),
      run: () => setAssigning(o),
    });
    return out;
  };

  const statusCell = (o: api.TaxObligation) => (
    <Pill tone={statusTone(o.status)}>
      {labelOf(STATUS_LABEL, o.status, "filing")}
    </Pill>
  );
  const obligationName = (o: api.TaxObligation) =>
    [
      obligationLabel(o.obligation),
      o.country_code ? countryName(o.country_code) : null,
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <div className="space-y-3">
      {canEdit && (
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="outline"
            loading={busy === "generate"}
            onClick={() =>
              void run(
                "generate",
                () => generateObligations(entityId),
                (r) =>
                  r?.created
                    ? tv("{{n}} filings added.", { n: r.created })
                    : tr("The filing calendar is already up to date."),
              )
            }
          >
            {tr("Generate Now")}
          </Button>
        </div>
      )}
      {error && <ErrorState message={error} />}
      {obligations.length === 0 ? (
        <div className="px-3 py-6 text-center micro">
          {tr("Nothing here yet.")}
        </div>
      ) : (
        <ResponsiveList
          items={obligations}
          renderItem={(o) => {
            const acts = actionsFor(o);
            return (
              <RecordCard
                title={obligationName(o)}
                pills={statusCell(o)}
                meta={[
                  [tr("Period"), periodLabel(o.period_code) || "—"],
                  [tr("Due"), dateDmy(o.due_on)],
                  [tr("Responsible"), o.responsible_name || "—"],
                ]}
                actions={
                  acts.length ? (
                    <MoreMenu label={tr("Filing actions")}>
                      {acts.map((a) => (
                        <DropdownItem key={a.key} onSelect={a.run}>
                          {a.label}
                        </DropdownItem>
                      ))}
                    </MoreMenu>
                  ) : undefined
                }
              />
            );
          }}
        >
          <Table>
            <THead>
              <TR>
                <TH>{tr("Obligation")}</TH>
                <TH>{tr("Period")}</TH>
                <TH>{tr("Due")}</TH>
                <TH>{tr("Responsible")}</TH>
                <TH>{tr("Status")}</TH>
                <TH>
                  <span className="sr-only">{tr("Actions")}</span>
                </TH>
              </TR>
            </THead>
            <TBody>
              {obligations.map((o) => (
                <TR key={o.tax_calendar_id}>
                  <TD>
                    <span className="font-medium text-foreground">
                      {obligationName(o)}
                    </span>
                  </TD>
                  <TD>{periodLabel(o.period_code) || "—"}</TD>
                  <TD>{dateDmy(o.due_on)}</TD>
                  <TD>{o.responsible_name || "—"}</TD>
                  <TD>{statusCell(o)}</TD>
                  <TD>
                    <div className="flex flex-wrap justify-end gap-2">
                      {actionsFor(o).map((a) => (
                        <Button
                          key={a.key}
                          size="sm"
                          variant="ghost"
                          disabled={busy === o.tax_calendar_id}
                          onClick={a.run}
                        >
                          {a.label}
                        </Button>
                      ))}
                    </div>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </ResponsiveList>
      )}
      {assigning && (
        <AssignDialog
          obligation={assigning}
          onClose={() => setAssigning(null)}
          onSave={async (userId) => {
            await assignObligation(entityId, assigning.tax_calendar_id, userId);
            toast.success(tr("Filing assigned."));
            onChanged();
          }}
        />
      )}
      {promptDialog}
    </div>
  );
}

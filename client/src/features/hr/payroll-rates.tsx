/**
 * The Payroll page's Rates window (PAY-06, owner 10/12/2026).
 *
 * The payroll rates are the PAYROLL tax codes on Master data › Tax: CNPS, CFC,
 * FNE, CAC, IRPP and, since seed 909994, RAV and TDL. A Finance Law changes one
 * by adding a version from its date; the months before keep the old one.
 *
 * The owner asked for that change to be reachable from Payroll too, filling
 * "the same column as the tax screen". So this window does not have a form of
 * its own: Update opens the Tax screen's own `CodeFormModal`, which posts to the
 * same supersede endpoint, keeps the same history and recomputes the COMPUTED
 * runs the new rate reaches.
 *
 * Who may change a rate is the Tax screen's grant (MOD-07 edit), not payroll's:
 * "Tax screen holders only". Everyone who can open Payroll sees the rates in use
 * and their history, read only.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Pill } from "@/components/ui/pill";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { LoadingRow, ErrorState, EmptyState } from "@/components/ui/states";
import { useResource } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { dateDmy } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { ratePercent } from "./employee-form-model";
import { CodeFormModal, type CodeTarget } from "@/features/settings/tax-jurisdictions";
import { currentVersion, groupByCode, rateLabel, type Code } from "@/features/settings/tax-codes";

/** What each payroll code is, in the words on a payslip. */
const RATE_LABEL: Record<string, string> = {
  CNPS_PENSION_EE: "CNPS Pension, Employee",
  CNPS_PENSION_ER: "CNPS Pension, Employer",
  CNPS_FAMILY_ER: "CNPS Family Allowances",
  CNPS_INJURY_ER: "CNPS Work Injury",
  CFC_EE: "CFC, Employee",
  CFC_ER: "CFC, Employer",
  FNE_ER: "FNE",
  CAC_ON_IRPP: "CAC",
  IRPP: "IRPP",
  RAV: "RAV",
  TDL: "TDL",
};

const s = (v: unknown) => (v == null ? "" : String(v));
/** The rate in words, or a blank cell when there is none (UX-01: no dash on screen). */
const rate = (c: Code | null) => (c ? rateLabel(c).replace(/^\u2014$/, "") : "");

/** "From 01/01/2026", or "01/01/2026 to 31/12/2026" for a closed version. */
function windowOf(v: Code): string {
  const from = dateDmy(v.effective_from);
  return v.effective_to
    ? tv("{{from}} to {{to}}", { from, to: dateDmy(v.effective_to) })
    : tv("From {{date}}", { date: from });
}

export function PayrollRatesModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const rates = useResource(() => api.getPayrollRates(), [open]);
  const mayEdit = useCan("MOD-07")("edit");
  const [target, setTarget] = React.useState<CodeTarget | null>(null);
  const [history, setHistory] = React.useState<string | null>(null);

  const jurisdictionId = rates.data?.jurisdiction?.jurisdiction_id ?? null;
  // People whose own work injury rate is used instead of the one below
  // (PAY-28): changing that one changes nothing for them.
  const own = rates.data?.own_injury_rates ?? [];
  const groups = React.useMemo(
    () => [...groupByCode((rates.data?.codes ?? []) as Code[]).entries()],
    [rates.data],
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr("Payroll Rates")}
      description={tr(
        "The rates payroll uses, kept on the Tax screen. A new Finance Law is a new version from its date, and earlier months keep the rate they had.",
      )}
      size="lg"
    >
      {rates.loading && <LoadingRow />}
      {rates.error && <ErrorState message={rates.error} />}
      {!rates.loading && !rates.error && !groups.length && (
        <EmptyState title={tr("No payroll rates on the Tax screen yet")} />
      )}
      {!!groups.length && (
        <div className="space-y-3">
          {!mayEdit && (
            <Callout tone="info" title={tr("Read only")}>
              <span className="mt-0.5 block">
                {tr("A rate is changed by someone who may edit the Tax screen.")}
              </span>
            </Callout>
          )}
          <Table>
            <THead>
              <TR>
                <TH>{tr("Rate")}</TH>
                <TH>{tr("In Force")}</TH>
                <TH>{tr("Applies")}</TH>
                <TH>{tr("Legal Reference")}</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {groups.map(([code, versions]) => {
                const current = currentVersion(versions);
                const older = versions.filter((v) => v !== current);
                const open = history === code;
                return (
                  <React.Fragment key={code}>
                    <TR>
                      <TD>
                        <div className="font-medium">{tr(RATE_LABEL[code] ?? code)}</div>
                        {code === "CNPS_INJURY_ER" && own.length > 0 && (
                          <p className="micro">
                            {tv("Set on the staff file instead: {{list}}.", {
                              list: own
                                .map((o) =>
                                  tv(o.people === 1 ? "{{rate}}% for 1 person" : "{{rate}}% for {{n}} people", {
                                    rate: ratePercent(o.rate),
                                    n: o.people,
                                  }),
                                )
                                .join(", "),
                            })}
                          </p>
                        )}
                      </TD>
                      <TD className="num">{rate(current)}</TD>
                      <TD>{current ? windowOf(current) : ""}</TD>
                      <TD className="text-muted-foreground">{s(current?.legal_reference)}</TD>
                      <TD className="text-right">
                        <div className="flex justify-end gap-1">
                          {older.length > 0 && (
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-expanded={open}
                              onClick={() => setHistory(open ? null : code)}
                            >
                              {tr("History")}
                            </Button>
                          )}
                          {mayEdit && jurisdictionId && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setTarget({ code, kind: "PAYROLL", current })}
                            >
                              {tr("Update")}
                            </Button>
                          )}
                        </div>
                      </TD>
                    </TR>
                    {open &&
                      older.map((v) => (
                        <TR key={s(v.tax_code_id)} className="bg-muted/30">
                          <TD>
                            <Pill tone="mute">{tr("Earlier")}</Pill>
                          </TD>
                          <TD className="num">{rate(v)}</TD>
                          <TD>{windowOf(v)}</TD>
                          <TD className="text-muted-foreground">{s(v.legal_reference)}</TD>
                          <TD />
                        </TR>
                      ))}
                  </React.Fragment>
                );
              })}
            </TBody>
          </Table>
        </div>
      )}
      {jurisdictionId && (
        <CodeFormModal
          jurisdictionId={jurisdictionId}
          mode="amend"
          target={target}
          open={!!target}
          onClose={() => setTarget(null)}
          onDone={() => rates.reload()}
        />
      )}
    </Modal>
  );
}

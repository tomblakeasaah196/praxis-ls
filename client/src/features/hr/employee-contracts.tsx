/**
 * Employee 360 › Contracts: the person's contracts, and New Contract for them.
 *
 * The same rows, states and questions as the Contracts list (contract-state,
 * use-contract-steps): successive terms sit behind the current one, a draft is
 * called a draft, and nothing is renewed on one click.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/hr-api";
import { dateFmt } from "@/lib/format";
import { useCan } from "@/lib/route-access";
import { Button } from "@/components/ui/button";
import { DocButton } from "@/components/doc-button";
import { Pill } from "@/components/ui/pill";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { groupContracts } from "./contracts-grouping";
import { behindLabel, canRenew, endsOn, kindName, takesSignedCopy } from "./contract-state";
import { ContractStatus } from "./contract-status";
import { NewContractForm } from "./new-contract";
import { UploadSigned } from "./contract-upload";
import { useContractSteps } from "./use-contract-steps";

const TH = "px-3 py-2 text-left font-medium";
const TD = "px-3 py-1.5";

export function EmployeeContracts({
  employee,
  contracts,
  onChanged,
}: {
  employee: Pick<api.Employee, "employee_id" | "full_name" | "status">;
  /** null while they are being read. */
  contracts: api.Contract[] | null;
  onChanged: () => void;
}) {
  const can = useCan("MOD-12");
  const navigate = useNavigate();
  const toast = useToast();
  const steps = useContractSteps();
  const [creating, setCreating] = React.useState(false);
  const [open, setOpen] = React.useState<ReadonlySet<string>>(() => new Set());
  const toggle = (key: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  // Filed in the Library, then tied to the contract: two rights.
  const canUpload = can("edit") && can("create", "MOD-64");
  const openContract = (id: string) => navigate(`/hr/contracts/${id}`);

  async function renew(c: api.Contract) {
    const renewed = await steps.run("RENEW", c);
    if (!renewed) return;
    onChanged();
    if (renewed.already_renewed) toast.info(tr("This contract already has a renewal. It is open now."));
    openContract(renewed.hr_contract_id);
  }

  const newButton = can("create") && employee.status !== "TERMINATED" && (
    <Button size="sm" onClick={() => setCreating(true)}>
      {tr("New Contract")}
    </Button>
  );

  const row = (c: api.Contract, behind: api.Contract[], key: string, earlier: boolean) => {
    const isOpen = open.has(key);
    return (
      <tr key={c.hr_contract_id} className={earlier ? "opacity-80" : undefined}>
        <td className={TD}>
          <span className={earlier ? "flex flex-col items-start gap-0.5 pl-4 text-muted-foreground" : "flex flex-col items-start gap-0.5"}>
            <span>
              {earlier && <span aria-hidden>↳ </span>}
              {!earlier ? kindName(c.kind) : c.status === "DRAFT" ? tr("Draft") : tr("Earlier term")}
            </span>
            {c.doc_number && <span className="num text-xs text-muted-foreground">{c.doc_number}</span>}
            {behind.length > 0 && (
              <button
                type="button"
                onClick={() => toggle(key)}
                aria-expanded={isOpen}
                className="text-xs text-muted-foreground underline-offset-2 hover:underline"
              >
                {isOpen ? tr("Hide") : tr("Show")} {behindLabel(behind)}
              </button>
            )}
          </span>
        </td>
        <td className={TD}>
          <ContractStatus contract={c} />
        </td>
        <td className={`${TD} num`}>{c.effective_on ? dateFmt(c.effective_on) : ""}</td>
        <td className={`${TD} num`}>{endsOn(c) ? dateFmt(endsOn(c)) : ""}</td>
        <td className={TD}>
          <div className="flex items-center justify-end gap-2">
            {c.pdf_vault_id && <Pill tone="ok">{tr("Signed on file")}</Pill>}
            {!c.pay_hidden && (
              <DocButton docType="EMPLOYMENT_CONTRACT" id={c.hr_contract_id} title={kindName(c.kind)} label={tr("View")} />
            )}
            {canUpload && takesSignedCopy(c) && <UploadSigned contract={c} onDone={onChanged} />}
            {canRenew(c) && can("create") && (
              <Button
                size="sm"
                variant="outline"
                loading={steps.isBusy("RENEW", c)}
                disabled={steps.busy}
                onClick={() => void renew(c)}
              >
                {tr("Renew")}
              </Button>
            )}
            {c.status === "DRAFT" && can("edit") ? (
              <Button size="sm" variant="outline" icon={null} onClick={() => openContract(c.hr_contract_id)}>
                {tr("Edit")}
              </Button>
            ) : (
              <Button size="sm" variant="outline" icon={null} onClick={() => openContract(c.hr_contract_id)}>
                {tr("Open")}
              </Button>
            )}
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div className="space-y-3">
      {steps.error && <ErrorState message={steps.error} />}
      {contracts && !contracts.length ? (
        <EmptyState title={tr("No contract yet")} action={newButton || undefined} />
      ) : (
        <>
          {newButton && <div className="flex justify-end">{newButton}</div>}
          <div className="relative overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[44rem] text-sm">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th className={TH}>{tr("Contract")}</th>
                  <th className={TH}>{tr("Status")}</th>
                  <th className={TH}>{tr("Effective")}</th>
                  <th className={TH}>{tr("Ends")}</th>
                  <th className={TH}>
                    <span className="sr-only">{tr("Actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {groupContracts(contracts).flatMap((g) => [
                  row(g.head, g.history, g.key, false),
                  ...(open.has(g.key) ? g.history.map((h) => row(h, [], g.key, true)) : []),
                ])}
              </tbody>
            </table>
          </div>
        </>
      )}
      {creating && (
        <NewContractForm
          person={employee}
          onClose={() => setCreating(false)}
          onCreated={(c) => {
            setCreating(false);
            onChanged();
            openContract(c.hr_contract_id);
          }}
        />
      )}
      {steps.question}
    </div>
  );
}

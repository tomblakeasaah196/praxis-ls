/**
 * The steps of a contract, each after its question (PEO-08): Issue, Mark
 * Signed, End, Renew and Delete Draft. One hook for the Contracts list and the
 * person's Contracts tab, so neither can act on one click.
 *
 * `run` answers what the step gave back, or null when it was not done: the
 * person said no, or the server refused, in which case `error` holds its
 * sentence.
 */
import * as React from "react";
import * as api from "@/lib/hr-api";
import { errMsg } from "@/lib/use-resource";
import { useConfirm } from "@/components/ui/use-confirm";
import { stepQuestion, type ContractStep } from "./contract-state";

const WORK: Record<ContractStep, (id: string) => Promise<api.Contract>> = {
  ISSUED: (id) => api.setContractStatus(id, "ISSUED"),
  SIGNED: (id) => api.setContractStatus(id, "SIGNED"),
  ENDED: (id) => api.setContractStatus(id, "ENDED"),
  RENEW: (id) => api.renewContract(id),
  DELETE: (id) => api.deleteContract(id),
};

export function useContractSteps() {
  const [confirm, question] = useConfirm();
  const [busy, setBusy] = React.useState<{ id: string; step: ContractStep } | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function run(step: ContractStep, c: api.Contract): Promise<api.Contract | null> {
    setError(null);
    if (!(await confirm(stepQuestion(step, c)))) return null;
    setBusy({ id: c.hr_contract_id, step });
    try {
      return (await WORK[step](c.hr_contract_id)) || c;
    } catch (e) {
      setError(errMsg(e));
      return null;
    } finally {
      setBusy(null);
    }
  }

  return {
    run,
    /** Mount it once, anywhere in the screen. */
    question,
    error,
    busy: Boolean(busy),
    isBusy: (step: ContractStep, c: api.Contract) => busy?.id === c.hr_contract_id && busy.step === step,
  };
}

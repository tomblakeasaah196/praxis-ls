/**
 * The steps of a contract, each after its question (PEO-08): Issue, Mark
 * Signed, End, Renew and Delete Draft. One hook for the Contracts list and the
 * person's Contracts tab, so neither can act on one click.
 *
 * `run` answers what the step gave back, or null when it was not done: the
 * person said no, or the server refused, in which case `error` holds its
 * sentence, and `refusal` the boxes to fill when it was an Issue (PPL-18).
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import * as api from "@/lib/hr-api";
import { ApiError } from "@/lib/api-client";
import { TENANT_KEY } from "@/lib/query-client";
import { errMsg } from "@/lib/use-resource";
import { useConfirm } from "@/components/ui/use-confirm";
import { missingOf } from "./contract-refusal";
import { stepQuestion, type ContractStep } from "./contract-state";

const WORK: Record<ContractStep, (id: string) => Promise<api.Contract>> = {
  ISSUED: (id) => api.setContractStatus(id, "ISSUED"),
  SIGNED: (id) => api.setContractStatus(id, "SIGNED"),
  ENDED: (id) => api.setContractStatus(id, "ENDED"),
  RENEW: (id) => api.renewContract(id),
  DELETE: (id) => api.deleteContract(id),
};

/** A deleted draft that is already gone: there is nothing left to refuse. */
export const alreadyGone = (e: unknown): boolean => e instanceof ApiError && e.status === 404;

/**
 * Take a deleted contract out of every list already read, and read those lists
 * again (PPL-17). A list answers from a copy up to 30 seconds old: the draft
 * just deleted was still in it, and a second Delete was told it does not exist.
 */
export function useContractGone(): (id: string) => void {
  const qc = useQueryClient();
  return React.useCallback(
    (id) => {
      const without = (data: unknown): unknown => {
        if (Array.isArray(data)) return data.some((r) => r?.hr_contract_id === id) ? data.filter((r) => r?.hr_contract_id !== id) : data;
        const page = data as { data?: unknown } | null | undefined;
        if (!page || !Array.isArray(page.data)) return data;
        const rows = without(page.data);
        return rows === page.data ? data : { ...page, data: rows };
      };
      for (const q of qc.getQueryCache().findAll({ queryKey: [TENANT_KEY] })) {
        const next = without(q.state.data);
        if (next === q.state.data) continue;
        qc.setQueryData(q.queryKey, next);
        void qc.invalidateQueries({ queryKey: q.queryKey, exact: true });
      }
    },
    [qc],
  );
}

export function useContractSteps() {
  const [confirm, question] = useConfirm();
  const [busy, setBusy] = React.useState<{ id: string; step: ContractStep } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [refusal, setRefusal] = React.useState<{ id: string; missing: api.ContractWarning[] } | null>(null);
  const gone = useContractGone();

  async function run(step: ContractStep, c: api.Contract): Promise<api.Contract | null> {
    setError(null);
    setRefusal(null);
    if (!(await confirm(stepQuestion(step, c)))) return null;
    setBusy({ id: c.hr_contract_id, step });
    try {
      const done = (await WORK[step](c.hr_contract_id)) || c;
      if (step === "DELETE") gone(c.hr_contract_id);
      return done;
    } catch (e) {
      if (step === "DELETE" && alreadyGone(e)) {
        gone(c.hr_contract_id);
        return c;
      }
      const missing = step === "ISSUED" ? missingOf(e) : [];
      if (missing.length) setRefusal({ id: c.hr_contract_id, missing });
      else setError(errMsg(e));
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
    /** An Issue the server refused: the contract, and the boxes it still needs. */
    refusal,
    busy: Boolean(busy),
    isBusy: (step: ContractStep, c: api.Contract) => busy?.id === c.hr_contract_id && busy.step === step,
  };
}

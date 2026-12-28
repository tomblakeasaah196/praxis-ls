/**
 * The accounts loans are booked on, chosen by whoever may change Settings. A
 * heading adds up its lenders, each with an account of its own under it; a cost
 * account takes the entries itself. What is wrong with one is said beside it.
 */
import * as React from "react";
import { financing } from "@praxis/shared";
import { Callout } from "@/components/ui/callout";
import { FormButtons } from "@/components/ui/form-buttons";
import { Field, Modal } from "@/components/ui/modal";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import * as api from "@/lib/financing-api";
import { localName, tr } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { useResource } from "@/lib/use-resource";
import { AccountSelect } from "./loan-parts";
import { said } from "./loan-words";
import { useSend } from "./use-send";

type Chosen = Partial<Record<api.FinancingAccountRole, string>>;

export function LoanAccountsDialog({ onClose }: { onClose: () => void }) {
  const read = useResource(() => api.loanAccounts(), []);
  const { busy, error, send } = useSend({ onClose, onDone: () => undefined });
  const [chosen, setChosen] = React.useState<Chosen>({});
  const changed = Object.keys(chosen).length > 0;

  const group = (sort: "HEADING" | "COST", title: string) => (
    <fieldset className="space-y-3">
      <legend className="micro mb-1">{title}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {(read.data || []).filter((a) => a.sort === sort).map((a) => (
          <Field key={a.role} label={said(financing.ACCOUNT_ROLES[a.role])} error={a.problem && !chosen[a.role] ? serverWords(a.problem) : undefined}>
            <AccountSelect value={chosen[a.role] ?? a.code} name={chosen[a.role] ? undefined : [a.code, localName(a.label_en, a.label_fr)].filter(Boolean).join(" · ")} heading={sort === "HEADING"} starts={financing.ACCOUNT_ROLES[a.role].starts} onSelect={(code) => setChosen((c) => ({ ...c, [a.role]: code }))} />
          </Field>
        ))}
      </div>
    </fieldset>
  );

  return (
    <Modal open onClose={onClose} size="lg" title={tr("Accounts Loans Are Booked On")} description={tr("A change serves the next lenders and entries. Nothing already in the books moves.")}>
      {read.loading ? <LoadingRow /> : null}
      {read.error ? <ErrorState message={read.error} /> : null}
      {read.data ? (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void send(() => api.chooseLoanAccounts(chosen), tr("Accounts saved."));
          }}
        >
          {group("HEADING", tr("What Is Owed: Each Lender Gets an Account of Its Own Under It"))}
          {group("COST", tr("What It Costs, and What It Brings In"))}
          {error ? <Callout tone="bad">{error}</Callout> : null}
          <FormButtons busy={busy} saveLabel={tr("Save Accounts")} disabled={!changed} onCancel={onClose} />
        </form>
      ) : null}
    </Modal>
  );
}

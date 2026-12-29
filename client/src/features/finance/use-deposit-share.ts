/**
 * What a deposit pays for, read from the server while it is typed: shared by the
 * window that asks for one and the window that records the money.
 */
import * as React from "react";
import { tenant } from "@/lib/api-client";
import type { DepositShare } from "@/lib/deposit-invoice-api";
import { useDebounced } from "@/lib/use-debounced";
import { useResource } from "@/lib/use-resource";

type Answer = DepositShare | { counted: false } | null;

/**
 * What `money` pays for on a file, asked of the server while it is typed. `on`
 * is what it is for (the file, its paper), null while that is not known.
 */
export function useDepositShare(path: string, on: Record<string, string> | null, money: { amount: number; entry_date?: string }) {
  const paper = on ? String(new URLSearchParams(on)) : "";
  /** The part for disbursements, kept for the paper it was asked about: another file is asked again. */
  const [said, setSaid] = React.useState({ paper: "", part: "" });
  const asksPart = !!paper && said.paper === paper;
  const part = asksPart && said.part.trim() !== "" ? Number(said.part) : null;
  const typed = new URLSearchParams({
    amount: String(money.amount),
    ...(money.entry_date ? { entry_date: money.entry_date } : {}),
    ...(part === null ? {} : { disbursement_part: String(part) }),
  });
  const wanted = paper && money.amount > 0 ? `${path}?${paper}&${typed}` : "";
  const asked = useDebounced(wanted, 300);
  const { data, error, errorCode } = useResource<Answer>(() => (asked ? tenant<Answer>(asked) : Promise.resolve(null)), [asked]);
  const current = !!wanted && asked === wanted;
  const unsaid = current && errorCode === "QUOTATION_REQUIRED";
  React.useEffect(() => {
    if (unsaid) setSaid((s) => (s.paper === paper ? s : { paper, part: "" }));
  }, [unsaid, paper]);
  return {
    /** Nobody but the person here can say it: `part` is null until they do. */
    asksPart,
    part,
    typedPart: asksPart ? said.part : "",
    setPart: (v: string) => setSaid({ paper, part: v }),
    share: current && data && "service" in data ? data : null,
    error: current && !unsaid ? error : null,
  };
}

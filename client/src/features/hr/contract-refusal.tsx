/**
 * A refused Issue, said by the box that is empty (PPL-18).
 *
 * The server refuses to issue a contract with a blank in it and names each one
 * ("Classification is empty."). It was printed as one red sentence, in the
 * register and on the page, with nothing to press: whoever read it still had to
 * find the box among forty. Each one is a button here, and pressing it opens
 * that box on the contract.
 */
import { tr } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { ApiError } from "@/lib/api-client";
import { Callout } from "@/components/ui/callout";
import type { ContractWarning } from "@/lib/hr-api";

/** What a refused Issue says is missing. Empty for any other failure. */
export function missingOf(e: unknown): ContractWarning[] {
  if (!(e instanceof ApiError) || e.code !== "CONTRACT_INCOMPLETE") return [];
  const review = (e.fields as unknown as { review?: unknown } | undefined)?.review;
  if (!Array.isArray(review)) return [];
  return review.filter((w): w is ContractWarning => !!w && typeof w === "object" && typeof (w as ContractWarning).message === "string");
}

/** The address of a contract with one of its boxes open. */
export const contractBox = (contractId: string, field: string): string => `/hr/contracts/${contractId}?field=${encodeURIComponent(field)}`;

/** Whether the problem is in a box of the contract: a name in the wording that no box fills is not. */
const inABox = (w: ContractWarning): boolean => !!w.field && w.code !== "unknown_field";

export function ContractRefusal({
  missing,
  onField,
  onOpen,
}: {
  missing: ContractWarning[];
  /** Open this box. */
  onField: (key: string) => void;
  /** Open the contract, for a problem that has no box. Left out on the contract's own page. */
  onOpen?: () => void;
}) {
  return (
    <div role="alert">
      <Callout tone="bad" title={tr("This contract cannot be issued yet")}>
        <ul className="space-y-1">
          {missing.map((w, i) => (
            <li key={`${w.code}:${w.field || i}`} className="flex flex-wrap items-baseline gap-x-2">
              <span>{serverWords(w.message)}</span>
              {(inABox(w) || onOpen) && (
                <button
                  type="button"
                  className="font-medium text-primary-ink underline underline-offset-2"
                  onClick={() => (inABox(w) ? onField(w.field as string) : onOpen?.())}
                >
                  {inABox(w) ? tr("Go to the Box") : tr("Open the Contract")}
                </button>
              )}
            </li>
          ))}
        </ul>
      </Callout>
    </div>
  );
}

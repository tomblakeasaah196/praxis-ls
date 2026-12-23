/**
 * What a contract row says about itself, and the question each step asks
 * (People & HR review, 22/12/2026). The list, the contract's own page and the
 * person's Contracts tab all read these, so a contract cannot be offered for
 * renewal in one place and not in the other, nor be ended on one click here
 * and after a question there (PEO-08, PEO-14).
 */
import type { Contract } from "@/lib/hr-api";
import type { ConfirmOptions } from "@/components/ui/use-confirm";
import { tr, tv } from "@/lib/i18n";
import { dateFmt, enumLabel, todayISO } from "@/lib/format";
import { KIND_LABEL } from "./contract-vocab";

type Row = Pick<Contract, "status" | "kind" | "end_on">;

/** With the person: issued to them, or signed. */
const OUT = new Set(["ISSUED", "SIGNED"]);

/**
 * Past its end date, and nobody has renewed or ended it (PEO-15). Nothing ends
 * a contract by itself (owner, 22/12/2026), so it is said in red until HR does.
 */
export const isPastEnd = (c: Row, today = todayISO()): boolean =>
  OUT.has(c.status) && Boolean(c.end_on) && String(c.end_on).slice(0, 10) < today;

/** The day it ended for one that has ended, else the day it is due to. */
export const endsOn = (c: Pick<Contract, "status" | "end_on" | "ended_on">): string | null =>
  (c.status === "ENDED" ? c.ended_on || c.end_on : c.end_on) || null;

const HAS_A_TERM = new Set(["EMPLOYMENT", "INTERNSHIP", "CONSULTANCY"]);

/** A renewal continues a signed term that ends. A permanent contract has none
 *  to continue: it is amended. A letter is written again. */
export const canRenew = (c: Row): boolean =>
  c.status === "SIGNED" && Boolean(c.end_on) && HAS_A_TERM.has(c.kind || "");

/** The scan of a signed paper belongs to a contract somebody has been given. */
export const takesSignedCopy = (c: Row): boolean => OUT.has(c.status);

export const kindName = (kind?: string | null): string =>
  KIND_LABEL[kind || ""] ? tr(KIND_LABEL[kind || ""]) : enumLabel(kind);

/** More than a year from today: allowed, and asked about first (PEO-34). */
export function startsFar(iso?: string | null, today = todayISO()): boolean {
  if (!iso) return false;
  return iso.slice(0, 10) > `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
}
export const farStartText = (iso: string): string =>
  tv("It starts on {{date}}, more than a year from now. Check the year.", { date: dateFmt(iso) });

/** What sits behind a row: earlier terms, and drafts, which are not terms yet (PEO-41). */
export function behindLabel(rows: Pick<Contract, "status">[]): string {
  const drafts = rows.filter((c) => c.status === "DRAFT").length;
  const terms = rows.length - drafts;
  const parts = [
    drafts && (drafts === 1 ? tr("1 draft") : tv("{{n}} drafts", { n: drafts })),
    terms && (terms === 1 ? tr("1 earlier term") : tv("{{n}} earlier terms", { n: terms })),
  ].filter(Boolean);
  return parts.join(", ");
}

export type ContractStep = "ISSUED" | "SIGNED" | "ENDED" | "RENEW" | "DELETE";

/** The question a step asks before it acts, the same wherever it is pressed. */
export function stepQuestion(
  step: ContractStep,
  c: Pick<Contract, "employee_name" | "effective_on">,
): ConfirmOptions {
  const name = c.employee_name || "";
  const cancelLabel = tr("Cancel");
  switch (step) {
    case "ISSUED":
      return {
        title: name ? tv("Issue {{name}}'s contract?", { name }) : tr("Issue this contract?"),
        body: [
          startsFar(c.effective_on) && farStartText(c.effective_on as string),
          tr(
            "Its wording and every value in it are fixed, and it gets its number. After this it can only be signed, ended, or changed by an amendment.",
          ),
        ]
          .filter(Boolean)
          .join(" "),
        confirmLabel: tr("Issue Contract"),
        cancelLabel,
      };
    case "SIGNED":
      return {
        title: name ? tv("Mark {{name}}'s contract as signed?", { name }) : tr("Mark this contract as signed?"),
        body: tr(
          "Use this when both parties signed the printed copy. Upload the signed scan so the signed paper is on file.",
        ),
        confirmLabel: tr("Mark Signed"),
        cancelLabel,
      };
    case "ENDED":
      return {
        title: name ? tv("End {{name}}'s contract?", { name }) : tr("End this contract?"),
        body: tr("It stops being the person's current contract. This cannot be undone."),
        confirmLabel: tr("End Contract"),
        cancelLabel,
        destructive: true,
      };
    case "RENEW":
      return {
        title: name ? tv("Renew {{name}}'s contract?", { name }) : tr("Renew this contract?"),
        body: tr("A new draft is created with the same terms. This contract stays as it is and is marked as replaced."),
        confirmLabel: tr("Create the Renewal"),
        cancelLabel,
      };
    case "DELETE":
      return {
        title: name ? tv("Delete the draft for {{name}}?", { name }) : tr("Delete this draft?"),
        body: tr("Nobody has been given it. It cannot be brought back."),
        confirmLabel: tr("Delete Draft"),
        cancelLabel,
        destructive: true,
      };
  }
}

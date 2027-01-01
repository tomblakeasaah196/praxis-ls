/**
 * WHY A CLIENT CANNOT BE ACTIVATED YET, each paper a link to where it is put right.
 *
 * Activate refuses while a required paper is not there, not checked, rejected or
 * expired (owner, 31/12/2026, D16). The refusal used to be one sentence with the
 * papers run together; the person then had to find each of them. It is a list
 * now, and a paper opens the Documents tab, where it is added, replaced or verified.
 */
import type { ToPutRight } from "@/lib/activation-refusal";
import { serverWords } from "@/lib/server-words";
import { tr } from "@/lib/i18n";

/** One thing to put right: a paper opens the Documents tab, anything else is said. */
export function PutRight({ item, onDocuments }: { item: ToPutRight; onDocuments: () => void }) {
  const words = serverWords(item.message);
  if (!item.paper) return <span className="text-muted-foreground">{words}</span>;
  return (
    <button type="button" onClick={onDocuments} className="text-left font-medium text-primary-ink underline-offset-2 hover:underline">
      {words}
    </button>
  );
}

export function ActivationRefusal({
  kind,
  items,
  onDocuments,
}: {
  kind: "client" | "supplier";
  items: ToPutRight[];
  onDocuments: () => void;
}) {
  return (
    <div role="alert" className="mt-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
      <p className="text-destructive">
        {kind === "client"
          ? tr("This client cannot be activated yet. Put these right first:")
          : tr("This supplier cannot be activated yet. Put these right first:")}
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {items.map((item) => (
          <li key={item.message}>
            <PutRight item={item} onDocuments={onDocuments} />
          </li>
        ))}
      </ul>
    </div>
  );
}

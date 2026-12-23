/**
 * "Somebody on file already has this ID card" (Empower QA PEO-17).
 *
 * The same person entered twice is paid twice, and nothing compared the two
 * numbers that belong to one person only. This asks while they are typed, and
 * offers the record that exists. It warns and never blocks: a clerk who copied
 * a number down one line is a mistake to correct, not a reason to refuse a hire.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { AccessLink } from "@/components/ui/access-link";
import { Callout } from "@/components/ui/callout";
import { useDebounced } from "@/lib/use-debounced";
import * as api from "@/lib/hr-api";

/** Shorter than this is a number still being typed. */
const LONG_ENOUGH = 5;
const usable = (v: string) => (v.replace(/[^a-z0-9]/gi, "").length >= LONG_ENOUGH ? v.trim() : "");

function sameWhat(p: api.SamePerson): string {
  if (p.same_id && p.same_cnps) return tr("Same ID card number and CNPS number");
  return p.same_id ? tr("Same ID card number") : tr("Same CNPS number");
}

export function SamePersonNotice({
  idNumber,
  cnpsNumber,
  except,
}: {
  idNumber: string;
  cnpsNumber: string;
  /** Whose record is being edited: they are not their own duplicate. */
  except?: string;
}) {
  const id = useDebounced(usable(idNumber), 500);
  const cnps = useDebounced(usable(cnpsNumber), 500);
  const [found, setFound] = React.useState<api.SamePerson[]>([]);
  React.useEffect(() => {
    if (!id && !cnps) {
      setFound([]);
      return;
    }
    let live = true;
    api
      .samePerson({ id_document_number: id || null, cnps_number: cnps || null, except: except || null })
      .then((rows) => live && setFound(rows || []))
      // A question nobody asked aloud: when it cannot be answered the form
      // carries on as it did before, and the save is not touched.
      .catch(() => live && setFound([]));
    return () => {
      live = false;
    };
  }, [id, cnps, except]);

  if (!found.length) return null;
  return (
    <Callout tone="warn" title={tr("This person may already be on file")}>
      <ul className="mt-1 space-y-1">
        {found.map((p) => (
          <li key={p.employee_id} className="flex flex-wrap items-center gap-x-2">
            <span>
              {tv("{{what}} as {{name}}.", {
                what: sameWhat(p),
                name: [p.full_name, p.staff_no].filter(Boolean).join(", "),
              })}
            </span>
            {/* A tab of its own: what was typed here is not saved yet. */}
            <AccessLink
              to={`/hr/employees?focus=${p.employee_id}`}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-primary-ink underline underline-offset-2"
            >
              {tr("Open Their Record")}
            </AccessLink>
          </li>
        ))}
      </ul>
    </Callout>
  );
}

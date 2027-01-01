/**
 * The state behind `<SignatoryAsk>`: who may sign the paper being sent, and the
 * person being named when there is nobody yet, or when somebody is added.
 */
import * as React from "react";
import { partySignatory, type NamedSignatory } from "@shared";
import { findByName } from "@praxis/shared/rules/signatory-name";
import type { WhoMaySign } from "./signatory-api";

type Draft = { full_name: string; role: string; email: string };
type Person = { name?: string | null; role?: string | null; email?: string | null };

export function useSignatoryAsk(who: WhoMaySign | undefined, from?: Person | null) {
  // Only what was typed is kept here: the rest follows the contact chosen in To.
  const [typed, setTyped] = React.useState<Partial<Draft>>({});
  const [adding, setAdding] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const needed = Boolean(who?.needed);
  const asking = needed || adding;
  // The company's own address carries the company's name, and a company does not sign.
  const name = from?.name && from.name !== who?.company ? from.name : "";
  const start: Draft = needed
    ? { full_name: name, role: from?.role || "", email: from?.email || "" }
    : { full_name: "", role: "", email: "" };
  const draft: Draft = { ...start, ...typed };
  // The one this goes to is somebody else than who may sign: said before it leaves.
  const stranger = who && !needed && name && !findByName(who.people, name) ? { full_name: name, role: from?.role || "", email: from?.email || "" } : null;

  function read(): { signatory?: NamedSignatory } | null {
    if (!who || !asking) return {};
    const parsed = partySignatory.named.safeParse({ full_name: draft.full_name, role: draft.role.trim() || null, email: draft.email });
    if (parsed.success) {
      setErrors({});
      return { signatory: parsed.data };
    }
    const found: Record<string, string> = {};
    for (const i of parsed.error.issues) found[String(i.path[0] ?? "full_name")] ||= i.message;
    setErrors(found);
    return null;
  }

  return {
    who: who ?? null,
    asking,
    needed,
    draft,
    stranger,
    errors,
    read,
    set: (patch: Partial<Draft>) => setTyped((now) => ({ ...now, ...patch })),
    add: () => setAdding(true),
    addStranger: () => {
      if (stranger) setTyped(stranger);
      setAdding(true);
    },
    cancel: () => {
      setAdding(false);
      setTyped({});
      setErrors({});
    },
  };
}
export type SignatoryAskState = ReturnType<typeof useSignatoryAsk>;

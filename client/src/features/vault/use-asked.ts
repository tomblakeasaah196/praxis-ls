import * as React from "react";
import type { RequestableDocument } from "@/lib/compliance-api";

/** What is ticked, described and dated, and what it amounts to for the server. */
export function useAsked(documents: RequestableDocument[], onlyTypeId?: string) {
  const [picked, setPicked] = React.useState<Set<string>>(() => {
    if (onlyTypeId) return new Set([onlyTypeId]);
    const wrong = documents.filter((d) => d.in_question);
    const fresh = wrong.filter((d) => !d.requested);
    return new Set((fresh.length ? fresh : wrong).map((d) => d.document_type_id));
  });
  const [describing, setDescribing] = React.useState(false);
  const [described, setDescribed] = React.useState("");
  const [dueOn, setDueOn] = React.useState("");
  return {
    picked,
    toggle: (id: string, on: boolean) =>
      setPicked((was) => {
        const next = new Set(was);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      }),
    describing,
    setDescribing,
    described,
    setDescribed,
    dueOn,
    setDueOn,
    others: describing ? [described.trim()] : [],
    count: picked.size + (describing ? 1 : 0),
  };
}
export type Asked = ReturnType<typeof useAsked>;

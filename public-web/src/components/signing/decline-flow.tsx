import * as React from "react";
import { useTranslation } from "react-i18next";
import { Textarea } from "@/components/ui/field";
import { CloseIcon } from "@/components/ui/icons";
import { ProveIt, type Who } from "./prove-it";
import { Choices } from "./who";

type Props = Pick<React.ComponentProps<typeof ProveIt>, "signer" | "ask" | "explain" | "onDone" | "onStale" | "onCancel">;

/**
 * Decline, on the signing link and on the quotation's (SIG-30): a reason from
 * the list, a line if they want, then who they are and their code.
 */
export function DeclineFlow({
  reasons,
  send,
  decline,
  ...rest
}: Props & {
  reasons: { reason_code: string; label: string }[];
  /** The button that refuses, in the paper's own words. */
  send: string;
  decline: (answer: Who & { reason_code: string; note?: string }) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = React.useState("");
  const [note, setNote] = React.useState("");
  return (
    <ProveIt
      {...rest}
      ready={Boolean(reason)}
      send={<><CloseIcon size={18} />{send}</>}
      act={(who) => decline({ reason_code: reason, ...(note.trim() ? { note: note.trim() } : {}), ...who })}
    >
      <Choices name="decline-reason" title={t("site.signing.declineTitle")} options={reasons.map((r) => ({ key: r.reason_code, label: r.label }))} value={reason} onChange={setReason} />
      <Textarea label={t("site.signing.declineNote")} value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={400} />
    </ProveIt>
  );
}

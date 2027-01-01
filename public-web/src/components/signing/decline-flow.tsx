import * as React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/field";
import { CloseIcon } from "@/components/ui/icons";
import { useNameFirst } from "./name-first";
import { SigningCode } from "./signing-code";
import { useStep, type Refusal } from "./use-step";
import { Choices, NameBox } from "./who";

type Answer = { reason_code: string; note?: string; full_name: string; code?: string };

/**
 * Decline, on the signing link and on the quotation's (SIG-30): a reason from
 * the list, a line if they want, and who they are. Then the code we email them,
 * because the link is also in the mailbox of everybody in copy, and anybody
 * there could refuse in the client's name. The server checks both.
 *
 * `ask` emails the code and says where it went. Without it (a company that
 * takes no signature on a screen) the name is enough, as it is to accept.
 */
export function DeclineFlow({
  reasons,
  signer = "",
  send,
  ask,
  decline,
  explain,
  onDone,
  onStale,
  onCancel,
}: {
  reasons: { reason_code: string; label: string }[];
  /** Whoever the paper was sent to: a name to start from. */
  signer?: string;
  /** The button that refuses, in the paper's own words. */
  send: string;
  ask?: (name: string) => Promise<string>;
  decline: (answer: Answer) => Promise<unknown>;
  explain: (e: unknown) => Refusal;
  onDone: () => void;
  onStale: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = React.useState("");
  const [note, setNote] = React.useState("");
  const [name, setName] = React.useState(signer);
  const [sentTo, setSentTo] = React.useState("");
  const [code, setCode] = React.useState("");
  const nameFirst = useNameFirst(name);
  const { busy, run, setNote: tell, says } = useStep(explain, onStale, () => setCode(""));

  const refuse = () =>
    run(async () => {
      await decline({ reason_code: reason, ...(note.trim() ? { note: note.trim() } : {}), full_name: name.trim(), ...(code ? { code } : {}) });
      onDone();
    });
  const check =
    ask &&
    (() =>
      run(async () => {
        setSentTo(await ask(name.trim()));
        setCode("");
        if (sentTo) tell(t("site.signing.resent"));
      }));

  const refuseButton = (ready: boolean, press: () => void) => (
    <Button onClick={press} disabled={!ready || busy} loading={busy}>
      <CloseIcon size={18} />
      {send}
    </Button>
  );

  return (
    <div className="grid gap-4">
      {sentTo ? (
        <>
          <SigningCode sentTo={sentTo} value={code} onChange={setCode} disabled={busy} />
          <div className="flex flex-wrap gap-2">
            {refuseButton(code.length === 6, refuse)}
            <Button variant="ghost" onClick={check} disabled={busy}>{t("site.signing.resend")}</Button>
            <Button variant="ghost" onClick={() => setSentTo("")} disabled={busy}>{t("common.back")}</Button>
          </div>
        </>
      ) : (
        <>
          <Choices name="decline-reason" title={t("site.signing.declineTitle")} options={reasons.map((r) => ({ key: r.reason_code, label: r.label }))} value={reason} onChange={setReason} />
          <Textarea label={t("site.signing.declineNote")} value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={400} />
          <NameBox field={nameFirst.field} value={name} onChange={setName} hint={check && t("site.signing.declineCheck")} />
          <div className="flex flex-wrap gap-2">
            {check ? (
              <Button onClick={() => nameFirst.then(check)} disabled={!reason || busy} loading={busy}>{t("site.signing.sendCode")}</Button>
            ) : (
              refuseButton(Boolean(reason), () => nameFirst.then(refuse))
            )}
            <Button variant="ghost" onClick={onCancel} disabled={busy}>{t("site.signing.cancel")}</Button>
          </div>
        </>
      )}
      {says}
    </div>
  );
}

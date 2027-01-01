import * as React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useNameFirst } from "./name-first";
import { SigningCode } from "./signing-code";
import { useStep, type Refusal } from "./use-step";
import { NameBox } from "./who";

export type Who = { full_name: string; code?: string };

/**
 * Who does this, then the code we email them: to refuse a paper (SIG-30), and
 * to send back the copy signed by hand (SIG-33). The link is also in the
 * mailbox of everybody in copy, and anybody there could answer in the client's
 * name. The server checks both.
 *
 * `ask` emails the code and says where it went. Without it (a company that
 * takes no signature on a screen) the name is enough, as it is to accept.
 */
export function ProveIt({
  signer = "",
  ready,
  send,
  ask,
  act,
  explain,
  onDone,
  onStale,
  onCancel,
  children,
}: {
  /** Whoever the paper was sent to: a name to start from. */
  signer?: string;
  /** What comes before is answered: a reason picked, a file chosen. */
  ready: boolean;
  /** The button that does it, in the paper's own words. */
  send: React.ReactNode;
  ask?: (name: string) => Promise<string>;
  act: (who: Who) => Promise<unknown>;
  explain: (e: unknown) => Refusal;
  onDone: () => void;
  onStale: () => void;
  onCancel?: () => void;
  /** Asked with the name, and out of the way once the code is on its way. */
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [name, setName] = React.useState(signer);
  const [sentTo, setSentTo] = React.useState("");
  const [code, setCode] = React.useState("");
  const nameFirst = useNameFirst(name);
  const { busy, run, setNote, says } = useStep(explain, onStale, () => setCode(""));

  const go = () =>
    run(async () => {
      await act({ full_name: name.trim(), ...(code ? { code } : {}) });
      onDone();
    });
  const check =
    ask &&
    (() =>
      run(async () => {
        setSentTo(await ask(name.trim()));
        setCode("");
        if (sentTo) setNote(t("site.signing.resent"));
      }));

  return (
    <div className="grid gap-4">
      {sentTo ? (
        <SigningCode sentTo={sentTo} value={code} onChange={setCode} disabled={busy} />
      ) : (
        <>
          {children}
          <NameBox field={nameFirst.field} value={name} onChange={setName} hint={check && t("site.signing.isYou")} />
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {check && !sentTo ? (
          <Button onClick={() => nameFirst.then(check)} disabled={!ready || busy} loading={busy}>{t("site.signing.sendCode")}</Button>
        ) : (
          <Button onClick={() => nameFirst.then(go)} disabled={!ready || busy || (Boolean(sentTo) && code.length < 6)} loading={busy}>{send}</Button>
        )}
        {sentTo ? (
          <>
            <Button variant="ghost" onClick={check} disabled={busy}>{t("site.signing.resend")}</Button>
            <Button variant="ghost" onClick={() => setSentTo("")} disabled={busy}>{t("common.back")}</Button>
          </>
        ) : onCancel ? (
          <Button variant="ghost" onClick={onCancel} disabled={busy}>{t("site.signing.cancel")}</Button>
        ) : null}
      </div>
      {says}
    </div>
  );
}

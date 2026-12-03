/**
 * My Security: how the signed-in person gets into the console.
 *
 * Today that is the password and a Quick PIN (platform 0132): four digits that
 * sign them in instead of the password, on any device, exactly like the tenant
 * app's Quick PIN (owner, 3 Dec 2026). Opened from the account menu at the
 * bottom of the rail, because it is about you, not about the platform.
 *
 * Setting or changing the PIN asks for the current password every time. Turning
 * it off does not: taking a way in away cannot hurt the account. What turning
 * it off does is said in the confirmation, at the moment it happens.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { KeyRound } from "lucide-react";
import { Button, Card, ConfirmModal, Field, Loading, PageHeader, Pill } from "@/components/ui";
import { Callout, KeyValue } from "@/components/blocks";
import { useToast } from "@/components/Toast";
import { fmtDate, fmtDateTime } from "@/lib/format";
import {
  PIN_LENGTH,
  getQuickPin,
  pinDigits,
  removeQuickPin,
  setQuickPin,
  weakPinReason,
  type QuickPinStatus,
} from "@/lib/quick-pin";

const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export function MySecurity() {
  const { toast } = useToast();
  const [status, setStatus] = useState<QuickPinStatus | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);

  const load = useCallback(() => {
    setLoadErr(null);
    getQuickPin()
      .then(setStatus)
      .catch((e) => setLoadErr(errText(e, "Your Quick PIN could not be loaded.")));
  }, []);
  useEffect(() => load(), [load]);

  const hasPin = !!status?.enabled;
  // The same rule the server applies, as they type (lib/quick-pin.ts).
  const weak = pin.length === PIN_LENGTH ? weakPinReason(pin) : null;
  const mismatch = pin2.length === PIN_LENGTH && pin !== pin2;
  const ready = pin.length === PIN_LENGTH && !weak && pin === pin2 && password.length > 0;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setErr(null);
    try {
      const next = await setQuickPin(pin, password);
      setStatus(next);
      setPin("");
      setPin2("");
      setPassword("");
      toast(hasPin ? "Your Quick PIN was changed. The old one no longer works on any device." : "Quick PIN is set up. It signs you in on any device.");
    } catch (e2) {
      setErr(errText(e2, "Your Quick PIN could not be saved."));
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setErr(null);
    try {
      setStatus(await removeQuickPin());
      toast("Quick PIN is off on every device.");
    } catch (e) {
      setErr(errText(e, "Your Quick PIN could not be turned off."));
      load();
    }
  }

  return (
    <>
      <PageHeader title="My Security" desc="How you sign in to Praxis LS Admin: with your password, or with a Quick PIN." />

      <Card
        title="Quick PIN"
        about={`${PIN_LENGTH} digits that sign you in instead of your password, on any device: your phone, your laptop, anywhere. Five wrong PINs in a row, or ten in 30 days, switch it off on every device. Then sign in with your password and set a new one.`}
        actions={status ? hasPin ? <Pill tone="ok" dot>On</Pill> : <Pill tone="mute">Off</Pill> : undefined}
        style={{ maxWidth: 640 }}
      >
        {loadErr ? (
          <Callout tone="bad" action={<Button size="sm" onClick={load}>Try Again</Button>}>
            {loadErr}
          </Callout>
        ) : status === null ? (
          <Loading label="Loading your Quick PIN" />
        ) : (
          <div className="stack">
            {hasPin && (
              <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                <KeyValue
                  items={[
                    ["Set", fmtDate(status.updated_at)],
                    ["Last Used", status.last_used_at ? fmtDateTime(status.last_used_at) : "Never"],
                  ]}
                />
                <Button variant="ghost" onClick={() => setConfirmOff(true)}>
                  Turn Off
                </Button>
              </div>
            )}

            <Callout tone="warn">Five wrong PINs in a row switch it off on every device.</Callout>

            <form className="stack" onSubmit={save} noValidate aria-label={hasPin ? "Change Quick PIN" : "Set Up Quick PIN"}>
              <div className="form-grid">
                <Field label={hasPin ? "New PIN" : "PIN"}>
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={PIN_LENGTH}
                    value={pin}
                    onChange={(e) => setPin(pinDigits(e.target.value))}
                    aria-invalid={!!weak || undefined}
                  />
                </Field>
                <Field label="Confirm PIN">
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={PIN_LENGTH}
                    value={pin2}
                    onChange={(e) => setPin2(pinDigits(e.target.value))}
                    aria-invalid={mismatch || undefined}
                  />
                </Field>
              </div>
              <Field label="Current Password">
                <input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
              {weak && <Callout tone="bad">{weak}</Callout>}
              {!weak && mismatch && <Callout tone="bad">The two PINs don&apos;t match.</Callout>}
              {err && <Callout tone="bad">{err}</Callout>}
              <div>
                <Button variant="primary" type="submit" loading={busy} disabled={!ready}>
                  <KeyRound size={16} aria-hidden="true" />
                  {hasPin ? "Change Quick PIN" : "Set Up Quick PIN"}
                </Button>
              </div>
            </form>
          </div>
        )}
      </Card>

      {confirmOff && (
        <ConfirmModal
          title="Turn off your Quick PIN?"
          body="It stops signing you in on every device. Your password still works, and you can set a new PIN any time."
          confirmLabel="Turn Off Quick PIN"
          danger
          onConfirm={turnOff}
          onClose={() => setConfirmOff(false)}
        />
      )}
    </>
  );
}

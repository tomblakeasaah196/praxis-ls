import * as React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/field";
import { OriginQuestion } from "@/components/ui/origin-question";
import { messageFor } from "@/lib/api";
import { NO_ORIGIN, originAnswer, type OriginAsked } from "@/lib/origin";
import { sendShipmentAnswers, type PublicQuotation, type ShipmentAnswers } from "@/lib/quotation-api";

/**
 * After accepting: three optional questions that start the operations file
 * (E2E-37, owner answer 12). When the cargo is ready, and a name and a phone
 * at pickup and at delivery. The acceptance stands whatever happens here: a
 * failed send says so and lets them try again.
 *
 * With `origin`, one more question comes first and wants an answer: where the
 * goods leave from (OPS-13). "I do not know it yet" is one, so there is no Skip.
 */
export default function ShipmentStep({
  token,
  lang,
  origin,
  onDone,
}: {
  token: string;
  lang: PublicQuotation["language"];
  origin: OriginAsked | null;
  onDone: (sent: boolean) => void;
}) {
  const { t } = useTranslation();
  const [from, setFrom] = React.useState(NO_ORIGIN);
  const [missing, setMissing] = React.useState(false);
  const [v, setV] = React.useState({
    cargo_ready_date: "",
    pickup_contact_name: "",
    pickup_contact_phone: "",
    delivery_contact_name: "",
    delivery_contact_phone: "",
  });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const set = (k: keyof ShipmentAnswers) => (e: React.ChangeEvent<HTMLInputElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  const leaves = origin ? originAnswer(from) : null;
  const given: ShipmentAnswers = { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim()]).filter(([, x]) => x !== "")), ...leaves };
  const any = Object.keys(given).length > 0;

  async function send() {
    if (origin && !leaves) {
      setMissing(true);
      document.getElementById("ship-origin")?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await sendShipmentAnswers(token, lang, given);
      onDone(true);
    } catch (e) {
      setError(messageFor(e, t("site.signing.failed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      <div>
        <h3 className="font-semibold tracking-tight">{t("site.quotation.ship.title")}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{origin ? t("site.quotation.ship.bodyAsked") : t("site.quotation.ship.body")}</p>
      </div>
      {origin ? <OriginQuestion id="ship-origin" asked={origin} value={from} onChange={setFrom} missing={missing} /> : null}
      <div className="grid gap-1.5 sm:max-w-xs">
        <label htmlFor="ship-ready" className="field-label">{t("site.quotation.ship.ready")}</label>
        <DateField
          id="ship-ready"
          value={v.cargo_ready_date}
          onChange={(iso) => setV((s) => ({ ...s, cargo_ready_date: iso }))}
          placeholder={t("site.quotation.ship.datePlaceholder")}
          calendarLabel={t("site.quotation.ship.calendar")}
          inputClassName="field"
        />
      </div>
      {(["pickup", "delivery"] as const).map((end) => (
        <fieldset key={end} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
          <legend className="field-label mb-1">{t(`site.quotation.ship.${end}`)}</legend>
          <Input label={t("site.quotation.ship.name")} value={v[`${end}_contact_name`]} onChange={set(`${end}_contact_name`)} maxLength={120} autoComplete="off" />
          <Input label={t("site.quotation.ship.phone")} type="tel" value={v[`${end}_contact_phone`]} onChange={set(`${end}_contact_phone`)} maxLength={40} autoComplete="off" />
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void send()} disabled={(!any && !origin) || busy} loading={busy}>
          {t("site.quotation.ship.send")}
        </Button>
        {origin ? null : (
          <Button variant="ghost" onClick={() => onDone(false)} disabled={busy}>
            {t("site.quotation.ship.skip")}
          </Button>
        )}
      </div>
      {error ? (
        <p role="alert" className="text-sm font-medium text-[rgb(var(--bad))]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * What can be done to an asset, on its own page (APP-50, APP-51): post a month of
 * its depreciation, ask for the payment of it, change its name or accounts, and
 * take it out of the register. Each of them asks first.
 */
import * as React from "react";
import { AmountInput } from "@/components/amount-input";
import { RequestPaymentDialog } from "@/components/request-payment-dialog";
import { StepDialog } from "@/components/step-dialog";
import { DateField } from "@/components/ui/date-field";
import { Field, Select } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { WorksheetActions } from "@/components/worksheet";
import * as fin from "@/lib/finance-api";
import { money, todayISO } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { monthYear } from "@/lib/months";
import { useCan } from "@/lib/route-access";
import { AssetEditForm } from "./asset-forms";
import { isActive, openMonths } from "./asset-words";

type Ask = { asset: fin.AssetDetail; onDone: () => void; onClose: () => void };

/** The next month not in the books is offered first: months are posted in order. */
function PostMonth({ asset, onDone, onClose }: Ask) {
  const months = openMonths(asset);
  const [period, setPeriod] = React.useState(months[0]?.period_code ?? "");
  const toast = useToast();
  const row = months.find((m) => m.period_code === period);
  return (
    <StepDialog
      title={tr("Post a Month of Depreciation?")}
      body={tv("{{amount}} goes to the ledger: debit 6813, credit {{account}}. A month is posted once.", { amount: money(row?.amount), account: asset.coa_depr_code || "2845" })}
      confirmLabel={tr("Post Depreciation")}
      ready={Boolean(row)}
      act={async () => {
        const posted = await fin.depreciateAsset(asset.asset_id, period);
        toast.success(posted?.already_posted ? tr("This month was already posted.") : tr("Posted to the ledger."));
      }}
      onDone={onDone}
      onClose={onClose}
    >
      <Field label={tr("Month")} about={tr("The earliest month not posted yet is chosen. Post them in order.")} required>
        <Select value={period} onChange={(e) => setPeriod(e.target.value)}>
          {months.map((m) => (
            <option key={m.period_code} value={m.period_code}>
              {monthYear(m.period_code)}
            </option>
          ))}
        </Select>
      </Field>
    </StepDialog>
  );
}

function Dispose({ asset, onDone, onClose }: Ask) {
  const [on, setOn] = React.useState(todayISO());
  const [proceeds, setProceeds] = React.useState("");
  const toast = useToast();
  const result = (Number(proceeds) || 0) - (Number(asset.net_book_value) || 0);
  return (
    <StepDialog
      title={tr("Dispose of This Asset?")}
      body={tr("It leaves the register for good and is depreciated no more. Nothing is posted for you: its sale or its scrapping is written in Journals.")}
      confirmLabel={tr("Dispose")}
      destructive
      ready={Boolean(on)}
      act={() => fin.disposeAsset(asset.asset_id, { disposed_on: on, proceeds: Number(proceeds) || 0 })}
      onDone={() => {
        toast.success(tr("Asset disposed of."));
        onDone();
      }}
      onClose={onClose}
    >
      <Field label={tr("Disposed On")} required>
        <DateField value={on} onChange={setOn} />
      </Field>
      <Field label={tr("Sold For")} about={tr("What was paid for it. Empty when it was scrapped.")}>
        <AmountInput value={proceeds} onChange={setProceeds} />
      </Field>
      <p className="text-sm">
        {tv("Net book value: {{amount}}.", { amount: money(asset.net_book_value ?? 0) })}{" "}
        {result >= 0 ? tv("Gain: {{amount}}.", { amount: money(result) }) : tv("Loss: {{amount}}.", { amount: money(-result) })}
      </p>
    </StepDialog>
  );
}

export function AssetActions({ asset, onChanged }: { asset: fin.AssetDetail; onChanged: () => void }) {
  const can = useCan("MOD-54");
  const [open, setOpen] = React.useState<"post" | "pay" | "edit" | "dispose" | null>(null);
  const close = () => setOpen(null);
  const active = isActive(asset);
  const ask = { asset, onDone: onChanged, onClose: close };
  const left = asset.left_to_request ?? 0;
  return (
    <WorksheetActions
      menuLabel={tr("Asset actions")}
      next={active && can("edit") && openMonths(asset).length ? { label: tr("Post Depreciation"), onSelect: () => setOpen("post") } : null}
      change={can("edit") && { kind: "edit", onSelect: () => setOpen("edit") }}
      // Buying the asset is money out: a payment request (TRX-33), until its whole cost is asked for.
      more={[active && can("edit") && left > 0 && { label: tr("Request Payment"), onSelect: () => setOpen("pay") }]}
      destructive={[active && can("approve") && { label: tr("Dispose"), onSelect: () => setOpen("dispose") }]}
      onChanged={onChanged}
    >
      {open === "post" ? <PostMonth {...ask} /> : null}
      {open === "dispose" ? <Dispose {...ask} /> : null}
      {open === "edit" ? <AssetEditForm asset={asset} onClose={close} onSaved={onChanged} /> : null}
      {open === "pay" ? (
        <RequestPaymentDialog
          source={{ source_kind: "ASSET_PURCHASE", source_id: asset.asset_id }}
          title={tr("Ask for the Payment of This Asset?")}
          body={tv("Finance is asked to pay {{amount}} for {{name}}. Nothing leaves until they approve and pay it.", { amount: money(left), name: asset.label })}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
    </WorksheetActions>
  );
}

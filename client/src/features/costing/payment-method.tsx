/**
 * How a payment request is paid: cash, a bank transfer, a cheque or Mobile
 * Money, and what each one needs.
 *
 * The form asks for it without insisting, and a request is not sent without it.
 * So a draft can be given its method, or another one, on its own page.
 */
import * as React from "react";
import { StepDialog } from "@/components/step-dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import type * as api from "@/lib/costing-api";
import { tr } from "@/lib/i18n";
import { DISBURSEMENT_METHODS, methodLabel } from "./cash-request-model";

export type PaymentMethod = { method: "" | api.DisbursementMethod; details: Record<string, string> };

/** What each method needs: the server refuses it without these. */
const NEEDS: Record<api.DisbursementMethod, { key: string; label: string; choices?: string[] }[]> = {
  CASH: [],
  BANK: [
    { key: "bank_name", label: "Bank Name" },
    { key: "account_number", label: "Account Number" },
    { key: "account_name", label: "Account Name" },
  ],
  CHEQUE: [{ key: "cheque_number", label: "Cheque Number" }],
  MOMO: [
    { key: "momo_number", label: "MoMo Number" },
    { key: "network", label: "Network", choices: ["MTN", "ORANGE"] },
  ],
};

export function PaymentMethodFields({ value, onChange, required }: { value: PaymentMethod; onChange: (next: PaymentMethod) => void; required?: boolean }) {
  const { method, details } = value;
  const set = (key: string, v: string) => onChange({ method, details: { ...details, [key]: v } });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label={tr("Disbursement Method")} required={required} hint={required ? undefined : tr("Required before the request can be submitted")}>
        <Select value={method} onChange={(e) => onChange({ method: e.target.value as PaymentMethod["method"], details: {} })}>
          <option value="">—</option>
          {DISBURSEMENT_METHODS.map((m) => (
            <option key={m} value={m}>{methodLabel(m)}</option>
          ))}
        </Select>
      </Field>
      {(method ? NEEDS[method] : []).map(({ key, label, choices }) => (
        <Field key={key} label={tr(label)} required>
          {choices ? (
            <Select value={details[key] || ""} onChange={(e) => set(key, e.target.value)}>
              <option value="">—</option>
              {choices.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          ) : (
            <Input value={details[key] || ""} onChange={(e) => set(key, e.target.value)} />
          )}
        </Field>
      ))}
    </div>
  );
}

/** Written by hand, it must say how it is paid. One raised by its source is given its method when it is paid. */
export const needsMethod = (cr: api.CashRequest) => !cr.disbursement_method && (cr.source_kind || "MANUAL_OPS").startsWith("MANUAL");

function MethodDialog({ request, save, onDone, onClose }: { request: api.CashRequest; save: (m: PaymentMethod) => Promise<unknown>; onDone: () => void; onClose: () => void }) {
  const [value, setValue] = React.useState<PaymentMethod>({
    method: (request.disbursement_method as PaymentMethod["method"]) || "",
    details: request.disbursement_details || {},
  });
  return (
    <StepDialog
      title={tr("How Is It Paid?")}
      body={tr("Finance pays the request this way. You can change it until the request is submitted.")}
      confirmLabel={tr("Save")}
      ready={Boolean(value.method) && NEEDS[value.method as api.DisbursementMethod].every(({ key }) => value.details[key]?.trim())}
      act={() => save(value)}
      onDone={onDone}
      onClose={onClose}
    >
      <PaymentMethodFields value={value} onChange={setValue} required />
    </StepDialog>
  );
}

/** Asks for it: true once it is saved, false for whoever goes back. */
export function usePaymentMethod(request: api.CashRequest | null, save: (m: PaymentMethod) => Promise<unknown>): [() => Promise<boolean>, React.ReactNode] {
  const [answer, setAnswer] = React.useState<((saved: boolean) => void) | null>(null);
  const ask = () => new Promise<boolean>((resolve) => setAnswer(() => resolve));
  const end = (saved: boolean) => {
    answer?.(saved);
    setAnswer(null);
  };
  return [ask, answer && request ? <MethodDialog request={request} save={save} onDone={() => end(true)} onClose={() => end(false)} /> : null];
}

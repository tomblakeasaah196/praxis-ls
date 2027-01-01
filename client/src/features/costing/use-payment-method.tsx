/** The window that asks how a payment request is paid, for the page that saves it. */
import * as React from "react";
import type * as api from "@/lib/costing-api";
import { PaymentMethodDialog, type PaymentMethod } from "./payment-method";

/** Asks for it: true once it is saved, false for whoever goes back. */
export function usePaymentMethod(request: api.CashRequest | null, save: (m: PaymentMethod) => Promise<unknown>): [() => Promise<boolean>, React.ReactNode] {
  const [answer, setAnswer] = React.useState<((saved: boolean) => void) | null>(null);
  const ask = () => new Promise<boolean>((resolve) => setAnswer(() => resolve));
  const end = (saved: boolean) => {
    answer?.(saved);
    setAnswer(null);
  };
  return [ask, answer && request ? <PaymentMethodDialog request={request} save={save} onDone={() => end(true)} onClose={() => end(false)} /> : null];
}

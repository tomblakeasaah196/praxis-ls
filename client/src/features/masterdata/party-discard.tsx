/**
 * Discard a draft client or supplier (meeting 6, register 3.6; audit A-06).
 *
 * A DRAFT with no history can be deleted, with its own contacts, addresses,
 * registrations and documents, in one audited transaction. Anything with
 * history keeps "Deactivate": the menu says so and offers it instead.
 *
 * A hook rather than a button, because it lives in the 360 header's ⋮ menu
 * (D3): the menu asks `offer` which item to draw and calls `run`. Asked only
 * of someone holding the register's `delete` right: the check answers 403 to
 * anyone else, and then nothing is offered.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { tr, tv } from "@/lib/i18n";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useResource, errMsg } from "@/lib/use-resource";
import * as api from "@/lib/masterdata-api";

export type DiscardOffer = "discard" | "deactivate" | null;

export function useDiscardDraft({
  kind,
  id,
  name,
  enabled,
  onDiscarded,
}: {
  kind: api.PartyKind;
  id: string;
  name: string;
  /** Ask only for a DRAFT and a reader with `delete`. */
  enabled: boolean;
  onDiscarded?: () => void;
}): {
  offer: DiscardOffer;
  /** What the record already has, for the "Deactivate instead" item's title. */
  history: string;
  run: () => Promise<void>;
  dialog: React.ReactNode;
} {
  const check = useResource(
    () => (enabled ? api.partyDiscardCheck(kind, id) : Promise.resolve(null)),
    [enabled, kind, id],
  );
  const [confirm, dialog] = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();
  const isClient = kind === "client";

  const c = check.data;
  const offer: DiscardOffer =
    !enabled || !c || c.registration_status !== "DRAFT"
      ? null
      : c.can_discard
        ? "discard"
        : "deactivate";
  const history = (c?.history ?? []).map((h) => `${h.count} ${tr(h.label)}`).join(", ");

  async function run() {
    const ok = await confirm({
      title: isClient ? tr("Discard this draft client?") : tr("Discard this draft supplier?"),
      body: (
        <>
          <p>
            {isClient
              ? tv("{{name}} and its contacts, addresses, registrations, documents and portal access are deleted.", { name: `“${name}”` })
              : tv("{{name}} and its contacts, addresses, bank accounts, registrations and documents are deleted.", { name: `“${name}”` })}
          </p>
          <p className="mt-2">
            {tr("A full copy is kept in the audit trail. This cannot be undone.")}
          </p>
        </>
      ),
      confirmLabel: isClient ? tr("Discard Draft Client") : tr("Discard Draft Supplier"),
      cancelLabel: tr("Keep It"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.discardParty(kind, id);
      toast.success(isClient ? tr("Draft client discarded") : tr("Draft supplier discarded"));
      onDiscarded?.();
      // @access:open back to the register the discarded draft was opened from: only its holder can discard one.
      navigate(isClient ? "/master/clients" : "/master/suppliers", { replace: true });
    } catch (err) {
      // Refused under the lock (history arrived a moment ago): say why.
      toast.error(errMsg(err));
      check.reload();
    }
  }

  return { offer, history, run, dialog };
}

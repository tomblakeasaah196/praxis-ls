/**
 * How a visitor gives the ports of a sea or air quote request (PRT-05): the one
 * setting behind it, `website_messages.quote_ports`.
 *
 * Off (the default), a port that is not in the list is kept as it was typed and
 * the request shows it to Sales as a port to confirm. On, the visitor and the
 * portal client must choose from the list. The website reads the LIVE
 * environment, so it is set there, like the cards beside it.
 */
import * as React from "react";
import { SettingsCard, Toggle } from "@/components/settings/controls";
import { useToast } from "@/components/ui/toast";
import { ErrorState } from "@/components/ui/states";
import { tenant } from "@/lib/api-client";
import { tr } from "@/lib/i18n";
import { errMsg, useResource } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";

const KEY = "/settings/website_messages/quote_ports";

/** Is it on? A company that never saved the setting has no row, which reads as off. */
async function readMustPick(): Promise<boolean> {
  const rows = await tenant<{ key: string; value: unknown }[]>("/settings/website_messages");
  const row = (Array.isArray(rows) ? rows : []).find((r) => r.key === "quote_ports");
  return (row?.value as { must_pick?: boolean } | undefined)?.must_pick === true;
}

export function WebsiteQuotePortsCard() {
  const can = useCan("MOD-70");
  const toast = useToast();
  const saved = useResource(readMustPick, []);
  const [mine, setMine] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const on = mine ?? saved.data ?? false;

  async function save(next: boolean) {
    setMine(next);
    setBusy(true);
    setError(null);
    try {
      await tenant(KEY, { method: "PUT", body: { value: { must_pick: next } } });
      toast.success(tr("Saved. The website forms pick this up within five minutes."));
    } catch (e) {
      setMine(!next);
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      title={tr("Ports on the Quote Form")}
      desc={tr(
        "A sea or air quote request searches the list of the world's ports and airports. When a port is not found, the request keeps what the visitor typed and shows it to Sales as a port to confirm.",
      )}
    >
      {saved.error || error ? <ErrorState message={error || saved.error || ""} /> : null}
      <Toggle
        label={tr("Ports Must Be Chosen From the List")}
        hint={tr("Visitors and portal clients cannot send a sea or air request with a typed port.")}
        checked={on}
        disabled={busy || saved.loading || !can("edit")}
        onChange={(next) => void save(next)}
      />
    </SettingsCard>
  );
}

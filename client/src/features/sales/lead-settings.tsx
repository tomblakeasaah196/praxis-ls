/**
 * Sales & CRM › Leads › the settings button (SET-09, owner decisions of
 * 10/12/2026).
 *
 * One setting: the default sales owner (`sales.default_owner`), who owns a
 * website or portal request that no company on file claims, and so whose desk
 * its "Answer website request" step lands on. Empty hands it to the first
 * CEO-role user (for SMART, the managing director), which is what the API does
 * with no setting at all.
 *
 * It lived in Settings › Commercial until 10/12/2026. Only a person who may
 * APPROVE leads (MOD-20 `approve`, the grant `PUT /leads/settings` takes) sees
 * the button. The form refuses what the API refuses: the shared
 * `lead.defaultOwnerSetting` shape.
 */
import * as React from "react";
import { lead as leadShape } from "@shared";
import { tr } from "@/lib/i18n";
import { errMsg, useResource } from "@/lib/use-resource";
import { getLeadSettings, saveLeadSettings } from "@/lib/lead-api";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/modal";
import { Callout } from "@/components/ui/callout";
import { SearchSelect } from "@/components/ui/search-select";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";

type Owner = { user_id: string | null; name: string | null };

export function LeadSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  // Fresh on every opening: someone else may have changed it since.
  const res = useResource(() => (open ? getLeadSettings() : Promise.resolve(null)), [open], { fresh: true });
  const [owner, setOwner] = React.useState<Owner>({ user_id: null, name: null });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!res.data) return;
    setOwner({ user_id: res.data.user_id, name: res.data.name });
    setError(null);
  }, [res.data]);

  // The picker offers active logins only, so only the saved person can be inactive.
  const inactive = Boolean(res.data && owner.user_id && owner.user_id === res.data.user_id && !res.data.active);
  const parsed = leadShape.defaultOwnerSetting.safeParse({ user_id: owner.user_id });

  async function save() {
    if (!parsed.success) return;
    setBusy(true);
    setError(null);
    try {
      await saveLeadSettings(parsed.data);
      toast.success(tr("Default sales owner saved"));
      res.reload();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tr("Lead Settings")}
      description={tr("Where a website or portal request goes when no company on file claims it.")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!res.data || !parsed.success}>
            {tr("Save")}
          </Button>
        </>
      }
    >
      {res.error ? (
        <ErrorState message={res.error} />
      ) : !res.data ? (
        <LoadingRow label={tr("Loading…")} />
      ) : (
        <div className="space-y-3">
          <Field
            label={tr("Owner of New Website Leads")}
            about={tr("Who owns a website or portal request that no company on file claims. Left empty, it goes to the managing director.")}
          >
            <SearchSelect
              path="/users"
              label={tr("Owner of New Website Leads")}
              value={owner.name}
              placeholder={tr("The managing director")}
              getKey={(u) => String(u.user_id)}
              getLabel={(u) => String(u.full_name || u.email || "")}
              onSelect={(u) => setOwner({ user_id: String(u.user_id), name: String(u.full_name || u.email || "") })}
            />
          </Field>
          {owner.user_id ? (
            <Button variant="ghost" size="sm" onClick={() => setOwner({ user_id: null, name: null })}>
              {tr("Clear")}
            </Button>
          ) : null}
          {inactive ? (
            <Callout tone="warn">{tr("This person can no longer sign in, so new website leads go to the managing director.")}</Callout>
          ) : null}
          {error ? <ErrorState message={error} /> : null}
        </div>
      )}
    </Dialog>
  );
}

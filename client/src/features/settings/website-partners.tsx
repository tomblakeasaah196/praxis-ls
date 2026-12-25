/**
 * Settings › Website › Proof: carriers, clients, memberships and credentials.
 * It was the Partners section (D8).
 *
 * ── THE ONE HOME OF A CREDENTIAL (D10) ────────────────────────────────────
 *
 * Credentials are written here and nowhere else. The About hero's row, the
 * homepage proof strip, the Trust page, the footer and the SEO and AI card all
 * read the credentials shown here, so a certification is typed once.
 *
 * ── THREE CLAIMS, NOT A LOGO WALL ──────────────────────────────────────────
 *
 * `kind` is the first field because it is the most consequential: a carrier,
 * a client and a network membership assert three different things, and the
 * site renders each differently. N11 forbids the undifferentiated wall.
 *
 * ── THE PERMISSION NOTE IS A GATE, AND THE SCREEN SAYS SO ─────────────────
 *
 * These are other companies' trademarks. "Show on the website" is disabled
 * until somebody records who cleared the mark; the API refuses and a CHECK
 * constraint refuses again.
 *
 * ── EXPIRY IS SURFACED, NOT HIDDEN ─────────────────────────────────────────
 *
 * An expired licence presented as current is the most damaging thing a
 * forwarder can publish. The public read filters them out; this screen shows
 * WHICH ones lapsed.
 */
import * as React from "react";
import { PageHeader } from "@/components/data-list";
import { HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { useConfirm } from "@/components/ui/use-confirm";
import { SettingsCard, Field } from "@/components/settings/controls";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { Select } from "@/components/ui/select";
import { tr, trc } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/site-settings-api";
import { WebsiteFrame, WebsiteNav } from "./website-nav";
import { AssetSlotField } from "./website-assets";
import { useCan } from "@/lib/route-access";

const KIND_HELP: Record<api.PartnerKind, string> = {
  carrier: "We move cargo on these lines: a capability.",
  client: "These organisations trust us: a reference.",
  network: "We are a member of this: a membership.",
};

const today = () => new Date().toISOString().slice(0, 10);
const isExpired = (c: api.Credential) => Boolean(c.expires_on && String(c.expires_on).slice(0, 10) < today());

/**
 * A day-first date, saved on blur like its neighbours. What `DateField`
 * displays (dd/mm/yyyy) and stores (ISO) are two strings, so it holds the ISO
 * itself rather than taking a `defaultValue`.
 */
function DateOnBlur({
  value: stored,
  onSave,
  disabled,
}: {
  value: string | null;
  onSave: (iso: string | null) => void;
  disabled?: boolean;
}) {
  const initial = stored ? String(stored).slice(0, 10) : "";
  const [value, setValue] = React.useState(initial);
  return (
    <DateField
      value={value}
      disabled={disabled}
      onChange={setValue}
      onBlur={() => value !== initial && onSave(value || null)}
    />
  );
}

/** A web address field, saved on blur. Blank removes it. */
function UrlOnBlur({
  value,
  readOnly,
  onSave,
}: {
  value: string | null;
  readOnly: boolean;
  onSave: (url: string | null) => void;
}) {
  return (
    <Input
      type="url"
      inputMode="url"
      defaultValue={value ?? ""}
      readOnly={readOnly}
      placeholder="https://"
      onBlur={(e) => (e.target.value.trim() || null) !== (value ?? null) && onSave(e.target.value.trim() || null)}
    />
  );
}

export function WebsitePartnersPage() {
  // Every write here saves on blur or on press, all `edit` on the website
  // module (site_settings.routes.js). A reader sees the fields locked and no
  // buttons.
  const can = useCan("MOD-80");
  const editable = can("edit");
  const [partners, setPartners] = React.useState<api.Partner[] | null>(null);
  const [creds, setCreds] = React.useState<api.Credential[] | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [confirm, confirmElement] = useConfirm();

  const load = React.useCallback(() => {
    Promise.all([api.listPartners(), api.listCredentials()])
      .then(([p, c]) => {
        setPartners(p);
        setCreds(c);
        setLoadError(null);
      })
      .catch((e) => setLoadError(errMsg(e)));
  }, []);

  React.useEffect(load, [load]);

  async function run(fn: () => Promise<unknown>) {
    if (!editable) return;
    setBusy(true);
    setActionError(null);
    try {
      await fn();
      load();
    } catch (e) {
      setActionError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function removePartner(p: api.Partner) {
    const ok = await confirm({
      title: tr("Remove this partner?"),
      body: tr("Its name, mark and clearance note are deleted and it leaves the website. This cannot be undone."),
      confirmLabel: tr("Remove Partner"),
      destructive: true,
    });
    if (ok) void run(() => api.deletePartner(p.partner_id));
  }

  async function removeCredential(c: api.Credential) {
    const ok = await confirm({
      title: tr("Remove this credential?"),
      body: tr("It leaves the About page, the homepage, the Trust page and the footer. This cannot be undone."),
      confirmLabel: tr("Remove Credential"),
      destructive: true,
    });
    if (ok) void run(() => api.deleteCredential(c.credential_id));
  }

  if (loadError) {
    return (
      <WebsiteFrame>
        <ErrorState message={loadError} action={<Button onClick={load}>{tr("Try again")}</Button>} />
      </WebsiteFrame>
    );
  }
  // The wait is announced (`LoadingRow` carries role="status"), not implied by
  // an empty shell somebody might start adding to.
  if (partners === null && creds === null) {
    return (
      <WebsiteFrame>
        <LoadingRow label={tr("Loading partners and credentials…")} />
      </WebsiteFrame>
    );
  }

  return (
    <WebsiteFrame>
      <div className="space-y-5">
        <PageHeader
          eyebrow={<HubCrumb area={tr("Settings & Admin")} to="/settings" />}
          title={trc("Proof", "site")}
          description={tr("Carriers, clients and memberships, and the certifications you publish.")}
          action={
            can("edit") && (
              <Button onClick={() => run(() => api.createPartner({ name: tr("New partner"), kind: "client" }))} disabled={busy}>
                {tr("Add Partner")}
              </Button>
            )
          }
        />
        <WebsiteNav />

        {actionError && (
          <Callout tone="bad" title={tr("Not saved")}>
            {actionError}
          </Callout>
        )}

        <SettingsCard
          title={tr("Partners and Clients")}
          notice={
            /* @prose:keep these are other companies' trademarks. */
            <Callout tone="warn">
              {tr("A mark cannot be shown until you record who cleared it. These are other companies' trademarks.")}
            </Callout>
          }
        >
          {!partners?.length ? (
            <p className="text-sm text-muted-foreground">{tr("None yet.")}</p>
          ) : (
            <ul className="space-y-4">
              {partners.map((p) => (
                <li key={p.partner_id} className="rounded-lg border border-[var(--border)] p-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={tr("Name")}>
                      <Input
                        defaultValue={p.name}
                        readOnly={!editable}
                        onBlur={(e) =>
                          e.target.value !== p.name && run(() => api.updatePartner(p.partner_id, { name: e.target.value }))
                        }
                      />
                    </Field>
                    <Field label={tr("What This Claims")} about={tr(KIND_HELP[p.kind])}>
                      <Select
                        value={p.kind}
                        disabled={!editable}
                        onChange={(e) => run(() => api.updatePartner(p.partner_id, { kind: e.target.value as api.PartnerKind }))}
                      >
                        <option value="carrier">{tr("Carrier")}</option>
                        <option value="client">{tr("Client")}</option>
                        <option value="network">{tr("Network membership")}</option>
                      </Select>
                    </Field>
                    <Field label={tr("Website")} about={tr("Their own site. The mark links there on your website.")}>
                      <UrlOnBlur
                        value={p.url}
                        readOnly={!editable}
                        onSave={(url) => run(() => api.updatePartner(p.partner_id, { url }))}
                      />
                    </Field>
                    {p.kind === "network" ? (
                      <Field
                        label={tr("Member Number")}
                        about={tr("Printed beside the network's name, so an agent can find you in the network's own directory. A membership not yet approved stays hidden until you show it.")}
                      >
                        <Input
                          defaultValue={p.member_number ?? ""}
                          readOnly={!editable}
                          maxLength={60}
                          onBlur={(e) =>
                            (e.target.value || null) !== (p.member_number ?? null) &&
                            run(() => api.updatePartner(p.partner_id, { member_number: e.target.value || null }))
                          }
                        />
                      </Field>
                    ) : null}
                  </div>

                  <div className="mt-3">
                    <AssetSlotField
                      slot="partner-mark"
                      ownerId={p.partner_id}
                      currentId={p.logo_vault_id ?? null}
                      disabled={busy}
                      onChange={load}
                    />
                  </div>

                  <div className="mt-3">
                    <Field label={tr("Who Cleared This Mark, and When")}>
                      <Input
                        defaultValue={p.permission_note ?? ""}
                        readOnly={!editable}
                        placeholder={tr("Written clearance by email, 12 March 2026")}
                        onBlur={(e) =>
                          e.target.value !== (p.permission_note ?? "") &&
                          run(() => api.updatePartner(p.partner_id, { permission_note: e.target.value }))
                        }
                      />
                    </Field>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    {editable && (
                      <Button
                        size="sm"
                        variant={p.is_active ? "outline" : "default"}
                        // Disabled, not warned. The reason sits beside it.
                        disabled={busy || (!p.is_active && !String(p.permission_note || "").trim())}
                        onClick={() => run(() => api.updatePartner(p.partner_id, { is_active: !p.is_active }))}
                      >
                        {p.is_active ? tr("Hide From Website") : tr("Show on Website")}
                      </Button>
                    )}
                    {p.is_active ? <Pill tone="ok">{tr("Shown")}</Pill> : <Pill>{tr("Not shown")}</Pill>}
                    {!p.is_active && !String(p.permission_note || "").trim() && (
                      <span className="text-xs text-muted-foreground">{tr("Record who cleared it before showing it.")}</span>
                    )}
                    {editable && (
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void removePartner(p)}>
                        {tr("Remove")}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SettingsCard>

        <SettingsCard
          title={tr("Certifications and Licences")}
          desc={tr("Earned, dated and verifiable. These are the credentials the About page, the homepage, the Trust page, the footer and the SEO and AI card show.")}
          notice={
            /* @prose:keep an expired certification leaves the public site by itself. */
            <Callout tone="info">{tr("An expired certification is removed from the public site automatically.")}</Callout>
          }
        >
          {editable && (
            <div className="mb-4">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => run(() => api.createCredential({ name: tr("New certification") }))}
              >
                {tr("Add Certification")}
              </Button>
            </div>
          )}
          {!creds?.length ? (
            <p className="text-sm text-muted-foreground">{trc("None yet.", "feminine")}</p>
          ) : (
            <ul className="space-y-4">
              {creds.map((c) => (
                <li key={c.credential_id} className="rounded-lg border border-[var(--border)] p-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={tr("Name")}>
                      <Input
                        defaultValue={c.name}
                        readOnly={!editable}
                        onBlur={(e) =>
                          e.target.value !== c.name && run(() => api.updateCredential(c.credential_id, { name: e.target.value }))
                        }
                      />
                    </Field>
                    <Field label={trc("Issued By", "certification")}>
                      <Input
                        defaultValue={c.issuer ?? ""}
                        readOnly={!editable}
                        onBlur={(e) =>
                          (e.target.value || null) !== (c.issuer ?? null) &&
                          run(() => api.updateCredential(c.credential_id, { issuer: e.target.value || null }))
                        }
                      />
                    </Field>
                    <Field label={tr("Reference Number")}>
                      <Input
                        defaultValue={c.identifier ?? ""}
                        readOnly={!editable}
                        onBlur={(e) =>
                          (e.target.value || null) !== (c.identifier ?? null) &&
                          run(() => api.updateCredential(c.credential_id, { identifier: e.target.value || null }))
                        }
                      />
                    </Field>
                    <Field label={tr("Check It Online")} about={tr("The issuer's own page where a visitor can confirm it.")}>
                      <UrlOnBlur
                        value={c.url}
                        readOnly={!editable}
                        onSave={(url) => run(() => api.updateCredential(c.credential_id, { url }))}
                      />
                    </Field>
                    <Field label={trc("Issued", "date")}>
                      <DateOnBlur
                        value={c.issued_on}
                        disabled={!editable}
                        onSave={(issued_on) => run(() => api.updateCredential(c.credential_id, { issued_on }))}
                      />
                    </Field>
                    <Field label={tr("Expires")}>
                      <DateOnBlur
                        value={c.expires_on}
                        disabled={!editable}
                        onSave={(expires_on) => run(() => api.updateCredential(c.credential_id, { expires_on }))}
                      />
                    </Field>
                  </div>
                  <div className="mt-3">
                    <AssetSlotField
                      slot="credential-mark"
                      ownerId={c.credential_id}
                      currentId={c.logo_vault_id ?? null}
                      disabled={busy}
                      onChange={load}
                    />
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    {editable && !isExpired(c) && (
                      <Button
                        size="sm"
                        variant={c.is_active ? "outline" : "default"}
                        disabled={busy}
                        onClick={() => run(() => api.updateCredential(c.credential_id, { is_active: !c.is_active }))}
                      >
                        {c.is_active ? tr("Hide From Website") : tr("Show on Website")}
                      </Button>
                    )}
                    {isExpired(c) ? (
                      <Pill tone="bad">{tr("Expired: not shown on the site")}</Pill>
                    ) : c.is_active ? (
                      <Pill tone="ok">{trc("Shown", "feminine")}</Pill>
                    ) : (
                      <Pill>{trc("Not shown", "feminine")}</Pill>
                    )}
                    {editable && (
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void removeCredential(c)}>
                        {tr("Remove")}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SettingsCard>
      </div>
      {confirmElement}
    </WebsiteFrame>
  );
}

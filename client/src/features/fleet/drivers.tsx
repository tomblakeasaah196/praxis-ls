/**
 * Driver licences — expiry board (replaces the CRUD table). Licences and certs
 * per driver, flagged valid / due-soon / expired, with a one-click Renew.
 */
import { pageShell } from "@/lib/layout";
import { tr } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { Pill, type Tone } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { DriverSelect } from "@/components/record-select";
import { errMsg } from "@/lib/use-resource";
import { useRegister } from "@/lib/use-register";
import { dateFmt, expiryStatus, type ExpiryLevel } from "@/lib/format";
import * as api from "@/lib/fleet-api";
import { useCan } from "@/lib/route-access";
import type { Picked } from "@/lib/picked";

const shell = pageShell.wide;
const EXP_TONE: Record<ExpiryLevel, Tone> = {
  valid: "ok",
  soon: "warn",
  expired: "bad",
  none: "mute",
};
const EXP_LABEL: Record<ExpiryLevel, string> = {
  valid: "Valid",
  soon: "Due soon",
  expired: "Expired",
  none: "No date",
};

function ExpiryPill({ date }: { date?: string | null }) {
  const s = expiryStatus(date);
  return <Pill tone={EXP_TONE[s]}>{EXP_LABEL[s]}</Pill>;
}

function NewLicenceForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const [driver, setDriver] = React.useState<Picked>(null);
  const [f, setF] = React.useState({
    license_class: "",
    license_number: "",
    issued_on: "",
    expires_on: "",
    certification: "",
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!driver) return;
    setBusy(true);
    setError(null);
    try {
      await api.createLicense({
        employee_id: driver.id,
        license_class: f.license_class,
        license_number: f.license_number || undefined,
        issued_on: f.issued_on || undefined,
        expires_on: f.expires_on || undefined,
        certification: f.certification || undefined,
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="New Licence"
      description="Record a driver licence or certification with its expiry."
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Driver")} required>
          <DriverSelect value={driver} onChange={setDriver} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Class")} required>
            <Input
              value={f.license_class}
              onChange={(e) => set("license_class", e.target.value)}
              placeholder="Poids lourd C/E"
            />
          </Field>
          <Field label={tr("Number")}>
            <Input
              value={f.license_number}
              onChange={(e) => set("license_number", e.target.value)}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Issued On">
            <DateField
              value={f.issued_on}
              onChange={(iso) => set("issued_on", iso)}
            />
          </Field>
          <Field label="Expires On">
            <DateField
              value={f.expires_on}
              onChange={(iso) => set("expires_on", iso)}
            />
          </Field>
        </div>
        <Field label={tr("Certification")}>
          <Input
            value={f.certification}
            onChange={(e) => set("certification", e.target.value)}
            placeholder="ADR / dangerous goods…"
          />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            loading={busy}
            disabled={!driver || !f.license_class || busy}
          >
            Add licence
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function RenewModal({
  row,
  onClose,
  onSaved,
}: {
  row: api.DriverLicense;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [date, setDate] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!date) return;
    setBusy(true);
    setError(null);
    try {
      await api.renewLicense(row.driver_license_id, date);
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Renew licence"
      description={`${row.driver_name || "Driver"} · ${row.license_class || ""}`}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field
          label="New Expiry Date"
          required
          hint={
            row.expires_on ? `Current: ${dateFmt(row.expires_on)}` : undefined
          }
        >
          <DateField
            value={date}
            onChange={setDate}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={!date || busy}>
            Renew
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function DriversPage() {
  const can = useCan("MOD-44");
  const licences = useRegister<api.DriverLicense>("/drivers", {}, { opensBy: "expires_on" });
  const [creating, setCreating] = React.useState(false);
  const [renewing, setRenewing] = React.useState<api.DriverLicense | null>(
    null,
  );

  const cols: Column<api.DriverLicense>[] = [
    {
      key: "drv",
      label: "Driver",
      render: (r) => (
        <span className="font-medium text-foreground">
          {r.driver_name || "—"}
        </span>
      ),
    },
    {
      key: "class",
      label: "Class",
      render: (r) => (
        <span className="text-muted-foreground">{r.license_class || "—"}</span>
      ),
    },
    {
      key: "num",
      label: "Number",
      render: (r) => (
        <span className="num text-muted-foreground">
          {r.license_number || "—"}
        </span>
      ),
    },
    {
      key: "cert",
      label: "Certification",
      render: (r) => (
        <span className="text-muted-foreground">{r.certification || "—"}</span>
      ),
    },
    {
      key: "exp",
      label: tr("Expires"),
      sort: "expires_on",
      sortAs: "due",
      render: (r) => (
        <span className="num text-muted-foreground">
          {dateFmt(r.expires_on)}
        </span>
      ),
    },
    {
      key: "status",
      label: "Status",
      render: (r) => <ExpiryPill date={r.expires_on} />,
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={() => setRenewing(r)}>
            Renew
          </Button>
        </div>
      ),
    },
  ];

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Fleet" to="/fleet" />}
        title={tr("Driver Licences")}
        description="Licences and certifications per driver — renew before they expire."
        action={can("create") && <Button onClick={() => setCreating(true)}>New licence</Button>}
      />
      <HubTabs />
      <DataList
        {...licences.table}
        columns={cols}
        rowKey={(r) => r.driver_license_id}
        empty={{
          title: "No licences",
          hint: "Record driver licences to track expiry.",
        }}
      />
      {creating && (
        <NewLicenceForm
          onClose={() => setCreating(false)}
          onSaved={licences.reload}
        />
      )}
      {renewing && (
        <RenewModal
          row={renewing}
          onClose={() => setRenewing(null)}
          onSaved={licences.reload}
        />
      )}
    </section>
  );
}

export default DriversPage;

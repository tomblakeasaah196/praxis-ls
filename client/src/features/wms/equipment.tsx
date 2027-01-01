/**
 * Equipment: the forklifts and reach-stackers of the warehouse, who has each one
 * and where it is kept. It has no page: the row says all of it and carries its
 * next step, Maintenance and Retire behind the three dots (owner, 31/12/2026).
 * The four columns of the old board are the totals above the list.
 */
import { menuName, tr, tv } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { Pill, type Tone } from "@/components/ui/pill";
import { SearchField } from "@/components/ui/search-field";
import { ErrorState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { LocationSelect, UserSelect } from "@/components/record-select";
import { errMsg } from "@/lib/use-resource";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { enumLabel } from "@/lib/format";
import * as api from "@/lib/wms-api";
import { reportActionError } from "@/lib/action-error";
import { useCan, useCanMove } from "@/lib/route-access";
import type { Picked } from "@/lib/picked";
import { transitionActions } from "@praxis/shared";

const TONE: Record<string, Tone> = { AVAILABLE: "ok", IN_USE: "blue", MAINTENANCE: "warn", OUT_OF_SERVICE: "bad" };

type Move = { to: string; label: string; title: string; body: string };

/** What can happen to one, by where it stands: its next step, then what is behind the dots. Checking out has its own window. */
function movesOf(e: api.Equipment): { next: Move | "CHECK_OUT"; more: Move | null } {
  const name = e.label;
  const back = tr("It becomes available again.");
  const maintenance: Move = {
    to: "MAINTENANCE",
    label: tr("Send to Maintenance"),
    title: tv("Send {{name}} to maintenance?", { name }),
    body: tr("Nobody can take it until it is back in service."),
  };
  if (e.status === "AVAILABLE") return { next: "CHECK_OUT", more: maintenance };
  if (e.status === "IN_USE")
    return { next: { to: "AVAILABLE", label: tr("Return"), title: tv("Return {{name}}?", { name }), body: back }, more: maintenance };
  if (e.status === "MAINTENANCE")
    return {
      next: { to: "AVAILABLE", label: tr("Back in Service"), title: tv("Put {{name}} back in service?", { name }), body: back },
      more: {
        to: "OUT_OF_SERVICE",
        label: tr("Retire"),
        title: tv("Retire {{name}}?", { name }),
        body: tr("It goes out of service. It can be restored later."),
      },
    };
  return { next: { to: "AVAILABLE", label: tr("Restore"), title: tv("Restore {{name}}?", { name }), body: back }, more: null };
}

function CheckoutModal({
  item,
  onClose,
  onSaved,
}: {
  item: api.Equipment;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [user, setUser] = React.useState<Picked>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.setEquipmentStatus(
        item.wms_equipment_id,
        "IN_USE",
        user?.id,
      );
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
      title={tr("Check Out")}
      description={tv("Hand {{name}} to an operator.", { name: item.label })}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Operator")}>
          <UserSelect label={tr("Operator")} value={user} onChange={setUser} clearable />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy}>
            {tr("Check Out")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function NewEquipmentForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const [label, setLabel] = React.useState("");
  const [location, setLocation] = React.useState<Picked>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createEquipment({
        label,
        location_id: location?.id,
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
      title={tr("New Equipment")}
      description={tr("A forklift, a reach-stacker, or anything else the warehouse lends out.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Label")} required>
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={tr("Forklift 3T")}
          />
        </Field>
        <Field label={tr("Location")}>
          <LocationSelect value={location} onChange={setLocation} clearable />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!label || busy}>
            {tr("Add Equipment")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function EquipmentPage() {
  const can = useCan("MOD-37");
  // A status move asks for a different grant per target state. The map is the
  // one the route mounts, so only the moves this role may make are offered.
  const mayMove = useCanMove("MOD-37", transitionActions.equipmentStatus);
  const find = useListFilters(["status"]);
  // `?focus=` comes from a location's page: that piece is brought to the top and marked.
  const equipment = useRegister<api.Equipment>("/equipment", find.asked, { opensBy: "name", pageInAddress: true });
  const [checkout, setCheckout] = React.useState<api.Equipment | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  async function make(e: api.Equipment, move: Move) {
    if (!(await confirm({ title: move.title, body: move.body, confirmLabel: move.label }))) return;
    setBusy(e.wms_equipment_id);
    try {
      await api.setEquipmentStatus(e.wms_equipment_id, move.to);
      equipment.reload();
    } catch (err) {
      reportActionError(err);
    } finally {
      setBusy(null);
    }
  }

  const rowAction = (e: api.Equipment) => {
    const { next, more } = movesOf(e);
    const mayNext = mayMove(next === "CHECK_OUT" ? "IN_USE" : next.to);
    const mayMore = more && mayMove(more.to);
    if (!mayNext && !mayMore) return null;
    const loading = busy === e.wms_equipment_id;
    return (
      <>
        {mayNext && (
          <Button size="sm" loading={loading} onClick={() => (next === "CHECK_OUT" ? setCheckout(e) : void make(e, next))}>
            {next === "CHECK_OUT" ? tr("Check Out") : next.label}
          </Button>
        )}
        {mayMore && (
          <MoreMenu label={tv("Actions for {{name}}", { name: e.label })} disabled={loading}>
            <DropdownItem onSelect={() => void make(e, more)}>{more.label}</DropdownItem>
          </MoreMenu>
        )}
      </>
    );
  };

  const cols: Column<api.Equipment>[] = [
    { key: "label", label: tr("Name"), sort: "name", sortAs: "name", render: (e) => <span className="font-medium text-foreground">{e.label}</span> },
    { key: "status", label: tr("Status"), render: (e) => <Pill tone={TONE[e.status] || "mute"}>{enumLabel(e.status)}</Pill> },
    { key: "with", label: tr("Operator"), render: (e) => <span className="text-muted-foreground">{(e.status === "IN_USE" && e.assigned_to_name) || ""}</span> },
    { key: "slot", label: tr("Location"), render: (e) => <span className="text-muted-foreground">{api.slotLabel(e)}</span> },
  ];

  const add = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New Equipment")}</Button> : undefined;
  return (
    <ListPage<api.Equipment>
      eyebrow={<HubCrumb area="Warehouse" to="/wms" />}
      title={menuName("Equipment")}
      description={tr("Who has each piece of handling equipment, and what is out for maintenance.")}
      action={add}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.status}
          onPick={(status) => find.set("status", status)}
          tiles={[
            { value: "", label: tr("All Equipment"), count: equipment.figure("all") },
            { value: "AVAILABLE", label: enumLabel("AVAILABLE"), count: equipment.figure("available"), tone: "ok" },
            { value: "IN_USE", label: enumLabel("IN_USE"), count: equipment.figure("in_use"), tone: "info" },
            { value: "MAINTENANCE", label: enumLabel("MAINTENANCE"), count: equipment.figure("maintenance"), tone: "warn" },
            { value: "OUT_OF_SERVICE", label: enumLabel("OUT_OF_SERVICE"), count: equipment.figure("out_of_service"), tone: "bad" },
          ]}
        />
      }
      toolbar={<SearchField {...find.search} label={tr("Search equipment")} placeholder={tr("Search by name, place or person…")} className="sm:max-w-sm" />}
      {...equipment.table}
      columns={cols}
      rowKey={(e) => e.wms_equipment_id}
      rowAction={rowAction}
      empty={{ title: tr("No equipment yet"), hint: tr("Add the first forklift or reach-stacker."), action: add }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Equipment"),
        action: <Button variant="outline" onClick={find.clear}>{tr("Clear Filters")}</Button>,
      }}
    >
      {checkout && <CheckoutModal item={checkout} onClose={() => setCheckout(null)} onSaved={equipment.reload} />}
      {creating && <NewEquipmentForm onClose={() => setCreating(false)} onSaved={equipment.reload} />}
      {confirmDialog}
    </ListPage>
  );
}

export default EquipmentPage;

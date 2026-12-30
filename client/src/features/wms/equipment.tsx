/**
 * Equipment — allocation board (replaces the CRUD table). Handling equipment
 * (forklifts, reach-stackers) grouped by status; check out to an operator, return,
 * send to maintenance or retire, following the status lifecycle.
 */
import { pageShell } from "@/lib/layout";
import { menuName, tr } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Pill, type Tone } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { PageHeader } from "@/components/data-list";
import { SortControl, UpdatedOn } from "@/components/list-order";
import { TransitionButtons, type Transition } from "@/components/ui/workflow";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { useListOrder } from "@/lib/list-order";
import { useResource, useList, errMsg } from "@/lib/use-resource";
import * as api from "@/lib/wms-api";
import { useFocusRow } from "@/lib/use-focus-row";
import { cn } from "@/lib/cn";
import { reportActionError } from "@/lib/action-error";
import { Skeleton } from "@/components/ui/skeleton";
import { useCan, useCanMove } from "@/lib/route-access";
import { transitionActions } from "@praxis/shared";

const shell = pageShell.wide;
const COLUMNS = ["AVAILABLE", "IN_USE", "MAINTENANCE", "OUT_OF_SERVICE"];
const COL_LABEL: Record<string, string> = {
  AVAILABLE: "Available",
  IN_USE: "In use",
  MAINTENANCE: "Maintenance",
  OUT_OF_SERVICE: "Out of service",
};
const COL_TONE: Record<string, Tone> = {
  AVAILABLE: "ok",
  IN_USE: "blue",
  MAINTENANCE: "warn",
  OUT_OF_SERVICE: "bad",
};

type Usr = { user_id: string; full_name?: string };

function CheckoutModal({
  item,
  users,
  onClose,
  onSaved,
}: {
  item: api.Equipment;
  users: Usr[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [user, setUser] = React.useState("");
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
        user || undefined,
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
      title="Check out"
      description={`Assign ${item.label} to an operator.`}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label="Operator">
          <Select value={user} onChange={(e) => setUser(e.target.value)}>
            <option value="">—</option>
            {users.map((u) => (
              <option key={u.user_id} value={u.user_id}>
                {u.full_name || u.user_id.slice(0, 8)}
              </option>
            ))}
          </Select>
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
          <Button type="submit" loading={busy}>
            Check out
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function NewEquipmentForm({
  locations,
  onClose,
  onSaved,
}: {
  locations: api.WarehouseLocation[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = React.useState({ label: "", location_id: "" });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createEquipment({
        label: f.label,
        location_id: f.location_id || undefined,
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
      title="New Equipment"
      description="Register handling equipment."
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Label")} required>
          <Input
            value={f.label}
            onChange={(e) => setF((s) => ({ ...s, label: e.target.value }))}
            placeholder="Forklift 3T"
          />
        </Field>
        <Field label={tr("Location")}>
          <Select
            value={f.location_id}
            onChange={(e) =>
              setF((s) => ({ ...s, location_id: e.target.value }))
            }
          >
            <option value="">—</option>
            {locations.map((l) => (
              <option key={l.location_id} value={l.location_id}>
                {api.locationLabel(l)}
              </option>
            ))}
          </Select>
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
          <Button type="submit" loading={busy} disabled={!f.label || busy}>
            Add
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
  const { sort, ...order } = useListOrder("/equipment", "name", {
    also: [{ by: "name", label: tr("Name"), as: "name" }],
  });
  const equipment = useList<api.Equipment>("/equipment?limit=200", { sort });
  const locs = useResource(() => api.listLocations(), []);
  // `?focus=<wms_equipment_id>` — a location 360's drill-in lands on that card:
  // scrolled into view (`[data-row-key]`) and ringed. The board has no detail
  // view to open; the card, with its actions, is the record.
  const { focusId } = useFocusRow(equipment.rows);
  const { rows: users } = useList<Usr>("/users?limit=200");
  const [checkout, setCheckout] = React.useState<api.Equipment | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);

  const userMap = React.useMemo(() => {
    const m: Record<string, string> = {};
    (users || []).forEach((u) => {
      m[u.user_id] = u.full_name || u.user_id.slice(0, 8);
    });
    return m;
  }, [users]);
  const slot = (e: api.Equipment) =>
    [e.zone, e.aisle, e.rack, e.bin].filter(Boolean).join(" · ");

  async function move(e: api.Equipment, status: string) {
    setBusy(e.wms_equipment_id);
    try {
      await api.setEquipmentStatus(e.wms_equipment_id, status);
      equipment.reload();
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusy(null);
    }
  }

  const byStatus = React.useMemo(() => {
    const m: Record<string, api.Equipment[]> = {};
    COLUMNS.forEach((c) => {
      m[c] = [];
    });
    (equipment.rows || []).forEach((e) => {
      (m[e.status] || (m[e.status] = [])).push(e);
    });
    return m;
  }, [equipment.rows]);

  function actions(e: api.Equipment) {
    const b = busy === e.wms_equipment_id;
    const byStatus: Record<string, Transition[]> = {
      AVAILABLE: [
        { to: "CHECKOUT", label: "Check out" },
        { to: "MAINTENANCE", label: "Maint.", variant: "outline" },
      ],
      IN_USE: [
        { to: "AVAILABLE", label: "Return", loading: b },
        { to: "MAINTENANCE", label: "Maint.", variant: "outline" },
      ],
      MAINTENANCE: [
        { to: "AVAILABLE", label: "Available", loading: b },
        { to: "OUT_OF_SERVICE", label: "Retire", variant: "outline" },
      ],
    };
    const items = byStatus[e.status] || [
      { to: "AVAILABLE", label: "Restore", variant: "outline", loading: b },
    ];
    return (
      <TransitionButtons
        // "Check out" is a move to IN_USE with a name attached.
        items={items.filter((it) => mayMove(it.to === "CHECKOUT" ? "IN_USE" : it.to))}
        onTransition={(to) =>
          to === "CHECKOUT" ? setCheckout(e) : move(e, to)
        }
        className="justify-start"
      />
    );
  }

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Warehouse" to="/wms" />}
        title={menuName("Equipment")}
        description="Handling equipment allocation — check out, return, maintain."
        action={
          can("create") && <Button onClick={() => setCreating(true)}>New equipment</Button>
        }
      />
      <HubTabs />
      {/*
        The loading branch used to be absent (found by the Phase 4 screen axe
        gate, F10). With `data` still null the board rendered four EMPTY columns,
        which does not read as "loading" — it reads as "this warehouse owns no
        equipment", which is a different and alarming statement to make to a
        warehouse manager.
      */}
      {equipment.error ? (
        <ErrorState message={equipment.error} />
      ) : equipment.loading ? (
        // One announced region for the whole board: the bare `Skeleton`
        // primitive carries no role of its own (only SkeletonTable and
        // PageSkeleton do), and twelve "Loading" announcements would be worse
        // than none.
        <div
          role="status"
          aria-label="Loading equipment"
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        >
          {COLUMNS.map((col) => (
            <div key={col} className="space-y-2">
              <Skeleton className="h-5 w-28" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ))}
        </div>
      ) : (
        <>
          {(equipment.rows?.length ?? 0) > 1 && <SortControl order={order} className="mb-3 justify-end" />}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {COLUMNS.map((col) => (
              <div key={col}>
                <div className="mb-2 flex items-center justify-between px-1">
                  <Pill tone={COL_TONE[col]}>{COL_LABEL[col]}</Pill>
                  <span className="micro">{byStatus[col]?.length || 0}</span>
                </div>
                <div className="space-y-2 rounded-lg border bg-muted/30 p-2 min-h-24">
                  {equipment.loading ? (
                    <div className="px-2 py-3 micro">{tr("Loading…")}</div>
                  ) : (
                    (byStatus[col] || []).map((e) => (
                      <div
                        key={e.wms_equipment_id}
                        data-row-key={e.wms_equipment_id}
                        className={cn(
                          "rounded-md border bg-card p-3",
                          focusId === e.wms_equipment_id &&
                            "ring-2 ring-ring ring-offset-1 ring-offset-background",
                        )}
                      >
                        <div className="text-sm font-medium text-foreground">
                          {e.label}
                        </div>
                        <div className="mt-0.5 micro">
                          {e.status === "IN_USE" && e.assigned_to
                            ? userMap[e.assigned_to] || "assigned"
                            : slot(e) || "—"}
                        </div>
                        <UpdatedOn at={e.changed_at} className="mt-0.5" />
                        <div className="mt-2 flex flex-wrap gap-1">
                          {actions(e)}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {checkout && (
        <CheckoutModal
          item={checkout}
          users={users || []}
          onClose={() => setCheckout(null)}
          onSaved={equipment.reload}
        />
      )}
      {creating && (
        <NewEquipmentForm
          locations={locs.data || []}
          onClose={() => setCreating(false)}
          onSaved={equipment.reload}
        />
      )}
    </section>
  );
}

export default EquipmentPage;

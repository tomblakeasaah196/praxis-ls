/**
 * Renumber client codes already given (launch review, NUM-02, 22/12/2026).
 *
 * The reader sees the whole list first, old code beside new, in the order the
 * clients were created; nothing changes until the button at the foot is
 * pressed. A client whose code is printed on an issued costing keeps it, and
 * the list says which costing. What is applied is what was read: the server
 * refuses a list that changed in between, and the new one is shown.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { ApiError, tenant } from "@/lib/api-client";
import { dateDmy } from "@/lib/format";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { RecordCard, ResponsiveList } from "@/components/ui/responsive-list";
import type { NumberingRead } from "./numbering";

export type RenumberRow = {
  client_id: string;
  name: string;
  created_at: string;
  from: string | null;
  to: string | null;
  kept: { reason: "PRINTED" | "NO_COMPANY"; on?: string | null } | null;
};

export type RenumberPlan = {
  module_key: string;
  plan: string;
  rows: RenumberRow[];
  changes: number;
  kept: number;
};

/** Why a client keeps its code, or null when it changes or already reads this way. */
function keptReason(r: RenumberRow): string | null {
  if (!r.kept) return null;
  if (r.kept.reason === "NO_COMPANY") return tr("Belongs to no company");
  return r.kept.on ? tv("Printed on costing {{number}}", { number: r.kept.on }) : tr("Printed on an issued costing");
}

function NewCode({ row }: { row: RenumberRow }) {
  const kept = keptReason(row);
  if (kept) {
    return (
      <span className="text-muted-foreground">
        {tr("Keeps its code")} · {kept}
      </span>
    );
  }
  if (row.from === row.to) return <span className="text-muted-foreground">{tr("No change")}</span>;
  return <span className="font-mono font-medium">{row.to}</span>;
}

export function RenumberDialog({
  path,
  unsaved,
  onClose,
  onDone,
}: {
  /** /numbering-schemes/:moduleKey */
  path: string;
  /** The scheme on screen is not the saved one, which is what the codes follow. */
  unsaved: boolean;
  onClose: () => void;
  onDone: (read: NumberingRead & { renumbered: number }) => void;
}) {
  const [list, setList] = React.useState<RenumberPlan | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    setError(null);
    try {
      setList(await tenant<RenumberPlan>(`${path}/renumber`));
    } catch (e) {
      setError(errMsg(e));
    }
  }, [path]);

  React.useEffect(() => {
    if (!unsaved) void load();
  }, [load, unsaved]);

  async function renumber() {
    if (!list) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      onDone(await tenant<NumberingRead & { renumbered: number }>(`${path}/renumber`, { method: "POST", body: { plan: list.plan } }));
    } catch (e) {
      if (e instanceof ApiError && e.code === "RENUMBER_CHANGED") {
        setNotice(tr("Clients or the numbering changed while you were reading. This is the new list: read it, then renumber."));
        await load();
      } else setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const canRenumber = !unsaved && !!list && list.changes > 0;

  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      title={tr("Renumber Client Codes")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {canRenumber ? tr("Keep As Is") : tr("Close")}
          </Button>
          {canRenumber && (
            <Button onClick={renumber} loading={busy}>
              {list.changes === 1 ? tr("Renumber 1 Client") : tv("Renumber {{count}} Clients", { count: list.changes })}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {unsaved && (
          <Callout tone="warn">{tr("Save the scheme first: past codes follow the saved one.")}</Callout>
        )}
        {notice && <Callout tone="warn">{notice}</Callout>}
        {error && (
          <ErrorState
            message={error}
            action={
              <Button size="sm" variant="outline" onClick={() => void load()}>
                {tr("Try Again")}
              </Button>
            }
          />
        )}
        {!unsaved && !list && !error && <LoadingRow />}
        {!unsaved && list && (
          <>
            <p>
              {list.changes === 0
                ? tr("Every client code already reads this way.")
                : tr("Codes follow the order in which clients were created. The old code still finds the client in search, and each change is written to the audit log.")}
              {list.kept > 0 && (
                <>
                  {" "}
                  {list.kept === 1
                    ? tr("1 client keeps its code.")
                    : tv("{{count}} clients keep their code.", { count: list.kept })}
                </>
              )}
            </p>
            {list.rows.length > 0 && (
              <ResponsiveList
                items={list.rows}
                renderItem={(r) => (
                  <RecordCard
                    title={r.name}
                    meta={[
                      [tr("Created"), dateDmy(r.created_at)],
                      [tr("Old Code"), r.from ?? ""],
                      [tr("New Code"), <NewCode key="to" row={r} />],
                    ]}
                  />
                )}
              >
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full">
                    <thead className="bg-muted/50">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">{tr("Client")}</th>
                        <th className="px-3 py-2 text-left font-medium">{tr("Created")}</th>
                        <th className="px-3 py-2 text-left font-medium">{tr("Old Code")}</th>
                        <th className="px-3 py-2 text-left font-medium">{tr("New Code")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.rows.map((r) => (
                        <tr key={r.client_id} className="border-t">
                          <td className="px-3 py-2">{r.name}</td>
                          <td className="num whitespace-nowrap px-3 py-2">{dateDmy(r.created_at)}</td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono">{r.from}</td>
                          <td className="px-3 py-2">
                            <NewCode row={r} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </ResponsiveList>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

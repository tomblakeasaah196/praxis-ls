/**
 * My Workspace › Tasks › the settings button (LED-09, owner decisions of
 * 23/12/2026): whose name the tasks Praxis gives out by itself carry.
 *
 * Every task somebody gives arrives in Smart Comms from the person who gave it.
 * One Praxis gives out has nobody behind it, so it comes from the head of the
 * company: whoever holds the CEO role, both when there are two. A company with
 * nobody in that role, or that wants another name on it, chooses here.
 *
 * Shown to a person who may APPROVE in My Workspace (MOD-00A `approve`, the
 * grant `PUT /workspace/task-settings` takes). The window refuses what the API
 * refuses: the shared `workspaceTask.settings` shape.
 */
import * as React from "react";
import { workspaceTask } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import type { TaskSender } from "../api";
import { useSaveTaskSettings, useTaskSettings } from "../hooks";
import { AssigneePicker } from "../assignee-picker";
import { assigneeLabel } from "../assignees";

const namesOf = (people: TaskSender[]) => people.map((p) => p.name || tr("Unnamed user")).join(", ");

export function TaskSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const q = useTaskSettings(open);
  const save = useSaveTaskSettings();
  const [senders, setSenders] = React.useState<TaskSender[]>([]);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open || !q.data) return;
    setSenders(q.data.senders);
    setError(null);
  }, [open, q.data]);

  const chosen = React.useMemo(() => new Set(senders.map((s) => s.user_id)), [senders]);
  const parsed = workspaceTask.settings.safeParse({ senders: senders.map((s) => s.user_id) });
  const full = senders.length >= workspaceTask.SENDERS_MAX;
  const gone = senders.filter((s) => !s.active);
  const standard = q.data?.default_senders ?? [];

  async function submit() {
    if (!parsed.success) return;
    setError(null);
    try {
      await save.mutateAsync(parsed.data);
      toast.success(tr("Task settings saved"));
      onClose();
    } catch (e) {
      setError(errMsg(e));
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tr("Task Settings")}
      description={tr("Whose name your team sees on a task the app gives out by itself.")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void submit()} loading={save.isPending} disabled={!q.data || !parsed.success}>
            {tr("Save")}
          </Button>
        </>
      }
    >
      {q.error ? (
        <ErrorState message={errMsg(q.error)} />
      ) : !q.data ? (
        <LoadingRow label={tr("Loading…")} />
      ) : (
        <div className="space-y-3">
          <AssigneePicker
            id="task-settings-sender"
            label={tr("Automatic Tasks Come From")}
            about={tv("Up to {{n}} people. The task arrives as a direct message from each of them.", {
              n: workspaceTask.SENDERS_MAX,
            })}
            placeholder={full ? tr("Remove somebody to choose another person") : tr("Search staff…")}
            disabled={full}
            exclude={chosen}
            onPick={(a) => setSenders((prev) => [...prev, { user_id: a.user_id, name: assigneeLabel(a), active: true }])}
          />
          {senders.length > 0 && (
            <ul className="space-y-1.5" aria-label={tr("Automatic Tasks Come From")}>
              {senders.map((s) => (
                <li key={s.user_id} className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-sm">
                  <span className="min-w-0 truncate">{s.name || tr("Unnamed user")}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={tv("Remove {{name}}", { name: s.name || tr("Unnamed user") })}
                    onClick={() => setSenders((prev) => prev.filter((p) => p.user_id !== s.user_id))}
                  >
                    {tr("Remove")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {senders.length === 0 &&
            (standard.length > 0 ? (
              <p className="text-sm text-muted-foreground">
                {tv("Nobody chosen: they come from {{names}}.", { names: namesOf(standard) })}
              </p>
            ) : (
              <Callout tone="warn">
                {tr("Nobody here has the CEO role, so these tasks arrive with no message. Choose who they come from.")}
              </Callout>
            ))}
          {gone.length > 0 && (
            <Callout tone="warn">
              {tv("{{names}} can no longer sign in, so nothing is sent in that name. Remove it to save.", { names: namesOf(gone) })}
            </Callout>
          )}
          {error ? <ErrorState message={error} /> : null}
        </div>
      )}
    </Dialog>
  );
}

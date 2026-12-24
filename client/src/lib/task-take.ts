/**
 * Take It (LED-09): a task Praxis asked of a team belongs to the first person
 * who takes it, from the card in Smart Comms, from the task, or from the lead it
 * is about. One request and one way to say a colleague was faster, wherever the
 * button is.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, tenant } from "@/lib/api-client";
import { TENANT_KEY } from "@/lib/query-client";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";

/** Who has the task now. */
export type Taker = { assigned_to: string | null; assigned_to_name: string | null };

export const useTakeTask = () => {
  const qc = useQueryClient();
  return useMutation<Taker, Error, { id: string; audience?: string }>({
    mutationFn: ({ id, audience }) =>
      tenant<Taker>(`/workspace/tasks/${id}/take${audience ? `?audience=${audience}` : ""}`, { method: "POST" }),
    // Refused because somebody was faster, the task on screen is as out of date as after a yes.
    onSettled: () => qc.invalidateQueries({ queryKey: [TENANT_KEY, "workspace"] }),
  });
};

/** The colleague who already has it, when that is why Take It was refused. */
export function takenBy(err: unknown): Taker | null {
  if (!(err instanceof ApiError) || err.code !== "TASK_TAKEN") return null;
  const who = (err.details || {}) as Partial<Taker>;
  return { assigned_to: who.assigned_to ?? null, assigned_to_name: who.assigned_to_name ?? null };
}

/** What to tell somebody whose Take It was refused. */
export function takeRefused(err: unknown): string {
  const taker = takenBy(err);
  if (!taker) return errMsg(err);
  return taker.assigned_to_name
    ? tv("{{name}} already took this task.", { name: taker.assigned_to_name })
    : tr("Somebody already took this task.");
}

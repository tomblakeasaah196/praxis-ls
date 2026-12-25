/**
 * A task inside a bubble (LED-09): the live card under "please take care of
 * this task".
 *
 * Read from the server on every thread read, for the person reading. A message
 * from last week shows what the task says today: its title, who has it, whether
 * it is done. Somebody it was taken from keeps the title they were told and
 * sees nothing else.
 *
 * A task Praxis asked of a whole team carries Take It, and the two things worth
 * knowing before calling somebody back: what they want, and who they are. The
 * first to press has it; everyone's card then says who.
 *
 * Its own words come from the workspace labels, so a status reads the same here
 * as on the board, in the same colour.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { cn } from "@/lib/cn";
import { screenLang, tr, trc, tv } from "@/lib/i18n";
import { dateDmy, isoDayIn, timeFmt } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { ClipboardIcon } from "@/components/ui/icons";
import { Pill } from "@/components/ui/pill";
import { useToast } from "@/components/ui/toast";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { takeRefused, takenBy, useTakeTask, type Taker } from "@/lib/task-take";
import { PRIORITY_LABEL, PRIORITY_TONE, STATUS_LABEL, STATUS_TONE } from "@/lib/task-words";
import type { TaskCard } from "@/lib/smartcomm-api";

/** "Due 24/12/2026 at 18:00", on the company's clock, as the message above it says it. */
function dueLine(card: TaskCard): string | null {
  if (!card.due_at) return null;
  const at = new Date(card.due_at);
  if (Number.isNaN(at.getTime())) return null;
  return tv("Due {{day}} at {{time}}", {
    day: dateDmy(isoDayIn(at, card.time_zone)),
    time: timeFmt(at, card.time_zone),
  });
}

export function TaskCardView({
  card,
  label,
  className,
}: {
  card: TaskCard | null;
  /** The title as it was sent, for a card that could not be read. */
  label?: string | null;
  className?: string;
}) {
  const navigate = useNavigate();
  const canOpen = useCanOpenRoute();
  const can = useCan("MOD-00A");
  const toast = useToast();
  const take = useTakeTask();
  // Who has it since the button was pressed, until the conversation is read again.
  const [taker, setTaker] = React.useState<Taker | null>(null);
  const read = card && !card.redacted ? card : null;
  const live = read && read.can_take && taker
    ? { ...read, can_take: false, assignee_id: taker.assigned_to, assignee_name: taker.assigned_to_name }
    : read;
  const due = live ? dueLine(live) : null;
  const about = live ? [live.file, live.client].filter(Boolean).join(" · ") : "";
  const wanted = live?.facts ? [live.facts.service?.[screenLang()], live.facts.route].filter(Boolean).join(" · ") : "";
  const reach = live?.facts ? [live.facts.contact, live.facts.phone].filter(Boolean).join(" · ") : "";
  const url = live?.url && canOpen(live.url) ? live.url : null;
  // On this screen's clock: a conversation left open says so the next time it is drawn.
  const overdue = Boolean(live?.due_at && live.status !== "DONE" && live.status !== "CANCELLED" && Date.parse(live.due_at) < Date.now());

  async function takeIt(id: string) {
    try {
      setTaker(await take.mutateAsync({ id }));
      toast.success(tr("This task is yours"));
    } catch (err) {
      setTaker(takenBy(err));
      toast.error(takeRefused(err));
    }
  }

  return (
    <div className={cn("chat-linkcard block max-w-[320px] px-3.5 py-3", !live && "opacity-80", className)}>
      <div className="flex items-center gap-2">
        <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary-ink">
          <ClipboardIcon width={16} height={16} />
        </span>
        <span className="micro font-semibold text-muted-foreground">{tr("Task")}</span>
        {live?.status && (
          <span className="ml-auto">
            <Pill tone={STATUS_TONE[live.status]}>{tr(STATUS_LABEL[live.status])}</Pill>
          </span>
        )}
      </div>

      <div className="mt-2 break-words text-sm font-semibold text-foreground">
        {card?.title || label || tr("Task")}
      </div>

      {!live ? (
        <div className="mt-0.5 text-micro text-muted-foreground">
          {card?.gone ? tr("This task was deleted.") : tr("You can no longer open this task.")}
        </div>
      ) : (
        <>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-micro text-muted-foreground">
            {live.priority && <Pill tone={PRIORITY_TONE[live.priority]}>{tr(PRIORITY_LABEL[live.priority])}</Pill>}
            {due && (
              <span className={cn("num", overdue && "font-medium text-destructive")}>
                {overdue ? tv("{{due}}, overdue", { due }) : due}
              </span>
            )}
          </div>
          {[wanted, reach, about].filter(Boolean).map((line) => (
            <div key={line} className="mt-1 break-words text-micro text-muted-foreground">{line}</div>
          ))}
          <div className="mt-0.5 text-micro text-muted-foreground">
            {live.assignee_name
              ? tv("With {{name}}", { name: live.assignee_name })
              : (live.asked ?? 0) > 1
                ? tv("Sent to {{n}} people, nobody has it yet", { n: live.asked ?? 0 })
                : trc("Nobody yet", "task")}
          </div>
          {(url || live.can_take) && (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {live.can_take && live.task_id && can("edit") && (
                <Button size="sm" loading={take.isPending} onClick={() => void takeIt(live.task_id as string)}>
                  {tr("Take It")}
                </Button>
              )}
              {url && (
                <Button size="sm" variant="outline" onClick={() => navigate(url)}>
                  {tr("Open Task")}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

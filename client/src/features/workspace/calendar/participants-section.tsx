/**
 * The guest list, inside the event dialog (PR 3).
 *
 * ── WHY THIS LIVES IN THE DIALOG AND NOT ON A DETAIL PAGE ──────────────────
 *
 * There is no event detail page today — the dialog IS the surface that opens
 * an event, and a guest list on a second screen is a round trip for the one
 * thing the organiser actually does ("add Amara and the driver"). The row
 * list and the add controls ride the same react-query cache the rest of the
 * workspace invalidates, so an answer shows up where it was made.
 *
 * ── AUTHORISATION IS SERVER-SIDE ───────────────────────────────────────────
 *
 * The server decides who may add or remove a guest (`canManageEvent`) and who
 * may answer (`respondParticipant`: the invitee, themselves, never the
 * organiser on their behalf). The detail read carries its answer for this
 * reader as `can_manage`, and the dialog passes it in as `canManage`, so an
 * all-scope manager gets the controls and an invitee does not. Nobody is
 * ever rendered someone else's answer button.
 *
 * ── EXTERNAL ATTENDEES ARE A NAME ──────────────────────────────────────────
 *
 * PR 3's recorded scope decision: a guest with no login is a name on the
 * list. There is no email capture, no public-response link — that shape is
 * deferred to a later PR, so the row renders as "Mme Biya (outside the
 * company)" and nothing more. The organiser adds them by name, and removes
 * them when plans change; nobody asks them to RSVP through a link that does
 * not exist yet.
 */
import * as React from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/app/auth/auth-context";
import { errMsg } from "@/lib/use-resource";
import { tr, trc, tv } from "@/lib/i18n";
import type { CalendarEvent, ParticipantResponse } from "../api";
import { AssigneePicker } from "../assignee-picker";
import { assigneeLabel } from "../assignees";
import { RESPONSE_LABEL } from "../labels";
import {
  useAddParticipant,
  useRemoveParticipant,
  useRespondParticipant,
} from "../hooks";

const EXTERNAL_NAME_MAX = 160;

/** Who is on the list, what they answered, and the controls each reader gets. */
export function ParticipantsSection({
  event,
  canManage,
}: {
  event: CalendarEvent;
  /** May this reader invite and remove guests? The server's answer
   *  (`can_manage` on the detail read); when absent, the organiser rule. */
  canManage?: boolean;
}) {
  const toast = useToast();
  const { user } = useAuth();
  const me = user?.user_id ?? null;
  const addP = useAddParticipant();
  const removeP = useRemoveParticipant();
  const respondP = useRespondParticipant();
  const [externalName, setExternalName] = React.useState("");

  const eventId = event.calendar_event_id;
  const participants = event.participants ?? [];
  const myRow = participants.find((p) => p.user_id === me) ?? null;
  const iAmOrganiser =
    canManage ?? (myRow?.is_organiser === true || event.created_by === me);
  const labelId = React.useId();
  // Internal ids already on the list, so the picker does not offer a person
  // the form is just about to refuse as a duplicate.
  const chosen = new Set(participants.filter((p) => p.user_id).map((p) => p.user_id as string));
  const busy = addP.isPending || removeP.isPending || respondP.isPending;

  async function addInternal(userId: string, name: string | null) {
    try {
      await addP.mutateAsync({ eventId, input: { user_id: userId } });
      toast.success(name ? tv("{{name}} invited", { name }) : tr("Guest invited"));
    } catch (err) {
      toast.error(errMsg(err));
    }
  }

  async function addExternal() {
    const name = externalName.trim();
    if (!name) return;
    try {
      await addP.mutateAsync({ eventId, input: { external_name: name } });
      setExternalName("");
      toast.success(trc("{{name}} added", "guest", { name }));
    } catch (err) {
      toast.error(errMsg(err));
    }
  }

  async function remove(participantId: string) {
    try {
      await removeP.mutateAsync({ eventId, participantId });
      toast.success(trc("Removed from the list", "guest"));
    } catch (err) {
      toast.error(errMsg(err));
    }
  }

  async function respond(participantId: string, status: ParticipantResponse) {
    try {
      await respondP.mutateAsync({ eventId, participantId, status });
      toast.success(status === "ACCEPTED" ? tr("You're in") : status === "DECLINED" ? tr("Marked declined") : tr("Marked maybe"));
    } catch (err) {
      toast.error(errMsg(err));
    }
  }

  // A reader who cannot invite has nothing to do with an empty list.
  if (!iAmOrganiser && participants.length === 0) return null;

  // A group with a visible name rather than a <Field>: the section holds a
  // list and several controls, and a <label> can name only one of them.
  return (
    <div role="group" aria-labelledby={labelId} className="space-y-1.5">
      <p id={labelId} className="text-sm font-medium text-foreground">
        {tr("Who's Coming")}
      </p>
      <div className="space-y-2">
        {participants.length > 0 && (
          <ul className="divide-y divide-border/60 rounded-md border border-border/60">
            {participants.map((p) => {
              const name = p.user_name ?? p.external_name ?? tr("Guest");
              const isMe = p.user_id === me && !p.is_organiser;
              return (
                <li
                  key={p.calendar_participant_id}
                  className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-sm"
                >
                  <span className="min-w-[9rem] flex-1 break-words">
                    {name}
                    {p.external_name && (
                      <span className="text-muted-foreground"> {tr("(outside the company)")}</span>
                    )}
                  </span>
                  {p.is_organiser && <Pill tone="mute">{tr("Organiser")}</Pill>}
                  <span className="micro">{tr(RESPONSE_LABEL[p.response_status])}</span>
                  {isMe && (
                    <span className="flex flex-wrap gap-1">
                      {(["ACCEPTED", "DECLINED", "TENTATIVE"] as const).map((s) =>
                        p.response_status === s ? null : (
                          <Button
                            key={s}
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            onClick={() => void respond(p.calendar_participant_id, s)}
                          >
                            {s === "ACCEPTED" ? tr("Accept") : s === "DECLINED" ? tr("Decline") : tr("Maybe")}
                          </Button>
                        ),
                      )}
                    </span>
                  )}
                  {iAmOrganiser && !p.is_organiser && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground"
                      disabled={busy}
                      aria-label={tv("Remove {{name}}", { name })}
                      onClick={() => void remove(p.calendar_participant_id)}
                    >
                      {trc("Remove", "list")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {iAmOrganiser && (
          <>
            {/* The workspace's own people lookup (active logins), not
                `/employees`: the employee master needs HR's grant (MOD-02),
                so for Operations Invite answered 403 and offered nobody. A
                guest is a login, which is what this lookup returns. */}
            <AssigneePicker
              id="event-invitee"
              label={tr("Invite")}
              placeholder={tr("Search by name…")}
              exclude={chosen}
              onPick={(a) => void addInternal(a.user_id, assigneeLabel(a))}
            />
            <div className="flex gap-2">
              <Input
                id="event-external-name"
                aria-label={tr("Guest from outside the company")}
                value={externalName}
                maxLength={EXTERNAL_NAME_MAX}
                placeholder={tr("Someone outside the company: a name is enough")}
                onChange={(e) => setExternalName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void addExternal();
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || !externalName.trim()}
                onClick={() => void addExternal()}
              >
                {tr("Add")}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

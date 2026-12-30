/**
 * One person on the Organisation chart: an avatar that names itself on hover and
 * opens a small card on click (owner's decision, 5 Dec 2026).
 *
 * WHY AN AVATAR AND NOT A NAME. A department box that listed every person by
 * name overflowed its own border ("TCHEUGOUE NANA LUC MARCEL" ran into the next
 * box) and repeated the head three times. A round avatar is the same size
 * whatever the name, so a box is as wide as its people and no wider.
 *
 * HOVER IS NOT ENOUGH. The name shows on hover and on keyboard focus (Tooltip),
 * but a phone has neither, so the avatar is also a button: tapping it opens the
 * card, which says everything the tooltip does and more. The button's own
 * accessible name is the person and their post, so a screen reader reads a row of
 * avatars as a list of people, not "button, button, button".
 *
 * THE RING. Every avatar wears one, so a box reads as a row of people at a
 * glance: the head's is the house colour (`ring-primary`, the tenant's own, so it
 * follows the white label) and everyone else's is blue (`ring-brand-blue`, a
 * fixed token the loader never retints). The head is also a size larger, so the
 * distinction is not carried by colour alone, and the tooltip and the card both
 * say "Head".
 *
 * THE MARK (PEO-25). Somebody suspended, or whose first day is still to come,
 * is drawn faded with a small "!" on the avatar, and the
 * tooltip, the card and the button's own name say which of the two it is.
 *
 * THE CARD. Since 10 Dec 2026 it is the person card every screen opens
 * (features/comms/person-card.tsx): the photo large, the post, presence, the
 * department and manager, the WORK email and phones, local time, start date,
 * leave, and what the reader shares with them in chat. The chart adds what only
 * it knows: direct reports, matricule and whether they have a login. "Message"
 * is the card's own (offered only to a role that can open Smart Comms, and only
 * for someone with a login). "Manage" opens the existing sheet, where Change
 * Manager and Change Department live, because the card is for looking and the
 * sheet is for changing.
 *
 * ONE SURFACE AT A TIME. The tooltip and the card hang off the same button, and
 * on a phone they used to open together: a tap opens the card, focus moves, and
 * the tooltip's focus handler opens the name on top of it (5 Dec 2026, "the
 * hover overlaps with the click"). So the tooltip is controlled here. It never
 * opens on a device with no hover (the card says everything it does), never
 * while the card is open, and not for a beat after the card closes, because
 * Radix hands focus back to the avatar then and that focus would reopen it.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { PersonCardDialog, type PersonTarget } from "@/features/comms/person-card";
import { cn } from "@/lib/cn";
import { useMediaQuery } from "@/lib/use-media-query";
import type { OrgPerson } from "@/lib/org-chart-api";
import { standing } from "./organisation-model";

/** How long after the card closes the tooltip stays shut (focus returns to the avatar). */
const TIP_QUIET_MS = 400;

export type OrgAvatarProps = {
  /** With a `company`, the other company's CEO: their card says no more than who they are. */
  person: OrgPerson & { company?: string | null };
  /** Live presence: true / false when known, undefined when it is not (no login,
   *  or the member hides it). Never guessed. */
  online?: boolean;
  /** Heads their department: a larger avatar with a ring. */
  isHead?: boolean;
  department?: string;
  manager?: string;
  directReports?: number;
  /** Search hit, drawn like the boxes' own highlight. */
  hit?: boolean;
  /** Offer Manage (the existing sheet). */
  onManage?: () => void;
  className?: string;
};

export function OrgAvatar({
  person,
  online,
  isHead = false,
  department,
  manager,
  directReports = 0,
  hit = false,
  onManage,
  className,
}: OrgAvatarProps) {
  const nextDoor = person.company !== undefined;
  const mark = standing(person) ? tr(standing(person)) : "";
  const label = [person.full_name, person.job_title, mark].filter(Boolean).join(", ");

  // No hover (a phone or tablet): the tooltip never opens, the card is the way in.
  const noHover = useMediaQuery("(hover: none)", false);
  const [card, setCard] = React.useState<PersonTarget | null>(null);
  const [tipOpen, setTipOpen] = React.useState(false);
  const tipQuietUntil = React.useRef(0);

  const openCard = () => {
    setTipOpen(false);
    setCard({
      employeeId: person.employee_id,
      // Everything the chart already holds, drawn at once; the read adds the rest.
      initial: {
        employee_id: person.employee_id,
        user_id: person.user_id ?? null,
        full_name: person.full_name,
        avatar_ref: person.avatar_ref ?? null,
        job_title: person.job_title,
        department: department || null,
        manager:
          manager && person.reports_to
            ? { employee_id: person.reports_to, user_id: null, full_name: manager }
            : null,
        email: person.email ?? null,
        phone_mobile: person.phone_mobile ?? null,
        phone_desk: person.phone_desk ?? null,
        has_account: person.has_account,
        presence_hidden: Boolean(person.presence_hidden),
        last_seen_at: person.last_seen_at ?? null,
      },
    });
  };
  const closeCard = () => {
    setCard(null);
    tipQuietUntil.current = Date.now() + TIP_QUIET_MS;
  };
  const onTipOpenChange = (next: boolean) => {
    if (next && (noHover || card || Date.now() < tipQuietUntil.current)) return;
    setTipOpen(next);
  };

  return (
    <>
      <Tooltip
        open={tipOpen && !card && !noHover}
        onOpenChange={onTipOpenChange}
        content={
          <span className="block text-left">
            <span className="block font-medium">{person.full_name}</span>
            {person.job_title && <span className="block text-muted-foreground">{person.job_title}</span>}
            {isHead && <span className="block text-primary-ink">{tr("Head")}</span>}
            {mark && <span className="block font-medium">{mark}</span>}
          </span>
        }
      >
        <span className={cn("inline-flex", className)}>
          <button
            type="button"
            aria-label={label}
            onClick={openCard}
            className={cn(
              "relative rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
              hit && "ring-2 ring-ring",
            )}
          >
            <Avatar
              name={person.full_name}
              src={person.avatar_ref}
              className={cn(
                "ring-2 ring-offset-2 ring-offset-card",
                isHead ? "h-10 w-10 ring-primary" : "h-9 w-9 ring-brand-blue",
                mark && "opacity-50 grayscale",
              )}
            />
            {mark && (
              <span
                aria-hidden
                className="absolute -right-1 -top-1 grid h-4 w-4 place-items-center rounded-full border border-card bg-[rgb(var(--warn-fill))] text-[10px] font-bold leading-none text-foreground"
              >
                !
              </span>
            )}
            {person.has_account && (
              <span
                aria-hidden
                className={cn(
                  "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-card",
                  online ? "bg-[rgb(var(--ok))]" : "bg-[rgb(var(--ink-3))]",
                )}
              />
            )}
          </button>
        </span>
      </Tooltip>
      <PersonCardDialog
        target={card}
        onClose={closeCard}
        // The chart polls presence for everyone on it; use that, not a socket
        // this screen may not hold.
        online={() => online}
        extraRows={nextDoor ? [] : [
          ...(mark ? [{ label: tr("Status"), value: mark }] : []),
          { label: tr("Direct Reports"), value: directReports },
          // No staff number yet: leave the row out rather than say so (owner, 17/12).
          ...(person.staff_no ? [{ label: tr("Matricule"), value: person.staff_no }] : []),
          { label: tr("Login"), value: person.has_account ? tr("Has a login") : tr("No login yet") },
        ]}
        actions={
          onManage && !nextDoor ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                closeCard();
                onManage();
              }}
            >
              {tr("Manage")}
            </Button>
          ) : undefined
        }
      />
    </>
  );
}

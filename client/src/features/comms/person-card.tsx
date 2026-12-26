/**
 * The person card: tap a colleague's avatar and a dialog opens with their photo
 * large, who they are and how to reach them (owner's decision, 10 Dec 2026:
 * "this helps know more about an employee").
 *
 * ONE CARD, EVERYWHERE A COLLEAGUE IS DRAWN. Smart Comms (the chat list, the
 * conversation header, a group's sender names and its member list) and the
 * Organisation chart open this same dialog. Smart Comms knows a person by their
 * login, the chart by their HR record, so the target is either, and the server
 * answers the same card through two doors (smartcomm.people.js), each gated by
 * the screen's own grant.
 *
 * WHAT IS ON IT, AND WHAT IS NOT. Work information only, the same for every
 * reader (owner, 10 Dec 2026): post, department, branch, manager, work email and
 * phones, where they work, their local time and hours, when they joined, whether
 * they are away and until when, and what the reader already shares with them in
 * chat. Never the leave TYPE: "sick leave" is personal, and a colleague needs to
 * know when to expect an answer, not why.
 *
 * THE MANAGER IS A DOOR. Their name opens their card in the same dialog, so
 * "who does this person report to, and who is that" is two taps. In Smart Comms
 * a manager with no login has no card to open there, so the name stays text.
 *
 * WHAT THE CALLER ALREADY KNOWS IS SHOWN AT ONCE. `initial` (the name and photo
 * off the row that was tapped) draws the top of the card while the rest loads,
 * so the dialog never opens on a spinner where a face should be.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { Dialog } from "@/components/ui/dialog";
import { Avatar } from "@/components/ui/avatar";
import { PhotoButton } from "@/components/ui/photo-button";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { ErrorState, Spinner } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/app/auth/auth-context";
import { useCanOpenRoute } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";
import { dateDmy, timeFmt, zoneCity } from "@/lib/format";
import { cn } from "@/lib/cn";
import * as api from "@/lib/smartcomm-api";
import { fetchOrgPersonCard } from "@/lib/org-chart-api";
import { lastSeenText, useOnline } from "./presence";
import { PhotoViewer, SharedMediaDialog, SharedThumb } from "./chat/shared-media";
import { sharedCountText } from "./chat/shared-count";
import { awayText, tenureText } from "./person-card-text";

export type PersonCard = api.PersonCard;

/** Whom to show: a login (Smart Comms) or an HR record (the Organisation chart). */
export type PersonTarget =
  | { userId: string; employeeId?: undefined; initial?: Partial<PersonCard> }
  | { employeeId: string; userId?: undefined; initial?: Partial<PersonCard> };

/** A row the caller adds to the Work section (the chart adds Direct Reports). */
export type PersonCardRow = { label: string; value: React.ReactNode };

const keyOf = (t: PersonTarget | null) => (t ? (t.userId ? `u:${t.userId}` : `e:${t.employeeId}`) : "");

/** The clock where they are, kept current while the card is open. */
function useClock(enabled: boolean) {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    if (!enabled) return undefined;
    setNow(new Date());
    const t = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(t);
  }, [enabled]);
  return now;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-xs font-semibold text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Rows({ rows }: { rows: PersonCardRow[] }) {
  if (!rows.length) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
      {rows.map((r) => (
        <React.Fragment key={r.label}>
          <dt className="text-muted-foreground">{r.label}</dt>
          <dd className="min-w-0 break-words">{r.value}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

export function PersonCardDialog({
  target,
  onClose,
  online: onlineOverride,
  extraRows,
  actions,
}: {
  /** Who to show; null keeps the dialog shut. */
  target: PersonTarget | null;
  onClose: () => void;
  /** Presence from the caller (the chart polls its own). Else the live socket. */
  online?: (card: Partial<PersonCard>) => boolean | undefined;
  /** More Work rows, for the person the caller opened (not for a manager walked to). */
  extraRows?: PersonCardRow[];
  /** More buttons beside Message, for the person the caller opened. */
  actions?: React.ReactNode;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const canOpen = useCanOpenRoute();
  const { user } = useAuth();
  const meId = (user as { user_id?: string } | null)?.user_id || "";

  // The dialog can walk to the manager's card; the caller's target resets it.
  const [current, setCurrent] = React.useState<PersonTarget | null>(target);
  const targetKey = keyOf(target);
  React.useEffect(() => setCurrent(target), [targetKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const atStart = keyOf(current) === targetKey;

  const [card, setCard] = React.useState<PersonCard | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const currentKey = keyOf(current);
  React.useEffect(() => {
    if (!current) return undefined;
    let alive = true;
    setCard(null);
    setError(null);
    const read = current.userId ? api.fetchPersonCard(current.userId) : fetchOrgPersonCard(current.employeeId as string);
    read.then(
      (c) => alive && setCard(c),
      (e) => alive && setError(errMsg(e)),
    );
    return () => {
      alive = false;
    };
  }, [currentKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown: Partial<PersonCard> = { ...(current?.initial || {}), ...(card || {}) };
  const socketOnline = useOnline(shown.presence_hidden ? null : shown.user_id);
  const override = onlineOverride ? onlineOverride(shown) : undefined;
  const online = override ?? socketOnline;
  const now = useClock(Boolean(current && shown.time_zone));

  const [messaging, setMessaging] = React.useState(false);
  /** The shared photo open full size, and the "see all" of photos and files. */
  const [viewing, setViewing] = React.useState<number | null>(null);
  const [seeAll, setSeeAll] = React.useState(false);
  const canChat = canOpen("/comms");
  const isMe = Boolean(shown.user_id && shown.user_id === meId);
  async function message() {
    if (!shown.user_id) return;
    setMessaging(true);
    try {
      const ch = await api.createChannel({ name: shown.full_name || "", kind: "DIRECT", member_ids: [shown.user_id] });
      onClose();
      navigate(`/comms?channel=${ch.group_id}`);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setMessaging(false);
    }
  }
  const openChannel = (groupId: string) => {
    onClose();
    navigate(`/comms?channel=${groupId}`);
  };

  /** The manager opens in place: by login in Smart Comms, by record on the chart. */
  const viaRecord = Boolean(current?.employeeId);
  const manager = shown.manager || null;
  const managerTarget: PersonTarget | null = manager
    ? viaRecord
      ? { employeeId: manager.employee_id, initial: { full_name: manager.full_name } }
      : manager.user_id
        ? { userId: manager.user_id, initial: { full_name: manager.full_name } }
        : null
    : null;

  const presence = shown.has_account === false
    ? ""
    : online
      ? tr("Online now")
      : shown.presence_hidden
        ? ""
        : lastSeenText(shown.last_seen_at);
  const away = awayText(shown.away || null);
  const tenure = tenureText(shown.hired_on);

  const work: PersonCardRow[] = [];
  if (shown.department) work.push({ label: tr("Department"), value: shown.department });
  if (shown.branch) work.push({ label: tr("Branch"), value: shown.branch });
  if (manager) {
    work.push({
      label: tr("Line Manager"),
      value: managerTarget ? (
        <button
          type="button"
          className="text-left text-primary-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setCurrent(managerTarget)}
        >
          {manager.full_name}
        </button>
      ) : (
        manager.full_name
      ),
    });
  }
  if (shown.place_of_work) work.push({ label: tr("Workplace"), value: shown.place_of_work });
  if (shown.time_zone) {
    work.push({
      label: tr("Local Time"),
      value: tv("{{time}} in {{city}}", { time: timeFmt(now, shown.time_zone), city: zoneCity(shown.time_zone) }),
    });
  }
  if (shown.working_hours) {
    work.push({
      label: tr("Working Hours"),
      value: tv("{{start}} to {{end}}", { start: shown.working_hours.start, end: shown.working_hours.end }),
    });
  }
  if (shown.hired_on) {
    work.push({ label: tr("Joined"), value: tenure ? `${dateDmy(shown.hired_on)} (${tenure})` : dateDmy(shown.hired_on) });
  }
  if (atStart && extraRows) work.push(...extraRows);

  const contact: PersonCardRow[] = [];
  if (shown.email) {
    contact.push({
      label: tr("Email"),
      value: (
        <a className="break-all text-primary-ink hover:underline" href={`mailto:${shown.email}`}>
          {shown.email}
        </a>
      ),
    });
  }
  for (const [label, phone] of [
    [tr("Mobile"), shown.phone_mobile],
    [tr("Desk Phone"), shown.phone_desk],
  ] as const) {
    if (!phone) continue;
    contact.push({
      label,
      value: (
        <a className="text-primary-ink hover:underline" href={`tel:${phone.replace(/\s+/g, "")}`}>
          {phone}
        </a>
      ),
    });
  }

  const shared = shown.shared || null;
  const sharedCounts = shared ? sharedCountText(shared.photo_count, shared.file_count) : "";
  const sharesAnything = Boolean(shared && (shared.groups.length || shared.photos.length || sharedCounts));

  const name = shown.full_name || tr("Colleague");

  return (
    <Dialog
      open={Boolean(current)}
      onClose={onClose}
      title={name}
      size="md"
      headerRight={
        !atStart ? (
          <Button variant="ghost" size="sm" icon={null} onClick={() => setCurrent(target)}>
            {tr("Back")}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-5" data-testid="person-card">
        <div className="flex flex-col items-center gap-2 text-center">
          <span className="relative">
            <PhotoButton name={name} src={shown.avatar_ref}>
              <Avatar
                name={name}
                src={shown.avatar_ref}
                className="h-32 w-32 bg-primary text-3xl text-primary-foreground ring-4 ring-card shadow-sm"
              />
            </PhotoButton>
            {presence && (
              <span
                aria-hidden
                className={cn(
                  "absolute bottom-2 right-2 h-4 w-4 rounded-full ring-4 ring-card",
                  online ? "bg-[rgb(var(--ok))]" : "bg-[rgb(var(--ink-3))]",
                )}
              />
            )}
          </span>
          {shown.job_title && <p className="text-sm font-medium">{shown.job_title}</p>}
          {presence && <p className="text-xs text-muted-foreground">{presence}</p>}
          {away && <Pill tone="warn">{away}</Pill>}
          {!isMe && canChat && shown.user_id && (
            <Button size="sm" loading={messaging} onClick={() => void message()} className="mt-2">
              {trc("Message", "write")}
            </Button>
          )}
          {atStart && actions}
        </div>

        {work.length > 0 && (
          <Section title={tr("Work")}>
            <Rows rows={work} />
          </Section>
        )}
        {contact.length > 0 && (
          <Section title={tr("Contact")}>
            <Rows rows={contact} />
          </Section>
        )}
        {sharesAnything && shared && (
          <Section title={tr("Shared With You")}>
            {shared.groups.length > 0 && (
              <ul className="flex flex-wrap gap-1.5">
                {shared.groups.map((g) => (
                  <li key={g.group_id}>
                    <button
                      type="button"
                      onClick={() => openChannel(g.group_id)}
                      className="rounded-full border border-border px-2.5 py-1 text-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {g.name}
                    </button>
                  </li>
                ))}
                {shared.group_count > shared.groups.length && (
                  <li className="px-1 py-1 text-xs text-muted-foreground">
                    {tn(shared.group_count - shared.groups.length, "+1 more", "+{{n}} more")}
                  </li>
                )}
              </ul>
            )}
            {/* A photo opens full size, with Show in Chat to its message, and the
                counts open every photo and file (owner, 16 Dec 2026). */}
            {shared.photos.length > 0 && shared.direct_group_id && (
              <div className="grid grid-cols-6 gap-1.5">
                {shared.photos.map((p, i) => (
                  <SharedThumb key={p.media_id} mediaId={p.media_id} onOpen={() => setViewing(i)} />
                ))}
              </div>
            )}
            {sharedCounts && (shared.direct_group_id ? (
              <button
                type="button"
                onClick={() => setSeeAll(true)}
                className="text-xs text-primary-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                data-shared-all
              >
                {sharedCounts}
              </button>
            ) : (
              <p className="text-xs text-muted-foreground">{sharedCounts}</p>
            ))}
          </Section>
        )}
        {shared?.direct_group_id && (
          <>
            <PhotoViewer
              groupId={shared.direct_group_id}
              photos={shared.photos}
              index={viewing}
              onIndex={setViewing}
              onClose={() => setViewing(null)}
              onShowInChat={onClose}
            />
            <SharedMediaDialog
              groupId={shared.direct_group_id}
              open={seeAll}
              onClose={() => setSeeAll(false)}
              onShowInChat={onClose}
              title={tv("Shared with {{name}}", { name })}
            />
          </>
        )}

        {/* What the caller knew is already drawn above; this is the rest. */}
        {error && !card ? (
          <ErrorState message={error} />
        ) : !card ? (
          <p role="status" className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
            <Spinner className="h-3.5 w-3.5" />
            {tr("Loading…")}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

/**
 * An avatar that opens the person card. For a place where the avatar stands on
 * its own (a conversation header); a row that is already a button draws its
 * avatar beside the row's button instead, since a button cannot hold a button.
 */
export function PersonAvatarButton({
  target,
  label,
  children,
  className,
}: {
  target: PersonTarget | null;
  /** The person's name, said by a screen reader. */
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = React.useState<PersonTarget | null>(null);
  if (!target) return <>{children}</>;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(target)}
        aria-label={tv("About {{name}}", { name: label })}
        className={cn(
          "shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
      >
        {children}
      </button>
      <PersonCardDialog target={open} onClose={() => setOpen(null)} />
    </>
  );
}

/**
 * Comms → Calls: the user's calls, newest first (calls audit A6, E14: there was
 * no call history anywhere, and a summary the nightly sweep drafted had no
 * screen that could open it).
 *
 * A row opens the call's record (call-record.tsx): its page on a desktop, a
 * sheet on a phone. A draft waiting for the caller carries a badge; that badge,
 * not a push, is how a draft made by the daily sweep is found (audit A4).
 */
import { AccessLink } from "@/components/ui/access-link";
import { tr, trc } from "@/lib/i18n";
import { dateTimeFmt } from "@/lib/format";
import { ListPage } from "@/components/list-page";
import type { Column } from "@/components/data-list";
import { Pill } from "@/components/ui/pill";
import { useList } from "@/lib/use-resource";
import { useRecordOpener } from "@/lib/record-360";
import type { GroupCallView } from "@/lib/group-call-api";
import { CALL_APP, type CallListRow } from "@/lib/smartcomm-api";
import { myUserId } from "./call-session";
import { callDuration, callOutcome, groupSummaryBadge, offersCallBack, peerOf, summaryBadge } from "./call-labels";
import { CallBackButton } from "./call-back-button";
import { useCallCapabilities } from "./call-capabilities";
import { CallStatePill } from "./call-state-pill";
import { CALLS_PATH, CallRecordModal } from "./call-record";
import { groupOutcome, groupTitle } from "./group-labels";

type Row = (CallListRow | GroupCallView) & Record<string, unknown>;
const isGroup = (r: Row): r is GroupCallView & Record<string, unknown> => r.kind === "GROUP";
/** Who it was with: the other person, or the conversation. */
const withWhom = (r: Row, me: string | null) => (isGroup(r) ? groupTitle(r, me) : peerOf(r, me));

export function CallsListPage() {
  const { rows, error, loading } = useList<Row>(`/smartcomm/calls?app=${CALL_APP}`);
  const groups = !!useCallCapabilities()?.group;
  const me = myUserId();
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(CALLS_PATH, rows, (r) => r.call_id);

  const columns: Column<Row>[] = [
    {
      key: "peer",
      label: trc("With", "call"),
      className: "font-medium",
      render: (r) => (isGroup(r) ? (
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 break-words">{groupTitle(r, me)}</span>
          {r.channel_name && <Pill tone="mute">{trc("Group", "call")}</Pill>}
        </span>
      ) : peerOf(r, me) || tr("Unknown")),
    },
    { key: "started_at", label: tr("When"), render: (r) => dateTimeFmt(r.started_at) },
    {
      key: "duration_seconds",
      label: tr("Duration"),
      className: "num",
      // A call nobody answered has no duration: the cell stays empty (no dash, rule six).
      render: (r) => callDuration(r.duration_seconds) || "",
    },
    { key: "status", label: tr("Outcome"), render: (r) => (isGroup(r) ? groupOutcome(r) : callOutcome(r, r.caller_id === me)) },
    {
      key: "summary",
      label: tr("Summary"),
      render: (r) => {
        const badge = isGroup(r) ? groupSummaryBadge(r, r.caller_id === me) : summaryBadge(r, r.caller_id === me);
        return (
          <span className="flex flex-wrap justify-end gap-1 sm:justify-start">
            {badge && (
              <Pill tone={badge.tone}>
                <span>{badge.label}</span>
              </Pill>
            )}
            <CallStatePill state={isGroup(r) && (!r.connected_at || r.may_read === false) ? null : r.transcription_state} partial={isGroup(r) && !!r.draft_status} />
          </span>
        );
      },
    },
    {
      key: "_a",
      label: "",
      render: (r) => !isGroup(r) && offersCallBack(r, r.caller_id === me)
        ? <span className="flex justify-end"><CallBackButton groupId={r.group_id} name={peerOf(r, me)} /></span>
        : null,
    },
  ];

  return (
    <ListPage
      title={tr("Calls")}
      description={tr("Your calls, newest first. Open one to review its summary and transcript.")}
      action={
        <AccessLink to="/settings/calls" className="text-sm text-primary-ink hover:underline">
          {tr("Call Settings")}
        </AccessLink>
      }
      columns={columns}
      rows={rows}
      error={error}
      loading={loading}
      rowKey={(r) => r.call_id}
      onRowClick={openRecord}
      empty={{
        title: tr("No calls yet"),
        hint: groups ? tr("Start a call from the phone icon at the top of a conversation.")
          : tr("Start a call from the phone icon on a direct conversation."),
      }}
    >
      {sheetId && (
        <CallRecordModal
          id={sheetId}
          title={sheetRecord ? withWhom(sheetRecord, me) : null}
          onClose={closeSheet}
        />
      )}
    </ListPage>
  );
}

/**
 * The toasts the live call layer raises (comms-live.tsx), kept pure so the
 * rules can be tested without mounting the shell.
 */
import { tr, tv } from "@/lib/i18n";

export type CallToast = { tone: "info" | "error"; text: string };

/** The honest end-of-call line, from this person's side. `lost`: the call's row
 *  says it took place and its connection went (call-labels `callWasLost`). */
export function endedToast(
  reason: string | null | undefined,
  iWasCaller: boolean,
  name: string,
  { lost = false }: { lost?: boolean } = {},
): CallToast {
  if (lost || reason === "disconnected") return { tone: "info", text: tr("Call ended: the connection was lost") };
  switch (reason) {
    case "answered_elsewhere": return { tone: "info", text: tr("Answered on another device") };
    case "no_answer":
      return iWasCaller
        ? { tone: "info", text: tr("No answer") }
        : { tone: "info", text: tv("Missed call: {{name}}", { name }) };
    case "cancelled": return { tone: "info", text: tr("Call cancelled") };
    case "declined": return { tone: "info", text: tr("Call declined") };
    // Busy is not a fault: the line was taken (audit C7).
    case "busy": return { tone: "info", text: tr("That person is on another call") };
    case "hold_timeout": return { tone: "info", text: tr("Call ended after 5 minutes on hold") };
    case "ice_failed": return { tone: "error", text: tr("Could not connect the call") };
    // This device could not come along (guide §3.7): a card offers the way in.
    case "became_group": return { tone: "info", text: tr("The call goes on as a group call") };
    default: return { tone: "info", text: tr("Call ended") };
  }
}

/** The end of one of my two calls: it says whose, because I am on the other. */
export function otherEndedToast(reason: string | null | undefined, name: string | null): CallToast {
  const who = name || tr("Someone");
  if (reason === "hold_timeout") {
    return { tone: "info", text: tv("Your call with {{name}} ended after 5 minutes on hold", { name: who }) };
  }
  if (reason === "disconnected") {
    return { tone: "info", text: tv("Your call with {{name}} lost its connection", { name: who }) };
  }
  return { tone: "info", text: tv("Your call with {{name}} has ended", { name: who }) };
}

/**
 * Whether a dial or answer failure is toasted. Each attempt is: the same
 * failure twice used to show once and then nothing, because the guard
 * remembered the TEXT for ever (audit C7). The memory is cleared as soon as a
 * new attempt starts (the phase leaves idle, or the error is cleared), so it
 * only stops a re-render from repeating the same attempt's toast.
 *
 * Returns what to remember and whether to show `lastError` now.
 */
export function dialErrorToast(
  shown: string | null,
  phase: string,
  lastError: string | null | undefined,
): { show: boolean; remember: string | null } {
  if (phase !== "idle" || !lastError) return { show: false, remember: null };
  if (shown === lastError) return { show: false, remember: shown };
  return { show: true, remember: lastError };
}

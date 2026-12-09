/** Severity words and tones for Compliance Flags, shared by the page and its cards. */
import type { Tone } from "@/components/ui/pill";

export const SEVERITY_LABEL: Record<string, string> = {
  HARD_BLOCK: "Hard Block",
  ESCALATED: "Escalated",
  RED: "Red",
  SOFT_BLOCK_RECOMMENDATION: "Soft Block",
  WARN: "Warning",
  INFO: "Info",
};

export const severityTone = (s: string): Tone =>
  s === "RED" || s === "HARD_BLOCK" || s === "ESCALATED"
    ? "bad"
    : s === "WARN" || s === "SOFT_BLOCK_RECOMMENDATION"
      ? "warn"
      : "mute";

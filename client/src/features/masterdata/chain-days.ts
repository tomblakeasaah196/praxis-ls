import { tv } from "@/lib/i18n";
import type { MilestoneStage, ServiceType } from "@/lib/operations-api";

type Service = Pick<ServiceType, "default_duration_days" | "duration_basis">;
type Stage = { weight?: string | number | null } & Pick<MilestoneStage, "chain_segment" | "default_offset_days">;

const partOf = (s: Stage) => s.chain_segment || "MAIN";

/**
 * What a stage's weight comes to, as the engine plans it (milestone.schedule): its
 * share of what its part of the chain usually takes, which is the service's own
 * duration. A service counted in months whose chain has several parts is an
 * agreement, and its months are how long it runs, so there a part takes the days
 * its stages were given: twenty to set a mandate up.
 *
 * Null when there is nothing honest to show: no duration to divide, or steady
 * work, which runs on a cadence. Approximate on purpose, and shown with ≈: the
 * real dates come off the working calendar and the least time each stage needs.
 */
export function stageShare(svc: Service, stages: Stage[], stage: Stage): string | null {
  if (partOf(stage) === "STEADY") return null;
  const part = stages.filter((s) => partOf(s) === partOf(stage));
  const agreement = svc.duration_basis === "MONTHS" && part.length < stages.length;
  const whole = agreement
    ? Math.max(0, ...part.map((s) => s.default_offset_days || 0))
    : Number(svc.default_duration_days || 0);
  const share = Math.round(((whole * (Number(stage.weight) || 0)) / 100) * 10) / 10;
  if (share <= 0) return null;
  // Beside "over 12 months", a bare 4 would read as four months.
  return agreement ? tv("{{n}} d", { n: share }) : String(share);
}

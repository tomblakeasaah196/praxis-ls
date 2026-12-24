/**
 * "Start the next one", in the window that completes a milestone: already ticked,
 * and naming the one it starts (owner, 23/12/2026). Between two milestones a file
 * showed nothing being worked on until somebody thought of pressing Start.
 */
import { Checkbox } from "@/components/ui/checkbox";
import { tv } from "@/lib/i18n";
import type { MilestoneInstance } from "@/lib/operations-api";
import { stageName } from "./milestone-words";

export function StartNext({
  next,
  checked,
  onChange,
}: {
  next: MilestoneInstance;
  checked: boolean;
  onChange: (start: boolean) => void;
}) {
  return (
    <Checkbox checked={checked} onCheckedChange={onChange} label={tv("Start the next one: {{stage}}", { stage: stageName(next) })} />
  );
}

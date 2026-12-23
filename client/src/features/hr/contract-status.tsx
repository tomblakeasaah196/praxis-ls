/** A contract's status as every list shows it: its step, or "Past Its End". */
import { tr } from "@/lib/i18n";
import type { Contract } from "@/lib/hr-api";
import { Pill } from "@/components/ui/pill";
import { enumLabel } from "@/lib/format";
import { isPastEnd } from "./contract-state";
import { STATUS_LABEL, STATUS_TONE } from "./contract-vocab";

export function ContractStatus({ contract }: { contract: Pick<Contract, "status" | "kind" | "end_on"> }) {
  if (isPastEnd(contract)) return <Pill tone="bad">{tr("Past Its End")}</Pill>;
  const label = STATUS_LABEL[contract.status];
  return <Pill tone={STATUS_TONE[contract.status] || "mute"}>{label ? tr(label) : enumLabel(contract.status)}</Pill>;
}

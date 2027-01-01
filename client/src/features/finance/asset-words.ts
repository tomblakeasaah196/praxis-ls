/** How an asset stands and how it wears out, on the register and its own page. */
import type { Tone } from "@/components/ui/pill";
import type * as fin from "@/lib/finance-api";
import { labelOf } from "@/lib/format";
import { trc } from "@/lib/i18n";

export const ASSETS_PATH = "/accounting/assets";

export const isActive = (a: Pick<fin.Asset, "status">) => String(a.status).toUpperCase() === "ACTIVE";
export const assetPill = (status: string): { tone: Tone; word: string } =>
  String(status).toUpperCase() === "DISPOSED" ? { tone: "mute", word: trc("Disposed", "asset") } : { tone: "ok", word: trc("In Use", "asset") };

const METHOD_NAME: Record<string, string> = { LINEAR: "Straight Line", DECLINING: "Declining Balance" };
export const depreciationMethod = (m?: string | null) => labelOf(METHOD_NAME, String(m || "LINEAR").toUpperCase());

/** The months not in the books yet, the earliest first. */
export const openMonths = (a: Pick<fin.AssetDetail, "schedule">) => (a.schedule ?? []).filter((m) => !m.posted);

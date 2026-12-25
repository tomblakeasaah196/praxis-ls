import type { Tone } from "@/components/ui/pill";
import type { PostingSuggestion } from "@/lib/masterdata-api";

/** How sure a suggested posting is. Shared by the suggestion panel and the posting review. */
export const CONFIDENCE: Record<PostingSuggestion["confidence"], { tone: Tone; label: string }> = {
  high: { tone: "ok", label: "High Confidence" },
  medium: { tone: "warn", label: "Medium Confidence" },
  low: { tone: "bad", label: "Low Confidence" },
};

/**
 * The AI that wrote something, by the name a person knows it.
 *
 * SOP documents and training minutes record `ai_model` as the vendor the
 * engine used ("anthropic", "gemini"): Claude first, Gemini as the fallback,
 * whichever is marked primary in the platform console. Printed raw, the
 * register read "AI · anthropic", which names a company, not the product.
 */
const NAMES: Record<string, string> = {
  anthropic: "Claude",
  claude: "Claude",
  gemini: "Gemini",
  openai: "OpenAI",
};

export function aiVendorLabel(v: string | null | undefined): string {
  const k = (v || "").trim().toLowerCase();
  return NAMES[k] || (v || "AI");
}

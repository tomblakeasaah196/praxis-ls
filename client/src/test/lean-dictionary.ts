/**
 * The dictionary as a reader downloads it: the build leaves out every English
 * line that only repeats its key (config/dictionary-size.ts). Code that looks an
 * English text up there works in every test and finds nothing in production, so
 * the tests of what the server says run on this one:
 *
 *   vi.mock("./i18n-dict", async (original) => (await import("@/test/lean-dictionary")).lean(await original()));
 */
type Dictionary = typeof import("@/lib/i18n-dict");

export function lean(full: Dictionary): Dictionary {
  const strings = Object.fromEntries(Object.entries(full.en.strings).filter(([key, english]) => key !== english));
  return { ...full, en: { ...full.en, strings } as Dictionary["en"] };
}

/**
 * The English half of the dictionary, without what it only repeats.
 *
 * `strings` is keyed by the English sentence itself, so nearly every entry of
 * the English half says `"Open": "Open"`. The source keeps them, because
 * TypeScript then refuses a key that one half has and the other lacks. A reader
 * downloads them for nothing: tr() already answers with the key when the
 * English half has no entry (`defaultValue`), so the build leaves them out.
 *
 * It matters because the whole dictionary is in the entry script, and a service
 * worker that finds a file over its limit fails the build (vite.config.ts,
 * maximumFileSizeToCacheInBytes). The entries whose English differs from their
 * key stay ("File_upload" is "File"), and so does every other section.
 */

/** The nodes of the parsed module this reads (ESTree, as Rollup's `this.parse` gives them). */
type Node = { type: string; start: number; end: number; [key: string]: unknown };
type Property = Node & { key: Node & { name?: string; value?: unknown }; value: Node & { value?: unknown; properties?: Property[] } };

const nameOf = (p: Property): unknown => (p.key.type === "Identifier" ? p.key.name : p.key.value);

/** The `strings` object of `const en = { … }`, or null when the module has no such thing. */
function englishStrings(program: { body: unknown[] }): Property[] | null {
  for (const statement of program.body as Node[]) {
    const declaration = (statement.type === "ExportNamedDeclaration" ? statement.declaration : statement) as Node | null;
    if (declaration?.type !== "VariableDeclaration") continue;
    for (const d of declaration.declarations as (Node & { id: { name?: string }; init: { properties?: Property[] } | null })[]) {
      if (d.id.name !== "en") continue;
      const strings = d.init?.properties?.find((p) => nameOf(p) === "strings");
      return strings?.value.properties ?? null;
    }
  }
  return null;
}

/** The module without the entries of `en.strings` whose value is their key. */
export function withoutRepeats(code: string, parse: (code: string) => { body: unknown[] }): string {
  const entries = englishStrings(parse(code));
  if (!entries) throw new Error("dictionary-size: the English half (`en.strings`) was not found in i18n-dict.ts");
  const kept = entries.filter((p) => p.value.value !== nameOf(p)).map((p) => code.slice(p.start, p.end));
  if (!entries.length) return code;
  return code.slice(0, entries[0].start) + kept.join(",\n") + code.slice(entries[entries.length - 1].end);
}

/** The Vite plugin. The build only: `npm run dev` and the tests read the file as it is written. */
export function leanDictionary() {
  return {
    name: "praxis-lean-dictionary",
    apply: "build" as const,
    transform(this: { parse: (code: string) => unknown }, code: string, id: string) {
      if (!/\/src\/lib\/i18n-dict\.ts$/.test(id.replace(/\\/g, "/").split("?")[0])) return null;
      return { code: withoutRepeats(code, (c) => this.parse(c) as { body: unknown[] }), map: null };
    },
  };
}

import type { Plugin, UserConfig } from "vite";

type Chunk = { type: "chunk"; isEntry: boolean; imports: string[]; viteMetadata?: { importedCss: Set<string> } };

/**
 * A part fetched later names the files to fetch beside it. Vite names every file
 * the part is made of, the ones its page already runs on included: the browser
 * skips those, and the names made each part longer for nothing. Only what the
 * page does not have yet is named here.
 */
export function preloadWhatIsNew(): { plugin: Plugin; modulePreload: NonNullable<UserConfig["build"]>["modulePreload"] } {
  /** What is loaded once a file runs: itself, all it imports, and their styles. */
  const loadedWith = new Map<string, Set<string>>();
  const onEveryPage = new Set<string>();
  return {
    plugin: {
      name: "praxis:preload-what-is-new",
      generateBundle: {
        // Before Vite writes the names down.
        order: "pre",
        handler(_options, bundle) {
          for (const [name, file] of Object.entries(bundle)) {
            const seen = new Set<string>();
            const walk = (n: string) => {
              const chunk = bundle[n] as unknown as Chunk | undefined;
              if (seen.has(n) || chunk?.type !== "chunk") return;
              seen.add(n);
              chunk.viteMetadata?.importedCss.forEach((css) => seen.add(css));
              chunk.imports.forEach(walk);
            };
            walk(name);
            loadedWith.set(name, seen);
            if (file.type === "chunk" && file.isEntry) seen.forEach((n) => onEveryPage.add(n));
          }
        },
      },
    },
    modulePreload: {
      resolveDependencies: (_file, deps, { hostId, hostType }) =>
        hostType === "js" ? deps.filter((d) => !onEveryPage.has(d) && !loadedWith.get(hostId)?.has(d)) : deps,
    },
  };
}

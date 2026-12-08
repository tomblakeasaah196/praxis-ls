"use strict";
/**
 * Every file the ops server runs can find what it requires.
 *
 * WHY. #772 taught scripts/ops/host-collector.js to `require("./edge-log")` and
 * `require("./container-state")`. On the main server the collector runs from
 * the full image, so it worked. On the ops server it runs from a single file
 * bind-mounted into a bare node container, and neither new file was bundled,
 * installed or mounted: from the 14:18 UTC deploy on 08/12/2026 the collector
 * restarted in a loop on "Cannot find module './edge-log'" and the owner was
 * told Monitoring could not see the ops server. CI's `require.resolve` check
 * only proved the REPOSITORY copy, where every file is present.
 *
 * So, for what ops-server/deploy/bundle.sh stages:
 *   1. every local `require("./x")` of a staged .js file is staged in the same
 *      directory;
 *   2. a Dockerfile that copies named files copies what they require;
 *   3. in ops/monitoring/watcher, every .js a compose service bind-mounts has
 *      its local requires mounted in the SAME service, and install.sh installs
 *      every mounted file (both from a bundle and from a repository copy).
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/** `{a,b}` → a b, as bash expands it in bundle.sh. */
function expandBraces(token) {
  const m = token.match(/^(.*?)\{([^{}]+)\}(.*)$/);
  if (!m) return [token];
  return m[2].split(",").flatMap((part) => expandBraces(`${m[1]}${part}${m[3]}`));
}

/** stage dir (e.g. "watcher") → Map(basename → repository path). */
function staged() {
  const text = read("ops-server/deploy/bundle.sh").replace(/\\\r?\n\s*/g, " ");
  const stages = new Map();
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!/^cp\s/.test(t) || /^cp\s+-R\b/.test(t)) continue;
    const tokens = t.split(/\s+/).slice(1).map((x) => x.replace(/"/g, ""));
    const dest = tokens.pop();
    const dm = dest.match(/^\$STAGE\/(.*?)\/?$/);
    if (!dm) continue;
    const dir = dm[1];
    if (!stages.has(dir)) stages.set(dir, new Map());
    for (const tok of tokens.flatMap(expandBraces)) {
      if (!tok.startsWith("$ROOT/")) continue;
      const rel = tok.slice("$ROOT/".length);
      stages.get(dir).set(path.basename(rel), rel);
    }
  }
  return stages;
}

/** The local files a source requires, as basenames with their extension. */
function localRequires(rel) {
  const src = read(rel);
  const out = new Set();
  const re = /require\(\s*["']\.\/([^"'/]+)["']\s*\)/g;
  let m;
  while ((m = re.exec(src))) out.add(/\.[a-z]+$/.test(m[1]) ? m[1] : `${m[1]}.js`);
  return [...out];
}

const STAGES = staged();

test("the bundle stages the watcher, the watch service, the backup agent and the standby agent", () => {
  for (const dir of ["watcher", "watch", "backup-agent", "standby/agent"]) expect(STAGES.has(dir)).toBe(true);
  expect(STAGES.get("watcher").get("host-collector.js")).toBe("scripts/ops/host-collector.js");
});

const scriptRows = [...STAGES.entries()].flatMap(([dir, files]) =>
  [...files.entries()].filter(([name]) => name.endsWith(".js")).map(([name, rel]) => [dir, name, rel, files]),
);

test.each(scriptRows.map(([dir, name, rel, files]) => [`${dir}/${name}`, rel, files]))(
  "%s finds every file it requires beside it",
  (label, rel, files) => {
    const missing = localRequires(rel).filter((req) => !files.has(req));
    expect({ file: label, missing }).toEqual({ file: label, missing: [] });
  },
);

test("a Dockerfile that copies named files copies what they require", () => {
  const missing = [];
  for (const [dir, files] of STAGES) {
    if (!files.has("Dockerfile")) continue;
    const named = read(files.get("Dockerfile")).match(/^COPY\s+(.+?)\s+\.\/\s*$/m);
    if (!named || /\*/.test(named[1])) continue;
    const copied = new Set(named[1].split(/\s+/));
    for (const n of copied) {
      if (!n.endsWith(".js") || !files.has(n)) continue;
      for (const req of localRequires(files.get(n))) if (!copied.has(req)) missing.push(`${dir}: ${n} -> ${req}`);
    }
  }
  expect(missing).toEqual([]);
});

describe("the outside watcher's compose (ops/monitoring/watcher)", () => {
  const compose = read("ops/monitoring/watcher/docker-compose.yml");
  const install = read("ops/monitoring/watcher/install.sh");
  const bundled = STAGES.get("watcher");

  // service name → mounted .js basenames
  const services = new Map();
  let current = null;
  for (const line of compose.split(/\r?\n/)) {
    const svc = line.match(/^ {2}([a-z][\w-]*):\s*$/);
    if (svc) current = svc[1];
    const mount = line.match(/^\s*-\s*\.\/([^:/]+\.js):/);
    if (mount && current) {
      if (!services.has(current)) services.set(current, new Set());
      services.get(current).add(mount[1]);
    }
  }

  test("mounts the collector and the watcher", () => {
    expect([...services.values()].some((s) => s.has("host-collector.js"))).toBe(true);
    expect([...services.values()].some((s) => s.has("watcher.js"))).toBe(true);
  });

  test.each([...services.entries()].map(([svc, set]) => [svc, [...set]]))(
    "service %s mounts every local file its mounted files require",
    (svc, mounted) => {
      const set = new Set(mounted);
      const missing = mounted
        .filter((n) => bundled.has(n))
        .flatMap((n) => localRequires(bundled.get(n)).filter((req) => !set.has(req)).map((req) => `${n} -> ${req}`));
      expect({ service: svc, missing }).toEqual({ service: svc, missing: [] });
    },
  );

  const allMounted = [...new Set([...services.values()].flatMap((s) => [...s]))];
  test.each(allMounted)("%s is bundled, and install.sh installs it from a bundle and from the repository", (name) => {
    expect(bundled.has(name)).toBe(true);
    expect(install).toContain(`"$DEST/${name}"`);
    expect(install).toContain(`"$SRC/${name}"`);
    if (name !== "watcher.js") expect(install).toContain(`/${bundled.get(name)}"`);
  });
});

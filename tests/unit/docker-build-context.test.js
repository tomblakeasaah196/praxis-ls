/**
 * What goes into the production image, and what the deploy cleans up.
 *
 * 3 Dec 2026: four deploys in a row failed with "no space left on device". The
 * production checkout is the Docker build context (scripts/deploy.sh builds in
 * place), and the deploy writes a pg_dumpall of every tenant into ./backups
 * before each build: 257 MB a dump, 14 kept. `backups/` was not in
 * .dockerignore, so `COPY . .` in four stages, plus a `chown -R` that rewrote
 * all of /app into another layer, put every dump into every build, and nothing
 * pruned BuildKit's cache. It also left a full dump of every tenant's database
 * inside the running api container.
 *
 * CI cannot catch this by building: its checkout is clean, so `backups/` never
 * exists there. Hence these assertions on the files themselves.
 */
"use strict";
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

const ignored = read(".dockerignore")
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith("#") && !l.startsWith("!"));
const deploy = read("scripts/deploy.sh");
const dockerfile = read("Dockerfile");
const compose = read("docker-compose.yml");

/** True when .dockerignore excludes the top-level directory `dir` entirely. */
const excludes = (dir) => ignored.some((l) => l.replace(/^\.?\//, "").replace(/\/$/, "") === dir);

describe("the Docker build context", () => {
  it("leaves out the pre-deploy backups, wherever deploy.sh writes them", () => {
    const m = deploy.match(/BACKUP_DIR="\$\{BACKUP_DIR:-\.\/([^}"/]+)\}"/);
    expect(m).not.toBeNull();
    expect(excludes(m[1])).toBe(true);
  });

  it("leaves out the deploy's own state directory", () => {
    const m = deploy.match(/STATE_DIR="\.\/([^"/]+)"/);
    expect(m).not.toBeNull();
    expect(excludes(m[1])).toBe(true);
  });

  it("leaves out every host directory compose bind-mounts into the app", () => {
    // `./media:/app/media` and the like: whatever is on the host at build time
    // is tenant data, and the mount replaces it at runtime anyway.
    const mounted = [...compose.matchAll(/-\s+\.\/([\w.-]+):\/app\/[\w.-]+/g)].map((m) => m[1]);
    expect(mounted.length).toBeGreaterThan(0);
    for (const dir of new Set(mounted)) expect({ dir, excluded: excludes(dir) }).toEqual({ dir, excluded: true });
  });
});

describe("the image layers", () => {
  it("sets ownership with COPY --chown, never a chown -R that copies /app again", () => {
    expect(dockerfile).not.toMatch(/^\s*RUN\s+chown\s+-R\b/m);
    // The two stages that run the app still hand /app to the unprivileged user.
    expect(dockerfile.match(/^RUN chown node:node \/app$/gm)).toHaveLength(2);
    expect(dockerfile.match(/^USER node$/gm)).toHaveLength(2);
  });
});

describe("scripts/deploy.sh and the disk", () => {
  const disk = deploy.indexOf('echo "── disk"');
  const backup = deploy.indexOf('echo "── backing up the database (pre-migration)"');
  // The command itself, at the start of a line: the phrase also appears in comments.
  const build = deploy.search(/^docker compose build\b/m);

  it("checks free space and prunes the build cache before the backup and the build", () => {
    expect(disk).toBeGreaterThan(-1);
    expect(disk).toBeLessThan(backup);
    expect(backup).toBeLessThan(build);
    expect(deploy.slice(disk, backup)).toMatch(/docker builder prune/);
  });

  it("removes older pre-deploy dumps only after Docker's own leftovers, and never all of them", () => {
    const step = deploy.slice(disk, backup);
    const dockerFirst = step.indexOf("docker builder prune -af");
    const dumps = step.indexOf('"$BACKUP_DIR"/pre-deploy-*.sql.gz');
    expect(dockerFirst).toBeGreaterThan(-1);
    expect(dumps).toBeGreaterThan(dockerFirst);
    const keep = Number((deploy.match(/BACKUP_KEEP_LOW="\$\{BACKUP_KEEP_LOW:-(\d+)\}"/) || [])[1]);
    expect(keep).toBeGreaterThanOrEqual(3);
  });

  it("tags the image it just built, not the one the running container uses", () => {
    // `docker compose images` lists the CONTAINERS' images, which are still the
    // previous build until the rolling restart: the SHA went on the wrong build.
    const code = deploy.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
    expect(code).not.toMatch(/docker compose images -q/);
    expect(deploy).toMatch(/docker image inspect -f '\{\{\.Id\}\}' "praxis-ls-\$svc:latest"/);
  });

  it("bounds the build cache after a successful deploy too", () => {
    const pruning = deploy.indexOf('echo "── pruning');
    expect(pruning).toBeGreaterThan(build);
    expect(deploy.slice(pruning)).toMatch(/docker builder prune -f --filter "until=/);
  });
});

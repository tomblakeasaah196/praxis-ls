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

describe("the frontend stages keep their dependencies in a layer of their own", () => {
  // A code-only change must not re-run `npm install`: it is the slow half of each
  // stage, and the layer is reused only while nothing before it has changed.
  const stage = (name) => {
    const m = dockerfile.match(new RegExp(`^FROM base AS ${name}\\n([\\s\\S]*?)(?=^FROM |$(?![\\s\\S]))`, "m"));
    expect(m).not.toBeNull();
    return m[1].split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  };

  for (const name of ["clientbuild", "consolebuild", "publicwebbuild"]) {
    it(`${name} installs before it copies the code, from manifests only`, () => {
      const body = stage(name);
      const install = body.search(/^RUN npm (install|ci) /m);
      const code = body.search(/^COPY (\. \.|platform-console\/ \.\/platform-console\/)$/m);
      expect(install).toBeGreaterThan(-1);
      expect(code).toBeGreaterThan(install);
      // Everything copied ahead of the install is a package.json or a lockfile.
      for (const line of body.slice(0, install).split("\n").filter((l) => l.startsWith("COPY "))) {
        expect(line).toMatch(/package(-lock)?\.json/);
      }
      // And the build is its own step, after the code is in.
      expect(body.slice(install)).toMatch(/^RUN npm run build --prefix /m);
    });
  }
});

describe("scripts/deploy.sh and the disk", () => {
  const disk = deploy.indexOf('echo "── disk"');
  const backup = deploy.indexOf('echo "── backing up the database (pre-migration)"');

  it("checks free space and prunes the build cache before the backup", () => {
    expect(disk).toBeGreaterThan(-1);
    expect(disk).toBeLessThan(backup);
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

  it("tags the image it downloaded, not the one the running container uses", () => {
    // `docker compose images` lists the CONTAINERS' images, which are still the
    // previous build until the rolling restart: the SHA went on the wrong build.
    const code = deploy.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
    expect(code).not.toMatch(/docker compose images -q/);
    expect(code).toMatch(/docker tag "\$RUNTIME_IMAGE" "praxis-ls-\$svc:\$BUILD_SHA"/);
    expect(code).toMatch(/docker tag "\$WORKER_IMAGE" "praxis-ls-\$svc:\$BUILD_SHA"/);
  });

  it("bounds the build cache after a successful deploy too", () => {
    const pruning = deploy.indexOf('echo "── pruning');
    expect(pruning).toBeGreaterThan(backup);
    expect(deploy.slice(pruning)).toMatch(/docker builder prune -af/);
  });
});

/**
 * 4 Dec 2026: the server stopped building. CI builds the images once and the
 * deploy downloads them. The build-on-the-server fallback (DEPLOY_MODE=build)
 * was removed the same day, after three clean download deploys: there is no mode
 * switch any more and nothing in the script builds. BuildKit's cache had reached
 * 28 GB in two days and stopped the 6-hourly backup.
 */
describe("scripts/deploy.sh downloads what CI built", () => {
  const code = deploy.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  const pullBranch = code.slice(
    code.indexOf('echo "── waiting for the image download"'),
    code.indexOf('echo "── running Puppeteer/Chromium PDF-render preflight"'),
  );

  it("has no build-on-the-server fallback and no mode switch", () => {
    expect(code).not.toMatch(/DEPLOY_MODE/);
    expect(code).not.toMatch(/docker compose build/);
    expect(code).not.toMatch(/docker build\b/);
    const workflow = read(".github/workflows/deploy.yaml")
      .split("\n")
      .filter((l) => !/^\s*#/.test(l))
      .join("\n");
    expect(workflow).not.toMatch(/DEPLOY_MODE/);
  });

  it("starts the download before the backup and waits for it after", () => {
    const start = code.indexOf("pull_images >");
    const backup = code.indexOf('echo "── backing up the database (pre-migration)"');
    const wait = code.indexOf('wait "$PULL_PID"');
    const migrate = code.indexOf("docker compose run --rm migrate");
    expect(start).toBeGreaterThan(-1);
    expect(start).toBeLessThan(backup);
    expect(wait).toBeGreaterThan(backup);
    expect(wait).toBeLessThan(migrate);
  });

  it("checks the downloaded image was built from the commit being deployed", () => {
    expect(pullBranch).toMatch(/org\.opencontainers\.image\.revision/);
    expect(pullBranch).toMatch(/"\$rev" != "\$BUILD_SHA"/);
    // Both stages carry the label it reads.
    expect(dockerfile.match(/LABEL org\.opencontainers\.image\.revision=\$BUILD_SHA/g)).toHaveLength(2);
  });

  it("gives every compose service that builds an image its name for the download", () => {
    const services = (name) => (deploy.match(new RegExp(`^${name}="([^"]+)"`, "m")) || [])[1].split(" ");
    const pulled = [...services("RUNTIME_SERVICES"), ...services("WORKER_SERVICES")].sort();
    // Every service with a `build: context: .` (not the opt-in standby link,
    // whose build context is its own folder and which deploy.sh never touches).
    const built = [];
    const lines = compose.split("\n");
    let service = null;
    lines.forEach((line, i) => {
      const s = line.match(/^ {2}([\w-]+):\s*$/);
      if (s) service = s[1];
      if (/^ {4}build:\s*$/.test(line) && /^ {6}context: \.\s*$/.test(lines[i + 1] || "")) built.push(service);
    });
    built.sort();
    expect(built.length).toBeGreaterThan(0);
    expect(pulled).toEqual(built);
  });

  it("never builds on the server", () => {
    expect(pullBranch).not.toMatch(/docker compose build/);
    const ups = code.split("\n").filter((l) => /docker compose up -d/.test(l));
    expect(ups.length).toBeGreaterThan(0);
    for (const line of ups) expect(line).toMatch(/--no-build/);
    const disk = code.slice(code.indexOf('echo "── disk"'), code.indexOf('echo "── backing up'));
    expect(disk).toMatch(/docker builder prune -af/);
  });

  it("keeps two image sets: this build and the rollback target", () => {
    const pruning = code.slice(code.indexOf('echo "── pruning (keeping ${BUILD_SHA'));
    expect(pruning).toMatch(/prune_release_images "\$BUILD_SHA" "\$PREVIOUS_SHA"/);
  });

  it("never puts the registry token on a command line", () => {
    expect(code).toMatch(/printf '%s' "\$DEPLOY_REGISTRY_TOKEN" \\\n\s+\| DOCKER_CONFIG="\$cfg" docker login [^\n]*--password-stdin/);
    expect(code).not.toMatch(/docker login[^\n]*-p\s/);
  });

  it("skips an automatic deploy of a commit older than the running one", () => {
    expect(code).toMatch(/"\$\{DEPLOY_TRIGGER:-\}" = "auto"/);
    expect(code).toMatch(/git merge-base --is-ancestor "\$TARGET_SHA" "\$PREVIOUS_SHA"/);
  });
});

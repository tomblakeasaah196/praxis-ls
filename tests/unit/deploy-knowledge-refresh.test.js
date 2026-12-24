"use strict";
/**
 * The deploy refreshes Praxis AI's shared knowledge (owner, 24/12/2026).
 *
 * The knowledge base is a list of documents. The image carries the Help
 * chapters and none of the others, so nothing on the server could fill it;
 * the server's checkout has them all at the commit just released.
 *
 * Pinned here, on scripts/deploy.sh:
 *   · the refresh runs once the release is live and recorded, so it cannot
 *     fail or hold back a deploy;
 *   · it is time-boxed and its failure prints a line and nothing more;
 *   · the checkout's doc/ is mounted read-only over the image's;
 *   · it starts no other service (the api's dependencies include `migrate`).
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
const sh = fs.readFileSync(path.join(ROOT, "scripts/deploy.sh"), "utf8");
const START = "── refreshing Praxis AI's shared knowledge";
const step = sh.slice(
  sh.indexOf(START),
  sh.indexOf("# TC-R3", sh.indexOf(START)),
);

describe("the deploy's knowledge refresh", () => {
  it("is there, once", () => {
    expect(sh.split(START).length - 1).toBe(1);
    expect(step.length).toBeGreaterThan(100);
  });

  it("runs after the release is live and marked current, and before the deploy is recorded as succeeded", () => {
    const at = sh.indexOf(START);
    expect(at).toBeGreaterThan(
      sh.indexOf('echo "$BUILD_SHA" > "$STATE_DIR/current"'),
    );
    expect(at).toBeGreaterThan(sh.indexOf('announce "Deploy ✓'));
    expect(at).toBeLessThan(sh.indexOf('record_deploy "succeeded"'));
  });

  it("cannot fail the deploy: the run is the condition of an if, and neither branch exits", () => {
    expect(step).toMatch(
      /if timeout 600 docker compose run [^\n]*\\\n\s+node scripts\/ai\/reindex\.js --global <\/dev\/null; then/,
    );
    expect(step).toMatch(
      /else\n\s+echo " {3}! the knowledge base was not fully refreshed; the next deploy tries again"/,
    );
    expect(step).not.toMatch(/\bexit\b/);
    expect(step).not.toMatch(/announce|rollback/);
  });

  it("is limited in time", () => {
    expect(step).toMatch(/timeout 600 docker compose run/);
  });

  it("reads the checkout's documents, read-only, and starts nothing else", () => {
    expect(step).toContain('-v "$PWD/doc:/app/doc:ro"');
    expect(step).toContain("--rm --no-deps -T");
    // The image's working directory is /app, which is where the script looks for doc/.
    expect(fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8")).toMatch(
      /^WORKDIR \/app$/m,
    );
    // deploy.sh works from the repository root, so $PWD/doc is the checkout's.
    expect(sh).toMatch(/^cd "\$\(dirname "\$0"\)\/\.\."$/m);
  });

  it("is skipped, with a line, where the checkout has no doc/", () => {
    expect(step).toMatch(/if \[ -d doc \]; then/);
    expect(step).toContain("skipped: this checkout has no doc/");
  });

  it("the script it runs is the one that keeps what is listed", () => {
    const reindex = fs.readFileSync(
      path.join(ROOT, "scripts/ai/reindex.js"),
      "utf8",
    );
    expect(reindex).toContain("keep: documents.listed()");
  });

  it("deploy.sh still parses", () => {
    expect(() =>
      execFileSync("bash", ["-n", path.join(ROOT, "scripts/deploy.sh")]),
    ).not.toThrow();
  });
});

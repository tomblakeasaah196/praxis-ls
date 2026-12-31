"use strict";
/**
 * The ops server's update tries a failed image download again.
 *
 * WHY. Four "Deploy Ops Server" runs on 29 and 30 Dec 2026 went red on
 * Docker's "unable to lease content: lease does not exist: not found", while
 * the images were on the server already and the same run passed when started
 * again. ops-server/deploy/pull-images.sh downloads one image at a time and
 * tries each up to four times; a real failure still ends red in Docker's words.
 *
 * Runs the real scripts with bash functions standing in for docker, sleep and
 * what needs root, so nothing here needs Docker, a server or a pause.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const yaml = require("js-yaml");

const ROOT = path.resolve(__dirname, "../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const sh = (p) => p.replace(/\\/g, "/");
const HAS_BASH = spawnSync("bash", ["--version"]).status === 0;
const maybe = HAS_BASH ? describe : describe.skip;

// Each case starts many small programs; slow on a Windows bash, quick on CI.
jest.setTimeout(60_000);

const LEASE = "Error response from daemon: unable to lease content: lease does not exist: not found";

// `docker compose -f <file> pull` fails the first $FAILS times it is called.
const STAND_INS = `
note() { printf '%s\\n' "$1" >> "$CALLS"; }
sleep() { note "sleep $1"; }
docker() {
  local line="docker $*"
  note "\${line%%$'\\n'*}"
  case "$line" in
    "docker compose -f "*" pull "*)
      if [ "$(grep -c '^docker compose -f .* pull ' "$CALLS")" -le "$FAILS" ]; then
        echo "$DOCKER_SAYS" >&2
        return 1
      fi ;;
    *" node -e "*createHmac*) printf "$PASS_KEY%.0s" {1..64} ;;
    "docker compose exec -T watch "*) echo 204 ;;
  esac
}
# Owners need root, and Windows has neither these modes nor links by default.
chown() { :; }
chgrp() { :; }
chmod() { :; }
ln() { printf '%s' "$2" > "$3"; }
readlink() { cat "$1"; }
install() {
  local args=()
  while [ $# -gt 0 ]; do
    case "$1" in -o|-g|-m) shift 2 ;; *) args+=("$1"); shift ;; esac
  done
  command install "\${args[@]}"
}
`;

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ops-pull-"));
  const write = (rel, text) => {
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
    return sh(f);
  };
  const env = write("stand-ins.sh", STAND_INS);
  const calls = path.join(dir, "calls");
  const run = (args, { fails = 0, says = LEASE, passKey = "a" } = {}) => {
    fs.writeFileSync(calls, "");
    const r = spawnSync("bash", args, {
      encoding: "utf8",
      timeout: 50_000,
      env: { ...process.env, BASH_ENV: env, CALLS: sh(calls), FAILS: String(fails), DOCKER_SAYS: says, PASS_KEY: passKey },
    });
    return { status: r.status, out: r.stdout, err: r.stderr, calls: fs.readFileSync(calls, "utf8").split("\n").filter(Boolean) };
  };
  return { dir, write, run, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const pulls = (calls) => calls.filter((c) => / pull /.test(c)).map((c) => c.split(" ").pop());
const pauses = (calls) => calls.filter((c) => c.startsWith("sleep ")).map((c) => Number(c.split(" ")[1]));
const count = (text, part) => text.split(part).length - 1;

maybe("pull-images.sh", () => {
  let box;
  beforeEach(() => {
    box = sandbox();
  });
  afterEach(() => box.done());
  const pull = (opts, services = ["watch", "caddy"]) =>
    box.run([sh(path.join(ROOT, "ops-server/deploy/pull-images.sh")), "some compose.yml", ...services], opts);

  test("downloads the images one at a time, once each, when nothing fails", () => {
    const r = pull();
    expect(r.status).toBe(0);
    expect(r.calls).toEqual([
      "docker compose -f some compose.yml pull --quiet watch",
      "docker compose -f some compose.yml pull --quiet caddy",
    ]);
  });

  test("a download that fails once is tried again after 5 seconds, and the rest goes on", () => {
    const r = pull({ fails: 1 });
    expect(r.status).toBe(0);
    expect(pulls(r.calls)).toEqual(["watch", "watch", "caddy"]);
    expect(pauses(r.calls)).toEqual([5]);
    // What Docker said is in the log even though the run is green.
    expect(r.err).toContain(LEASE);
  });

  test("the fourth try still counts", () => {
    const r = pull({ fails: 3 });
    expect(r.status).toBe(0);
    expect(pulls(r.calls)).toEqual(["watch", "watch", "watch", "watch", "caddy"]);
    expect(pauses(r.calls)).toEqual([5, 10, 20]);
  });

  test("a download that never works ends in failure, with Docker's own words, after the fourth try", () => {
    const says = "Error response from daemon: manifest for node:nope not found: manifest unknown";
    const r = pull({ fails: 99, says });
    expect(r.status).toBe(1);
    expect(pulls(r.calls)).toEqual(["watch", "watch", "watch", "watch"]);
    expect(pauses(r.calls)).toEqual([5, 10, 20]);
    expect(count(r.err, says)).toBe(4);
    expect(r.err.trim().split("\n").pop()).toMatch(/^!! the image for watch did not download in 4 tries/);
  });
});

maybe("install-all.sh, run whole", () => {
  let box;
  let bundle;
  let ops;
  beforeEach(() => {
    box = sandbox();
    bundle = path.join(box.dir, "bundle");
    ops = path.join(box.dir, "ops");
    // The real script, on folders of its own instead of the server's.
    const own = { "/opt/praxis-ops": sh(ops), "/usr/local/sbin": sh(path.join(box.dir, "sbin")) };
    const real = read("ops-server/deploy/install-all.sh");
    const swap = (text, to) => Object.keys(own).reduce((t, k) => t.replaceAll(k, to(k)), text);
    // A server folder this test does not replace would be this machine's own.
    // (The Caddyfile's path is inside its container.)
    const left = swap(real.replace(/^#!.*/, "").replaceAll("--config /etc/caddy/", ""), () => "");
    expect(left.match(/[\s"'=]\/(opt|usr|etc|var|root|home)\b.*/g) || []).toEqual([]);
    box.write("bundle/install-all.sh", swap(real, (k) => own[k]));
    box.write("bundle/pull-images.sh", read("ops-server/deploy/pull-images.sh"));
    box.write("bundle/VERSION", "abc123\n");
    box.write("bundle/receive.sh", "");
    box.write("bundle/tls-mode.sh", "echo acme\n");
    box.write("bundle/edge/conf/Caddyfile", read("ops-server/edge/conf/Caddyfile"));
    box.write("bundle/edge/docker-compose.yml", read("ops-server/edge/docker-compose.yml"));
    box.write("bundle/site/index.html", "console");
    box.write("bundle/watch/watch.js", "// new");
    for (const [part, name] of [["watcher", "watcher"], ["backup-agent", "backups"], ["standby", "live copy"]]) {
      box.write(`bundle/${part}/install.sh`, `note "installed ${name}"\n`);
    }
    box.write("ops/backups/secrets/backup.key", "key");
    for (const d of ["ops/backups/data", "ops/backups/state", "sbin"]) fs.mkdirSync(path.join(box.dir, d), { recursive: true });
  });
  afterEach(() => box.done());
  const install = (opts) => box.run([sh(path.join(bundle, "install-all.sh")), sh(bundle)], opts);
  const has = (rel) => fs.existsSync(path.join(ops, rel));

  test("a passing failure costs a retry: the downloads come before any part, and the run is green", () => {
    const r = install({ fails: 2 });
    expect({ status: r.status, err: r.status ? r.err : "" }).toEqual({ status: 0, err: "" });
    expect(pulls(r.calls)).toEqual(["watch", "watch", "watch", "caddy"]);
    const last = r.calls.findLastIndex((c) => / pull /.test(c));
    expect(last).toBeLessThan(r.calls.indexOf("installed watcher"));
    expect(last).toBeLessThan(r.calls.indexOf("installed live copy"));
    expect(r.calls).toContain("docker compose up -d");
    expect(r.out).toContain("== done: abc123");
  });

  test("a real failure ends red, keeps the other parts' update, and leaves the edge for the next run", () => {
    const r = install({ fails: 99 });
    expect(r.status).toBe(1);
    expect(count(r.err, LEASE)).toBe(4);
    expect(r.err).toMatch(/the web server and the watch service are NOT/);
    // Done all the same: the parts that need neither image, and the console.
    expect(r.calls).toEqual(expect.arrayContaining(["installed watcher", "installed backups", "installed live copy"]));
    expect(fs.readFileSync(path.join(ops, "edge/console/current"), "utf8")).toMatch(/^releases\/abc123-/);
    // Not touched, and not marked as done.
    expect(r.calls.filter((c) => /compose (up|restart)/.test(c))).toEqual([]);
    for (const f of ["edge/watch/watch.js", "edge/docker-compose.yml", "deploy-state/watch", "deploy-state/edge-conf"]) expect(has(f)).toBe(false);

    const again = install();
    expect({ status: again.status, err: again.status ? again.err : "" }).toEqual({ status: 0, err: "" });
    expect(again.calls).toEqual(expect.arrayContaining(["docker compose up -d", "docker compose restart watch"]));
    expect(again.calls.some((c) => /caddy reload/.test(c))).toBe(true);
    for (const f of ["edge/watch/watch.js", "edge/docker-compose.yml", "deploy-state/watch", "deploy-state/edge-conf"]) expect(has(f)).toBe(true);
  });

  // The run stopped on an unset variable after the restart, before the web
  // server took its new settings, whenever the watch service's own files were
  // the same as last time.
  test("a replaced backup key restarts the watch service, and the run goes on to its end", () => {
    const state = (part) => fs.readFileSync(path.join(ops, "deploy-state", part), "utf8");
    expect(install().status).toBe(0);
    const before = { watch: state("watch"), conf: state("edge-conf") };

    box.write("bundle/edge/conf/Caddyfile", `${read("ops-server/edge/conf/Caddyfile")}\n# new\n`);
    const r = install({ passKey: "b" });
    expect({ status: r.status, err: r.status ? r.err : "" }).toEqual({ status: 0, err: "" });
    expect(fs.readFileSync(path.join(ops, "edge/secrets/watch.key"), "utf8")).toBe("b".repeat(64));
    expect(r.calls).toContain("docker compose restart watch");
    expect(r.calls.some((c) => /caddy reload/.test(c))).toBe(true);
    expect(r.out).toContain("== done: abc123");
    expect(state("watch")).toBe(before.watch);
    expect(state("edge-conf")).not.toBe(before.conf);

    // The same key again: nothing to restart.
    const again = install({ passKey: "b" });
    expect(again.status).toBe(0);
    expect(again.calls).not.toContain("docker compose restart watch");
  });
});

describe("every download goes through it", () => {
  const code = (rel) => read(rel).split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");

  test.each(["ops-server/deploy/install-all.sh", "ops/monitoring/watcher/install.sh"])("%s has no download of its own", (rel) => {
    expect(code(rel)).not.toMatch(/docker (compose )?pull/);
    expect(code(rel)).toMatch(/pull-images\.sh/);
  });

  test("the bundle carries it beside both scripts that call it", () => {
    const lines = read("ops-server/deploy/bundle.sh").split("\n").filter((l) => /^cp .*pull-images\.sh/.test(l));
    expect(lines.map((l) => l.split(" ").pop()).sort()).toEqual(['"$STAGE/"', '"$STAGE/watcher/"']);
  });

  test("the images install-all.sh runs itself are the ones the edge's compose file downloads", () => {
    const { services } = yaml.load(read("ops-server/edge/docker-compose.yml"));
    const script = read("ops-server/deploy/install-all.sh");
    const named = (name) => script.match(new RegExp(`^${name}="(.+)"$`, "m"))[1];
    expect(named("NODE_IMAGE")).toBe(services.watch.image);
    expect(named("CADDY_IMAGE")).toBe(services.caddy.image);
    // A service added there is downloaded here too.
    expect(script).toContain(`"$SRC/edge/docker-compose.yml" ${Object.keys(services).reverse().join(" ")}`);
  });
});

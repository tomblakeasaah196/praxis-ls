"use strict";
/**
 * Runs scripts/group-calls-setup.sh for real, in a folder of its own, against
 * stand-ins for docker, nginx, curl and ss that write down what they were asked.
 * Used by group-calls-setup-install.test.js and group-calls-setup-update.test.js
 * (two files, so jest runs them side by side: starting programs is slow on Windows).
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const bash = spawnSync("bash", ["-c", "command -v awk && command -v openssl && command -v readlink"], { encoding: "utf8" });
const SITE = `server {
    listen 443 ssl http2;
    server_name one.example.com;
    location / {
        proxy_pass http://praxis_api;
        include snippets/praxis-proxy-retry.conf;
    }
}
server {
    listen 80;
    location / {
        return 301 https://$host$request_uri;
    }
}
`;
const OTHER = "server {\n    location / {\n        try_files $uri =404;\n    }\n}\n";

function bench() {
  let dir;
  const p = (...a) => path.join(dir, ...a);
  const sh = (file, body) => fs.writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  const log = () => (fs.existsSync(p("log")) ? fs.readFileSync(p("log"), "utf8").trim().split("\n") : []);
  const env = () => fs.readFileSync(p("app/.env"), "utf8");
  const site = () => fs.readFileSync(p("sites/praxis"), "utf8");

  function fresh() {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "group-calls-"));
    for (const d of ["app/scripts", "app/ops/nginx", "bin", "sites", "snippets", "backups"]) fs.mkdirSync(p(d), { recursive: true });
    fs.copyFileSync(path.join(ROOT, "docker-compose.yml"), p("app/docker-compose.yml"));
    fs.writeFileSync(p("app/scripts/group-calls-setup.sh"), read("scripts/group-calls-setup.sh"));
    fs.copyFileSync(path.join(ROOT, "ops/nginx/praxis-group-calls.conf"), p("app/ops/nginx/praxis-group-calls.conf"));
    // No final newline: the next setting must not be glued to this one.
    fs.writeFileSync(p("app/.env"), "TURN_HOST=turn.example.com\nTURN_EXTERNAL_IP=203.0.113.7/10.0.0.5\nLAST=one");
    fs.writeFileSync(p("sites/praxis"), SITE);
    fs.writeFileSync(p("sites/other"), OTHER);
    // `docker compose exec ... group-calls-server.js <question>` answers from a file, one line per question asked.
    sh(p("bin/docker"), `
echo "docker $*" >> "$GC/log"
case "$*" in
  *group-calls-server.js*)
    q="\${@: -1}"; f="$GC/answer-$q"
    if [ -f "$f" ]; then head -n 1 "$f"; if [ "$(wc -l < "$f")" -gt 1 ]; then sed -i 1d "$f"; fi
    else case "$q" in check) echo "yes: the call server answers" ;; calls|rooms) echo 0 ;; *) echo done ;; esac; fi ;;
esac`);
    sh(p("bin/curl"), "exit 0");
    sh(p("bin/nginx"), 'echo "nginx $*" >> "$GC/log"; if [ "$1" = "-t" ] && [ -f "$GC/nginx-refuses" ]; then exit 1; fi');
    sh(p("bin/ss"), "exit 0");
    // The machine's sound buffer lives in a file; `sysctl -p` reads the setting in, unless it refuses.
    sh(p("bin/sysctl"), 'if [ "$1" = "-n" ]; then cat "$GC/rmem"; else echo "sysctl $*" >> "$GC/log"; [ -f "$GC/rmem-refuses" ] || sed -n "s/^net.core.rmem_max = //p" "${@: -1}" > "$GC/rmem"; fi');
    fs.writeFileSync(p("rmem"), "5000000\n");
    fs.writeFileSync(p("answer-check"), "yes: the call server answers\n");
  }

  const setup = (args = [], extra = {}) => spawnSync("bash", ["scripts/group-calls-setup.sh", ...args], {
    cwd: p("app"), encoding: "utf8",
    env: {
      ...process.env, PATH: `${p("bin")}${path.delimiter}${process.env.PATH}`, GC: dir.replace(/\\/g, "/"), GROUP_CALLS_TEST: "1", GROUP_CALLS_POLL_S: "0",
      NGINX_SITES_DIR: p("sites").replace(/\\/g, "/"), NGINX_SNIPPET_DIR: p("snippets").replace(/\\/g, "/"), NGINX_BACKUP_DIR: p("backups").replace(/\\/g, "/"),
      SYSCTL_DIR: p("sysctl").replace(/\\/g, "/"), ...extra,
    },
  });

  return { fresh, setup, p, log, env, site };
}

module.exports = { bench, SITE, OTHER, canRun: bash.status === 0 };

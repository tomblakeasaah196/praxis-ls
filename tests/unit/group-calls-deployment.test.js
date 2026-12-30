"use strict";
/**
 * Group calls G1: how the call server is installed, kept and watched.
 *
 *   - a deploy never touches it (on a stop Docker kills it, and every group
 *     call with it), so scripts/deploy.sh must never name it;
 *   - it cannot reach Postgres or Redis, and gives orders to nobody outside;
 *   - its committed settings hold no address and no key.
 *
 * The setup script has its own two files: group-calls-setup-*.test.js.
 */
const fs = require("fs");
const path = require("path");
const yaml = require("js-yaml");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const compose = yaml.load(read("docker-compose.yml"));

describe("the container", () => {
  const sfu = compose.services.sfu;

  test("a deploy never names it", () => {
    const code = read("scripts/deploy.sh").split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
    expect(code).not.toMatch(/\bsfu\b|group-calls|livekit/i);
    // Nor may it start everything at once, which would.
    expect(code).not.toMatch(/docker compose (--profile \S+ )*up -d\s*$/m);
  });

  test("it is pinned, optional, and on a network of its own", () => {
    expect(sfu.image).toMatch(/^livekit\/livekit-server:v[\d.]+@sha256:[0-9a-f]{64}$/);
    expect(sfu.profiles).toEqual(["group-calls"]);
    expect(sfu.networks).toEqual(["sfu"]);
    for (const [name, s] of Object.entries(compose.services)) {
      const on = Array.isArray(s.networks) ? s.networks : Object.keys(s.networks || {});
      if (["api", "api-standby", "worker"].includes(name)) expect([name, on]).toEqual([name, ["default", "sfu"]]);
      else if (name !== "sfu") expect([name, on]).toEqual([name, []]);
    }
  });

  test("only voice is open to the world; orders are for this machine", () => {
    expect(sfu.ports).toEqual(["127.0.0.1:7880:7880", "7882:7882/udp", "7881:7881/tcp"]);
  });

  test("its settings hold no address and no key, make no room by themselves, and can cancel a pass", () => {
    const text = read("docker/sfu/livekit.yaml");
    const s = yaml.load(text);
    expect(s.keys).toBeUndefined();
    expect(text).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/);
    expect(s.room.auto_create).toBe(false);
    expect(s.token_revocation.enabled).toBe(true);
    expect(s.rtc).toMatchObject({ udp_port: 7882, tcp_port: 7881, use_external_ip: false });
    expect(s.logging.level).toBe("info");
  });

  // Otherwise a page nobody touches for two seconds is sent in its large size,
  // over a line that was given the small one because it is weak.
  test("the small size of a shown page is not taken for gone because it is still", () => {
    const { video } = yaml.load(read("docker/sfu/livekit.yaml"));
    expect(video.stream_tracker_manager.screenshare.packet_tracker).toEqual({ 0: { samples_required: 1, cycles_required: 1, cycle_duration: "60s" } });
    expect(video.dynacast_pause_delay).toBe("30s");
  });

  test("the host watch counts it among Calls", () => {
    expect(read("scripts/ops/host-collector.js")).toContain('{ key: "calls", services: ["turn", "sfu"] }');
  });
});

describe("on a machine of its own", () => {
  const own = yaml.load(read("docker/sfu/own-server/docker-compose.yml"));

  test("the very same call server, and voice on the same two ports", () => {
    expect(own.services.sfu.image).toBe(compose.services.sfu.image);
    expect(own.services.sfu.ports).toEqual(compose.services.sfu.ports.filter((p) => !p.startsWith("127.")));
  });

  test("orders are taken from the Praxis servers alone, and a pass is never written down", () => {
    const caddy = read("docker/sfu/own-server/Caddyfile");
    expect(caddy).toMatch(/@orders \{\s+path \/twirp\/\*\s+remote_ip \{\$PRAXIS_SERVER_IPS\}\s+\}/);
    expect(caddy).toMatch(/exclude http\.log\.error http\.log\.access/);
    expect(caddy).toMatch(/handle \{\s+respond 404\s+\}/);
  });

  test("its settings template says every setting it needs", () => {
    const wanted = [...read("docker/sfu/own-server/docker-compose.yml").matchAll(/\$\{(\w+):\?/g)].map((m) => m[1]);
    const given = [...read("docker/sfu/own-server/.env.example").matchAll(/^(\w+)=/gm)].map((m) => m[1]);
    expect(given.sort()).toEqual([...new Set(wanted)].sort());
  });
});

describe("the setup script", () => {
  test("never decides anything on a program's output through `| grep -q`, which reads found as not found", () => {
    const script = read("scripts/group-calls-setup.sh").split("\n").filter((l) => !/^\s*#/.test(l));
    // printf hands over one short line at once and is finished before grep looks: those are safe.
    expect(script.filter((l) => /\|\s*grep -[a-zA-Z]*q/.test(l) && !/printf '%s\\n' "\$\w+" \| grep/.test(l))).toEqual([]);
  });
});

describe("nginx", () => {
  const block = read("ops/nginx/praxis-group-calls.conf");
  test("only the joining address, never the one that gives orders, and no pass in a log", () => {
    expect(block).toMatch(/location \^~ \/sfu\/rtc \{/);
    expect(block).toMatch(/proxy_pass http:\/\/127\.0\.0\.1:7880\/rtc;/);
    expect(block.replace(/#.*/g, "")).not.toMatch(/twirp/);
    expect(block).toMatch(/access_log off;/);
    expect(block).toMatch(/error_log \S+ crit;/);
    expect(block.replace(/#.*/g, "")).not.toMatch(/proxy_next_upstream|praxis-proxy-retry/);
  });
});

describe("a stand-in", () => {
  const { buildAppEnv } = require("../../ops-server/standby/agent/plan");
  const keys = (env) => {
    const text = typeof env === "string" ? env : env.text || JSON.stringify(env);
    return [...text.matchAll(/^SFU_API_KEY=(.*)$/gm)].map((m) => m[1]).pop();
  };
  test("offers no group calls when the call server was lost with the main server", () => {
    expect(keys(buildAppEnv("SFU_API_KEY=k\nSFU_API_SECRET=s\nSFU_INTERNAL_URL=http://sfu:7880\n"))).toBe("");
    expect(keys(buildAppEnv("SFU_API_KEY=k\nSFU_API_SECRET=s\n"))).toBe("");
  });
  test("keeps using one that runs on a machine of its own", () => {
    expect(keys(buildAppEnv("SFU_API_KEY=k\nSFU_API_SECRET=s\nSFU_INTERNAL_URL=https://calls.example.com\n"))).toBe("k");
  });
});

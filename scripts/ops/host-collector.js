#!/usr/bin/env node
"use strict";
/**
 * The main server's own figures, read from the HOST side, for Monitoring ·
 * Performance (doc/OPS_PLATFORM_PLAN.md PR 2).
 *
 * WHY A CONTAINER OF ITS OWN
 *
 * MyCity reads /proc and its services' cgroups from inside the app, because it
 * runs on the host under systemd. Praxis LS runs in Docker, and a container sees
 * only its own cgroup, its own network and none of the other containers' labels.
 * So this runs in the `host-stats` service (docker-compose.yml) with:
 *
 *   network_mode: host               /proc/net is the server's, not a container's
 *   /sys/fs/cgroup     -> /host/cgroup   (ro)  every container's CPU and memory
 *   /var/lib/docker    -> /host/docker   (ro)  container labels, image and log sizes
 *   /var/log           -> /host/log      (ro)  system log size
 *   . (the project)    -> /host/app      (ro)  documents, backups, uploads, logs
 *   /etc/os-release    -> /host/os-release (ro)
 *   ./data/monitoring  -> /out                 where the reading is written
 *
 * /proc/stat, /proc/meminfo, /proc/diskstats, /proc/loadavg and /proc/uptime are
 * not namespaced, so the container's own /proc already reports the whole server.
 *
 * It has NO env_file and no database, writes nothing but its one file and
 * never touches the Docker socket: a container's compose service comes from
 * its config.v2.json, a plain file. It is TRUSTED code nonetheless: as root
 * with /var/lib/docker mounted it CAN read every container's configuration,
 * environment and secrets included. It reads only the compose label.
 *
 * WHAT IT WRITES, once a minute, renamed into place so a reader never sees half
 * a file:  /out/host-stats.json
 *
 *   { version: 1, taken_at, seconds,             seconds the rates cover
 *     host: { cores, load_1m, cpu_busy_pct, cpu_steal_pct, cpu_iowait_pct,
 *             memory: { total_mb, in_use_mb, cache_mb, free_mb, swap_total_mb, swap_used_mb },
 *             disk: { total_mb, used_mb, free_mb, reserved_mb },
 *             disk_read_kb, disk_written_kb, disk_busy_pct,      per minute
 *             network_in_kb, network_out_kb, tcp },             per minute
 *     services: { api: { cpu_pct, memory_mb, containers }, worker, database, cache, ... },
 *     uses: { documents, backups, uploads, app_logs, system_logs, database_files,
 *             other_volumes, container_logs, images }  bytes, hourly
 *     uses_at,
 *     facts: { os, kernel, cpu_model, up_since } }
 *
 * The worker (services/platform/monitoring-performance.service.js) turns it into
 * a platform.perf_sample row. Sizes and counts only: no file names, no people.
 * Anything it cannot read is null, and the screen says Not Measured for it.
 *
 *   node scripts/ops/host-collector.js            run forever, a reading a minute
 *   node scripts/ops/host-collector.js --once     one reading, then exit
 */
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");

const PATHS = {
  proc: process.env.HOST_PROC || "/proc",
  cgroup: process.env.HOST_CGROUP || "/host/cgroup",
  docker: process.env.HOST_DOCKER || "/host/docker",
  log: process.env.HOST_LOG || "/host/log",
  app: process.env.HOST_APP || "/host/app",
  osRelease: process.env.HOST_OS_RELEASE || "/host/os-release",
  out: process.env.HOST_STATS_OUT || "/out",
};

const EVERY_MS = 60_000;
// Hourly, not every 15 minutes: walking Docker's layers and every volume is
// real disk work, and the moment it matters most is a server already short of
// disk. It runs at the lowest CPU and I/O priority too (sizeOf).
const USES_EVERY_MS = 60 * 60_000;
const MB = 1024 * 1024;

/**
 * Compose services grouped the way a person names them. Anything not listed is
 * Other Containers; the server minus every container is System.
 */
const GROUPS = [
  { key: "api", services: ["api", "api-standby"] },
  { key: "worker", services: ["worker"] },
  { key: "database", services: ["postgres", "pgbouncer", "migrate"] },
  { key: "cache", services: ["redis"] },
  { key: "calls", services: ["turn"] },
  { key: "monitoring", services: ["host-stats", "uptime-probe", "puppeteer-preflight"] },
];

/** A whole disk, never a partition, a loop device or a RAM disk. */
const WHOLE_DISK = /^(sd[a-z]+|vd[a-z]+|xvd[a-z]+|hd[a-z]+|nvme\d+n\d+|mmcblk\d+)$/;

const text = async (file) => {
  try {
    return await fs.readFile(file, "utf8");
  } catch {
    return null;
  }
};

/** The aggregate cpu line of /proc/stat, in clock ticks. */
async function cpuTimes(p = PATHS) {
  const raw = await text(path.join(p.proc, "stat"));
  const line = raw && raw.split("\n").find((l) => /^cpu\s/.test(l));
  if (!line) return null;
  const [user, nice, system, idle, iowait, irq, softirq, steal] = line.trim().split(/\s+/).slice(1).map((n) => Number(n) || 0);
  return {
    busy: user + nice + system + irq + softirq,
    idle,
    iowait,
    steal,
    total: user + nice + system + idle + iowait + irq + softirq + steal,
  };
}

/** /proc/meminfo in MB. In use is total less available: what the server cannot give back. */
async function memory(p = PATHS) {
  const raw = await text(path.join(p.proc, "meminfo"));
  if (!raw) return null;
  const kb = {};
  for (const line of raw.split("\n")) {
    const m = /^(\w+):\s+(\d+)/.exec(line);
    if (m) kb[m[1]] = Number(m[2]);
  }
  if (!kb.MemTotal) return null;
  const toMb = (k) => Math.round((k || 0) / 1024);
  const total = toMb(kb.MemTotal);
  const free = toMb(kb.MemFree);
  const available = toMb(kb.MemAvailable ?? (kb.MemFree || 0) + (kb.Cached || 0) + (kb.Buffers || 0));
  return {
    total_mb: total,
    in_use_mb: Math.max(0, total - available),
    cache_mb: Math.max(0, available - free),
    free_mb: free,
    swap_total_mb: toMb(kb.SwapTotal),
    swap_used_mb: Math.max(0, toMb(kb.SwapTotal) - toMb(kb.SwapFree)),
  };
}

/** The filesystem Docker lives on (the server's root disk on a VPS), in MB. */
async function disk(p = PATHS) {
  try {
    const st = await fs.statfs(p.docker);
    const size = st.blocks * st.bsize;
    const freeAll = st.bfree * st.bsize;
    const avail = st.bavail * st.bsize;
    if (!size) return null;
    return {
      total_mb: Math.round(size / MB),
      used_mb: Math.round((size - freeAll) / MB),
      free_mb: Math.round(avail / MB),
      reserved_mb: Math.max(0, Math.round((freeAll - avail) / MB)),
    };
  } catch {
    return null;
  }
}

/** Sectors read and written and time busy, over the whole disks. */
async function diskIo(p = PATHS) {
  const raw = await text(path.join(p.proc, "diskstats"));
  if (!raw) return null;
  let readSectors = 0;
  let written = 0;
  let busy = 0;
  let found = false;
  for (const line of raw.split("\n")) {
    const f = line.trim().split(/\s+/);
    if (f.length < 14 || !WHOLE_DISK.test(f[2])) continue;
    found = true;
    readSectors += Number(f[5]) || 0;
    written += Number(f[9]) || 0;
    // Disks work in parallel; the busiest one is how busy the storage is.
    busy = Math.max(busy, Number(f[12]) || 0);
  }
  return found ? { read_sectors: readSectors, written_sectors: written, busy_ms: busy } : null;
}

/**
 * Bytes in and out over the server's real interfaces. Loopback and Docker's own
 * bridges and veth pairs are left out: traffic between two containers is not
 * traffic to the outside, and counting it would double every request.
 */
async function network(p = PATHS) {
  const raw = await text(path.join(p.proc, "net/dev"));
  if (!raw) return null;
  let inBytes = 0;
  let outBytes = 0;
  for (const line of raw.split("\n").slice(2)) {
    const m = /^\s*([^:]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    const name = m[1].trim();
    if (name === "lo" || /^(docker|br-|veth)/.test(name)) continue;
    const f = m[2].trim().split(/\s+/).map(Number);
    inBytes += f[0] || 0;
    outBytes += f[8] || 0;
  }
  return { in_bytes: inBytes, out_bytes: outBytes };
}

/** Established TCP connections, IPv4 and IPv6. */
async function connections(p = PATHS) {
  let count = 0;
  let readable = false;
  for (const file of ["net/tcp", "net/tcp6"]) {
    const raw = await text(path.join(p.proc, file));
    if (raw === null) continue;
    readable = true;
    for (const line of raw.split("\n").slice(1)) {
      if (line.trim().split(/\s+/)[3] === "01") count += 1;
    }
  }
  return readable ? count : null;
}

/** Every container's cgroup folder: systemd driver (docker-<id>.scope) or cgroupfs (docker/<id>). */
async function containerDirs(p = PATHS) {
  const out = [];
  const scan = async (dir, re) => {
    try {
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        const m = e.isDirectory() && re.exec(e.name);
        if (m) out.push({ id: m[1], dir: path.join(dir, e.name) });
      }
    } catch {
      /* @silent:teardown this layout is not the one the server uses */
    }
  };
  await scan(path.join(p.cgroup, "system.slice"), /^docker-([0-9a-f]{64})\.scope$/);
  await scan(path.join(p.cgroup, "docker"), /^([0-9a-f]{64})$/);
  return out;
}

const labelCache = new Map();

/** The compose service a container belongs to, from its own config file. */
async function serviceOf(id, p = PATHS) {
  if (labelCache.has(id)) return labelCache.get(id);
  let name = null;
  const raw = await text(path.join(p.docker, "containers", id, "config.v2.json"));
  if (raw) {
    try {
      const c = JSON.parse(raw);
      const labels = (c.Config && c.Config.Labels) || {};
      name = labels["com.docker.compose.service"] || String(c.Name || "").replace(/^\//, "") || null;
    } catch {
      name = null; /* @silent:parse a half-written config reads as unnamed */
    }
  }
  labelCache.set(id, name);
  return name;
}

const groupOf = (service) => {
  const g = GROUPS.find((x) => x.services.includes(service));
  return g ? g.key : "other";
};

/** CPU time (usec, cumulative) and memory less file cache (MB) of each group of containers. */
async function services(p = PATHS) {
  const dirs = await containerDirs(p);
  if (!dirs.length) return null;
  const out = {};
  for (const { id, dir } of dirs) {
    const key = groupOf(await serviceOf(id, p));
    const cpu = await text(path.join(dir, "cpu.stat"));
    const current = await text(path.join(dir, "memory.current"));
    const stat = await text(path.join(dir, "memory.stat"));
    const usec = cpu ? Number((/usage_usec\s+(\d+)/.exec(cpu) || [])[1]) || 0 : 0;
    let bytes = current ? Number(current.trim()) || 0 : 0;
    if (stat) {
      const file = (k) => Number((new RegExp(`^${k}\\s+(\\d+)`, "m").exec(stat) || [])[1]) || 0;
      bytes = Math.max(0, bytes - file("inactive_file"));
    }
    const g = out[key] || { cpu_usec: 0, memory_mb: 0, containers: 0 };
    g.cpu_usec += usec;
    g.memory_mb += Math.round(bytes / MB);
    g.containers += 1;
    out[key] = g;
  }
  return out;
}

async function cores(p = PATHS) {
  const raw = await text(path.join(p.proc, "stat"));
  const n = raw ? raw.split("\n").filter((l) => /^cpu\d+\s/.test(l)).length : 0;
  return n || Math.max(1, os.cpus().length);
}

async function load1m(p = PATHS) {
  const raw = await text(path.join(p.proc, "loadavg"));
  const n = raw ? Number(raw.split(/\s+/)[0]) : NaN;
  return Number.isFinite(n) ? n : os.loadavg()[0];
}

/** One reading of everything: counters to diff, gauges as they stand. */
async function read(p = PATHS) {
  const [cpu, mem, dsk, io, net, tcp, svc, n, load] = await Promise.all([
    cpuTimes(p), memory(p), disk(p), diskIo(p), network(p), connections(p), services(p), cores(p), load1m(p),
  ]);
  return { at: Date.now(), cores: n, load_1m: load, cpu, memory: mem, disk: dsk, io, net, tcp, services: svc };
}

const share = (part, whole) => (whole > 0 ? Math.max(0, Math.min(100, (part * 100) / whole)) : null);
const round2 = (n) => (n === null || n === undefined ? null : Math.round(n * 100) / 100);
/** A counter that went backwards was reset (a reboot, a restarted container): no rate for it. */
const delta = (a, b) => (a === undefined || b === undefined || b < a ? null : b - a);
const perMinute = (n, seconds) => (n === null || !(seconds > 0) ? null : Math.round((n * 60) / seconds));

/** What happened between two readings, every amount scaled to a minute. */
function rates(before, now) {
  const seconds = (now.at - before.at) / 1000;
  const out = {
    cores: now.cores,
    load_1m: round2(now.load_1m),
    cpu_busy_pct: null,
    cpu_steal_pct: null,
    cpu_iowait_pct: null,
    memory: now.memory,
    disk: now.disk,
    disk_read_kb: null,
    disk_written_kb: null,
    disk_busy_pct: null,
    network_in_kb: null,
    network_out_kb: null,
    tcp: now.tcp,
  };
  const svc = {};
  if (!(seconds > 0)) return { host: out, services: svc, seconds };
  if (before.cpu && now.cpu) {
    const total = delta(before.cpu.total, now.cpu.total);
    if (total) {
      out.cpu_busy_pct = round2(share(delta(before.cpu.busy, now.cpu.busy) ?? 0, total));
      out.cpu_steal_pct = round2(share(delta(before.cpu.steal, now.cpu.steal) ?? 0, total));
      out.cpu_iowait_pct = round2(share(delta(before.cpu.iowait, now.cpu.iowait) ?? 0, total));
    }
  }
  if (before.io && now.io) {
    const r = delta(before.io.read_sectors, now.io.read_sectors);
    const w = delta(before.io.written_sectors, now.io.written_sectors);
    const b = delta(before.io.busy_ms, now.io.busy_ms);
    out.disk_read_kb = perMinute(r === null ? null : (r * 512) / 1024, seconds);
    out.disk_written_kb = perMinute(w === null ? null : (w * 512) / 1024, seconds);
    out.disk_busy_pct = b === null ? null : round2(share(b, seconds * 1000));
  }
  if (before.net && now.net) {
    const i = delta(before.net.in_bytes, now.net.in_bytes);
    const o = delta(before.net.out_bytes, now.net.out_bytes);
    out.network_in_kb = perMinute(i === null ? null : i / 1024, seconds);
    out.network_out_kb = perMinute(o === null ? null : o / 1024, seconds);
  }
  if (before.services && now.services) {
    const machineUsec = seconds * 1e6 * now.cores;
    for (const [key, g] of Object.entries(now.services)) {
      const was = before.services[key];
      const used = was ? delta(was.cpu_usec, g.cpu_usec) : null;
      svc[key] = {
        cpu_pct: used === null ? null : round2(share(used, machineUsec)),
        memory_mb: g.memory_mb,
        containers: g.containers,
      };
    }
  }
  return { host: out, services: svc, seconds: Math.round(seconds) };
}

/** `nice -n 19 ionice -c3 <cmd>`, each part only if this image has it. */
let wrappers = null;
function lowPriority(argv) {
  if (wrappers === null) {
    const has = (name) => ["/usr/bin", "/bin", "/usr/sbin", "/sbin"].some((d) => require("node:fs").existsSync(path.join(d, name)));
    wrappers = [...(has("nice") ? ["nice", "-n", "19"] : []), ...(has("ionice") ? ["ionice", "-c3"] : [])];
  }
  const all = [...wrappers, ...argv];
  return [all[0], all.slice(1)];
}

/** Bytes under a folder on its own filesystem, or null when it is not there. */
function sizeOf(dir) {
  return new Promise((resolve) => {
    fs.access(dir)
      .then(() => {
        // -x: never cross into a mounted container filesystem, or every running
        // container's whole tree would be counted again under images.
        const [cmd, args] = lowPriority(["du", "-skx", dir]);
        execFile(cmd, args, { timeout: 10 * 60_000, maxBuffer: 1 << 20 }, (err, stdout) => {
          const kb = Number(String(stdout || "").trim().split(/\s+/)[0]);
          resolve(Number.isFinite(kb) && (!err || kb > 0) ? kb * 1024 : null);
        });
      })
      .catch(() => resolve(null));
  });
}

/** The Docker volumes holding the database, and every other volume. */
async function volumes(p = PATHS) {
  const base = path.join(p.docker, "volumes");
  let entries;
  try {
    entries = await fs.readdir(base, { withFileTypes: true });
  } catch {
    return { database_files: null, other_volumes: null };
  }
  let db = 0;
  let other = 0;
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const n = await sizeOf(path.join(base, e.name));
    if (n === null) continue;
    if (/pgdata/.test(e.name)) db += n;
    else other += n;
  }
  return { database_files: db, other_volumes: other };
}

const sum = (...xs) => (xs.every((x) => x === null) ? null : xs.reduce((a, x) => a + (x || 0), 0));

/** What fills the disk. Slow (du), so hourly, at the lowest priority. */
async function uses(p = PATHS) {
  const [documents, backups, media, uploads, appLogs, systemLogs, vols, containerLogs, overlay, image, buildkit] = [
    await sizeOf(path.join(p.app, "data/vault")),
    await sizeOf(path.join(p.app, "data/backups")),
    await sizeOf(path.join(p.app, "media")),
    await sizeOf(path.join(p.app, "uploads")),
    await sizeOf(path.join(p.app, "logs")),
    await sizeOf(p.log),
    await volumes(p),
    await sizeOf(path.join(p.docker, "containers")),
    await sizeOf(path.join(p.docker, "overlay2")),
    await sizeOf(path.join(p.docker, "image")),
    await sizeOf(path.join(p.docker, "buildkit")),
  ];
  return {
    documents,
    backups,
    uploads: sum(media, uploads),
    app_logs: appLogs,
    system_logs: systemLogs,
    database_files: vols.database_files,
    other_volumes: vols.other_volumes,
    container_logs: containerLogs,
    images: sum(overlay, image, buildkit),
  };
}

async function facts(p = PATHS) {
  const raw = await text(p.osRelease);
  const m = raw && /^PRETTY_NAME="?([^"\n]+)"?/m.exec(raw);
  const up = await text(path.join(p.proc, "uptime"));
  const upSeconds = up ? Number(up.split(/\s+/)[0]) : os.uptime();
  const cpus = os.cpus();
  return {
    os: m ? m[1] : null,
    kernel: os.release(),
    cpu_model: cpus[0] ? cpus[0].model.replace(/\s+/g, " ").trim() : null,
    up_since: new Date(Date.now() - upSeconds * 1000).toISOString(),
  };
}

/** Write the reading where the worker looks, atomically. */
async function write(doc, p = PATHS) {
  await fs.mkdir(p.out, { recursive: true });
  const target = path.join(p.out, "host-stats.json");
  const tmp = path.join(p.out, `.host-stats.${process.pid}.tmp`);
  await fs.writeFile(tmp, JSON.stringify(doc, null, 1));
  await fs.chmod(tmp, 0o644).catch(() => {
    /* @silent:teardown a filesystem without modes is still readable */
  });
  await fs.rename(tmp, target);
  return target;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loop({ once = false, p = PATHS } = {}) {
  let previous = await read(p);
  await sleep(1000);
  let lastUses = null;
  let lastUsesAt = null;
  let usesRunning = false;
  for (;;) {
    const now = await read(p);
    const r = rates(previous, now);
    previous = now;
    // Folder sizes in the background: a slow du must never hold up the minute.
    if (!usesRunning && (!lastUsesAt || Date.now() - lastUsesAt >= USES_EVERY_MS)) {
      usesRunning = true;
      const measuring = uses(p)
        .then((u) => {
          lastUses = u;
          lastUsesAt = Date.now();
        })
        .catch((err) => console.error(`[host-collector] sizes not measured: ${err.message}`))
        .finally(() => {
          usesRunning = false;
        });
      if (once) await measuring;
    }
    try {
      await write(
        {
          version: 1,
          taken_at: new Date(now.at).toISOString(),
          seconds: r.seconds,
          host: r.host,
          services: r.services,
          uses: lastUses,
          uses_at: lastUsesAt ? new Date(lastUsesAt).toISOString() : null,
          facts: await facts(p),
        },
        p,
      );
    } catch (err) {
      console.error(`[host-collector] could not write: ${err.message}`);
    }
    if (once) return;
    await sleep(EVERY_MS - (Date.now() % EVERY_MS) + 2000);
  }
}

if (require.main === module) {
  loop({ once: process.argv.includes("--once") }).catch((err) => {
    console.error(`[host-collector] stopped: ${err.stack || err.message}`);
    process.exit(1);
  });
}

module.exports = { GROUPS, PATHS, cpuTimes, memory, disk, diskIo, network, connections, services, read, rates, uses, facts, write, groupOf, loop };

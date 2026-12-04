/**
 * The ops server's watch service (doc/OPS_ADMIN_CONSOLE.md).
 *
 * When the console is served from the ops server, /watch/ beside it answers
 * "is the main server up, which backups are held here, how did the last
 * restore test go" without the main server. It wants a pass, not the console's
 * sign-in, because signing in needs the main server:
 *
 *   - every normal session asks the main server for one (30 days) and keeps it;
 *   - without one, a one-time link printed on the ops server is exchanged for a
 *     7-day pass (owner's choice, 3 Dec 2026).
 *
 * Served from the main server (its fallback copy), there is no watch service:
 * VITE_OPS_WATCH_BASE is empty and the Ops Server page says so.
 */
import { api, can, session } from "./api";

const BASE = (import.meta.env.VITE_OPS_WATCH_BASE || "").replace(/\/+$/, "");
const KEY = "praxis_pc_watch_pass";
/** A pass is renewed from the main server once a day while it is up. */
const RENEW_MS = 24 * 3_600_000;

export type WatchPass = { pass: string; expires_at: string; fetched_at: string };

export type WatchTarget = { key: string; name: string; ok: boolean; ms: number | null; detail: string | null; down_since: string | null };
export type WatchSet = { id: string; tier: string; status: string; at: string | null };
export type WatchOverview = {
  checked_at: string;
  pass: { name: string | null; email: string | null; expires_at: string };
  main: { checked_at: string | null; fresh: boolean; targets: WatchTarget[] } | null;
  backups: {
    sets: WatchSet[] | null;
    set_count: number | null;
    latest: WatchSet | null;
    documents: number | null;
    latest_document: string | null;
    bytes_held: number | null;
    measured_at: string | null;
    free_bytes: number | null;
    agent: { last_cycle_at: string; fresh: boolean; last_report_at: string | null; pull_failures: number; pull_failing_since: string | null } | null;
  };
  restore_test: {
    set_id: string;
    ok: boolean;
    started_at: string | null;
    finished_at: string | null;
    databases: number;
    tables: number;
    rows_checked: number;
    mismatches: number;
    restore_errors: number;
    error: string | null;
  } | null;
  /** The live copy (doc/STANDBY.md): null until the standby agent has reported. */
  standby?: WatchStandby | null;
  restore: { available: boolean };
};

export type WatchStandbyDb = {
  db: string;
  level: "ok" | "behind" | "broken" | "copying";
  says: string;
  lag_seconds: number | null;
  lag_bytes: number | null;
  tables_total: number | null;
  tables_ready: number | null;
  deferred: number;
  stale: boolean;
};

export type WatchStandby = {
  at: string | null;
  fresh: boolean;
  role: "standby" | "active";
  main_reachable: boolean | null;
  databases: WatchStandbyDb[];
  app: { up: boolean; commit: string | null; standby: boolean } | null;
  build: { built: string | null; building: string | null; failed: string | null } | null;
  settings_error: string | null;
  problems: string[];
  history: { at: string | null; event: string; ms: number | null; reason: string | null }[];
};

export class WatchError extends Error {
  code?: string;
  status?: number;
}

/** True when this console has a watch service beside it (the ops server's build). */
export function watchAvailable(): boolean {
  return !!BASE;
}

export function storedPass(): WatchPass | null {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "null") as WatchPass | null;
    if (!p || !p.pass || new Date(p.expires_at).getTime() <= Date.now()) return null;
    return p;
  } catch {
    return null;
  }
}

function keep(pass: string, expires_at: string) {
  localStorage.setItem(KEY, JSON.stringify({ pass, expires_at, fetched_at: new Date().toISOString() }));
}

export function forgetPass() {
  localStorage.removeItem(KEY);
}

/**
 * Ask the main server for a pass when this device has none, or one more than
 * a day old. Quiet by design: a console without a watch service, a person
 * without Monitoring, or a main server without its backup key all just mean
 * no pass, and the Ops Server page explains whichever it is.
 */
export async function renewPass(force = false): Promise<void> {
  if (!BASE || !session.token || !can("ops.read")) return;
  const have = storedPass();
  if (!force && have && Date.now() - new Date(have.fetched_at).getTime() < RENEW_MS) return;
  try {
    const r = await api<{ pass: string | null; expires_at: string | null }>("/ops/watch-pass");
    if (r.pass && r.expires_at) keep(r.pass, r.expires_at);
  } catch {
    /* @silent:teardown: the pass is a convenience for a later outage; the
       screen that needs it says when it is missing */
  }
}

async function call<T>(path: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, init);
  } catch {
    const e = new WatchError("The ops server is not answering either.");
    e.code = "OPS_UNREACHABLE";
    throw e;
  }
  const txt = await res.text();
  let json: { data?: T; error?: { code?: string; message?: string } } | null = null;
  try {
    json = txt ? JSON.parse(txt) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const e = new WatchError((json && json.error && json.error.message) || `The ops server answered ${res.status}.`);
    e.code = json && json.error ? json.error.code : undefined;
    e.status = res.status;
    throw e;
  }
  return (json ? json.data : null) as T;
}

export async function watchOverview(): Promise<WatchOverview> {
  const p = storedPass();
  if (!p) {
    const e = new WatchError("This device has no pass for the ops server.");
    e.code = "PASS_REQUIRED";
    throw e;
  }
  try {
    return await call<WatchOverview>("/overview", { headers: { Accept: "application/json", Authorization: "Bearer " + p.pass } });
  } catch (e) {
    if (e instanceof WatchError && e.code === "PASS_INVALID") forgetPass();
    throw e;
  }
}

/** A one-time link from the ops server, exchanged for this device's pass. */
export async function redeemLink(link: string): Promise<void> {
  const r = await call<{ pass: string; expires_at: string }>("/redeem", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ link }),
  });
  keep(r.pass, r.expires_at);
}

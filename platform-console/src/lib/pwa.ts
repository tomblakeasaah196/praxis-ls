/**
 * The console as an installed app (owner, 3 Dec 2026: "Build this to be a PWA
 * please. So it can run notifications").
 *
 * Three jobs, each small:
 *   - keep the service worker registered and say when a new version is ready
 *     (the person chooses when to reload; nothing reloads under them);
 *   - remember the browser's install offer so the console can show its own
 *     Install button instead of waiting for the browser's;
 *   - register THIS device for alerts with /api/platform/push/subscribe, so a
 *     notification written for this user also reaches the phone in a pocket.
 *
 * iPhones only allow alerts for an app added to the Home Screen, so `pushState`
 * says "install first" there rather than offering a switch that cannot work.
 */
import { useEffect, useState } from "react";
import { registerSW } from "virtual:pwa-register";
import { api, session } from "@/lib/api";
import { reportCaught } from "./error-reporting";

/* ── Service worker and updates ─────────────────────────────────────────── */

type Listener = () => void;
const listeners = new Set<Listener>();
const state = { needRefresh: false, canInstall: false };
let applyUpdate: ((reload?: boolean) => Promise<void>) | null = null;
let installEvent: (Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }) | null = null;

function emit() {
  listeners.forEach((l) => l());
}

const WORKER_URL = "/sw.js";
const REGISTER_RETRY_MS = 15_000;
const COULD_NOT_FETCH = /fetching the script|load failed/i;

/** A console left open for days still learns about a deploy: check hourly. */
function checkHourly(reg: ServiceWorkerRegistration) {
  setInterval(() => void reg.update().catch(() => undefined), 60 * 60 * 1000);
}

async function workerIsServed(): Promise<boolean> {
  try {
    const res = await fetch(WORKER_URL, { cache: "no-store" });
    return res.ok && /javascript/i.test(res.headers.get("content-type") || "");
  } catch {
    /* @silent:teardown — it did not arrive, which is the answer */
    return false;
  }
}

/**
 * The worker did not register: once more, then decide whose problem it is.
 *
 * Fault e659612c (24/12/2026), "Cannot read properties of undefined (reading
 * 'waiting')": a browser with workers switched off answers `register()` with
 * nothing, and the library reads that nothing. Not a bug of ours. Nor is a
 * browser that says it could not fetch a file the page itself can fetch. The
 * tenant app has the same rule (client/src/lib/pwa-update.ts).
 */
async function registerAgain() {
  const refused = () => console.info("[pwa] this browser does not allow a service worker: no notifications here");
  try {
    const reg = (await navigator.serviceWorker.register(WORKER_URL, { scope: "/" })) as ServiceWorkerRegistration | undefined;
    if (reg) checkHourly(reg);
    else refused();
  } catch (err) {
    if (COULD_NOT_FETCH.test(String((err as Error)?.message)) && (await workerIsServed())) refused();
    else reportCaught(err instanceof Error ? err : new Error(String(err)), "service worker registration");
  }
}

export function startPwa() {
  if (!("serviceWorker" in navigator)) return;
  applyUpdate = registerSW({
    immediate: true,
    onNeedRefresh() {
      state.needRefresh = true;
      emit();
    },
    onRegisteredSW(_url, reg) {
      if (reg) checkHourly(reg);
    },
    // Reported since 08/12/2026: no worker means no alerts on this device.
    onRegisterError(err) {
      if ((err as { name?: string } | null)?.name === "SecurityError") return;
      window.setTimeout(() => void registerAgain(), REGISTER_RETRY_MS);
    },
  });
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvent = e as typeof installEvent;
    state.canInstall = true;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    installEvent = null;
    state.canInstall = false;
    emit();
  });
}

export function usePwa() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return {
    needRefresh: state.needRefresh,
    canInstall: state.canInstall,
    reload: () => void applyUpdate?.(true),
    dismissUpdate: () => {
      state.needRefresh = false;
      emit();
    },
    install: async () => {
      if (!installEvent) return;
      await installEvent.prompt();
      await installEvent.userChoice.catch(() => undefined);
      installEvent = null;
      state.canInstall = false;
      emit();
    },
  };
}

/* ── Alerts on this device ──────────────────────────────────────────────── */

export type PushState =
  | "unsupported" // this browser cannot receive Web Push at all
  | "install-first" // an iPhone or iPad outside the Home Screen app
  | "blocked" // the person (or the browser) refused permission
  | "not-configured" // the server has no VAPID key yet (Integrations, Push)
  | "off"
  | "on";

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

function supported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

export async function pushState(): Promise<PushState> {
  if (isIos() && !isStandalone()) return "install-first";
  if (!supported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const sub = await currentSubscription().catch(() => null);
  if (sub && Notification.permission === "granted") return "on";
  const { public_key } = await api<{ public_key: string | null }>("/push/key").catch(() => ({ public_key: null }));
  return public_key ? "off" : "not-configured";
}

function keyBytes(base64url: string): Uint8Array {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Ask permission, subscribe this browser, and tell the server. */
export async function turnAlertsOn(): Promise<PushState> {
  const { public_key } = await api<{ public_key: string | null }>("/push/key");
  if (!public_key) return "not-configured";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "blocked" : "off";
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(public_key).buffer as ArrayBuffer });
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await api("/push/subscribe", { method: "POST", body: { endpoint: json.endpoint, keys: json.keys } });
  return "on";
}

export async function turnAlertsOff(): Promise<PushState> {
  const sub = await currentSubscription();
  if (sub) {
    await api("/push/unsubscribe", { method: "POST", body: { endpoint: sub.endpoint } }).catch(() => undefined);
    await sub.unsubscribe().catch(() => false);
  }
  return "off";
}

/**
 * On every start: if this device is subscribed, tell the server again. A
 * subscription the server pruned (a rotated key, a gone endpoint) comes back
 * this way the next time the console is opened, instead of going quiet.
 */
export async function resyncAlerts() {
  if (!session.token || !supported() || Notification.permission !== "granted") return;
  const sub = await currentSubscription().catch(() => null);
  if (!sub) return;
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  // A failed resync means this device silently stops getting alerts, so a
  // failure on our side is reported (refusals and offline are left out).
  await api("/push/subscribe", { method: "POST", body: { endpoint: json.endpoint, keys: json.keys } }).catch((e) =>
    reportCaught(e, "push resync"),
  );
}

/**
 * Staff profiles (platform migration 0131): a photo, a job title shown under
 * the person's name instead of their role, and how to reach them.
 *
 * Kept out of lib/api.ts on purpose: that file is the sign-in client, and the
 * profile is a feature that only needs to call it.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { api, saveSession, session } from "./api";
import type { PlatformUser } from "./types";

/**
 * The API's limits (src/modules/platform/platform.validator.js PROFILE_LIMITS),
 * so a field cannot be typed past what Save would refuse. Held equal by
 * tests/unit/platform-user-profile.test.js.
 */
export const PROFILE_LIMITS = {
  JOB_TITLE_MAX: 80,
  PHONE_MAX: 32,
  ADDRESS_MAX: 300,
  TIME_ZONE_MAX: 64,
} as const;

export type ProfilePatch = {
  full_name?: string;
  job_title?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  address?: string | null;
  time_zone?: string | null;
};

/* ── Me ──────────────────────────────────────────────────────────────────── */

/**
 * The signed-in person, shared by the bottom card and the Edit Profile window,
 * so a save shows on the card at once. Starts from the session's copy and is
 * refreshed from the server once per page load, because a session saved before
 * profiles existed has no job title or photo in it.
 */
const listeners = new Set<() => void>();
let me: PlatformUser | null = session.user;
let fetched = false;

function publish(next: PlatformUser) {
  // Capabilities come from sign-in, not from this read: keep them.
  me = { ...(session.user || {}), ...next, capabilities: session.user?.capabilities ?? next.capabilities } as PlatformUser;
  if (session.token) saveSession(session.token, session.refresh, me);
  listeners.forEach((l) => l());
}

/** Follow a sign-in or sign-out that happened since `me` was last read. */
function current(): PlatformUser | null {
  if ((me?.platform_user_id ?? null) !== (session.user?.platform_user_id ?? null)) {
    me = session.user;
    fetched = false;
  }
  return me;
}

export function useMe(): PlatformUser | null {
  const value = useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, current);
  useEffect(() => {
    if (fetched || !session.token) return;
    fetched = true;
    api<PlatformUser>("/me/profile").then(publish).catch(() => {
      fetched = false; // the card keeps what the session had; try again next mount
    });
  }, []);
  return value;
}

export const updateMyProfile = (body: ProfilePatch) =>
  api<PlatformUser>("/me/profile", { method: "PATCH", body }).then((u) => {
    publish(u);
    return u;
  });

export const clearMyAvatar = () =>
  api<PlatformUser>("/me/avatar", { method: "DELETE" }).then((u) => {
    publish(u);
    return u;
  });

/** After a photo upload: the server's row is the truth. */
export function setMe(u: PlatformUser) {
  if (u.platform_user_id === session.user?.platform_user_id) publish(u);
}

/** Your Profile window: opened from the account menu, drawn by the frame. */
const editorListeners = new Set<() => void>();
let editorOpen = false;
function setEditor(v: boolean) {
  editorOpen = v;
  editorListeners.forEach((l) => l());
}
export const openMyProfile = () => setEditor(true);
export const closeMyProfile = () => setEditor(false);
export function useMyProfileEditor(): boolean {
  return useSyncExternalStore((l) => {
    editorListeners.add(l);
    return () => editorListeners.delete(l);
  }, () => editorOpen);
}

/* ── Someone else (Users, users.write) ──────────────────────────────────── */

export const updateUserProfile = (id: string, body: ProfilePatch & { role?: string; is_active?: boolean }) =>
  api<PlatformUser>(`/users/${encodeURIComponent(id)}`, { method: "PATCH", body });

export const clearUserAvatar = (id: string) =>
  api<PlatformUser>(`/users/${encodeURIComponent(id)}/avatar`, { method: "DELETE" });

/** Where a person's photo is uploaded: yours, or (users.write) anyone's. */
export const avatarPath = (id: string) =>
  id === session.user?.platform_user_id ? "/me/avatar" : `/users/${encodeURIComponent(id)}/avatar`;

/**
 * Upload a photo with a real percentage. fetch() cannot report upload
 * progress, so this is the one XMLHttpRequest in the console. A cheap
 * authenticated read first lets api() renew an expired access token, because
 * this request cannot retry the way api() does.
 */
export async function uploadAvatar(id: string, file: Blob, onProgress: (pct: number) => void): Promise<PlatformUser> {
  await api("/me/profile");
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", session.base + avatarPath(id));
    xhr.setRequestHeader("Accept", "application/json");
    if (session.token) xhr.setRequestHeader("Authorization", "Bearer " + session.token);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onerror = () => reject(new Error("The upload did not reach the server."));
    xhr.onload = () => {
      let body: { data?: PlatformUser; error?: { message?: string } } | null = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && body?.data) {
        onProgress(100);
        resolve(body.data);
      } else {
        reject(new Error(body?.error?.message || `Upload failed (${xhr.status})`));
      }
    };
    const form = new FormData();
    form.append("file", file, "avatar.jpg");
    xhr.send(form);
  });
}

/* ── Photos ─────────────────────────────────────────────────────────────── */

/**
 * A photo as an object URL. The read is signed in, which an <img src> cannot
 * be, so it is fetched to a blob the way support attachments are. One URL per
 * person and photo version for the life of the tab: the Users list and the card
 * share it instead of each fetching it.
 */
const photoCache = new Map<string, Promise<string | null>>();

function photoUrl(u: Pick<PlatformUser, "platform_user_id" | "avatar_updated_at">): Promise<string | null> {
  const key = `${u.platform_user_id}@${u.avatar_updated_at || ""}`;
  let hit = photoCache.get(key);
  if (!hit) {
    const headers: Record<string, string> = { Accept: "image/*" };
    if (session.token) headers["Authorization"] = "Bearer " + session.token;
    const v = encodeURIComponent(u.avatar_updated_at || "");
    // Your own photo through /me (no capability needed); a colleague's needs users.read.
    const mine = u.platform_user_id === session.user?.platform_user_id;
    const where = mine ? "/me/avatar" : `/users/${encodeURIComponent(u.platform_user_id)}/avatar`;
    hit = fetch(`${session.base}${where}?v=${v}`, { headers })
      .then(async (res) => (res.ok ? URL.createObjectURL(await res.blob()) : null))
      .catch(() => null);
    photoCache.set(key, hit);
  }
  return hit;
}

/** The photo for a person, or null while loading and when there is none. */
export function usePhoto(u: Pick<PlatformUser, "platform_user_id" | "avatar_updated_at" | "has_avatar"> | null | undefined) {
  const [url, setUrl] = useState<string | null>(null);
  const id = u?.platform_user_id;
  const version = u?.avatar_updated_at;
  const has = !!u?.has_avatar;
  useEffect(() => {
    if (!id || !has) {
      setUrl(null);
      return;
    }
    let live = true;
    void photoUrl({ platform_user_id: id, avatar_updated_at: version ?? null }).then((x) => live && setUrl(x));
    return () => {
      live = false;
    };
  }, [id, version, has]);
  return url;
}

/* ── Words ──────────────────────────────────────────────────────────────── */

/** "PLATFORM_ROOT_ADMIN" as people say it: "Root Admin". */
export function roleName(role?: string | null): string {
  if (!role) return "";
  return String(role)
    .replace(/^PLATFORM_/, "")
    .toLowerCase()
    .split("_")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** Under a name: what they do, or their role until they have said. */
export const subtitleFor = (u: Pick<PlatformUser, "job_title" | "role"> | null | undefined) =>
  (u?.job_title || "").trim() || roleName(u?.role);

/** Every time zone this browser knows, for the picker. */
export function timeZones(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (k: string) => string[] };
  const list = typeof intl.supportedValuesOf === "function" ? intl.supportedValuesOf("timeZone") : [];
  return list.length ? list : ["Africa/Douala", "Africa/Lagos", "Europe/London", "Europe/Paris", "UTC"];
}

/** The local time in a zone right now, "14:05", or "" for a zone this browser cannot read. */
export function localTime(zone?: string | null): string {
  if (!zone) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(new Date());
  } catch {
    return "";
  }
}

/** A WhatsApp chat link for a number, or null when it has too few digits to be one. */
export function whatsappLink(n?: string | null): string | null {
  const digits = String(n || "").replace(/\D/g, "");
  return digits.length >= 6 ? `https://wa.me/${digits}` : null;
}

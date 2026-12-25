/**
 * The name Praxis gives a device by itself, in the reader's language.
 *
 * "Chrome on Windows" is read off the browser and stored as it is said in
 * English, on a session by the server and on a passkey by this app
 * (`deviceLabel`). Only those exact names are said again in French; a name a
 * person chose is theirs and never changes.
 */
import { tr, tv } from "@/lib/i18n";

const OWN = /^(Edge|Opera|Firefox|Chrome|Safari) on (iPhone|iPad|Android|macOS|Windows|ChromeOS|Linux)$/;

export function deviceInWords(name: string): string {
  const own = OWN.exec(name);
  if (own) return tv("{{browser}} on {{system}}", { browser: own[1], system: own[2] });
  return name === "This device" || name === "Phone" ? tr(name) : name;
}

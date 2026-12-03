import { ApiError } from "@/lib/api";

/**
 * The words a failure shows in a toast.
 *
 * A form the server refused names the field and what it still needs, such as
 * "Password: at least 8 characters, a symbol", instead of the server's
 * catch-all "Invalid request body". On 3 Dec 2026 a new staff user was refused
 * twice with only that sentence on screen, while the answer (which field, and
 * why) was already in the response.
 */
export function failMessage(e: unknown): string {
  if (!(e instanceof Error)) return "Something went wrong";
  if (e instanceof ApiError && e.fields && !e.reauth) {
    const parts = Object.entries(e.fields)
      .filter(([, msgs]) => Array.isArray(msgs) && msgs.length > 0)
      .map(([key, msgs]) => `${fieldLabel(key)}: ${msgs.join(", ")}`);
    if (parts.length) return parts.join(". ");
  }
  return e.message;
}

/** `full_name` reads as "Full name". */
function fieldLabel(key: string): string {
  const s = key.replace(/_/g, " ").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "This field";
}

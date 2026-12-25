/**
 * The keys as THIS computer writes them. Praxis listens for Command and Ctrl
 * alike, so nothing else depends on it; but a tooltip that says "⌘K" to a
 * person on Windows names a key their keyboard does not have.
 */
export const isApple = (): boolean =>
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** What opens search from anywhere. */
export const searchKeys = (): string => (isApple() ? "⌘K" : "Ctrl+K");

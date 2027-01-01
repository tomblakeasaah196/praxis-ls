/**
 * Toast — transient confirmation or failure notice for an action.
 *
 * WHY IT EXISTS (F13). The audit counted THREE live regions in ~40,000 lines,
 * and noted that "async success/failure is announced nowhere". A user who saves
 * a journal entry gets a modal close and a row appearing; a screen-reader user
 * gets silence, and cannot tell a successful post from one that quietly failed.
 * In a ledger that is not a polish issue.
 *
 * The region is `aria-live="polite"` with `role="status"` for success and
 * `role="alert"` (assertive) for errors — success should not interrupt what the
 * user is reading, a failure should.
 *
 * NOT A REPLACEMENT FOR INLINE ERRORS. A toast disappears; anything the user
 * must act on belongs where the problem is — a field `error` (F4) or an
 * `ErrorState` in the panel. Use a toast for "done" and for failures the user
 * cannot fix in place ("Export failed — the report timed out").
 *
 * @example  // once, near the app root
 * <ToastProvider>{children}</ToastProvider>
 *
 * @example  // anywhere below it
 * const toast = useToast();
 * await tenant("/clients", { method: "POST", body });
 * toast.success("Client created");
 * // …
 * catch (e) { toast.error(errMsg(e)); }
 *
 * BEST PRACTICE. One short line, past tense, naming what happened ("Invoice
 * posted"), not the mechanism ("Success"). Errors get a longer timeout than
 * successes because they need reading. Never put a control inside a toast that
 * exists nowhere else — it will time out before a keyboard user reaches it.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { XIcon } from "@/components/ui/icons";
import { TopLayer } from "@/components/ui/top-layer";
import { usePopupPlace } from "@/lib/popup-place";
import { tr } from "@/lib/i18n";

export type ToastTone = "success" | "error" | "info";

/**
 * An optional "Open" on an info toast — the same place the bell's row opens,
 * so it is never a control that exists nowhere else (see the header).
 */
export type ToastOpen = { label: string; onOpen: () => void };

type Toast = { id: number; tone: ToastTone; message: string; open?: ToastOpen };

/** `duration` (ms) for a heads-up that must outlast the default five
 *  seconds; the returned id dismisses it early. */
type InfoOpts = { open?: ToastOpen; duration?: number };

type ToastApi = {
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string, opts?: InfoOpts) => number;
  dismiss: (id: number) => void;
};

const ToastContext = React.createContext<ToastApi | null>(null);

/** Errors linger: a failure needs reading, a confirmation does not. */
const TIMEOUT: Record<ToastTone, number> = {
  success: 4000,
  info: 5000,
  error: 8000,
};

/** The tint is laid OVER the card, as an image. As a background colour it replaced the card's own
 *  (`cn` keeps the last of two), so the page's words showed through the message. */
const TONE_CLASS: Record<ToastTone, string> = {
  success: "border-[rgb(var(--ok))]/40 [background-image:linear-gradient(rgb(var(--ok-fill)/0.12),rgb(var(--ok-fill)/0.12))]",
  error: "border-[rgb(var(--bad))]/40 [background-image:linear-gradient(rgb(var(--bad-fill)/0.12),rgb(var(--bad-fill)/0.12))]",
  info: "border-[rgb(var(--brand-blue))]/40 [background-image:linear-gradient(rgb(var(--brand-blue)/0.10),rgb(var(--brand-blue)/0.10))]",
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<Toast[]>([]);
  const nextId = React.useRef(0);
  const timers = React.useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const place = usePopupPlace();

  const dismiss = React.useCallback((id: number) => {
    setToasts((t) => t.filter((x) => x.id !== id));
    const handle = timers.current.get(id);
    if (handle) {
      clearTimeout(handle);
      timers.current.delete(id);
    }
  }, []);

  const push = React.useCallback(
    (tone: ToastTone, message: string, open?: ToastOpen, duration?: number) => {
      const id = nextId.current++;
      setToasts((t) => [...t, { id, tone, message, open }]);
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), duration && duration > 0 ? duration : TIMEOUT[tone]),
      );
      return id;
    },
    [dismiss],
  );

  // Clear pending timers on unmount so a dismiss cannot fire into a dead tree.
  React.useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  const api = React.useMemo<ToastApi>(
    () => ({
      success: (m) => push("success", m),
      error: (m) => push("error", m),
      info: (m, opts) => push("info", m, opts && opts.open, opts && opts.duration),
      dismiss,
    }),
    [push, dismiss],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/* The region is always mounted, not created with the first toast: a live
          region added to the DOM at the same moment as its content is not
          reliably announced. */}
      <TopLayer rank={1}>
      <div
        ref={place}
        aria-live="polite"
        aria-atomic="false"
        // `data-transient`: comes and goes by itself, so a Help Center picture
        // never catches it (scripts/guide/shoot.js hides every one).
        data-transient=""
        // Both sides are held on a phone: `w-full` with a right margin alone ran off the left edge.
        // A card at the foot of the screen lifts them above itself (`lib/toast-floor.ts`),
        // and an open window has them beside, above or in it, never on its buttons (`lib/popup-place.ts`).
        className="pointer-events-none fixed inset-x-4 bottom-[var(--toast-floor,1rem)] z-[60] flex flex-col gap-2 sm:left-auto sm:w-full sm:max-w-sm"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tone === "error" ? "alert" : "status"}
            className={cn(
              "pointer-events-auto flex items-start gap-3 rounded-lg border bg-card p-3 shadow-[var(--shadow-l)] animate-fade-in",
              TONE_CLASS[t.tone],
            )}
          >
            <p className="min-w-0 flex-1 text-sm text-foreground">
              {t.message}
            </p>
            {t.open ? (
              <button
                type="button"
                onClick={() => {
                  t.open?.onOpen();
                  dismiss(t.id);
                }}
                className="shrink-0 rounded-md px-1.5 text-sm font-medium text-primary-ink underline-offset-2 hover:underline"
              >
                {t.open.label}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label={tr("Dismiss notification")}
              className="shrink-0 rounded-md p-0.5 text-muted-foreground transition-colors hover:text-foreground"
            >
              <XIcon width={14} height={14} />
            </button>
          </div>
        ))}
      </div>
      </TopLayer>
    </ToastContext.Provider>
  );
}

/** The toast API, or null outside a provider: for a provider that may be
 *  mounted on its own (AuthProvider in its tests). */
export function useOptionalToast(): ToastApi | null {
  return React.useContext(ToastContext);
}

export function useToast(): ToastApi {
  const ctx = React.useContext(ToastContext);
  if (!ctx)
    throw new Error(
      "useToast must be used inside <ToastProvider>. Mount it once near the app root.",
    );
  return ctx;
}

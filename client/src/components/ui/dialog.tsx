/**
 * Dialog — the modal shell every write form and detail view opens into.
 *
 * WHY RADIX (audit F13). The previous hand-rolled `Modal` handled Escape and
 * body-scroll lock and nothing else:
 *
 *   - NO FOCUS TRAP. Tab moved focus behind the dialog, into the page the
 *     dialog was covering, while the backdrop still blocked the mouse. A
 *     keyboard user could tab into controls they could not see.
 *   - NO FOCUS RESTORATION. On close, focus was lost to <body> — so the next
 *     Tab started from the top of the document. WCAG 2.1 §2.4.3 (Focus Order).
 *   - The dialog was labelled with `aria-label={title}` while a visible <h2>
 *     carried the same text, and `description` was never associated at all.
 *
 * This affected every write form in the product. Radix solves exactly this set
 * correctly — trap, restore, `aria-labelledby`/`aria-describedby` wiring,
 * inert-ing the background, and Escape — and it is HEADLESS, so the visual
 * system below is unchanged. That is the whole reason the audit says adopt
 * Radix and NOT a styled kit: the look already exists and works.
 *
 * The API is deliberately identical to the old `Modal`, so the ~100 call sites
 * migrate by changing an import. Structure is the same three regions that made
 * tall content behave: a STICKY header (title + close + optional `headerRight`),
 * a SCROLLABLE body, and an optional STICKY `footer`. On mobile it is a bottom
 * sheet; on sm+ a centred dialog.
 *
 * @example
 * <Dialog open={open} onClose={() => setOpen(false)} title="New Client"
 *         description="Creates a master-data record."
 *         footer={<FormButtons busy={saving} onCancel={close} saveLabel="Create client" />}>
 *   <Field label="Name" required><Input … /></Field>
 * </Dialog>
 *
 * BEST PRACTICE. Give every dialog a `title` that names the OUTCOME ("Post
 * journal entry"), not the mechanism ("Form"). Put the primary action in
 * `footer` so it stays visible while the body scrolls — a Save button that
 * scrolls out of a 40-field form is how half-filled records happen. For a
 * destructive action set `destructive` so the confirm reads as a warning.
 * Do not nest dialogs; open the second from a row action after the first closes.
 *
 * WHAT WAS TYPED IS KEPT. An outside press, Escape and the X ask "Close without
 * saving?" when something typed would go with the window. Cancel and Save are the
 * form's own buttons: they call `onClose` and nothing is asked. A form writes no
 * code for this; see `dirty` and `lib/typed-window.ts`.
 */
import * as React from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { guardBack } from "@/lib/back-guard";
import { fromNotice } from "@/lib/overlay";
import { cn } from "@/lib/cn";
import { tr, tv } from "@/lib/i18n";
import { XIcon } from "@/components/ui/icons";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import { useOnTop } from "@/components/ui/on-top";
import { OutcomeRoad, type RoadLean } from "@/components/ui/road-scene";
import { roadOutcome } from "@/components/ui/road-outcome";
import { TypedWindowProvider, useTypedWindow } from "@/lib/typed-window";

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  headerRight,
  size = "md",
  placement = "center",
  bodyClassName,
  titleIcon,
  accent,
  dismissible = true,
  dirty,
  wrapTitle = false,
  overCall = false,
  scene,
  onOpenFocus,
}: {
  open: boolean;
  /** Closes it. An outside press, Escape and the X come here once nothing typed
   *  would be lost, or the person said to lose it. */
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  /** Sticky footer content (e.g. Cancel + Save). Rendered right-aligned. */
  footer?: React.ReactNode;
  /** Actions/status shown in the header, left of the close button. */
  headerRight?: React.ReactNode;
  size?: "md" | "lg" | "xl" | "wide" | "screen";
  /** Right-edge slide-over, retaining the same focus and dismissal behavior. */
  placement?: "center" | "right";
  bodyClassName?: string;
  /** Glyph shown left of the title — e.g. the warning mark on a destructive confirm. */
  titleIcon?: React.ReactNode;
  /**
   * Tints the dialog's top hairline and header so the WHOLE surface carries the
   * tone, not just the confirm button. `bad` is the brand red used for warnings;
   * `ok` is the LIVE-environment green, for a dialog whose destination is live.
   */
  accent?: "bad" | "warn" | "ok";
  /**
   * Clicking the backdrop / pressing Escape closes the dialog. Default true.
   *
   * Set false for a confirmation whose SENTENCE has to be read before the
   * answer — the one property `window.confirm` had that a dismissible modal
   * does not. The close button and Cancel still work, so there is never a trap.
   */
  dismissible?: boolean;
  /**
   * Would closing now lose something? Leave it out: the window watches its own
   * text boxes. Say it when the form knows better: `true` for a choice picked
   * from a list, `false` when what is in the boxes is already saved.
   */
  dirty?: boolean;
  /**
   * The title wraps onto a second line instead of ending in "…", as every
   * title does on a phone, where one line holds twenty letters. On a computer a
   * form's title is a name and can be cut; a confirmation's title is the
   * QUESTION, and "Replace this role's access with a cop…" asks nothing.
   * ConfirmDialog sets it.
   */
  wrapTitle?: boolean;
  /**
   * Asked FROM a call's screen (features/comms/call), which floats above every
   * window and fills a phone: without this the dialog opened underneath it.
   */
  overCall?: boolean;
  /**
   * A QUESTION, not a form: the picture of what it leads to (road-scene.tsx)
   * fills the top, the title and the text follow with no bands between them, and
   * there is no X, because the way out is one of the two buttons. Use
   * `<QuestionDialog>` or `<ConfirmDialog>`, which draw it.
   */
  scene?: React.ReactNode;
  /** Where the cursor goes when it opens, when that is not its first control. */
  onOpenFocus?: (e: Event) => void;
}) {
  // `wide` (1152px) is for dialogs whose body is a WIDE TABLE rather than a
  // form. At `xl` (768px) a seven-column register scrolls horizontally inside a
  // dialog that is itself centred in a 2560px viewport, which is the worst of
  // both — the reader loses the row while the screen sits half empty. Forms do
  // not want it: `max-w-lg` exists because a single-column form at 1152px is
  // unreadable, and that is still true.
  // `screen` is for something to LOOK AT, not read: a picture of a screen opened
  // from the Help Center (doc/HELP_CENTER.md decision 31) is only legible at the
  // size it was taken, which a 1152px dialog halves on a 1920 display.
  const width =
    size === "screen"
      ? "max-w-[96vw]"
      : size === "wide"
      ? "max-w-6xl"
      : size === "xl"
        ? "max-w-3xl"
        : size === "lg"
          ? "max-w-2xl"
          : scene
            ? "max-w-lg sm:max-w-[28.75rem]"
            : "max-w-lg";

  /* The drawer has its own width grammar — slimmer by default at every size,
   * because it is attached to an edge rather than floating in a field of
   * content: `max-w-sm` is its md default; the chart drawers of the
   * reconciliation sheet (MOD-76 §6.2) are the first callers to want more,
   * and previously pinning `max-w-sm` regardless of `size` was a bug they
   * would have had to hack around. Additive: the old call owes nothing. */
  const drawerWidth =
    size === "wide" || size === "screen"
      ? "max-w-4xl"
      : size === "xl"
        ? "max-w-3xl"
        : size === "lg"
          ? "max-w-2xl"
          : "max-w-sm";

  /**
   * Explicit focus restoration.
   *
   * This component's API is `open` / `onClose` rather than a `<Dialog.Trigger>`,
   * because ~100 existing call sites open their modal from state — a row click,
   * a command-palette action, a redirect. With no Trigger, Radix has nothing to
   * return focus TO except whatever `FocusScope` captured at mount, which is
   * exactly the case its default path is weakest at.
   *
   * So the opener is captured here and restored here: `onCloseAutoFocus`
   * suppresses Radix's own attempt (preventDefault) and this runs instead, which
   * makes the behaviour deterministic rather than dependent on what happened to
   * be focused when the portal mounted. WCAG 2.1 §2.4.3 — the failure being
   * fixed is the old Modal dropping focus to <body> on every close.
   */
  const openerRef = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    if (open) openerRef.current = document.activeElement as HTMLElement | null;
  }, [open]);

  const onTop = useOnTop();

  const { panelRef, hold, isTyped } = useTypedWindow();
  const [asking, setAsking] = React.useState(false);
  // A save that was under way may close the window behind the question.
  React.useEffect(() => { if (!open) setAsking(false); }, [open]);
  // The three ways out that are easy to take by accident all come through here.
  const unsaved = () => dirty ?? isTyped();
  const leave = () => {
    if (unsaved()) setAsking(true);
    else onClose();
  };
  // And the fourth, which takes the page behind the window too: the Back arrow.
  const unsavedRef = React.useRef(unsaved);
  unsavedRef.current = unsaved;
  const answerBack = React.useRef<((leave: boolean) => void) | null>(null);
  React.useEffect(() => {
    if (!open) return;
    const release = guardBack({
      unsaved: () => unsavedRef.current(),
      ask: () =>
        new Promise((answer) => {
          answerBack.current = answer;
          setAsking(true);
        }),
    });
    return () => {
      release();
      answerBack.current?.(false);
      answerBack.current = null;
    };
  }, [open]);
  const answer = (yes: boolean) => {
    const back = answerBack.current;
    answerBack.current = null;
    setAsking(false);
    if (back) back(yes);
    else if (yes) onClose();
  };

  const heading = (
    <>
      {/* Radix wires this to aria-labelledby. The old Modal duplicated
          the text into aria-label instead, so the accessible name and
          the visible heading were two separate strings that could drift. */}
      {/* The ⓘ is a SIBLING of the title, never a child of it. Nested,
          its aria-label joins the title's accessible name and the
          dialog announces as "New Client About New Client" (and every
          getByRole("dialog", { name }) in the suite stops matching). */}
      <div className="flex min-w-0 items-center gap-1.5">
        <RadixDialog.Title
          className={cn(
            scene ? "text-title font-semibold tracking-tight" : "text-h2 tracking-tight",
            "break-words [text-wrap:balance]",
            !wrapTitle && !scene && "sm:truncate",
          )}
        >
          {title}
        </RadixDialog.Title>
        {description ? (
          <InfoHint
            label={typeof title === "string" ? tv("About {{title}}", { title }) : tr("About this window")}
            side="bottom"
            iconSize={15}
            hiddenText={false}
          >
            {description}
          </InfoHint>
        ) : null}
      </div>
      {/*
        THE SUBTITLE BECAME AN ⓘ (guide §3.17).

        485 dialogs carried one of these, and a form's subtitle is read
        at most once: by the time somebody opens New Service Type for
        the second time, "A service you sell" is a line of grey text
        between them and the first field, on every single open, forever.

        `RadixDialog.Description` still renders, and still backs
        aria-describedby, so the dialog announces exactly as it did to
        a screen reader. It is only hidden from the EYE. That is the
        whole trick: sr-only, not deleted.
      */}
      {description && (
        <RadixDialog.Description className="sr-only">
          {description}
        </RadixDialog.Description>
      )}
    </>
  );

  return (
    <TypedWindowProvider value={hold}>
    <RadixDialog.Root open={open} onOpenChange={(next) => !next && leave()}>
      <RadixDialog.Portal container={onTop}>
        <RadixDialog.Overlay
          // The cursor stays in the box it is in: a press out here may end in
          // "Keep Editing", which goes back to it.
          onMouseDown={(e) => e.preventDefault()}
          className={cn("fixed inset-0 z-50 bg-black/40 backdrop-blur-sm animate-fade-in", overCall && "z-[80]")}
        />
        <RadixDialog.Content
          ref={panelRef}
          // A notice floating above the window (a toast, "New version available")
          // is not the page behind it: dismissing one keeps what was typed here.
          onPointerDownOutside={(e) => (!dismissible || fromNotice(e)) && e.preventDefault()}
          onInteractOutside={(e) => (!dismissible || fromNotice(e)) && e.preventDefault()}
          onEscapeKeyDown={(e) => !dismissible && e.preventDefault()}
          onOpenAutoFocus={onOpenFocus}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            const opener = openerRef.current;
            if (opener?.isConnected) opener.focus();
          }}
          // Radix inert-s the background rather than relying on aria-modal, but
          // several screen readers still switch to forms/browse mode off this
          // attribute, so it is stated explicitly.
          aria-modal="true"
          className={cn(
            // `overflow-clip`, not hidden: only the body below scrolls. A hidden
            // box can still be scrolled by script or by focus, which pushed the
            // title out of the window and left its lower half empty.
            "fixed z-50 flex w-full flex-col overflow-clip border outline-none shadow-[var(--shadow-l)]",
            scene ? "bg-card" : "bg-background",
            placement === "right"
              ? // Under the title bar, never at the top of the window: an installed
                // window's own buttons sit over that corner (index.css, --titlebar-h).
                cn("right-0 top-[var(--titlebar-h)] h-[calc(100dvh-var(--titlebar-h))] pt-[var(--below-titlebar-pad)]", drawerWidth)
              : // Centred, and never so tall that its top (and its close button)
                // reaches up under the title bar and the window's buttons.
                "left-1/2 -translate-x-1/2 bottom-0 max-h-[calc(100dvh-var(--titlebar-h)-0.5rem)] rounded-t-2xl sm:bottom-auto sm:top-1/2 sm:max-h-[calc(100dvh-2*var(--titlebar-h)-1rem)] sm:-translate-y-1/2",
            placement === "center" && (scene ? "sm:rounded-2xl" : "sm:rounded-lg"),
            placement === "center" && width,
            overCall && "z-[80]",
          )}
        >
          {accent && (
            <div
              aria-hidden
              className={cn(
                "h-1 shrink-0",
                accent === "bad" && "bg-[rgb(var(--bad-fill))]",
                accent === "warn" && "bg-[rgb(var(--warn-fill))]",
                accent === "ok" && "bg-[rgb(var(--ok-fill))]",
              )}
            />
          )}
          {scene ? (
            // The picture and the title scroll with the text: a question with a
            // list in it keeps its two buttons on a small phone.
            <div className={cn("min-h-0 flex-1 overflow-y-auto", bodyClassName)}>
              {scene}
              <div className="space-y-1.5 px-5 pb-1 pt-5 sm:px-6">
                {heading}
                {children}
              </div>
            </div>
          ) : (
            <>
            <header
              className={cn(
                "flex shrink-0 items-start justify-between gap-4 border-b px-6 py-4",
                accent === "bad" && "bg-bad-fill/[0.06]",
                accent === "warn" && "bg-warn-fill/[0.06]",
                accent === "ok" && "bg-ok-fill/[0.06]",
              )}
            >
              <div className="flex min-w-0 items-start gap-3">
                {titleIcon}
                <div className="min-w-0">{heading}</div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {headerRight}
                <RadixDialog.Close
                  aria-label={tr("Close")}
                  className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <XIcon width={18} height={18} />
                </RadixDialog.Close>
              </div>
            </header>

            <div
              className={cn("flex-1 overflow-y-auto px-6 py-5 [--strip-top:-1.25rem]", bodyClassName)}
            >
              {children}
            </div>
            </>
          )}

          {footer && (
            <footer
              className={cn(
                "flex shrink-0 gap-2",
                scene
                  ? // On a phone the main button, which is the last one, is on top.
                    "flex-col-reverse px-5 pb-6 pt-4 sm:flex-row sm:justify-end sm:px-6"
                  : "flex-wrap items-center justify-end border-t bg-[color-mix(in_srgb,var(--muted)_60%,transparent)] px-6 py-3.5",
              )}
            >
              {footer}
            </footer>
          )}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
    {open && asking && (
      <ConfirmDialog
        open
        dismissible={false}
        destructive
        overCall={overCall}
        from={title}
        title={tr("Close without saving?")}
        body={tr("What you have entered in this window is not saved yet.")}
        confirmLabel={tr("Close Without Saving")}
        cancelLabel={tr("Keep Editing")}
        onClose={() => answer(false)}
        onConfirm={() => answer(true)}
      />
    )}
    </TypedWindowProvider>
  );
}

/**
 * QuestionDialog: a question and its two answers, under the road that shows where
 * each one leads. `<ConfirmDialog>` is the one to reach for; this is what it and
 * the LIVE and TEST question (env-switcher.tsx) are both made of.
 *
 * Pointing at an answer, or reaching it with the keyboard, plays it on the road.
 * The cursor opens on the way OUT, whichever side it stands on: Enter pressed
 * without reading never deletes anything. With something to fill in it opens on
 * the window itself, one Tab before it, so a phone does not open its keyboard
 * over the question.
 */
export type Answer = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** `quiet-bad` is a plain button with the words in red: a loss that is not the main answer. */
  look?: "main" | "plain" | "bad" | "ok" | "quiet-bad";
};

const LOOK = {
  main: "default",
  plain: "outline",
  bad: "destructive",
  ok: "confirm",
  "quiet-bad": "outline",
} as const;

export function QuestionDialog({
  road,
  stay,
  go,
  children,
  ...dialog
}: {
  road: (lean: RoadLean) => React.ReactNode;
  /** The way out. */
  stay: Answer;
  /** Left out when the reader may not go ahead: only the way out is shown. */
  go?: Answer;
} & Omit<React.ComponentProps<typeof Dialog>, "footer" | "scene" | "onOpenFocus" | "accent" | "titleIcon" | "wrapTitle">) {
  const [lean, setLean] = React.useState<RoadLean>("rest");
  const stayRef = React.useRef<HTMLButtonElement | null>(null);
  const opening = React.useRef(false);
  const { open } = dialog;
  React.useEffect(() => setLean("rest"), [open]);

  const onOpenFocus = (e: Event) => {
    const panel = e.currentTarget as HTMLElement;
    e.preventDefault();
    opening.current = true;
    (panel.querySelector("input, textarea, [role=combobox]") ? panel : (stayRef.current ?? panel)).focus();
    opening.current = false;
  };

  const button = (answer: Answer, to: "stay" | "go") => (
    <Button
      key={to}
      ref={to === "stay" ? stayRef : undefined}
      variant={LOOK[answer.look ?? "plain"]}
      icon={null}
      disabled={answer.disabled}
      onClick={answer.onPress}
      onPointerEnter={() => setLean(to)}
      onPointerDown={() => setLean(to)}
      onPointerLeave={() => setLean("rest")}
      // The cursor put there by the window opening is nobody's answer.
      onFocus={() => !opening.current && setLean(to)}
      onBlur={() => setLean("rest")}
      className={cn("h-11 rounded-md px-4 sm:h-10", answer.look === "quiet-bad" && "text-bad")}
    >
      {answer.label}
    </Button>
  );
  const answers = go ? [button(stay, "stay"), button(go, "go")] : [button(stay, "stay")];

  return (
    <Dialog
      {...dialog}
      onOpenFocus={onOpenFocus}
      scene={road(lean)}
      // The main button is the last one, which a phone puts on top.
      footer={stay.look === "main" ? answers.reverse() : answers}
    >
      {children}
    </Dialog>
  );
}

/**
 * ConfirmDialog — "are you sure" for an irreversible action.
 *
 * Exists because the audit found confirm-then-delete blocks written
 * independently per feature area, and because in an OHADA ledger the difference
 * between "Delete" and "Delete invoice INV-2026-0041" is the difference between
 * a recoverable mistake and a restatement.
 *
 * @example
 * <ConfirmDialog
 *   open={!!target}
 *   onClose={() => setTarget(null)}
 *   onConfirm={remove}
 *   busy={deleting}
 *   title="Delete rate card?"
 *   body={`"${target?.name}" will stop applying to new quotations.`}
 *   confirmLabel="Delete rate card"
 *   destructive
 * />
 *
 * BEST PRACTICE. Name the object in `body` and the action in `confirmLabel`.
 * "Yes / No" makes the user re-read the title to know what they are agreeing to.
 */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  body,
  confirmLabel = tr("Confirm"),
  cancelLabel = tr("Cancel"),
  destructive,
  busy,
  confirmDisabled,
  dismissible,
  size,
  overCall,
  about,
  from,
}: {
  open: boolean;
  onClose: () => void;
  /** Left out when the reader may not go ahead: only the way out is shown. */
  onConfirm?: () => void;
  title: string;
  body?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  /**
   * The confirmation cannot proceed yet — a required attachment is missing, a
   * name has not been typed.
   *
   * Distinct from `busy`, which means "it is already happening". Both grey the
   * button, and conflating them would say "working…" over a dialog that has not
   * started and cannot. Prefer this to letting the press through and reporting a
   * validation error afterwards: a dialog that accepts a click it will refuse is
   * a dialog people click twice.
   */
  confirmDisabled?: boolean;
  /** See `Dialog.dismissible` — false makes the sentence unskippable. */
  dismissible?: boolean;
  /** For a question that comes with a list to read: see `Dialog.size`. */
  size?: "md" | "lg";
  /** Asked from a call's screen: see `Dialog.overCall`. */
  overCall?: boolean;
  /** Read once, behind the ⓘ beside the title: see `Dialog.description`. */
  about?: string;
  /** The window or the page that is not saved yet, named at the start of the road. */
  from?: string;
}) {
  const outcome = roadOutcome(confirmLabel, destructive);
  // Work that is not saved yet: keeping it is the main button (owner, 01/01/2027).
  const unsaved = outcome.end === "unsaved";
  return (
    <QuestionDialog
      open={open}
      onClose={onClose}
      title={title}
      description={about}
      dismissible={dismissible}
      size={size}
      overCall={overCall}
      road={(lean) => <OutcomeRoad outcome={outcome} from={from} lean={busy ? "go" : lean} />}
      stay={{ label: cancelLabel, onPress: onClose, disabled: busy, look: unsaved ? "main" : "plain" }}
      go={
        onConfirm && {
          label: busy ? tr("Working…") : confirmLabel,
          onPress: onConfirm,
          disabled: busy || confirmDisabled,
          look: unsaved ? "quiet-bad" : destructive ? "bad" : "main",
        }
      }
    >
      {typeof body === "string" ? (
        <p className="text-pretty text-sm text-muted-foreground">{body}</p>
      ) : (
        body && <div className="pt-1.5 text-sm">{body}</div>
      )}
    </QuestionDialog>
  );
}

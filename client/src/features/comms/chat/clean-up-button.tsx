/**
 * Clean Up and Send: the pencil with a tick at the end of the message box
 * (owner decisions, 24 and 25 Dec 2026).
 *
 * People here type French on English keyboards, with no accents, and were
 * taking each message to another AI and back to have it corrected. This does
 * it in place, and is strict on purpose:
 *
 *   · it is there only while there are words in the box (`chatCleanUp.canCleanUp`,
 *     the rule the API accepts by), and never on a half-typed message by
 *     accident: it asks "Finished writing?" first;
 *   · one press per message. The composer takes the button away the moment it
 *     is confirmed, and it comes back with the next message;
 *   · confirming corrects AND sends. A correction the app cannot be sure of
 *     waits in the box instead (clean-up-waiting.tsx). If none comes, nothing is
 *     sent: the words stay in the box, Send still works, and so does this.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { PencilCheckIcon } from "@/components/ui/icons";
import { InfoHint } from "@/components/ui/info-hint";
import { Popover } from "@/components/ui/popover";
import { tr } from "@/lib/i18n";

export function CleanUpButton({
  editing,
  text,
  onConfirm,
  onKeepTyping,
}: {
  /** A message already sent is being changed: it is saved, not sent again. */
  editing: boolean;
  /** The words in the box. Typing on answers the question: not finished. */
  text: string;
  onConfirm: () => void;
  /** Put the caret back in the box, after "Keep Typing". */
  onKeepTyping: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  /* On a phone, moving focus into the panel closes the keyboard and the whole
   * composer drops under the finger. There the caret stays in the box; with a
   * mouse or a keyboard, focus goes to the confirming button, so Enter confirms. */
  const touched = React.useRef(false);
  const confirmRef = React.useRef<HTMLButtonElement>(null);
  /* How the question closed. Esc gives focus back to the button, as any panel
   * does; "typed" leaves the caret where the person is typing, and "keep" puts
   * it back there. */
  const closing = React.useRef<"typed" | "keep" | null>(null);
  React.useEffect(() => {
    closing.current = "typed";
    setOpen(false);
  }, [text]);
  /* The button sits on the last line. The question opens above the whole box,
   * never over the words it asks about: `offsetTop` is the button's distance
   * from the top of the box (the composer's `relative` wrapper). */
  const wrapRef = React.useRef<HTMLSpanElement>(null);
  const [lift, setLift] = React.useState(0);
  const label = tr(editing ? "Clean Up and Save" : "Clean Up and Send");
  return (
    <span ref={wrapRef} className="absolute bottom-1 right-2">
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) {
            closing.current = null;
            setLift(wrapRef.current?.offsetTop ?? 0);
          }
          setOpen(next);
        }}
        label={tr("Finished writing?")}
        side="top"
        align="end"
        sideOffset={lift + 8}
        className="w-60 p-3"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (!touched.current) confirmRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (closing.current) event.preventDefault();
          if (closing.current === "keep") onKeepTyping();
        }}
        trigger={
          <button
            type="button"
            aria-label={label}
            title={label}
            onPointerDown={(event) => {
              touched.current = event.pointerType === "touch";
            }}
            onKeyDown={() => {
              touched.current = false;
            }}
            // Keep the caret in the box, as Send does.
            onMouseDown={(event) => event.preventDefault()}
            className="grid h-8 w-8 place-items-center rounded-full bg-primary/10 text-primary-ink transition-colors hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <PencilCheckIcon />
          </button>
        }
      >
        <p className="mb-2.5 flex items-center gap-1.5 text-sm font-medium">
          <span>{tr("Finished writing?")}</span>
          <InfoHint label={tr("About Clean Up")}>
            {tr(
              editing
                ? "Corrects accents, spelling, grammar and clumsy words in the language you wrote in, then saves the message. Names, amounts, references and links stay as you typed them. If one of them needs a look, the corrected message waits in the box first."
                : "Corrects accents, spelling, grammar and clumsy words in the language you wrote in, then sends the message. Names, amounts, references and links stay as you typed them. If one of them needs a look, the corrected message waits in the box first.",
            )}
          </InfoHint>
        </p>
        <div className="flex flex-col gap-1.5">
          <Button
            ref={confirmRef}
            type="button"
            size="sm"
            icon={null}
            onClick={() => {
              setOpen(false);
              onConfirm();
            }}
          >
            {label}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            icon={null}
            onClick={() => {
              closing.current = "keep";
              setOpen(false);
            }}
          >
            {tr("Keep Typing")}
          </Button>
        </div>
      </Popover>
    </span>
  );
}

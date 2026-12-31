/**
 * Textarea — multi-line text input.
 *
 * No primitive existed (F6). The audit counted 18 raw `<textarea>` elements
 * styled by three local class constants; reading found MORE than three distinct
 * class strings actually in use — including two that had drifted to
 * `bg-transparent` and a `focus-visible:ring-2` treatment nothing else in the
 * app uses. Styling here matches `Input` exactly, because a form with a text
 * field above a text area should not look like two different form systems.
 *
 * `rows` defaults to 3 and the element stays user-resizable vertically —
 * `resize-none` is a common default and the wrong one here: several of these
 * fields hold a full delivery instruction or an OHADA narration, and taking
 * away the drag handle just means scrolling a 3-line window.
 *
 * `grow` is for ONE paragraph that is read as much as it is written, in a list
 * of such fields (a call's key points): it is an `Input` that wraps. One line
 * tall while its words fit one, then as tall as they are, never scrolled. A line
 * break is not part of such a value, so Enter makes none and a pasted one
 * becomes a space.
 *
 * @example
 * <Field label="Narration" hint="Appears on the journal entry." required>
 *   <Textarea value={form.narration} onChange={(e) => set("narration", e.target.value)} rows={4} />
 * </Field>
 *
 * BEST PRACTICE. Always inside a `<Field>` — that supplies the label
 * association and the required/invalid state (F4). Use a Textarea only when the
 * value genuinely runs to multiple lines; a single-line value in a text area
 * invites stray newlines that the backend then has to strip. When a maximum
 * length matters, say so in the field's `hint` rather than silently truncating.
 */
import * as React from "react";
import { cn } from "@/lib/cn";

type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  /** One paragraph, always as tall as its words. */
  grow?: boolean;
};

/** Keeps a text area as tall as its words, whatever wrote them, and at every width. */
function useGrown(on: boolean, value: unknown) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    // Back to nothing first: that is the only way it can shrink again. The
    // borders are not part of `scrollHeight`.
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, [on, value, width]);
  React.useEffect(() => {
    if (!on || !ref.current || typeof ResizeObserver === "undefined") return undefined;
    const seen = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    seen.observe(ref.current);
    return () => seen.disconnect();
  }, [on]);
  return ref;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, grow = false, rows = grow ? 1 : 3, onChange, onKeyDown, ...props }, forwarded) => {
    const ref = useGrown(grow, props.value);
    React.useImperativeHandle(forwarded, () => ref.current as HTMLTextAreaElement, [ref]);
    return (
      <textarea
        ref={ref}
        rows={rows}
        className={cn(
          // Deliberately the same recipe as Input, minus the fixed height.
          "flex w-full rounded-[10px] border border-input bg-background px-3 py-2 text-[13px] text-foreground",
          "placeholder:text-muted-foreground",
          "transition-colors focus-visible:border-[color-mix(in_srgb,var(--primary)_50%,transparent)] focus-visible:outline-none",
          "disabled:cursor-not-allowed disabled:opacity-50",
          // The smallest is an Input: the same height, its one line in the middle.
          grow ? "min-h-10 resize-none overflow-hidden py-[9px]" : "resize-y",
          className,
        )}
        onChange={(e) => {
          if (grow && /[\r\n]/.test(e.target.value)) e.target.value = e.target.value.replace(/\s*[\r\n]+\s*/g, " ");
          onChange?.(e);
        }}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          // Enter also takes a word an input method offers: that one is left alone.
          if (grow && e.key === "Enter" && !e.nativeEvent.isComposing) e.preventDefault();
        }}
        {...props}
      />
    );
  },
);
Textarea.displayName = "Textarea";

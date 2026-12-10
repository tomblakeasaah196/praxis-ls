/**
 * Switch: the one on/off control in the product.
 *
 * WHY THERE IS ONE. Three hand-rolled switches existed in this app (settings,
 * workflows, the portal) and they did not agree. The settings one positioned
 * its knob with `translate-x-[22px]` inside a track that was 44px wide and had
 * no `inline-flex`, so on AI Control the knob rendered outside the track and
 * the control looked like an empty pill. Nobody chose that; each copy was
 * written from memory of the last. A switch has exactly one correct geometry
 * and it belongs here, behind `no-hand-rolled-switch`, so the next build that
 * needs one cannot draw it wrong.
 *
 * WHAT IT IS. A `<button role="switch" aria-checked>`. A button gives Space and
 * Enter, focus and the disabled state natively; the role tells a screen reader
 * it is an on/off, and `aria-checked` is the fact. The track is the button, the
 * knob is a child of it, so the click target is the whole track.
 *
 * GEOMETRY. Track 44 x 24 (`w-11 h-6`), knob 16 (`h-4 w-4`). Off sits 4px in
 * (`translate-x-1`), on sits 24px in (`translate-x-6`), which leaves the same
 * 4px at the other end. Keep the three numbers together if you ever resize it.
 *
 * COLOUR. On is `bg-primary`, the tenant's own accent. Off is the muted ink
 * token at half strength: the knob is white in both states, and a knob that
 * cannot be told from its track is the other way this control has failed.
 * State is also carried by position and by `aria-checked`, never by colour
 * alone.
 *
 * MOTION. Both transitions are `motion-safe:`, so reduced motion gets an
 * instant flip rather than a slide.
 *
 * `busy` is for a switch whose change is a request in flight: it disables the
 * control, sets `aria-busy` and dims it, so a second press cannot start a
 * second request.
 *
 * NAMING. Always give it a name: `label` (aria-label), or `aria-labelledby`
 * pointing at visible text. For a labelled row with a hint use `Toggle` from
 * `@/components/settings/controls`, which wires both for you.
 *
 * public-web and platform-console keep their own copies of this file
 * (`public-web/src/components/ui/switch.tsx`, `platform-console/src/components/
 * ui/switch.tsx`) because neither can import from client/. Keep the three in
 * step.
 *
 * @example
 * <Switch checked={enabled} onChange={setEnabled} label="Email alerts" />
 *
 * @example  // a request in flight
 * <Switch checked={rule.active} busy={saving} onChange={(next) => save(next)} label="Rule active" />
 */
import * as React from "react";
import { cn } from "@/lib/cn";

export type SwitchProps = {
  checked: boolean;
  /** Called with the NEXT value, so callers never write `!checked` themselves. */
  onChange: (next: boolean) => void;
  disabled?: boolean;
  /** A change is in flight: the control is disabled, dimmed and `aria-busy`. */
  busy?: boolean;
  /** Accessible name. Omit only when `aria-labelledby` names it. */
  label?: string;
  id?: string;
  className?: string;
} & Pick<
  React.AriaAttributes,
  "aria-labelledby" | "aria-describedby"
> &
  Pick<React.HTMLAttributes<HTMLButtonElement>, "title"> & {
    "data-testid"?: string;
  };

export const Switch = React.forwardRef<HTMLButtonElement, SwitchProps>(
  function Switch(
    { checked, onChange, disabled, busy, label, id, className, ...rest },
    ref,
  ) {
    const inert = Boolean(disabled || busy);
    return (
      <button
        ref={ref}
        type="button"
        role="switch"
        id={id}
        aria-checked={checked}
        aria-label={label}
        aria-busy={busy || undefined}
        disabled={inert}
        onClick={() => {
          if (!inert) onChange(!checked);
        }}
        className={cn(
          "relative inline-flex h-6 w-11 flex-none items-center rounded-full",
          "motion-safe:transition-colors",
          checked ? "bg-primary" : "bg-[rgb(var(--ink-3)/0.5)]",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          "disabled:cursor-not-allowed disabled:opacity-50",
          busy && "disabled:opacity-60",
          className,
        )}
        {...rest}
      >
        <span
          aria-hidden="true"
          data-switch-knob=""
          className={cn(
            "pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow motion-safe:transition-transform",
            checked ? "translate-x-6" : "translate-x-1",
          )}
        />
      </button>
    );
  },
);

/**
 * Switch: the one on/off control, public-web's copy.
 *
 * This is a COPY of `client/src/components/ui/switch.tsx`: this app installs
 * only its own dependencies in CI and cannot import from client/, the same
 * reason `file-input.tsx` exists beside the client's upload engine. Keep the
 * three copies (client, platform-console, public-web) in step: same props, same
 * geometry (track 44 x 24, knob 16, off 4px in, on 24px in), same ARIA.
 *
 * WHY ONE. The portal had a CSS-drawn switch (`.pt-switch`) and the client had
 * two Tailwind ones that disagreed, one of which drew its knob outside its
 * track. `praxis/no-hand-rolled-switch` now allows `role="switch"` in this file
 * only.
 *
 * A `<button role="switch" aria-checked>`: Space and Enter, focus and the
 * disabled state come from the button, the knob is a child of the track so the
 * whole track is the click target. `busy` disables it, sets `aria-busy` and
 * dims it while a request is in flight. On is the tenant's `bg-primary`; off is
 * the muted ink at half strength so a white knob never vanishes into its track.
 * Transitions are `motion-safe:`. Always give it a name: `label`, or
 * `aria-labelledby` pointing at visible text.
 *
 * The knob carries `data-switch-knob` so a dark surface (the sign-in plate in
 * portal.css) can recolour it without reaching into this file.
 */
import * as React from "react";
import { cn } from "@/lib/cn";

export type SwitchProps = {
  checked: boolean;
  /** Called with the NEXT value, so callers never write `!checked` themselves. */
  onChange: (next: boolean) => void;
  disabled?: boolean;
  /** A change is in flight: disabled, dimmed and `aria-busy`. */
  busy?: boolean;
  /** Accessible name. Omit only when `aria-labelledby` names it. */
  label?: string;
  id?: string;
  className?: string;
} & Pick<React.AriaAttributes, "aria-labelledby" | "aria-describedby">;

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

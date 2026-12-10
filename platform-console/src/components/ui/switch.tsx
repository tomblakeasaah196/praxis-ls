/**
 * Switch: the console's one on/off control.
 *
 * This is a COPY of `client/src/components/ui/switch.tsx` (the console installs
 * only its own dependencies and cannot import from client/, and it has no
 * Tailwind, so the look lives in `styles.css` under `.switch`). Keep the three
 * copies (client, platform-console, public-web) in step: same props, same
 * geometry (track 44 x 24, knob 16, off 4px in, on 24px in), same ARIA.
 *
 * WHY ONE. Hand-rolled switches drifted apart and one drew its knob outside its
 * track. The lint rule `praxis/no-hand-rolled-switch` now allows `role="switch"`
 * in this file only.
 *
 * A `<button role="switch" aria-checked>`: Space and Enter, focus and the
 * disabled state come from the button, the knob is a child of the track so the
 * whole track is the click target. `busy` disables it, sets `aria-busy` and
 * dims it while a request is in flight. Always give it a name: `label`, or
 * `aria-labelledby` pointing at visible text.
 */
import * as React from "react";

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

export const Switch = React.forwardRef<HTMLButtonElement, SwitchProps>(function Switch(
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
      className={className ? `switch ${className}` : "switch"}
      {...rest}
    >
      <span className="switch-knob" aria-hidden="true" data-switch-knob="" />
    </button>
  );
});

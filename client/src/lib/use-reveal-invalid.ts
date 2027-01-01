/**
 * Bring the first field that needs attention into view, and put the caret in it.
 *
 * WHY. A long form scrolls. When Save is refused because a field above the fold
 * is empty and the reason is printed at the foot, the button looks dead
 * (CST-06). The message belongs beside the field (`<Field error>`), and the
 * field belongs on screen.
 *
 * `<Field>` marks itself `data-invalid` while it carries an error, so this needs
 * no list of names and works for any control, pickers included.
 *
 * @example
 * const { formRef, reveal } = useRevealInvalid<HTMLDivElement>();
 * function save() {
 *   const found = check();
 *   if (found) { setErrors(found); reveal(); return; }
 * }
 * return <div ref={formRef}>…fields…</div>;
 */
import * as React from "react";

const CONTROL = "input, select, textarea, button, [tabindex]";

/** The first marked field in `root`, brought into view with the caret in it. False when nothing is marked. */
export function showInvalid(root: ParentNode | null): boolean {
  const field = root?.querySelector<HTMLElement>("[data-invalid]");
  if (!field) return false;
  field.scrollIntoView?.({ block: "center" });
  // The label's ⓘ is a button too: the control is what comes after it.
  const controls = [...field.querySelectorAll<HTMLElement>(CONTROL)].filter((el) => !el.closest("[data-field-label]"));
  controls[0]?.focus({ preventScroll: true });
  return true;
}

export function useRevealInvalid<T extends HTMLElement>() {
  const formRef = React.useRef<T>(null);
  const [asked, setAsked] = React.useState(0);

  // An effect, not a call: the error is set in the same handler, so the field
  // is only marked once that render has landed.
  React.useEffect(() => {
    if (!asked) return;
    const show = () => showInvalid(formRef.current);
    if (show()) return;
    // A tab opened by the same press fills in one render later.
    const frame = requestAnimationFrame(show);
    return () => cancelAnimationFrame(frame);
  }, [asked]);

  const reveal = React.useCallback(() => setAsked((n) => n + 1), []);
  return { formRef, reveal };
}

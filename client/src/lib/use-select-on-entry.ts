/**
 * Keeps a figure selected when the caret enters its box.
 *
 * Our figure boxes read "184,800" and turn into "184800" to be typed in. The
 * browser selects everything when a person arrives with Tab, but rewriting the
 * text drops that selection and leaves the caret at the end, so the next
 * figure was ADDED to the old one: 12345 typed over 184,800 became
 * 18,480,012,345. Selecting again makes typing replace the figure. A click
 * selects it too, as in a spreadsheet; a second click places the caret.
 *
 * @example
 * const [editing, setEditing] = React.useState(false);
 * const box = useSelectOnEntry(editing);
 * <Input ref={box} value={editing ? raw : grouped} onFocus={() => setEditing(true)} … />
 */
import * as React from "react";

export function useSelectOnEntry(editing: boolean) {
  const box = React.useRef<HTMLInputElement>(null);
  React.useLayoutEffect(() => {
    if (editing) box.current?.select();
  }, [editing]);
  return box;
}

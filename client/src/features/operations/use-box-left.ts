/**
 * Says that a box was left: at once by the keyboard, and by a press once that
 * press is over. What is said of the box takes a line on the page, and a button
 * that moves between the press and its release misses the click.
 *
 * Returns what goes on the box as `onBlur`.
 */
import * as React from "react";

export function useBoxLeft(onLeft: () => void): () => void {
  const pressed = React.useRef(false);
  const waiting = React.useRef(false);
  const say = React.useRef(onLeft);
  React.useEffect(() => {
    say.current = onLeft;
  });
  React.useEffect(() => {
    const down = () => {
      pressed.current = true;
    };
    const up = () => {
      pressed.current = false;
      if (!waiting.current) return;
      waiting.current = false;
      // After the click, which follows its release in the same turn.
      window.setTimeout(() => say.current());
    };
    document.addEventListener("mousedown", down, true);
    document.addEventListener("mouseup", up, true);
    return () => {
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("mouseup", up, true);
    };
  }, []);
  return () => {
    if (pressed.current) waiting.current = true;
    else onLeft();
  };
}

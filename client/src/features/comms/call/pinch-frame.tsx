/**
 * A picture that two fingers enlarge, inside its own frame: a table read on a
 * phone (guide, chapter G5). A double tap enlarges the place that was tapped and
 * a second one brings the whole picture back; on a computer a double click does,
 * or the two fingers of a trackpad. One press alone is `onPress`, told as soon as
 * it is certain that no second one follows.
 *
 * The page around it is never enlarged, and keeps its own scroll: one finger on a
 * picture that is not enlarged moves the page, as anywhere else.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { around, WHOLE, within, type Look, type Point } from "./pinch";

const TAPPED = 2.5;
const TAP_MS = 300;
const TAP_PX = 24;

export function PinchFrame({ children, className, onPress }: { children: React.ReactNode; className?: string; onPress?: () => void }) {
  const frame = React.useRef<HTMLDivElement>(null);
  const inside = React.useRef<HTMLDivElement>(null);
  const look = React.useRef<Look>(WHOLE);
  const fingers = React.useRef(new Map<number, Point>());
  const tapped = React.useRef<{ at: number; where: Point } | null>(null);
  const from = React.useRef<Point | null>(null);
  const alone = React.useRef<number>();
  React.useEffect(() => () => window.clearTimeout(alone.current), []);

  const show = React.useCallback((next: Look) => {
    const box = frame.current?.getBoundingClientRect();
    if (!box || !inside.current || !frame.current) return;
    look.current = within(next, box);
    const { k, x, y } = look.current;
    inside.current.style.transform = k === 1 ? "" : `translate(${x}px, ${y}px) scale(${k})`;
    frame.current.style.touchAction = k === 1 ? "pan-y" : "none";
    frame.current.dataset.enlarged = k === 1 ? "false" : "true";
  }, []);

  const placeOf = (e: { clientX: number; clientY: number }): Point => {
    const box = frame.current!.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };

  // Its size changes when it is made larger, or a phone is turned.
  React.useEffect(() => {
    const el = frame.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(() => show(look.current));
    seen.observe(el);
    return () => seen.disconnect();
  }, [show]);

  // A trackpad's pinch comes as a wheel with Ctrl, which enlarges the whole page
  // unless it is refused; React's own wheel listener may not refuse it.
  React.useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      show(around(look.current, placeOf(e), look.current.k * Math.exp(-e.deltaY / 100)));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [show]);

  const moved = (e: React.PointerEvent) => {
    const before = fingers.current.get(e.pointerId);
    if (!before) return;
    const now = placeOf(e);
    const other = [...fingers.current].find(([id]) => id !== e.pointerId)?.[1];
    fingers.current.set(e.pointerId, now);
    if (other) {
      const far = (a: Point) => Math.max(1, Math.hypot(a.x - other.x, a.y - other.y));
      const middle = (a: Point): Point => ({ x: (a.x + other.x) / 2, y: (a.y + other.y) / 2 });
      const next = around(look.current, middle(before), look.current.k * (far(now) / far(before)));
      show({ ...next, x: next.x + middle(now).x - middle(before).x, y: next.y + middle(now).y - middle(before).y });
    } else if (look.current.k > 1) {
      show({ ...look.current, x: look.current.x + now.x - before.x, y: look.current.y + now.y - before.y });
    }
  };

  const lifted = (e: React.PointerEvent) => {
    const where = fingers.current.get(e.pointerId);
    fingers.current.delete(e.pointerId);
    if (!where || fingers.current.size) return void (tapped.current = null);
    const last = tapped.current;
    const near = last && Math.hypot(last.where.x - where.x, last.where.y - where.y) < TAP_PX;
    window.clearTimeout(alone.current);
    if (last && near && e.timeStamp - last.at < TAP_MS) {
      tapped.current = null;
      return show(look.current.k > 1 ? WHOLE : around(look.current, where, TAPPED));
    }
    tapped.current = { at: e.timeStamp, where };
    // A drag is no press.
    const still = from.current && Math.hypot(from.current.x - where.x, from.current.y - where.y) < TAP_PX;
    if (onPress && still && look.current.k === 1) alone.current = window.setTimeout(onPress, TAP_MS);
  };

  return (
    <div
      ref={frame}
      data-pinch=""
      className={cn("relative select-none overflow-hidden", className)}
      style={{ touchAction: "pan-y" }}
      onPointerDown={(e) => {
        // A button laid over the picture is pressed, not dragged.
        if ((e.target as Element).closest("button")) return;
        fingers.current.set(e.pointerId, placeOf(e));
        from.current = fingers.current.size === 1 ? placeOf(e) : null;
        // A second finger, or a picture already enlarged, belongs to the picture.
        if (fingers.current.size > 1 || look.current.k > 1) e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={moved}
      onPointerUp={lifted}
      onPointerCancel={(e) => fingers.current.delete(e.pointerId)}
      onPointerLeave={(e) => {
        if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) fingers.current.delete(e.pointerId);
      }}
    >
      <div ref={inside} className="h-full w-full origin-top-left will-change-transform">{children}</div>
    </div>
  );
}

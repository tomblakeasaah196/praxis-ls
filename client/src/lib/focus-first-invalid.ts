/**
 * Take the person to the first box that needs attention.
 *
 * A form that refuses to go on has to say where. The marks are drawn first, so
 * this waits one frame; the box is scrolled to the middle because its message
 * sits under it. A picker that is a button until it is opened cannot carry
 * `aria-invalid` (no button may), so it says so with `data-invalid`.
 */
export function focusFirstInvalid(root: HTMLElement | null) {
  requestAnimationFrame(() => {
    const box = root?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]');
    if (!box) return;
    box.focus({ preventScroll: true });
    box.scrollIntoView?.({ block: "center" });
  });
}

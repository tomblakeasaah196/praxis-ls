/**
 * Was this click on a row meant to open it?
 *
 * A row opens its record wherever it is clicked (owner, 31 December 2026), and
 * three clicks inside a row are about something else:
 *
 *   - on a control the row carries: its one button, a link to the client, a box
 *     to tick. That control answers; the row stays shut.
 *   - in a menu or a window opened FROM the row. It is drawn elsewhere on the
 *     page, but React hands its clicks to the row all the same: choosing
 *     "Cancel" in a menu opened the record behind it.
 *   - at the end of a selection. Somebody copying a number off the list is not
 *     asking for another page.
 */
import type * as React from "react";

const CONTROL = "a[href], button, input, select, textarea, label, summary, [role='button'], [role='link'], [role='switch'], [role='checkbox'], [contenteditable='true']";

export function opensTheRow(e: React.MouseEvent<HTMLElement>): boolean {
  const row = e.currentTarget;
  const hit = e.target as Element;
  if (!row.contains(hit)) return false;
  const control = hit.closest(CONTROL);
  if (control && row.contains(control)) return false;
  const chosen = window.getSelection();
  return !(chosen && !chosen.isCollapsed && chosen.anchorNode && row.contains(chosen.anchorNode));
}

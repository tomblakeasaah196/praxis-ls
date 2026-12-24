/**
 * Ask before an editor with unsaved changes is left (audit AP-06).
 *
 * Leaving Appearance dropped every edit without a word, including a logo that
 * had already been uploaded and was waiting for Save. The app runs on a
 * <BrowserRouter>, which has no navigation blocker, so this covers the two ways
 * people actually leave a settings screen:
 *
 *   - a link inside the app (the sidebar, the hub tabs, the breadcrumb): the
 *     click is held in the capture phase and a `useConfirm()` asks; "Leave
 *     Without Saving" navigates, "Keep Editing" stays;
 *   - closing the tab or reloading: the browser's own beforeunload prompt, the
 *     only thing a page may show there.
 *
 * Returns the confirm element to render. A screen whose unsaved work is kept in
 * this browser (`useFormDraft`) says so with `body`: leaving it is then a pause,
 * not a loss.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useConfirm } from "@/components/ui/use-confirm";
import { tr } from "@/lib/i18n";

/** The question itself, for a dialog that closes without a link being clicked. */
export const leaveQuestion = (body?: string) => ({
  title: tr("Leave without saving?"),
  body: body ?? tr("Your changes on this screen are not saved yet. Leaving drops them, uploaded pictures included."),
  // Not "Leave" alone: French calls that one "Congés", the HR module's.
  confirmLabel: tr("Leave Without Saving"),
  cancelLabel: tr("Keep Editing"),
  destructive: !body,
});

export function useLeaveGuard(dirty: boolean, body?: string): React.ReactNode {
  const [confirm, confirmEl] = useConfirm();
  const navigate = useNavigate();
  const dirtyRef = React.useRef(dirty);
  dirtyRef.current = dirty;

  React.useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  React.useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!dirtyRef.current || e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // a new tab keeps this one
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      const to = url.pathname + url.search + url.hash;
      if (to === window.location.pathname + window.location.search + window.location.hash) return;
      e.preventDefault();
      e.stopPropagation();
      void confirm(leaveQuestion(body)).then((leave) => {
        if (leave) {
          dirtyRef.current = false;
          navigate(to);
        }
      });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [confirm, navigate, body]);

  return confirmEl;
}

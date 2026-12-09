/**
 * The single mounted instance of the raise-a-ticket modal.
 *
 * Mounted once in the app shell, it owns the modal state and listens for the
 * open event. Every "Raise a ticket" entry point — the icon rail (the whole
 * point of the revamp: feedback one tap from any screen), the touch cluster,
 * the Support page header, Help — dispatches the same event, so there is one
 * modal, one context snapshot, one submission path, no matter where the
 * request came from.
 *
 * The Support page is NOT a special case: its header button calls
 * openRaiseTicket() like everyone else, and it re-reads its list off the
 * changed event like everyone else. Keeping the page a plain caller is what
 * keeps the rail shortcut from being a second, drifting copy of the form.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { tr } from "@/lib/i18n";
import { useOptionalToast } from "@/components/ui/toast";
import { NewTicketModal } from "./new-ticket-modal";
import {
  RAISE_TICKET_EVENT,
  announceSupportChanged,
} from "./raise-ticket-bus";

export function GlobalRaiseTicket() {
  const [open, setOpen] = React.useState(false);
  const toast = useOptionalToast();
  const navigate = useNavigate();

  /**
   * Say it was sent, and where it is. The form used to close and say nothing,
   * so a person who reported a problem from the rail could not tell whether it
   * had gone, nor find it again. "Open" goes where the bell's reply will go:
   * the ticket's thread on the Support page.
   */
  const created = React.useCallback(
    (id?: string | null) => {
      announceSupportChanged();
      toast?.info(tr("Ticket sent. Praxis answers in the ticket and in your notifications."), {
        duration: 8000,
        open: id
          ? {
              label: tr("Open"),
              onOpen: () => navigate(`/support?ticket=${encodeURIComponent(id)}`),
            }
          : undefined,
      });
    },
    [toast, navigate],
  );

  React.useEffect(() => {
    const h = () => setOpen(true);
    window.addEventListener(RAISE_TICKET_EVENT, h);
    return () => window.removeEventListener(RAISE_TICKET_EVENT, h);
  }, []);

  if (!open) return null;
  return (
    <NewTicketModal
      onClose={() => setOpen(false)}
      onCreated={created}
    />
  );
}

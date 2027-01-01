/**
 * The email of a portal invitation (MAI-40): the same choices as every other
 * email, in the four dialogs that send one (a client's person, an auditor;
 * given and changed). With somebody in copy, or from a mailbox, the server
 * sends no password link: portal_auth.service.js, `openInviteMail`.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { LoadedEmailWindow, type EmailWindowHandle } from "@/components/mail/loaded-email-window";

export const InviteEmail = React.forwardRef<EmailWindowHandle, Omit<React.ComponentProps<typeof LoadedEmailWindow>, "ref" | "copiesAbout">>(
  function InviteEmail(props, ref) {
    return (
      <LoadedEmailWindow
        ref={ref}
        {...props}
        copiesAbout={tr("They read the invitation and cannot sign in with it: the code to sign in goes to the invited person's own address.")}
      />
    );
  },
);

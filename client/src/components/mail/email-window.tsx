/** The top of a record's email window, whole (MAI-40); what it holds is `use-email-window.ts`. */
import * as React from "react";
import type { ExtraRecipient } from "@/features/comms/inbox/composer/recipient-field";
import { conversationsPath } from "@/lib/mail-api-work";
import { Recipients, SenderFields } from "./email-sender";
import type { EmailWindowOf } from "./use-email-window";

export function EmailWindowFields({
  email,
  refs = "",
  extra,
  to = true,
  copiesAbout,
  copiesHint,
  disabled,
}: {
  email: EmailWindowOf;
  /** The records whose conversations come first, "client:…". */
  refs?: string;
  extra?: ExtraRecipient[];
  /** False where the window says itself whom it writes to; "optional" where it may write to nobody. */
  to?: boolean | "optional";
  copiesAbout?: string;
  copiesHint?: string;
  disabled?: boolean;
}) {
  const { people, sender, errors } = email;
  const [first] = React.useState(people.to);
  if (email.offers === "NONE") return null;
  return (
    <>
      <SenderFields sender={sender} path={conversationsPath(refs, first ? [first] : [], email.offers === "ALONE")} errors={errors} disabled={disabled} />
      <Recipients
        sender={sender}
        people={people}
        extra={extra}
        subject={email.subject}
        onSubject={email.setSubject}
        errors={errors}
        to={to}
        copiesAbout={copiesAbout}
        copiesHint={copiesHint}
      />
    </>
  );
}

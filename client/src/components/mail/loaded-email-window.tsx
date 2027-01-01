/**
 * The email window's top (MAI-40) inside a dialog whose own business is
 * something else: giving access to a portal, changing it. It reads what it
 * opens on by itself, and the dialog asks for the choice when it sends:
 *
 *     const mail = React.useRef<EmailWindowHandle>(null);
 *     <LoadedEmailWindow ref={mail} path="/portal/users/invite-options" to={email} />
 *     const choice = mail.current?.choice();
 *
 * `choice()` is null when something is missing, said under its field, and `{}`
 * while the options have not come or could not be read: the email then leaves
 * from the company's address, and the access is never held up by it.
 */
import * as React from "react";
import type { EmailChoice } from "@shared";
import type { ExtraRecipient } from "@/features/comms/inbox/composer/recipient-field";
import { LoadingRow } from "@/components/ui/states";
import { tenant } from "@/lib/api-client";
import { useResource } from "@/lib/use-resource";
import { EmailWindowFields } from "./email-window";
import { useEmailWindow, type EmailOpening } from "./use-email-window";

export type EmailWindowHandle = { choice: () => EmailChoice | null };

type Props = {
  path: string;
  /** Whom the dialog writes to, typed in its own field. */
  to: string;
  refs?: string;
  extra?: ExtraRecipient[];
  copiesAbout?: string;
  disabled?: boolean;
};

const Loaded = React.forwardRef<EmailWindowHandle, Omit<Props, "path"> & { opening: EmailOpening }>(function Loaded({ opening, to, ...rest }, ref) {
  const email = useEmailWindow({ opening, to, only: to });
  React.useImperativeHandle(ref, () => ({ choice: email.choice }));
  return <EmailWindowFields email={email} to={false} {...rest} />;
});

export const LoadedEmailWindow = React.forwardRef<EmailWindowHandle, Props>(function LoadedEmailWindow({ path, ...rest }, ref) {
  const opening = useResource(() => tenant<EmailOpening>(path), [path], { fresh: true });
  if (opening.loading && !opening.data) return <LoadingRow />;
  return opening.data ? <Loaded ref={ref} opening={opening.data} {...rest} /> : null;
});

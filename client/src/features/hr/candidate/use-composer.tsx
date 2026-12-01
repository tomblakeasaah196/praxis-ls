/**
 * Open the rich composer on a filled recruitment template, filed against the
 * candidate. One instance per page: render `element` once and call `open`.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { NewMessageDialog } from "@/features/comms/inbox/composer/new-message";
import type * as api from "@/lib/candidate-api";

export type ComposeSeed = {
  to: string[];
  subject: string;
  bodyHtml: string;
  language: "en" | "fr";
};

/** Open the composer on a filled template. One instance per page. */
export function useComposer(candidateId: string, onSent?: () => void) {
  const [seed, setSeed] = React.useState<ComposeSeed | null>(null);
  const element = seed ? (
    <NewMessageDialog
      open
      onClose={() => setSeed(null)}
      onSent={onSent}
      title={tr("Email the Candidate")}
      to={seed.to}
      subject={seed.subject}
      bodyHtml={seed.bodyHtml}
      entityRef={`applicant:${candidateId}`}
      languageNote={seed.language === "fr" ? tr("Written in French.") : null}
    />
  ) : null;
  return {
    open: (email: api.FilledEmail) =>
      setSeed({ to: email.to ? [email.to] : [], subject: email.subject, bodyHtml: email.body_html, language: email.language }),
    element,
  };
}


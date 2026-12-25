/**
 * What the code on a certified conversation answers, for a company with no
 * website of its own. The website's version, and why this page shows proof only
 * and never a message: public-web/src/features/verify/conversation-proof.tsx.
 * The PDF is compared in the reader's own browser and never sent.
 */
import * as React from "react";
import { FilePicker } from "@/components/ui/image-upload";
import { Callout } from "@/components/ui/callout";

type Lang = "fr" | "en";

export type ConversationAnswer = {
  kind: "CONVERSATION";
  language: Lang;
  test_environment?: boolean;
  certificate: {
    number: string;
    verify_code: string;
    with_client: boolean;
    participants: { name: string | null; side: "STAFF" | "CLIENT" | "AUDITOR" }[];
    period_from: string;
    period_to: string;
    time_zone: string;
    message_count: number;
    counts: { edited: number; deleted: number; calls: number };
    issued_at: string;
    file_hash: string;
    content_hash: string;
    intact: boolean;
  };
  issuer: { legal_name: string; rccm: string | null; niu: string | null; address: string | null } | null;
};

/** In the READER's language, like the rest of this page: not the staff member's. */
const WORDS = {
  en: {
    validTitle: "This certificate is genuine",
    validBody:
      "The system of the company named below certified this conversation. Its locked records still match the certificate.",
    brokenTitle: "This certificate no longer matches",
    brokenBody:
      "It was issued here, but the system’s locked records no longer match it. Contact the company named below before relying on it.",
    details: "The Certified Conversation",
    number: "Certificate",
    issued: "Certified On",
    by: "Certified By",
    bySystem: "The system, automatically",
    first: "First Message",
    last: "Last Message",
    count: "Messages",
    edited: "Edited Messages",
    deleted: "Deleted Messages",
    calls: "Voice Calls",
    zone: "Times Shown In",
    people: "Who Took Part",
    staff: "Company",
    client: "Client",
    auditor: "External Auditor",
    team: "The company’s team",
    someone: "Name not recorded",
    noMessages: "The messages are not shown on this page. They are in the PDF.",
    fileTitle: "Check Your Copy",
    fileLead:
      "Add the PDF you received to see whether it has changed. It is checked on your device and is not sent anywhere.",
    filePick: "Choose the PDF",
    fileAgain: "Choose Another PDF",
    fileChecking: "Checking the file…",
    fileSameTitle: "This PDF has not changed",
    fileSameBody: "It is exactly the file the system issued.",
    fileOtherTitle: "This is not the file the system issued",
    fileOtherBody:
      "It was changed, saved again, or is a different document. Ask for the original PDF.",
    fileFailedTitle: "The file could not be checked",
    fileFailedBody: "Try again, or open this page in another browser.",
    hash: "Fingerprint of the Conversation",
    fileHash: "Fingerprint of the PDF",
  },
  fr: {
    validTitle: "Ce certificat est authentique",
    validBody:
      "Le système de l’entreprise indiquée ci-dessous a certifié cette conversation. Ses enregistrements verrouillés correspondent toujours au certificat.",
    brokenTitle: "Ce certificat ne correspond plus",
    brokenBody:
      "Il a bien été délivré ici, mais les enregistrements verrouillés du système n’y correspondent plus. Contactez l’entreprise indiquée ci-dessous avant de vous y fier.",
    details: "La conversation certifiée",
    number: "Certificat",
    issued: "Certifié le",
    by: "Certifié par",
    bySystem: "Le système, automatiquement",
    first: "Premier message",
    last: "Dernier message",
    count: "Messages",
    edited: "Messages modifiés",
    deleted: "Messages supprimés",
    calls: "Appels vocaux",
    zone: "Heures affichées en",
    people: "Participants",
    staff: "Entreprise",
    client: "Client",
    auditor: "Auditeur externe",
    team: "L’équipe de l’entreprise",
    someone: "Nom non enregistré",
    noMessages: "Les messages ne sont pas affichés sur cette page. Ils figurent dans le PDF.",
    fileTitle: "Vérifier votre exemplaire",
    fileLead:
      "Ajoutez le PDF reçu pour savoir s’il a changé. Il est vérifié sur votre appareil et n’est envoyé nulle part.",
    filePick: "Choisir le PDF",
    fileAgain: "Choisir un autre PDF",
    fileChecking: "Vérification du fichier…",
    fileSameTitle: "Ce PDF n’a pas changé",
    fileSameBody: "C’est exactement le fichier délivré par le système.",
    fileOtherTitle: "Ce n’est pas le fichier délivré par le système",
    fileOtherBody:
      "Il a été modifié, enregistré à nouveau, ou il s’agit d’un autre document. Demandez le PDF d’origine.",
    fileFailedTitle: "Le fichier n’a pas pu être vérifié",
    fileFailedBody: "Réessayez, ou ouvrez cette page dans un autre navigateur.",
    hash: "Empreinte de la conversation",
    fileHash: "Empreinte du PDF",
  },
};

type Words = (typeof WORDS)["en"];
type FileState = "IDLE" | "CHECKING" | "SAME" | "OTHER" | "FAILED";

/** Day-first, in the zone the PDF printed its times in, so both read the same hour. */
function when(iso: string, lang: Lang, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "fr-FR", { dateStyle: "long", timeStyle: "short", timeZone }).format(d);
}

async function fingerprintOf(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function Lines({ lines }: { lines: [string, React.ReactNode][] }) {
  return (
    <dl className="mt-2">
      {lines.map(([label, value], i) => (
        <div
          key={i}
          className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 border-b border-border/60 py-2 last:border-0"
        >
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="text-sm font-medium [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function CheckCopy({ w, fileHash }: { w: Words; fileHash: string }) {
  const [state, setState] = React.useState<FileState>("IDLE");
  const [name, setName] = React.useState("");

  const check = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file || state === "CHECKING") return;
    setName(file.name);
    setState("CHECKING");
    try {
      setState((await fingerprintOf(file)) === fileHash ? "SAME" : "OTHER");
    } catch {
      setState("FAILED");
    }
  };

  return (
    <section className="lux-card p-5">
      <h2 className="text-title font-semibold">{w.fileTitle}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{w.fileLead}</p>
      {/* Dropping is a pointer shortcut over the real file input inside, which
          is what the keyboard and a screen reader use (as in mail-copy-view.tsx). */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        className="mt-4 rounded-lg border border-dashed border-border p-5 text-center"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void check(e.dataTransfer.files);
        }}
      >
        <FilePicker
          variant="inline"
          accept="application/pdf,.pdf"
          label={w.fileTitle}
          disabled={state === "CHECKING"}
          onPaste={false}
          onPick={(files) => void check(files)}
          trigger={state === "IDLE" ? w.filePick : w.fileAgain}
          triggerClassName="btn-surface inline-flex min-h-10 cursor-pointer items-center rounded-md px-4 py-2 text-sm font-semibold"
        />
      </div>
      <div aria-live="polite" className="mt-3 space-y-3">
        {name && <p className="break-all text-sm font-medium">{name}</p>}
        {state === "CHECKING" && <p className="text-sm text-muted-foreground">{w.fileChecking}</p>}
        {state === "SAME" && <Callout tone="ok" title={w.fileSameTitle}>{w.fileSameBody}</Callout>}
        {state === "OTHER" && <Callout tone="bad" title={w.fileOtherTitle}>{w.fileOtherBody}</Callout>}
        {state === "FAILED" && <Callout tone="warn" title={w.fileFailedTitle}>{w.fileFailedBody}</Callout>}
      </div>
    </section>
  );
}

/** `labels` are the words this page already has: the test banner's and the issuer's. */
export function ConversationProof({ lang, answer, labels }: {
  lang: Lang;
  answer: ConversationAnswer;
  labels: { testEnvTitle: string; testEnvBody: string; issuer: string };
}) {
  const w: Words = WORDS[lang];
  const cert = answer.certificate;
  const at = (iso: string) => when(iso, lang, cert.time_zone);
  const side = { STAFF: w.staff, CLIENT: w.client, AUDITOR: w.auditor };
  const counted: [string, number][] = [[w.edited, cert.counts.edited], [w.deleted, cert.counts.deleted], [w.calls, cert.counts.calls]];
  return (
    <div className="mt-6 space-y-6">
      {answer.test_environment && <Callout tone="warn" title={labels.testEnvTitle}>{labels.testEnvBody}</Callout>}
      <Callout tone={cert.intact ? "ok" : "bad"} title={cert.intact ? w.validTitle : w.brokenTitle}>
        {cert.intact ? w.validBody : w.brokenBody}
      </Callout>

      <CheckCopy w={w} fileHash={cert.file_hash} />

      <section>
        <h2 className="text-title font-semibold">{w.details}</h2>
        <Lines
          lines={[
            [w.number, <span key="n" className="font-mono">{cert.number}</span>],
            [w.by, w.bySystem],
            [w.issued, at(cert.issued_at)],
            [w.first, at(cert.period_from)],
            [w.last, at(cert.period_to)],
            [w.zone, cert.time_zone],
            [w.count, cert.message_count],
            ...counted.filter(([, n]) => n > 0),
          ]}
        />
        <p className="mt-2 text-xs text-muted-foreground">{w.noMessages}</p>
      </section>

      <section>
        <h2 className="text-title font-semibold">{w.people}</h2>
        <Lines lines={cert.participants.map((p) => [side[p.side] || w.staff, p.name || (p.side === "STAFF" ? w.team : w.someone)])} />
      </section>

      {answer.issuer && (
        <section>
          <h2 className="text-title font-semibold">{labels.issuer}</h2>
          <p className="mt-1 text-sm">
            {answer.issuer.legal_name}
            {answer.issuer.rccm ? ` · RCCM ${answer.issuer.rccm}` : ""}
            {answer.issuer.niu ? ` · NIU ${answer.issuer.niu}` : ""}
          </p>
          {answer.issuer.address && <p className="text-sm text-muted-foreground">{answer.issuer.address}</p>}
        </section>
      )}

      <section className="space-y-2">
        {[[w.fileHash, cert.file_hash], [w.hash, cert.content_hash]].map(([label, hash]) => (
          <div key={label}>
            <p className="text-sm text-muted-foreground">{label}</p>
            <p className="break-all font-mono text-xs">{hash}</p>
          </div>
        ))}
      </section>
    </div>
  );
}

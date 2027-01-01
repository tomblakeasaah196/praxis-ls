/**
 * The proof of a certified conversation (Print and Authenticate), as its QR
 * opens it for a company with no website of its own. The website's version, and
 * why the page shows PROOF ONLY and NO MESSAGES:
 * public-web/src/features/verify/conversation-proof.tsx. A company moving from
 * one to the other must not read two different answers for the same paper, so
 * the words below are that page's, and the test beside this file holds them to it.
 *
 * THE FILE NEVER LEAVES THE DEVICE: the browser works out its fingerprint and
 * compares it with the one the system kept when it issued the PDF.
 */
import * as React from "react";
import { FilePicker } from "@/components/ui/image-upload";
import { Callout } from "@/components/ui/callout";

type Lang = "fr" | "en";

export type ConversationAnswer = {
  kind: "CONVERSATION";
  language?: "fr" | "en";
  test_environment?: boolean;
  certificate: {
    number: string;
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

/** The words this proof shares with the page of a signed document. */
type PageWords = { testEnvTitle: string; testEnvBody: string; issuer: string };

export const WORDS = {
  en: {
    convValidTitle: "This certificate is genuine",
    convValidBody:
      "The system of the company named below certified this conversation. Its locked records still match the certificate.",
    convBrokenTitle: "This certificate no longer matches",
    convBrokenBody:
      "It was issued here, but the system’s locked records no longer match it. Contact the company named below before relying on it.",
    convDetails: "The Certified Conversation",
    convNumber: "Certificate",
    convIssued: "Certified On",
    convBy: "Certified By",
    convBySystem: "The system, automatically",
    convFirst: "First Message",
    convLast: "Last Message",
    convCount: "Messages",
    convEdited: "Edited Messages",
    convDeleted: "Deleted Messages",
    convCalls: "Voice Calls",
    convZone: "Times Shown In",
    convPeople: "Who Took Part",
    convStaff: "Company",
    convClient: "Client",
    convAuditor: "External Auditor",
    convTeam: "The company’s team",
    convSomeone: "Name not recorded",
    convNoMessages: "The messages are not shown on this page. They are in the PDF.",
    convFileTitle: "Check Your Copy",
    convFileLead:
      "Add the PDF you received to see whether it has changed. It is checked on your device and is not sent anywhere.",
    convFilePick: "Choose the PDF",
    convFileAgain: "Choose Another PDF",
    convFileChecking: "Checking the file…",
    convFileSameTitle: "This PDF has not changed",
    convFileSameBody: "It is exactly the file the system issued.",
    convFileOtherTitle: "This is not the file the system issued",
    convFileOtherBody:
      "It was changed, saved again, or is a different document. Ask for the original PDF.",
    convFileFailedTitle: "The file could not be checked",
    convFileFailedBody: "Try again, or open this page in another browser.",
    convHash: "Fingerprint of the Conversation",
    convFileHash: "Fingerprint of the PDF",
  },
  fr: {
    convValidTitle: "Ce certificat est authentique",
    convValidBody:
      "Le système de l’entreprise indiquée ci-dessous a certifié cette conversation. Ses enregistrements verrouillés correspondent toujours au certificat.",
    convBrokenTitle: "Ce certificat ne correspond plus",
    convBrokenBody:
      "Il a bien été délivré ici, mais les enregistrements verrouillés du système n’y correspondent plus. Contactez l’entreprise indiquée ci-dessous avant de vous y fier.",
    convDetails: "La conversation certifiée",
    convNumber: "Certificat",
    convIssued: "Certifié le",
    convBy: "Certifié par",
    convBySystem: "Le système, automatiquement",
    convFirst: "Premier message",
    convLast: "Dernier message",
    convCount: "Messages",
    convEdited: "Messages modifiés",
    convDeleted: "Messages supprimés",
    convCalls: "Appels vocaux",
    convZone: "Heures affichées en",
    convPeople: "Participants",
    convStaff: "Entreprise",
    convClient: "Client",
    convAuditor: "Auditeur externe",
    convTeam: "L’équipe de l’entreprise",
    convSomeone: "Nom non enregistré",
    convNoMessages: "Les messages ne sont pas affichés sur cette page. Ils figurent dans le PDF.",
    convFileTitle: "Vérifier votre exemplaire",
    convFileLead:
      "Ajoutez le PDF reçu pour savoir s’il a changé. Il est vérifié sur votre appareil et n’est envoyé nulle part.",
    convFilePick: "Choisir le PDF",
    convFileAgain: "Choisir un autre PDF",
    convFileChecking: "Vérification du fichier…",
    convFileSameTitle: "Ce PDF n’a pas changé",
    convFileSameBody: "C’est exactement le fichier délivré par le système.",
    convFileOtherTitle: "Ce n’est pas le fichier délivré par le système",
    convFileOtherBody:
      "Il a été modifié, enregistré à nouveau, ou il s’agit d’un autre document. Demandez le PDF d’origine.",
    convFileFailedTitle: "Le fichier n’a pas pu être vérifié",
    convFileFailedBody: "Réessayez, ou ouvrez cette page dans un autre navigateur.",
    convHash: "Empreinte de la conversation",
    convFileHash: "Empreinte du PDF",
  },
} as const;

type Words = (typeof WORDS)[Lang];

/** In the time zone the PDF prints its times in, so the page and the paper read the same hour. */
function when(iso: string, lang: Lang, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "fr-FR", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone,
  }).format(d);
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 border-b border-border/60 py-2 last:border-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}

type FileState = "IDLE" | "CHECKING" | "SAME" | "OTHER" | "FAILED";

async function fingerprintOf(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function CheckCopy({ w, fileHash }: { w: Words; fileHash: string }) {
  const [state, setState] = React.useState<FileState>("IDLE");
  const [name, setName] = React.useState("");
  const [over, setOver] = React.useState(false);

  const check = async (files: FileList | null) => {
    const file = files?.[0];
    // One at a time: a second file dropped now could be given the first one's answer.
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
      {/* Dropping is a pointer shortcut over the real file input inside, which
          is what the keyboard and a screen reader use (as in file-drop.tsx). */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        className={`space-y-3 rounded-lg ${over ? "outline-dashed outline-2 outline-offset-4 outline-primary" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void check(e.dataTransfer.files);
        }}
      >
        <h2 className="text-title font-semibold">{w.convFileTitle}</h2>
        <p className="text-sm text-muted-foreground">{w.convFileLead}</p>
        <FilePicker
          variant="inline"
          accept=".pdf,application/pdf"
          label={w.convFilePick}
          disabled={state === "CHECKING"}
          // Its paste button speaks the staff member's language, not the reader's.
          onPaste={false}
          onPick={(files) => void check(files)}
          trigger={state === "IDLE" ? w.convFilePick : w.convFileAgain}
          triggerClassName="btn-primary inline-flex min-h-11 cursor-pointer items-center rounded-md px-4 py-2 text-sm font-semibold focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2"
        />
        <div aria-live="polite" className="space-y-2">
          {name ? <p className="break-all text-sm font-medium">{name}</p> : null}
          {state === "CHECKING" && <p className="text-sm text-muted-foreground">{w.convFileChecking}</p>}
          {state === "SAME" && (
            <Callout tone="ok" title={w.convFileSameTitle}>
              {w.convFileSameBody}
            </Callout>
          )}
          {state === "OTHER" && (
            <Callout tone="bad" title={w.convFileOtherTitle}>
              {w.convFileOtherBody}
            </Callout>
          )}
          {state === "FAILED" && (
            <Callout tone="warn" title={w.convFileFailedTitle}>
              {w.convFileFailedBody}
            </Callout>
          )}
        </div>
      </div>
    </section>
  );
}

const SIDE = { STAFF: "convStaff", CLIENT: "convClient", AUDITOR: "convAuditor" } as const;

export function ConversationProof({ c, lang, answer }: { c: PageWords; lang: Lang; answer: ConversationAnswer }) {
  const w = WORDS[lang];
  const cert = answer.certificate;
  const at = (iso: string) => when(iso, lang, cert.time_zone);
  return (
    <div className="mt-6 space-y-6">
      {answer.test_environment && (
        <Callout tone="warn" title={c.testEnvTitle}>
          {c.testEnvBody}
        </Callout>
      )}

      <Callout tone={cert.intact ? "ok" : "bad"} title={cert.intact ? w.convValidTitle : w.convBrokenTitle}>
        {cert.intact ? w.convValidBody : w.convBrokenBody}
      </Callout>

      <CheckCopy w={w} fileHash={cert.file_hash} />

      <section>
        <h2 className="text-title font-semibold">{w.convDetails}</h2>
        <dl className="mt-2">
          <Row label={w.convNumber} value={<span className="font-mono">{cert.number}</span>} />
          <Row label={w.convBy} value={w.convBySystem} />
          <Row label={w.convIssued} value={at(cert.issued_at)} />
          <Row label={w.convFirst} value={at(cert.period_from)} />
          <Row label={w.convLast} value={at(cert.period_to)} />
          <Row label={w.convZone} value={cert.time_zone} />
          <Row label={w.convCount} value={cert.message_count} />
          {cert.counts.edited > 0 && <Row label={w.convEdited} value={cert.counts.edited} />}
          {cert.counts.deleted > 0 && <Row label={w.convDeleted} value={cert.counts.deleted} />}
          {cert.counts.calls > 0 && <Row label={w.convCalls} value={cert.counts.calls} />}
        </dl>
        <p className="mt-2 text-xs text-muted-foreground">{w.convNoMessages}</p>
      </section>

      <section>
        <h2 className="text-title font-semibold">{w.convPeople}</h2>
        <dl className="mt-2">
          {cert.participants.map((p, i) => (
            <Row
              key={i}
              label={w[SIDE[p.side] ?? "convStaff"]}
              value={p.name || (p.side === "STAFF" ? w.convTeam : w.convSomeone)}
            />
          ))}
        </dl>
      </section>

      {answer.issuer && (
        <section>
          <h2 className="text-title font-semibold">{c.issuer}</h2>
          <p className="mt-1 text-sm">
            {answer.issuer.legal_name}
            {answer.issuer.rccm ? ` · RCCM ${answer.issuer.rccm}` : ""}
            {answer.issuer.niu ? ` · NIU ${answer.issuer.niu}` : ""}
          </p>
          {answer.issuer.address && <p className="text-sm text-muted-foreground">{answer.issuer.address}</p>}
        </section>
      )}

      <section className="space-y-2">
        {[
          [w.convFileHash, cert.file_hash],
          [w.convHash, cert.content_hash],
        ].map(([label, hash]) => (
          <div key={label}>
            <p className="text-sm text-muted-foreground">{label}</p>
            <p className="break-all font-mono text-xs">{hash}</p>
          </div>
        ))}
      </section>
    </div>
  );
}

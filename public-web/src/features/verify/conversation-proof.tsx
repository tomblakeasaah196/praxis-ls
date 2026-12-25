/**
 * What the code on a certified conversation answers (Print and Authenticate,
 * owner request 24/12/2026): PROOF ONLY, NO MESSAGES. Who took part, the
 * period, how many messages, when the system certified it, and a place to
 * check a copy of the PDF.
 *
 * THE FILE NEVER LEAVES THE DEVICE. A conversation is private to the people in
 * it, and whoever holds the PDF may not be the one who may send it on. The
 * browser works out the file's fingerprint and compares it with the one the
 * system kept when it issued the PDF.
 */
import * as React from "react";
import { FilePicker } from "@/components/ui/file-input";
import { Card } from "@/components/ui/card";
import { formatWhen, Notice, Row, type Copy, type Lang } from "./verify-parts";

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

type FileState = "IDLE" | "CHECKING" | "SAME" | "OTHER" | "FAILED";

async function fingerprintOf(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function CheckCopy({ c, fileHash }: { c: Copy; fileHash: string }) {
  const [state, setState] = React.useState<FileState>("IDLE");
  const [name, setName] = React.useState("");
  const [over, setOver] = React.useState(false);

  const check = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setName(file.name);
    setState("CHECKING");
    try {
      setState((await fingerprintOf(file)) === fileHash ? "SAME" : "OTHER");
    } catch {
      setState("FAILED");
    }
  };

  return (
    <Card padded as="section">
      <div
        className="space-y-3 rounded-[var(--radius)]"
        // Written here, not as classes: the stylesheet is every page's first paint.
        style={over ? { outline: "2px dashed rgb(var(--primary))", outlineOffset: 4 } : undefined}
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
        <h2 className="text-lg font-semibold">{c("convFileTitle")}</h2>
        <p className="text-sm text-muted-foreground">{c("convFileLead")}</p>
        <FilePicker
          accept=".pdf,application/pdf"
          label={c("convFilePick")}
          disabled={state === "CHECKING"}
          onPick={(files) => void check(files)}
          className="inline-block"
          trigger={
            <span className="btn-primary inline-flex min-h-11 items-center rounded-[var(--radius)] px-4 text-sm font-medium">
              {c(state === "IDLE" ? "convFilePick" : "convFileAgain")}
            </span>
          }
        />
        <div aria-live="polite" className="space-y-2">
          {name ? <p className="break-all text-sm font-medium">{name}</p> : null}
          {state === "CHECKING" && <p className="text-sm text-muted-foreground">{c("convFileChecking")}</p>}
          {state === "SAME" && (
            <Notice tone="ok" title={c("convFileSameTitle")}>
              {c("convFileSameBody")}
            </Notice>
          )}
          {state === "OTHER" && (
            <Notice tone="bad" title={c("convFileOtherTitle")}>
              {c("convFileOtherBody")}
            </Notice>
          )}
          {state === "FAILED" && (
            <Notice tone="warn" title={c("convFileFailedTitle")}>
              {c("convFileFailedBody")}
            </Notice>
          )}
        </div>
      </div>
    </Card>
  );
}

const SIDE: Record<string, string> = { STAFF: "convStaff", CLIENT: "convClient", AUDITOR: "convAuditor" };

export function ConversationProof({ c, lang, answer }: { c: Copy; lang: Lang; answer: ConversationAnswer }) {
  const cert = answer.certificate;
  const when = (iso: string) => formatWhen(iso, lang, cert.time_zone);
  return (
    <div className="mt-6 space-y-6">
      {answer.test_environment && (
        <Notice tone="warn" title={c("testEnvTitle")}>
          {c("testEnvBody")}
        </Notice>
      )}

      <Notice tone={cert.intact ? "ok" : "bad"} title={c(cert.intact ? "convValidTitle" : "convBrokenTitle")}>
        {c(cert.intact ? "convValidBody" : "convBrokenBody")}
      </Notice>

      <CheckCopy c={c} fileHash={cert.file_hash} />

      <section>
        <h2 className="text-lg font-semibold">{c("convDetails")}</h2>
        <dl className="mt-2">
          <Row label={c("convNumber")} value={<span className="font-mono">{cert.number}</span>} />
          <Row label={c("convBy")} value={c("convBySystem")} />
          <Row label={c("convIssued")} value={when(cert.issued_at)} />
          <Row label={c("convFirst")} value={when(cert.period_from)} />
          <Row label={c("convLast")} value={when(cert.period_to)} />
          <Row label={c("convZone")} value={cert.time_zone} />
          <Row label={c("convCount")} value={cert.message_count} />
          {cert.counts.edited > 0 && <Row label={c("convEdited")} value={cert.counts.edited} />}
          {cert.counts.deleted > 0 && <Row label={c("convDeleted")} value={cert.counts.deleted} />}
          {cert.counts.calls > 0 && <Row label={c("convCalls")} value={cert.counts.calls} />}
        </dl>
        <p className="mt-2 text-xs text-muted-foreground">{c("convNoMessages")}</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold">{c("convPeople")}</h2>
        <dl className="mt-2">
          {cert.participants.map((p, i) => (
            <Row
              key={i}
              label={c(SIDE[p.side] || "convStaff")}
              value={p.name || c(p.side === "STAFF" ? "convTeam" : "convSomeone")}
            />
          ))}
        </dl>
      </section>

      {answer.issuer && (
        <section>
          <h2 className="text-lg font-semibold">{c("issuer")}</h2>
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
          ["convFileHash", cert.file_hash],
          ["convHash", cert.content_hash],
        ].map(([key, hash]) => (
          <div key={key}>
            <p className="text-sm text-muted-foreground">{c(key)}</p>
            <p className="break-all font-mono text-xs">{hash}</p>
          </div>
        ))}
      </section>
    </div>
  );
}

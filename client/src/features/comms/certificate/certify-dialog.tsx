/**
 * Print and Authenticate (owner request, 24/12/2026): pick the first and the
 * last message of a conversation, and get everything between them as a PDF on
 * the company's letterhead, certified by the system.
 *
 * One dialog for a staff chat and for a client's thread. It says what the PDF
 * will hold before anything is printed, and says so when a period cannot be
 * certified: a message that no longer matches its locked history is a refusal,
 * never a warning to click past.
 *
 * Nobody certifies but the system, so nothing here asks for a reason, a name
 * or a signature. Only people in the conversation can open it (the server's
 * rule, not this screen's).
 */
import * as React from "react";
import i18n from "@/lib/i18n";
import { tn, tr, tv } from "@/lib/i18n";
import { dateTimeFmt } from "@/lib/format";
import { errMsg, useResource } from "@/lib/use-resource";
import {
  CERTIFICATE_LANGUAGES,
  certificateSummary,
  downloadCertificate,
  issueCertificate,
  myCertificates,
  sourceKey,
  type Certificate,
  type CertificateLanguage,
  type CertificateSource,
  type CertificateSummary,
} from "@/lib/certificate-api";
import { usePaperLanguage } from "@/lib/paper-languages";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { InfoHint } from "@/components/ui/info-hint";
import { Field } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { ErrorState, Spinner } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { EndPicker } from "./end-picker";
import { reversed, startOfDay, toFieldValue, type End } from "./period";

/** Each language under its own name, whichever one the screen is in. */
const LANGUAGE_NAME: Record<CertificateLanguage, string> = { en: "English", fr: "Français" };

const HEADING = "text-sm font-semibold text-foreground";

/** What the PDF will hold, in words: "9 messages, 1 photo, 2 calls". */
function contents(c: NonNullable<CertificateSummary["counts"]>): string {
  return [
    tn(c.messages, "1 message", "{{n}} messages"),
    c.photos && tn(c.photos, "1 photo", "{{n}} photos"),
    c.voice && tn(c.voice, "1 voice note", "{{n}} voice notes"),
    c.videos && tn(c.videos, "1 video", "{{n}} videos"),
    c.files && tn(c.files, "1 file", "{{n}} files"),
    c.records && tn(c.records, "1 record", "{{n}} records"),
    c.calls && tn(c.calls, "1 call", "{{n}} calls"),
    c.edited && tn(c.edited, "1 edited message", "{{n}} edited messages"),
    c.deleted && tn(c.deleted, "1 deleted message", "{{n}} deleted messages"),
  ]
    .filter(Boolean)
    .join(", ");
}

function overWords(o: CertificateSummary["over"][number]): string {
  const vars = { count: o.count, limit: o.limit };
  if (o.what === "messages") return tv("This period has {{count}} messages. One certificate holds {{limit}}.", vars);
  if (o.what === "photos") return tv("This period has {{count}} photos. One certificate holds {{limit}}.", vars);
  if (o.what === "files") return tv("This period has {{count}} files. One certificate holds {{limit}}.", vars);
  return tv("The files in this period add up to {{count}} MB. One certificate holds {{limit}} MB.", vars);
}

/** What the period holds, or why it cannot be certified. */
function PeriodSummary({ summary }: { summary: CertificateSummary }) {
  const { counts, problems, problem_count: broken, over, voice_to_write: voice } = summary;
  return (
    <div className="space-y-2 text-sm">
      {counts ? <p>{contents(counts)}</p> : null}
      {voice && !broken && !over.length ? (
        <p className="text-muted-foreground">
          {tn(
            voice,
            "1 voice note will be written out while the PDF is made. This can take up to a minute.",
            "{{n}} voice notes will be written out while the PDF is made. This can take up to a minute.",
          )}
        </p>
      ) : null}
      {broken ? (
        <Callout tone="bad" title={tr("This period cannot be certified")}>
          <p>
            {tn(
              broken,
              "1 message no longer matches its locked history. Choose a period without it.",
              "{{n}} messages no longer match their locked history. Choose a period without them.",
            )}
          </p>
          <ul className="num mt-1 flex flex-wrap gap-x-4">
            {problems.map((p) => (
              <li key={`${p.message_id}:${p.reason}`}>{dateTimeFmt(p.at)}</li>
            ))}
          </ul>
        </Callout>
      ) : null}
      {over.length ? (
        <Callout tone="warn" title={tr("This period is too long")}>
          {over.map((o) => (
            <p key={o.what}>{overWords(o)}</p>
          ))}
        </Callout>
      ) : null}
    </div>
  );
}

export function CertifyDialog({
  source,
  name,
  lastAt,
  onClose,
}: {
  source: CertificateSource;
  /** What the conversation is called for the person reading. */
  name: string;
  /** When its newest message was sent: where both ends start. */
  lastAt?: string | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const [start, setStart] = React.useState<End>(() => ({
    value: startOfDay(toFieldValue(lastAt || new Date())),
    message: null,
  }));
  const [end, setEnd] = React.useState<End>(() => ({ value: toFieldValue(lastAt || new Date()), message: null }));
  const { only } = usePaperLanguage("COMMS_CERTIFIED_EXPORT");
  const [picked, setLanguage] = React.useState<CertificateLanguage>(i18n.language?.startsWith("fr") ? "fr" : "en");
  const language = only ?? picked;
  const [entityId, setEntityId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<Certificate | null>(null);

  const from = start.message?.message_id || null;
  const to = end.message?.message_id || null;
  const backwards = reversed(start.message, end.message);
  const ends = from && to && !backwards ? `${from}:${to}` : null;

  const shelf = useResource(() => myCertificates(source), [sourceKey(source)], { fresh: true });
  const check = useResource(
    async () => (ends ? { ends, ...(await certificateSummary(source, from as string, to as string)) } : null),
    [sourceKey(source), ends],
    { fresh: true },
  );
  const summary = ends && check.data?.ends === ends ? check.data : null;
  const ready = Boolean(summary?.counts && !summary.problem_count && !summary.over.length);
  // The answer lands below the fold of a short window: bring it into view.
  const outcome = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (done || error) outcome.current?.scrollIntoView({ block: "nearest" });
  }, [done, error]);
  const companies = shelf.data?.companies || [];
  const earlier = shelf.data?.certificates || [];

  const change = (set: (next: End) => void) => (next: End) => {
    set(next);
    setDone(null);
    setError(null);
  };

  async function download(c: Certificate) {
    try {
      await downloadCertificate(source, c);
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  async function print() {
    if (!from || !to || !ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const made = await issueCertificate(source, {
        from_message_id: from,
        to_message_id: to,
        language,
        entity_id: entityId || null,
      });
      setDone(made);
      shelf.reload();
      await download(made);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      title={tr("Print and Authenticate")}
      size="xl"
      dismissible={!busy}
      footer={
        <>
          <Button variant="ghost" icon={null} onClick={onClose} disabled={busy}>
            {done ? tr("Close") : tr("Cancel")}
          </Button>
          {/* @access:open certifying needs only Chat or Client Inbox view, and a place in the conversation: the server checks both. */}
          <Button icon={null} onClick={() => void print()} loading={busy} disabled={!ready || busy}>
            {tr("Print and Authenticate")}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <p className="text-sm font-medium">{name}</p>
        <div className="grid gap-5 sm:grid-cols-2">
          <EndPicker side="start" source={source} end={start} onChange={change(setStart)} />
          <EndPicker side="end" source={source} end={end} onChange={change(setEnd)} />
        </div>

        <section className="space-y-2" aria-live="polite">
          <div className="flex items-center gap-1.5">
            <h3 className={HEADING}>{tr("What Will Be Printed")}</h3>
            <InfoHint label={tr("About what is printed")}>
              {tr("Every message between the two you pick. None can be left out. The system compares each one with its locked history before it certifies.")}
            </InfoHint>
          </div>
          {backwards ? (
            <Callout tone="warn" title={tr("The last message was sent before the first one")}>
              {tr("Pick a later message on the right, or an earlier one on the left.")}
            </Callout>
          ) : !ends ? (
            <p className="text-sm text-muted-foreground">{tr("Pick the first and the last message.")}</p>
          ) : check.error ? (
            <ErrorState message={check.error} />
          ) : !summary ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner className="h-4 w-4" /> {tr("Checking the messages…")}
            </p>
          ) : (
            <PeriodSummary summary={summary} />
          )}
        </section>

        <div className="grid gap-4 empty:hidden sm:grid-cols-2">
          {!only && (
            <Field
              label={tr("Language of the PDF")}
              about={tr("The headings and notes. Messages stay in the language they were written in.")}
            >
              <Select value={language} onChange={(e) => setLanguage(e.target.value as CertificateLanguage)}>
                {CERTIFICATE_LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {LANGUAGE_NAME[l]}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {companies.length > 1 ? (
            <Field label={tr("Letterhead")}>
              <Select value={entityId || companies[0].entity_id} onChange={(e) => setEntityId(e.target.value)}>
                {companies.map((c) => (
                  <option key={c.entity_id} value={c.entity_id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
        </div>

        {error || done ? (
          <div ref={outcome}>
            {error ? <ErrorState message={error} /> : null}
            {done ? (
              <Callout tone="ok" title={tv("{{number}} is certified by the system", { number: done.number })}>
                {tr("The PDF is in your downloads, and a copy is kept in the Document Vault.")}
              </Callout>
            ) : null}
          </div>
        ) : null}

        {earlier.length ? (
          <section className="space-y-2">
            <div className="flex items-center gap-1.5">
              <h3 className={HEADING}>{tr("Your Certificates")}</h3>
              <InfoHint label={tr("About your certificates")}>
                {tr("The ones you printed from this conversation. Only you can download them.")}
              </InfoHint>
            </div>
            <ul className="max-h-52 divide-y divide-border overflow-y-auto rounded-lg border border-border">
              {earlier.map((c) => (
                <li key={c.certificate_id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="num block truncate font-medium">{c.number}</span>
                    <span className="num block text-xs text-muted-foreground">
                      {tv("{{from}} to {{to}}", { from: dateTimeFmt(c.period_from), to: dateTimeFmt(c.period_to) })}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0"
                    aria-label={tv("Download {{name}}", { name: c.number })}
                    onClick={() => void download(c)}
                  >
                    {tr("Download")}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </Dialog>
  );
}

/**
 * The open reference document: what it is, its languages, and Read, Download.
 * A reader is given the file in their own language and may switch; one that
 * exists in a single language says so ("French Only"), and is never translated
 * by us. An earlier edition is kept to be read, and is always marked Replaced.
 */
import * as React from "react";
import { reference as rules } from "@shared";
import { screenLang, tn, tr, trc, tv } from "@/lib/i18n";
import { dateFmt, withScheme } from "@/lib/format";
import { useIsDesktop } from "@/lib/use-media-query";
import { errMsg } from "@/lib/use-resource";
import {
  editionName,
  languagesWords,
  nameOf,
  referenceApi,
  regionName,
  topicName,
  type ReferenceDocument,
  type ReferenceEdition,
  type ReferenceFile,
} from "@/lib/reference-api";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { PAPER_SIZE, PdfPages } from "@/components/pdf-pages";

/** Included with the app, or added by this company. */
export function ScopePill({ scope }: { scope: ReferenceDocument["scope"] }) {
  return (
    <Pill tone={scope === "included" ? "blue" : "orange"}>
      <span>{scope === "included" ? trc("Included", "reference") : tr("Added by Us")}</span>
    </Pill>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  if (!children) return null;
  return (
    <div className="flex items-baseline justify-between gap-3 py-2 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-right">{children}</dd>
    </div>
  );
}

/** Which of the two languages to show; nothing to choose when there is one file. */
function LanguageSwitch({ files, value, onChange }: { files: readonly ReferenceFile[]; value: "fr" | "en"; onChange: (l: "fr" | "en") => void }) {
  if (files.length < 2) return null;
  return (
    <Segmented
      label={tr("Language")}
      value={value}
      onChange={onChange}
      options={[
        { value: "fr", label: "FR" },
        { value: "en", label: "EN" },
      ]}
    />
  );
}

/** The pages themselves, over the screen. */
export function ReadDialog({ doc, edition, lang, onLang, onClose }: {
  doc: ReferenceDocument;
  edition: ReferenceEdition;
  lang: "fr" | "en";
  onLang: (l: "fr" | "en") => void;
  onClose: () => void;
}) {
  const file = rules.fileFor(edition.files, lang);
  const [blob, setBlob] = React.useState<Blob | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const toast = useToast();
  const isDesktop = useIsDesktop();
  const { scope } = doc;
  const id = file?.file_id;
  React.useEffect(() => {
    if (!id) return;
    const stop = new AbortController();
    setBlob(null);
    setFailed(null);
    referenceApi
      .bytes(scope, id, stop.signal)
      .then((b) => !stop.signal.aborted && setBlob(b))
      .catch((e) => !stop.signal.aborted && setFailed(errMsg(e)));
    return () => stop.abort();
  }, [scope, id]);
  if (!file) return null;
  // Beside the title where there is room for both; above the pages on a phone.
  const tools = (
    <div className="flex items-center gap-2">
      {edition.state === "replaced" && <Pill>{tr("Replaced")}</Pill>}
      <LanguageSwitch files={edition.files} value={lang} onChange={onLang} />
      <Button size="sm" variant="outline" onClick={() => void referenceApi.download(doc, edition, file).catch((e) => toast.error(errMsg(e)))}>
        {tr("Download")}
      </Button>
    </div>
  );
  const title = [nameOf(doc), editionName(edition)].filter(Boolean).join(" · ");
  return (
    <Dialog
      open
      onClose={onClose}
      size="screen"
      title={title}
      headerRight={isDesktop ? tools : undefined}
    >
      {!isDesktop && <div className="mb-3">{tools}</div>}
      {failed ? <ErrorState message={failed} /> : <PdfPages blob={blob} title={title} className="h-[78dvh]" fitCap={PAPER_SIZE} />}
    </Dialog>
  );
}

export function ReferencePanel({ doc, actions }: {
  doc: ReferenceDocument;
  /** What whoever may add documents can do to one of the company's own. */
  actions?: React.ReactNode;
}) {
  const [lang, setLang] = React.useState<"fr" | "en">(() => screenLang());
  const [reading, setReading] = React.useState<ReferenceEdition | null>(null);
  const toast = useToast();
  const { edition } = doc;
  const live = edition?.files.filter((f) => f.live) ?? [];
  const file = rules.fileFor(live, lang);
  const readable = edition ? { ...edition, files: live } : null;
  // The two files say where each comes from; the one shown is the one named.
  const source = file?.source_name;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <ScopePill scope={doc.scope} />
          {/* In a span: a pill given a bare word re-cases it, and OHADA is not "Ohada". */}
          <Pill><span>{regionName(doc.region)}</span></Pill>
          <Pill><span>{topicName(doc.topic)}</span></Pill>
          {!edition && <Pill tone="warn">{tr("Draft")}</Pill>}
        </div>
        <h2 className="text-lg font-semibold leading-snug">{nameOf(doc)}</h2>
        <p className="text-sm text-muted-foreground">
          {[editionName(edition || doc.draft), file?.pages ? tn(file.pages, "{{n}} page", "{{n}} pages") : ""].filter(Boolean).join(" · ")}
        </p>
      </div>

      {readable && file && edition ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => setReading(readable)}>{trc("Read", "action")}</Button>
          <Button variant="outline" onClick={() => void referenceApi.download(doc, edition, file).catch((e) => toast.error(errMsg(e)))}>
            {tr("Download")}
          </Button>
          <LanguageSwitch files={live} value={lang} onChange={setLang} />
        </div>
      ) : null}
      {actions}

      {edition ? (
        <dl className="divide-y rounded-lg border px-3">
          <Detail label={tr("Source")}>
            {source && file?.source_url ? (
              <a className="text-primary-ink underline-offset-2 hover:underline" href={withScheme(file.source_url)} target="_blank" rel="noopener noreferrer">
                {source}
              </a>
            ) : (
              source
            )}
          </Detail>
          <Detail label={tr("Date of the Text")}>{edition.text_date ? dateFmt(edition.text_date) : null}</Detail>
          <Detail label={tr("Languages")}>{languagesWords(live)}</Detail>
        </dl>
      ) : null}

      {doc.earlier.length > 0 && (
        <section className="space-y-1">
          <h3 className="text-sm font-semibold">{tr("Earlier Editions")}</h3>
          <ul className="divide-y rounded-lg border">
            {doc.earlier.map((e) => (
              <li key={e.edition_id}>
                <button
                  type="button"
                  onClick={() => setReading({ ...e, files: e.files.filter((f) => f.live) })}
                  className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted"
                >
                  <span className="font-medium">{editionName(e) || (e.published_at ? tv("Published {{date}}", { date: dateFmt(e.published_at) }) : tr("Earlier Edition"))}</span>
                  <Pill>{tr("Replaced")}</Pill>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {reading && <ReadDialog doc={doc} edition={reading} lang={lang} onLang={setLang} onClose={() => setReading(null)} />}
    </div>
  );
}

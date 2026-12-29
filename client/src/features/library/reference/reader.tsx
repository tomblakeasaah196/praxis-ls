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
import { readingApi } from "@/lib/reading-api";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { Reader } from "@/components/reader/reader";
import { scanWords } from "@/components/reader/use-find";
import { preparing, useTimeLeft } from "./scan-time";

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

/** Why the words of a file cannot be looked for yet, or null when they can. */
function noSearch(file: ReferenceFile, left: number | null): string | null {
  if (file.words_state === "ready") return null;
  if (file.words_state === "reading") return tr("Search is being prepared. You can read in the meantime.");
  return file.words_state === "scan" ? preparing(file, left) || scanWords() : tr("The words of this file could not be read, so it cannot be searched.");
}

/** Where a file of a document stands: the edition holding it, the published one first. */
export function fileIn(doc: ReferenceDocument, fileId: string): { edition: ReferenceEdition; file: ReferenceFile } | null {
  for (const edition of [doc.edition, ...doc.earlier, doc.draft]) {
    const file = edition?.files.find((f) => f.file_id === fileId);
    if (edition && file) return { edition, file };
  }
  return null;
}

/** The text over the whole screen. Its address (`read`, and `page` in a link) opens it again, at that page; `find` lights a sentence on it. */
export function ReadText({ doc, fileId, page, words: lit, notice, onAsk, onFile, onClose }: {
  doc: ReferenceDocument;
  fileId: string;
  page: number | null;
  /** The sentence the link shows on that page. */
  words?: string | null;
  /** What they were asked to read of it, with Mark as Read. */
  notice?: React.ReactNode;
  /** Ask others to read it, for whoever may ask anybody: the page being read. */
  onAsk?: (page: number) => void;
  /** The same text in its other language. */
  onFile: (fileId: string) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const { scope } = doc;
  const at = fileIn(doc, fileId);
  const source = React.useMemo(() => (at ? readingApi.pieces(scope, at.file) : null), [scope, at?.file.file_id, at?.file.bytes]); // eslint-disable-line react-hooks/exhaustive-deps
  const pictures = Boolean(at?.file.scan);
  const words = React.useMemo(() => (pictures ? readingApi.scanWords(scope, fileId) : undefined), [pictures, scope, fileId]);
  const left = useTimeLeft(at?.file.scan ?? null);
  if (!at || !source) return null;
  const { edition, file } = at;
  const files = edition.files.filter((f) => f.live || edition.state === "draft");
  const lang = file.language === "en" ? "en" : "fr";
  const change = (l: "fr" | "en") => {
    const other = rules.fileFor(files, l);
    if (other) onFile(other.file_id);
  };
  return (
    <Reader
      id={file.file_id}
      title={nameOf(doc)}
      edition={editionName(edition)}
      mark={edition.state === "replaced" ? <Pill>{tr("Replaced")}</Pill> : undefined}
      languages={<LanguageSwitch files={files} value={lang} onChange={change} />}
      source={source}
      place={{ shelf: scope, id: file.file_id }}
      page={page}
      words={lit}
      language={file.language}
      publicWords={scope === "included"}
      notice={notice}
      onAsk={edition.state === "published" ? onAsk : undefined}
      search={(q, signal) => readingApi.find(scope, file.file_id, q, signal)}
      noSearch={noSearch(file, left)}
      scanWords={words}
      onDownload={() => void referenceApi.download(doc, edition, file).catch((e) => toast.error(errMsg(e)))}
      linkTo={(n) => rules.pageLink({ document_id: doc.document_id, file_id: file.file_id, page: n })}
      onClose={onClose}
    />
  );
}

export function ReferencePanel({ doc, onRead, onAsk, actions, asked }: {
  doc: ReferenceDocument;
  /** Open one of its files over the whole screen. */
  onRead: (fileId: string) => void;
  /** Ask others to read it, for whoever may. */
  onAsk?: () => void;
  /** What whoever may add documents can do to one of the company's own. */
  actions?: React.ReactNode;
  /** Who was asked to read it, for whoever asked. */
  asked?: React.ReactNode;
}) {
  const [lang, setLang] = React.useState<"fr" | "en">(() => screenLang());
  const toast = useToast();
  const { edition } = doc;
  const live = edition?.files.filter((f) => f.live) ?? [];
  const file = rules.fileFor(live, lang);
  // The two files say where each comes from; the one shown is the one named.
  const source = file?.source_name;
  const left = useTimeLeft(file?.scan ?? null);
  const soon = file ? preparing(file, left) : null;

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

      {file && edition ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => onRead(file.file_id)}>{trc("Read", "action")}</Button>
          <Button variant="outline" onClick={() => void referenceApi.download(doc, edition, file).catch((e) => toast.error(errMsg(e)))}>
            {tr("Download")}
          </Button>
          {onAsk && <Button variant="outline" onClick={onAsk}>{tr("Ask to Read")}</Button>}
          <LanguageSwitch files={live} value={lang} onChange={setLang} />
        </div>
      ) : null}
      {soon && <p className="text-sm text-muted-foreground">{soon}</p>}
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

      {asked}

      {doc.earlier.length > 0 && (
        <section className="space-y-1">
          <h3 className="text-sm font-semibold">{tr("Earlier Editions")}</h3>
          <ul className="divide-y rounded-lg border">
            {doc.earlier.map((e) => (
              <li key={e.edition_id}>
                <button
                  type="button"
                  onClick={() => {
                    const old = rules.fileFor(e.files.filter((f) => f.live), lang);
                    if (old) onRead(old.file_id);
                  }}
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
    </div>
  );
}

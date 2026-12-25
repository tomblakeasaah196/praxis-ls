/**
 * One line of the Account Opening Form's editor: a field, a paper or a question.
 *
 * Closed, it answers the three things people come for: is it asked, what is it
 * called, must it be answered. Open, it holds the rest (the name in the form's
 * three languages, a help line, the countries it is asked in, and another name
 * for some of them), so the list stays as short as the form it describes.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import type { AccountOpeningItem } from "@shared";
import { FORM_LANGUAGES, type FormLanguage, type LangText } from "@/lib/client-applications-api";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Switch } from "@/components/ui/switch";
import { ChevronIcon, LockIcon } from "@/components/ui/icons";
import { CountryChips } from "./countries";
import { LANG_LABEL, placeNames } from "./form-words";

/** A name or a help line, in the form's three languages side by side. */
export function WordsGrid({
  label,
  about,
  value,
  standard,
  onChange,
  maxLength = 160,
  focusFirst = false,
  hideLabel = false,
}: {
  label: string;
  about?: string;
  value: LangText | undefined;
  /** What stands where a language is left empty. */
  standard?: LangText | null;
  onChange: (next: LangText) => void;
  maxLength?: number;
  /** Start typing at once: a new line opened to be named. */
  focusFirst?: boolean;
  hideLabel?: boolean;
}) {
  const id = React.useId();
  const first = React.useRef<HTMLInputElement>(null);
  const [atOnce] = React.useState(focusFirst);
  React.useEffect(() => {
    if (atOnce) first.current?.focus();
  }, [atOnce]);
  return (
    <div role="group" aria-label={label} className="space-y-1.5">
      {hideLabel ? null : (
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <span>{label}</span>
          {about ? <InfoHint label={tv("About {{title}}", { title: label })}>{about}</InfoHint> : null}
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-3">
        {FORM_LANGUAGES.map((l, i) => (
          <div key={l}>
            <label htmlFor={`${id}-${l}`} className="micro">
              {LANG_LABEL[l]}
            </label>
            <Input
              id={`${id}-${l}`}
              aria-label={`${label}, ${LANG_LABEL[l]}`}
              value={value?.[l] || ""}
              placeholder={standard?.[l] || undefined}
              maxLength={maxLength}
              ref={i === 0 ? first : undefined}
              onChange={(e) => onChange({ ...value, [l]: e.target.value })}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

export type LineProps = {
  item: AccountOpeningItem;
  /** What the list shows it as, in the reader's language. */
  name: string;
  /** Its name in the standard form; null for a paper or question of the company's own. */
  standard: LangText | null;
  lang: FormLanguage;
  /** Must stay on the form: it can be renamed, not taken off. */
  locked?: boolean;
  /** Whether it must be answered: "COUNTRY" where the client's country decides, null where that means nothing. */
  required: boolean | "COUNTRY" | null;
  open: boolean;
  onOpen: () => void;
  onChange: (next: AccountOpeningItem) => void;
  problem?: string | null;
  /** A few words after the name ("Yes or no"). */
  note?: React.ReactNode;
  nameLabel?: string;
  /** Explains the name, where the country already gives one. */
  nameAbout?: string;
  /** What only this kind of line has: a question's type, a paper's place in the document list. */
  children?: React.ReactNode;
  /** Move and remove, for the lines a company orders or added. */
  actions?: React.ReactNode;
};

export function Line({ item, name, standard, lang, locked, required, open, onOpen, onChange, problem, note, nameLabel, nameAbout, children, actions }: LineProps) {
  const on = !item.off;
  const shown = name || tr("No name yet");
  const renamed = standard && standard[lang] && name !== standard[lang] ? standard[lang] : null;
  const names = item.names || [];
  const id = React.useId();
  const setName = (i: number, next: { countries: string[]; label: LangText }) => onChange({ ...item, names: names.map((n, j) => (j === i ? next : n)) });
  return (
    <li className={cn(open && "bg-muted/30", problem && "shadow-[inset_3px_0_0_rgb(var(--bad))]")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1">
        {locked ? (
          <span className="grid h-6 w-11 flex-none place-items-center text-muted-foreground" title={tr("Always asked")}>
            <LockIcon width={15} height={15} aria-hidden />
          </span>
        ) : (
          <Switch checked={on} onChange={(v) => onChange({ ...item, off: !v })} label={tv("Ask for {{name}}", { name: shown })} />
        )}
        <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={onOpen} className="flex min-h-9 min-w-0 flex-1 basis-24 flex-wrap items-center gap-x-2 gap-y-0.5 text-left">
          <span className={cn("text-sm font-medium", !on && "text-muted-foreground line-through", !name && "italic text-muted-foreground")}>{shown}</span>
          {renamed ? <span className="micro">{renamed}</span> : null}
          {note ? <span className="micro">{note}</span> : null}
          {on && item.countries?.length ? <Pill tone="blue">{placeNames(item.countries)}</Pill> : null}
        </button>
        <span className="ml-auto flex shrink-0 items-center gap-3">
          {locked ? (
            <span className="micro">{tr("Always asked")}</span>
          ) : required === null || !on ? null : (
            <Checkbox
              checked={required === "COUNTRY" ? "indeterminate" : required}
              onCheckedChange={(v) => onChange({ ...item, required: v })}
              label={
                <>
                  {required === "COUNTRY" ? tr("By Country") : tr("Required")}
                  <span className="sr-only">, {shown}</span>
                </>
              }
            />
          )}
          <button type="button" tabIndex={-1} aria-hidden onClick={onOpen} className="text-muted-foreground">
            <ChevronIcon className={cn("transition-transform", open && "rotate-180")} />
          </button>
        </span>
      </div>
      {problem ? (
        <p role="alert" className="px-3 pb-2 text-sm text-[rgb(var(--bad))]">
          {problem}
        </p>
      ) : null}
      {open ? (
        <div id={id} className="space-y-4 border-t px-3 py-3">
          <WordsGrid
            label={nameLabel || tr("Name")}
            about={nameAbout || (standard ? tr("A language left empty keeps the standard name.") : tr("Written in one language only, it is shown in that one to everybody."))}
            value={item.label}
            standard={standard}
            onChange={(label) => onChange({ ...item, label })}
            focusFirst={!name}
          />
          {children}
          <WordsGrid
            label={tr("Help Line")}
            about={tr("A few words shown under it on the form.")}
            value={item.hint}
            maxLength={300}
            onChange={(hint) => onChange({ ...item, hint })}
          />
          {locked ? null : (
            <div className="space-y-1.5">
              <p className="flex items-center gap-1.5 text-sm font-medium">
                <span>{tr("Asked In")}</span>
                <InfoHint label={tr("About Asked In")}>{tr("Where the client company is registered. Only companies from these countries are asked for it.")}</InfoHint>
              </p>
              <CountryChips label={tr("Asked In")} value={item.countries || []} onChange={(countries) => onChange({ ...item, countries })} everybody={tr("Every country")} />
            </div>
          )}
          {names.map((n, i) => (
            <div key={i} className="space-y-2 rounded-lg border border-dashed p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{tr("Named Differently In")}</span>
                  <CountryChips label={tr("Named Differently In")} value={n.countries} onChange={(countries) => setName(i, { ...n, countries })} />
                </div>
                {/* @access:open takes a name off this line; nothing is written until Publish Form, which asks */}
                <Button size="sm" variant="ghost" onClick={() => onChange({ ...item, names: names.filter((_, j) => j !== i) })}>
                  {tr("Remove")}
                </Button>
              </div>
              <WordsGrid hideLabel label={tr("Name There")} value={n.label} standard={standard} onChange={(label) => setName(i, { ...n, label })} />
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            {names.length < 20 ? (
              <Button size="sm" variant="outline" onClick={() => onChange({ ...item, names: [...names, { countries: [], label: {} }] })}>
                {tr("Name It Differently in Some Countries")}
              </Button>
            ) : null}
            {actions}
          </div>
        </div>
      ) : null}
    </li>
  );
}

import * as React from "react";
import { useTranslation } from "react-i18next";
import { codeOf } from "@praxis/shared/rules/place-search";
import { cn } from "@/lib/cn";
import { textRuns } from "@/lib/text-runs";
import { MIN_CHARS, countryName, onlyExact, usePortSearch, type PlaceKind, type Port, type PortChoice } from "@/lib/port-search";
import { Spinner } from "@/components/state";
import { CheckIcon, PlaneIcon, SearchIcon, ShipIcon } from "@/components/ui/icons";
import "@/components/ui/port-i18n";

/**
 * A port or an airport, chosen from the library (PRT-02, PRT-03, PRT-05).
 *
 * A sea field offers seaports and an air field airports, each with its name,
 * its code, its city and its country. An address is a different question and
 * keeps the map search (`place-input.tsx`).
 *
 * ── WHEN THE PORT IS NOT IN THE LIST ───────────────────────────────────────
 *
 * The tenant decides (Settings, Website, the quote form's ports):
 *
 *   · typed text is accepted (the default). The line under the field says the
 *     port is still to be confirmed, the request is filed as "Port to confirm",
 *     and Sales pick or add it.
 *   · or the visitor must choose from the list (`mustPick`), and the step does
 *     not let them on without it.
 *
 * ── A NAME TYPED IN FULL COUNTS AS CHOSEN ──────────────────────────────────
 *
 * Someone who types "Douala" or "CMDLA" and goes to the next field has named a
 * port. When exactly one in the library answers to it, the field takes it and
 * shows which one; two answers ("Victoria") are theirs to settle.
 *
 * The line under the field is always there, so nothing below it moves when the
 * hint becomes the port, or the port becomes an error.
 */
export default function PortInput({
  id,
  label,
  kind,
  value,
  choice,
  onChange,
  error,
  required,
  placeholder,
  mustPick = false,
}: {
  id: string;
  label: React.ReactNode;
  kind: PlaceKind;
  /** What the field reads: the port's name, or what the visitor typed. */
  value: string;
  /** The port behind the text; null while it is only text. */
  choice: PortChoice | null;
  onChange: (text: string, choice: PortChoice | null) => void;
  error?: string;
  required?: boolean;
  placeholder?: string;
  mustPick?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const air = kind === "AIRPORT";
  const say = (key: string, opts?: Record<string, unknown>) => t(`site.port.${key}${air ? "Air" : "Sea"}`, opts);
  const Glyph = air ? PlaneIcon : ShipIcon;

  const [focused, setFocused] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const found = usePortSearch(kind, value, !choice);
  const { ports, state } = found;
  const term = value.trim();
  const searching = !choice && state === "local";
  const listed = open && !choice && ports.length > 0;
  const nothing = open && !choice && ports.length === 0 && (state === "done" || state === "failed");
  // By id, not by position: the server's answer may put the same port elsewhere.
  const active = listed ? ports.findIndex((p) => p.geo_place_id === activeId) : -1;

  const choose = React.useCallback(
    (p: Port) => {
      onChange(p.name, {
        geo_place_id: p.geo_place_id,
        name: p.name,
        code: codeOf(p),
        city: p.city,
        country: p.country,
        kind,
      });
      setOpen(false);
      setActiveId(null);
    },
    [kind, onChange],
  );

  // A name typed in full, once they have moved on and the library has answered.
  const settled = !focused && !choice && state === "done" ? onlyExact(term, ports) : null;
  React.useEffect(() => {
    if (settled) choose(settled);
  }, [settled, choose]);

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      setOpen(false);
      setActiveId(null);
      return;
    }
    if (!ports.length || choice) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      const step = e.key === "ArrowDown" ? 1 : -1;
      const next = active < 0 ? (step > 0 ? 0 : ports.length - 1) : (active + step + ports.length) % ports.length;
      setActiveId(ports[next].geo_place_id);
    } else if (e.key === "Enter" && listed && active >= 0) {
      // Only with a row highlighted; otherwise Enter belongs to the form.
      e.preventDefault();
      choose(ports[active]);
    }
  }

  const listId = `${id}-listbox`;
  const noteId = `${id}-note`;
  const typedOnly = !choice && !focused && term.length >= MIN_CHARS && !searching;

  let note: React.ReactNode = <span>{say("hint")}</span>;
  if (error) note = <span>{error}</span>;
  else if (choice) {
    note = (
      <span className="flex min-w-0 items-center gap-1.5">
        <CheckIcon size={14} />
        {choice.code ? <span className="num font-semibold text-foreground">{choice.code}</span> : null}
        <span className="truncate">{whereOf(choice, i18n.language)}</span>
      </span>
    );
  } else if (typedOnly) note = <span>{mustPick ? say("mustPick") : say("toConfirm")}</span>;

  return (
    <div className="min-w-0">
      <label className="field-label" htmlFor={id}>
        {textRuns(label)}
        {required && (
          <span className="ml-1 text-[var(--primary-ink)]" aria-hidden>
            *
          </span>
        )}
      </label>
      <div className="relative">
        <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
          <Glyph size={18} />
        </span>
        <input
          id={id}
          value={value}
          required={required}
          placeholder={placeholder}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={200}
          role="combobox"
          aria-expanded={listed}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${id}-opt-${active}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={noteId}
          onChange={(e) => {
            // Editing after choosing drops the port: the text no longer names it.
            onChange(e.target.value, null);
            setOpen(true);
            setActiveId(null);
          }}
          onKeyDown={onKeyDown}
          onFocus={() => {
            setFocused(true);
            setOpen(true);
          }}
          onBlur={() => {
            setFocused(false);
            setOpen(false);
            setActiveId(null);
          }}
          className="field aria-[invalid=true]:border-[rgb(var(--bad))] !pl-10 pr-9"
        />
        <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground">
          {searching && !ports.length ? <Spinner className="h-4 w-4" /> : <SearchIcon size={16} />}
        </span>

        {listed && (
          <ul
            id={listId}
            role="listbox"
            aria-label={say("list")}
            className="lux-card absolute z-30 mt-1 max-h-72 w-full overflow-auto py-1"
          >
            {ports.map((p, i) => (
              <PortRow
                key={p.geo_place_id}
                id={`${id}-opt-${i}`}
                port={p}
                glyph={<Glyph size={18} />}
                lang={i18n.language}
                selected={i === active}
                onHover={() => setActiveId(p.geo_place_id)}
                onChoose={() => choose(p)}
              />
            ))}
          </ul>
        )}
        {nothing && (
          <div className="lux-card absolute z-30 mt-1 w-full px-3 py-2.5 text-sm">
            <p className="font-medium">{state === "failed" ? t("site.port.failed") : say("none", { term })}</p>
            <p className="mt-0.5 text-muted-foreground">
              {mustPick ? t(state === "failed" ? "site.port.failedPick" : "site.port.nonePick") : t("site.port.noneTyped")}
            </p>
          </div>
        )}
      </div>

      <p role="status" aria-live="polite" className="sr-only">
        {open && !choice && state === "done" ? t("site.port.found", { count: ports.length }) : ""}
      </p>
      <p
        id={noteId}
        role={error ? "alert" : undefined}
        className={cn("mt-1.5 min-h-5 text-sm", error ? "text-[rgb(var(--bad))]" : "text-muted-foreground")}
      >
        {note}
      </p>
    </div>
  );
}

/** "Paris, France"; the country alone when the city is the port's own name. */
function whereOf(p: { name: string; city: string | null; country: string | null }, lang: string): string {
  const city = p.city && p.city.toLowerCase() !== p.name.toLowerCase() ? p.city : null;
  return [city, countryName(p.country, lang)].filter(Boolean).join(", ");
}

function PortRow({
  id,
  port,
  glyph,
  lang,
  selected,
  onHover,
  onChoose,
}: {
  id: string;
  port: Port;
  glyph: React.ReactNode;
  lang: string;
  selected: boolean;
  onHover: () => void;
  onChoose: () => void;
}) {
  const code = codeOf(port);
  return (
    <li
      id={id}
      role="option"
      aria-selected={selected}
      // Pointerdown, not click: a click lands after the blur that closes the list.
      onPointerDown={(e) => {
        e.preventDefault();
        onChoose();
      }}
      onMouseEnter={onHover}
      className={cn("flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm", selected && "bg-[rgb(var(--ink)/0.06)]")}
    >
      <span aria-hidden className="shrink-0 text-muted-foreground">
        {glyph}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{port.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{whereOf(port, lang)}</span>
      </span>
      {code ? <span className="num shrink-0 text-xs font-semibold text-muted-foreground">{code}</span> : null}
    </li>
  );
}

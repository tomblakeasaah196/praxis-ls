/**
 * DoorPicker: where goods are collected or delivered.
 *
 * A supplier's warehouse, a client's yard. Never a port: those fields have
 * PlacePicker, whose list of ports answered here before, and answered alone.
 * "Bonaberi" found the seaport of Douala and no way to look further.
 *
 * The list under the field holds, in this order (owner, 31/12/2026):
 *   1. the places already used for this client, before anything is typed;
 *   2. what the map knows, once the typing rests;
 *   3. always at the foot: put it on the map by hand, or keep the words typed.
 * So there is an answer for every real place, and nothing here refuses one. A
 * place kept in words is as good as any other: it carries no mark.
 *
 * The WAI-ARIA combobox-with-listbox pattern, as PlacePicker and SearchSelect
 * have it. Names from the map are rendered as text, never as markup.
 */
import * as React from "react";
import { PinMap } from "@/components/geo-map/pin-map";
import { Button } from "@/components/ui/button";
import { ClearButton } from "@/components/ui/clear-button";
import { cn } from "@/lib/cn";
import { confirmDoor, searchDoors, type Door, type DoorCandidate, type DoorSearch } from "@/lib/door-places-api";
import { tr, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { errMsg } from "@/lib/use-resource";
import { DoorPinDialog } from "./door-pin-dialog";
import { placeKey } from "./place-meta";
import { useKnownDoors } from "./use-door-places";

const CATALOGUE_PAUSE_MS = 150;
/** The map counts every question asked of it, so it is asked when the typing rests. */
const MAP_PAUSE_MS = 500;
const MIN_MAP_CHARS = 3;
const MAX_KNOWN = 8;

type Row =
  | { type: "known" | "place"; key: string; door: Door }
  | { type: "map"; key: string; found: DoorCandidate };

type Props = {
  /** The place as the record holds it: its name, or the words typed for it. */
  value?: string | null;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  /** Whose places come first. Without either, the map alone answers. */
  clientId?: string | null;
  dossierId?: string | null;
  /** `door.point` is null when the words were kept as typed. */
  onSelect: (door: Door) => void;
  onClear?: () => void;
  "aria-invalid"?: React.AriaAttributes["aria-invalid"];
  "aria-describedby"?: string;
};

const words = (text: string) => placeKey(text).split(" ").filter(Boolean);
const matches = (door: Door, typed: string[]) => {
  const said = placeKey(`${door.name} ${door.point?.formatted || ""}`);
  return typed.every((w) => said.includes(w));
};

function PinGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden>
      <path d="M12 21s7-6.3 7-11a7 7 0 10-14 0c0 4.7 7 11 7 11z" />
      <circle cx="12" cy="10" r="2.4" />
    </svg>
  );
}

const CHOICE = "h-auto min-h-9 w-full justify-start whitespace-normal py-1.5 text-left [overflow-wrap:anywhere]";

export function DoorPicker({
  value, label, placeholder, disabled, id, clientId, dossierId, onSelect, onClear,
  "aria-invalid": invalid, "aria-describedby": describedBy,
}: Props) {
  const reactId = React.useId();
  const baseId = id ?? reactId;
  const listId = `${baseId}-listbox`;
  const { known, reload } = useKnownDoors({ clientId, dossierId });

  const [open, setOpen] = React.useState(false);
  const [term, setTerm] = React.useState("");
  /** False until a letter is typed: the value already there is not a search. */
  const [typing, setTyping] = React.useState(false);
  const [found, setFound] = React.useState<DoorSearch | null>(null);
  const [searching, setSearching] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [active, setActive] = React.useState(-1);
  const [error, setError] = React.useState<string | null>(null);
  const [pinning, setPinning] = React.useState<{ name: string; door: Door | null } | null>(null);
  /** The place chosen here, which is shown on a small map. */
  const [chosen, setChosen] = React.useState<Door | null>(null);
  const [tiles, setTiles] = React.useState<string | null>(null);
  const tileUrl = known.tile_url || tiles;

  const boxRef = React.useRef<HTMLDivElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);

  const typed = typing ? term.trim() : "";
  const mapAsked = typed.length >= MIN_MAP_CHARS;

  const rows = React.useMemo<Row[]>(() => {
    const own = known.places.filter((p) => matches(p, words(typed))).slice(0, MAX_KNOWN);
    const said = new Set(own.map((p) => p.key));
    const fresh = <T extends { name: string }>(list: T[] | undefined) =>
      (list || []).filter((p) => {
        const key = placeKey(p.name);
        return !said.has(key) && Boolean(said.add(key));
      });
    return [
      ...own.map((door) => ({ type: "known" as const, key: `k-${door.key}`, door })),
      ...(typed ? fresh(found?.places).map((door) => ({ type: "place" as const, key: `p-${door.key}`, door })) : []),
      ...(typed ? fresh(found?.map?.results).map((f) => ({ type: "map" as const, key: `m-${f.provider_place_id}`, found: f })) : []),
    ];
  }, [known.places, typed, found]);
  const ownCount = rows.filter((r) => r.type === "known").length;

  /* What the company holds answers at once; the map, when the typing rests. */
  React.useEffect(() => {
    if (!open || !typed) return undefined;
    let live = true;
    /** The map's answer holds the company's places too: a slower first answer never replaces it. */
    let whole = false;
    const ask = async (map: boolean) => {
      const last = map || !mapAsked;
      try {
        const answer = await searchDoors(typed, { map });
        if (!live || (whole && !last)) return;
        whole = last;
        setFound(answer);
        setTiles((t) => answer?.tile_url || t);
        setError(null);
      } catch (e) {
        if (live && last) setError(errMsg(e));
      } finally {
        if (live && last) setSearching(false);
      }
    };
    setSearching(true);
    const first = setTimeout(() => void ask(false), CATALOGUE_PAUSE_MS);
    const then = mapAsked ? setTimeout(() => void ask(true), MAP_PAUSE_MS) : undefined;
    return () => {
      live = false;
      clearTimeout(first);
      clearTimeout(then);
    };
  }, [open, typed, mapAsked]);

  function close(restoreFocus = true) {
    setOpen(false);
    setTyping(false);
    setTerm("");
    setFound(null);
    setError(null);
    setSearching(false);
    setActive(-1);
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  }

  function take(door: Door, restoreFocus = true) {
    setChosen(door);
    onSelect(door);
    close(restoreFocus);
  }

  const keep = (text: string, restoreFocus = true) => {
    const own = known.places.find((p) => p.key === placeKey(text));
    take(own || { key: placeKey(text), name: text, point: null }, restoreFocus);
  };

  async function choose(row: Row) {
    if (row.type !== "map") return take(row.door);
    setSaving(true);
    setError(null);
    try {
      take(await confirmDoor({ query: typed, provider_place_id: row.found.provider_place_id }));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setSaving(false);
    }
    return undefined;
  }

  /** Leaving the field with words in it keeps them, as any other field does. */
  function leave(restoreFocus = false) {
    if (saving) return;
    if (!typing) close(restoreFocus);
    else if (typed) keep(typed, restoreFocus);
    else {
      if (value) onClear?.();
      close(restoreFocus);
    }
  }
  const leaveRef = React.useRef(leave);
  leaveRef.current = leave;

  // In the capture phase, before React redraws the row that was pressed: see PlacePicker.
  React.useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e: MouseEvent | FocusEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) leaveRef.current();
    };
    document.addEventListener("mousedown", onDoc, true);
    // Tabbing away. The choices under the list are inside, so they are reached first.
    document.addEventListener("focusin", onDoc);
    return () => {
      document.removeEventListener("mousedown", onDoc, true);
      document.removeEventListener("focusin", onDoc);
    };
  }, [open]);

  React.useEffect(() => {
    if (open) listRef.current?.scrollIntoView({ block: "nearest" });
  }, [open, rows.length]);

  function moveTo(i: number) {
    setActive(i);
    document.getElementById(`${baseId}-opt-${i}`)?.scrollIntoView({ block: "nearest" });
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && rows.length) {
      e.preventDefault();
      moveTo(e.key === "ArrowDown" ? (active + 1) % rows.length : active <= 0 ? rows.length - 1 : active - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (active >= 0 && rows[active]) void choose(rows[active]);
      else if (typed) keep(typed);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }

  const held = value && chosen?.name === value ? chosen : value ? known.places.find((p) => p.key === placeKey(value)) || null : null;
  const point = held?.point || null;
  const mapDown = mapAsked && found?.map && !["OK", "NOT_REQUESTED", "QUERY_TOO_SHORT"].includes(found.map.status);
  const status = saving
    ? tr("Saving the place…")
    : searching && typed
      ? tr("Searching the map…")
      : typed && !rows.length && found
        ? tr("The map does not know this place.")
        : typed && rows.length
          ? tv("{{n}} places found.", { n: rows.length })
          : "";

  const heading = (text: string) => <p className="px-2.5 pb-1 pt-2 text-xs font-semibold text-muted-foreground">{text}</p>;

  return (
    <div ref={boxRef} className="relative">
      {!open ? (
        <div className="flex items-center gap-1">
          <button
            ref={triggerRef}
            type="button"
            id={baseId}
            disabled={disabled}
            aria-label={label}
            aria-haspopup="listbox"
            data-invalid={invalid}
            aria-describedby={describedBy}
            onClick={() => {
              setOpen(true);
              setTerm(value || "");
            }}
            className="flex min-h-10 min-w-0 flex-1 items-center justify-between gap-2 rounded-[10px] border border-input bg-background px-3 py-2 text-left text-sm disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className={cn("min-w-0", value ? "break-words text-foreground" : "truncate text-muted-foreground")}>
              {value || placeholder || tr("Street, district, town or company")}
            </span>
            <span aria-hidden className="shrink-0 text-muted-foreground">
              ▾
            </span>
          </button>
          {value && onClear && !disabled ? <ClearButton label={label} onClear={onClear} /> : null}
        </div>
      ) : (
        <input
          // Opening replaces the button with this box, so the focus follows it (APG combobox).
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          autoComplete="off"
          id={baseId}
          role="combobox"
          aria-label={label}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={rows[active] ? `${baseId}-opt-${active}` : undefined}
          value={term}
          maxLength={200}
          placeholder={placeholder || tr("Street, district, town or company")}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            setTerm(e.target.value);
            setTyping(true);
            setFound(null);
            setActive(-1);
            setError(null);
          }}
          onKeyDown={onKeyDown}
          className="min-h-10 w-full rounded-[10px] border border-input bg-background px-3 py-2 text-sm"
        />
      )}

      {open && (
        <div ref={listRef} className="absolute z-50 mt-1 max-h-[22rem] w-full min-w-[min(20rem,80vw)] overflow-auto rounded-lg border bg-popover p-1.5 shadow-lg">
          <p role="status" aria-live="polite" className="sr-only">
            {status}
          </p>
          <ul id={listId} role="listbox" aria-label={label ? tv("{{label}}: results", { label }) : tr("Places")} className="m-0 list-none p-0">
            {rows.map((row, i) => {
              const name = row.type === "map" ? row.found.name : row.door.name;
              const where = row.type === "map" ? row.found.formatted : row.door.point?.formatted;
              return (
                <li key={row.key} role="none">
                  {i === 0 && ownCount ? heading(tr("This client's places")) : null}
                  {i === ownCount ? heading(tr("On the map")) : null}
                  <button
                    type="button"
                    id={`${baseId}-opt-${i}`}
                    role="option"
                    aria-selected={i === active}
                    tabIndex={-1}
                    disabled={saving}
                    onMouseEnter={() => setActive(i)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      void choose(row);
                    }}
                    className={cn("flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left text-sm", i === active && "bg-muted")}
                  >
                    <PinGlyph />
                    <span className="min-w-0">
                      <span className="block break-words font-medium text-foreground">{name}</span>
                      {where && placeKey(where) !== placeKey(name) ? <span className="block break-words text-xs text-muted-foreground">{where}</span> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {!typed && !rows.length ? (
            <p className="px-2.5 py-2 text-sm text-muted-foreground">{tr("Type a street, a district, a town or a company.")}</p>
          ) : null}
          {status && !rows.length ? <p className="px-2.5 py-2 text-sm text-muted-foreground">{status}</p> : null}
          {status && rows.length > 0 && (searching || saving) ? <p className="px-2.5 py-1 text-xs text-muted-foreground">{status}</p> : null}
          {mapDown ? <p className="px-2.5 py-2 text-sm text-warn">{serverWords(found.map.message || tr("The map search is not answering."))}</p> : null}
          {error ? (
            <p role="alert" className="px-2.5 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}

          {typed ? (
            <div className="mt-1 border-t pt-1">
              {tileUrl ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={CHOICE}
                  disabled={saving}
                  onClick={() => {
                    setPinning({ name: typed, door: null });
                    close(false);
                  }}
                >
                  {tr("Place on the map")}
                </Button>
              ) : null}
              <Button type="button" variant="ghost" size="sm" className={CHOICE} disabled={saving} onClick={() => keep(typed)}>
                {tv("Keep the text “{{text}}”", { text: typed })}
              </Button>
            </div>
          ) : null}
        </div>
      )}

      {!open && !disabled && value && tileUrl ? (
        <div className="mt-1.5 space-y-1">
          {point && chosen?.name === value ? (
            <PinMap spot={{ lat: point.latitude, lng: point.longitude }} tileUrl={tileUrl} label={tv("Map of {{place}}", { place: value })} className="h-32" />
          ) : null}
          <button
            type="button"
            className="text-xs text-primary-ink underline-offset-2 hover:underline"
            onClick={() => setPinning({ name: value, door: point ? held : null })}
          >
            {point ? tr("Move the pin") : tr("Place on the map")}
          </button>
        </div>
      ) : null}

      {pinning ? (
        <DoorPinDialog
          name={pinning.name}
          door={pinning.door}
          clientId={clientId || known.client_id}
          tileUrl={tileUrl}
          onClose={() => setPinning(null)}
          onPinned={(door) => {
            setPinning(null);
            take(door);
            reload();
          }}
        />
      ) : null}
    </div>
  );
}

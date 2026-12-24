/**
 * Select: choose one option from a list the screen already has. The control
 * alone; a form uses `<Select>` from `select-field.tsx`, which adds its label.
 *
 * NEVER A NATIVE <select>. The open list of one belongs to the browser or to the
 * phone, not to this site: on Android, a black system panel in another typeface
 * over a page drawn in the tenant's colours. `praxis/no-native-select` keeps it
 * out.
 *
 * This is a COPY of `platform-console/src/components/ui/select.tsx`: change both.
 * They differ in their icons, their words (here the dictionary's) and
 * `select.css`, and options here are always data, never `<option>` children. Both
 * do what `client/src/components/ui/select.tsx` does without Radix, which a
 * stranger should not have to download.
 *
 *   the list        attached to the field, on a phone as on a computer: under it,
 *                   or above it when there is more room there. Drawn on the page
 *                   itself, so no window or card clips it
 *   under a finger  rows tall enough for a thumb, and the page behind held still
 *                   until it closes. Back closes it
 *   a long list     over SEARCH_OVER options, a search box above it. It ignores
 *                   accents
 *
 * A VALUE THAT IS NOT IN THE LIST IS NOT SHOWN AS THE FIRST OPTION, as a native
 * one would: the list's own blank choice is shown if it has one, else the
 * placeholder.
 *
 * Every word is drawn in an element of its own, because a browser's page
 * translator replaces them (see `lib/text-runs.tsx`).
 *
 * Give it a name: a label for its `id`, or `aria-label`. In a test, `choose()`
 * from `@/test/choose` picks an option the way a person does.
 */
import * as React from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { afterPaint } from "@/lib/after-paint";
import { withChunkReload } from "@/lib/report";
import { ChevronDownIcon } from "./icons";
import "./select.css";

/** The list is not in a page's own download: a form is painted without it. */
const loadList = () => import("./select-list");
const SelectList = React.lazy(withChunkReload(() => loadList().then((m) => ({ default: m.SelectList }))));

export type SelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
  /** Second line, shown only in the open list. The search box finds it too. */
  hint?: string;
  /** Heading this option sits under. Order the array by group. */
  group?: string;
};

/** What `onChange` is handed: the part of a change event a select has. */
export type SelectChangeEvent = {
  target: { value: string; name: string };
  currentTarget: { value: string; name: string };
};

export type SelectProps = Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "value" | "onChange" | "type" | "role" | "children"
> & {
  /** The chosen option's value. */
  value: string | number | null | undefined;
  onChange?: (event: SelectChangeEvent) => void;
  options: SelectOption[];
  /** Shown while nothing in the list is chosen. */
  placeholder?: string;
  required?: boolean;
};

export const Select = React.forwardRef<HTMLButtonElement, SelectProps>(function Select(
  { value, onChange, options, placeholder, name, required, disabled, className, onClick, onKeyDown, onBlur, ...rest },
  ref,
) {
  const { t } = useTranslation();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  React.useImperativeHandle(ref, () => triggerRef.current as HTMLButtonElement);
  const listId = `${React.useId()}-list`;
  /** Null while closed. Open, it holds the letter that opened the list, if one did. */
  const [opened, setOpened] = React.useState<string | null>(null);
  const open = opened !== null;

  const current = value === null || value === undefined ? "" : String(value);
  const blank = options[0]?.value === "" ? options[0] : undefined;
  const chosen = options.find((o) => o.value === current) ?? blank;
  const widest = options.reduce((w, o) => (o.label.length > w.length ? o.label : w), "");

  // Ahead of the first press. One that fails here is asked for again on opening,
  // where `withChunkReload` recovers it.
  React.useEffect(() => afterPaint(() => void loadList().catch(() => undefined)), []);

  function choose(next: string) {
    setOpened(null);
    if (next === current) return;
    const target = { value: next, name: name ?? "" };
    onChange?.({ target, currentTarget: target });
  }

  return (
    <>
      <button
        {...rest}
        ref={triggerRef}
        type="button"
        role="combobox"
        name={name}
        value={current}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-required={required || rest["aria-required"] || undefined}
        onClick={(e) => {
          onClick?.(e);
          if (e.defaultPrevented) return;
          if (open) setOpened(null);
          else setOpened("");
        }}
        // The list taking the focus is not the reader leaving the field.
        onBlur={(e) => {
          if (!open) onBlur?.(e);
        }}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (e.defaultPrevented || open || e.ctrlKey || e.metaKey) return;
          const letter = /^[\p{L}\p{N}]$/u.test(e.key) && !e.altKey;
          if (!letter && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          e.stopPropagation();
          setOpened(letter ? e.key : "");
        }}
        className={cn("field select", className)}
      >
        {/* `data-widest` keeps an auto-width select as wide as its longest
            option, as a native one is, so choosing never moves the toolbar. */}
        <span data-widest={widest} className={chosen ? "select-value" : "select-value is-empty"}>
          <span>{chosen ? chosen.label : (placeholder ?? t("common.none"))}</span>
        </span>
        <ChevronDownIcon size={18} className="select-chevron" />
      </button>
      {open && (
        <React.Suspense fallback={null}>
          <SelectList
            entries={options}
            current={chosen?.value ?? null}
            listId={listId}
            fallbackName={placeholder}
            typed={opened}
            triggerRef={triggerRef}
            onChoose={choose}
            onClose={() => setOpened(null)}
          />
        </React.Suspense>
      )}
    </>
  );
});

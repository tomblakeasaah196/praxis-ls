/**
 * Select: choose one option from a list the screen already has.
 *
 * NEVER A NATIVE <select>. The open list of one belongs to the browser or to the
 * phone, not to this app: another typeface, another palette, and on Android a
 * black system panel over the page. `praxis/no-native-select` keeps it out.
 *
 * This is a COPY of `client/src/components/ui/select.tsx` in what it does and
 * how it is written (`<option>` children or `options`, `onChange` handed
 * `{ target: { value } }`). The client places its list with Radix; this app and
 * public-web install no Radix, so here the list places itself. Keep the copies
 * in step. The look is in `select.css`, in each app's own tokens.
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
 * Give it a name: a `<Field>` around it, or `aria-label`. In a test, `choose()`
 * from `@/test/choose` picks an option the way a person does.
 *
 * @example
 * <Field label="Plan">
 *   <Select value={plan} onChange={(e) => setPlan(e.target.value)}>
 *     <option value="core">Core</option>
 *     <option value="full">Full</option>
 *   </Select>
 * </Field>
 */
import * as React from "react";
import { ChevronDown } from "lucide-react";
import { SelectList } from "./select-list";
import "./select.css";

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
  /** Options as data. Leave out to write them as `<option>` children. */
  options?: SelectOption[];
  /** `<option>` and `<optgroup>` elements, in fragments and arrays as needed. */
  children?: React.ReactNode;
  /** Shown while nothing in the list is chosen. */
  placeholder?: string;
  required?: boolean;
};

/** The words inside a node, as the DOM's textContent would give them. */
function textOf(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) return textOf(node.props.children);
  return "";
}

type OptionElement = React.ReactElement<{
  value?: string | number;
  label?: string;
  disabled?: boolean;
  children?: React.ReactNode;
}>;

/** `<option>` children, read as data. */
function readOptions(children: React.ReactNode, out: SelectOption[] = [], group?: string, off = false): SelectOption[] {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    const el = child as OptionElement;
    if (el.type === React.Fragment) {
      readOptions(el.props.children, out, group, off);
    } else if (el.type === "optgroup") {
      readOptions(el.props.children, out, el.props.label, off || !!el.props.disabled);
    } else if (el.type === "option") {
      const label = textOf(el.props.children).replace(/\s+/g, " ").trim();
      const value = el.props.value === undefined ? label : String(el.props.value);
      out.push({ value, label, group, disabled: off || !!el.props.disabled });
    } else if (import.meta.env.DEV) {
      // Its options would be missing from the list with nothing to say so.
      throw new Error("<Select> reads <option> and <optgroup> children. Call the component that returns them as a function, or pass `options`.");
    }
  });
  return out;
}

export const Select = React.forwardRef<HTMLButtonElement, SelectProps>(function Select(
  { value, onChange, options, children, placeholder, name, required, disabled, className, onClick, onKeyDown, onBlur, ...rest },
  ref,
) {
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  React.useImperativeHandle(ref, () => triggerRef.current as HTMLButtonElement);
  const listId = `${React.useId()}-list`;
  /** Null while closed. Open, it holds the letter that opened the list, if one did. */
  const [opened, setOpened] = React.useState<string | null>(null);
  const open = opened !== null;

  const entries = options ?? readOptions(children);
  const current = value === null || value === undefined ? "" : String(value);
  const blank = entries[0]?.value === "" ? entries[0] : undefined;
  const chosen = entries.find((o) => o.value === current) ?? blank;
  const widest = entries.reduce((w, o) => (o.label.length > w.length ? o.label : w), "");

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
        className={className ? `select ${className}` : "select"}
      >
        {/* `data-widest` keeps an auto-width select as wide as its longest
            option, as a native one is, so choosing never moves the toolbar. */}
        <span data-widest={widest} className={chosen ? "select-value" : "select-value is-empty"}>
          <span>{chosen ? chosen.label : (placeholder ?? "Select…")}</span>
        </span>
        <ChevronDown size={16} aria-hidden="true" className="select-chevron" />
      </button>
      {open && (
        <SelectList
          entries={entries}
          current={chosen?.value ?? null}
          listId={listId}
          fallbackName={placeholder}
          typed={opened}
          triggerRef={triggerRef}
          onChoose={choose}
          onClose={() => setOpened(null)}
        />
      )}
    </>
  );
});

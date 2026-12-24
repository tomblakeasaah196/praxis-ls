/**
 * Client countries on the Account Opening Form's editor: naming them, choosing
 * one to preview, and limiting a line to some of them.
 */
import { tr, tv } from "@/lib/i18n";
import { countries } from "@shared";
import { NativeSelect } from "@/components/ui/select";
import { XIcon } from "@/components/ui/icons";
import { GROUPS, placeName } from "./form-words";

const options = (except: readonly string[] = []) =>
  countries.CATALOGUE.filter((c) => !except.includes(c.code)).map((c) => (
    <option key={c.code} value={c.code}>
      {placeName(c.code)}
    </option>
  ));

export function CountrySelect({ id, value, onChange }: { id?: string; value: string; onChange: (code: string) => void }) {
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {options()}
    </NativeSelect>
  );
}

/** Several countries as chips, with a list to add one. None at all is everybody. */
export function CountryChips({
  label,
  value,
  onChange,
  everybody,
}: {
  label: string;
  value: readonly string[];
  onChange: (next: string[]) => void;
  /** What no country at all means here ("Every country"); omit where one must be chosen. */
  everybody?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {value.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={label}>
          {value.map((c) => (
            <li key={c} className="flex items-center gap-1 rounded-full border bg-muted py-0.5 pl-2.5 pr-1 text-xs text-foreground">
              <span>{placeName(c)}</span>
              {/* @access:open takes a country off this line; nothing is written until Publish Form, which asks */}
              <button
                type="button"
                className="grid h-5 w-5 place-items-center rounded-full text-muted-foreground hover:text-foreground"
                aria-label={tv("Remove {{name}}", { name: placeName(c) })}
                onClick={() => onChange(value.filter((x) => x !== c))}
              >
                <XIcon width={12} height={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : everybody ? (
        <span className="text-sm">{everybody}</span>
      ) : null}
      <NativeSelect
        className="w-52"
        aria-label={tv("{{label}}, add a country", { label })}
        value=""
        onChange={(e) => e.target.value && onChange([...value, e.target.value])}
      >
        <option value="">{tr("Add a country")}</option>
        <optgroup label={tr("Groups")}>
          {GROUPS.filter((g) => !value.includes(g)).map((g) => (
            <option key={g} value={g}>
              {placeName(g)}
            </option>
          ))}
        </optgroup>
        <optgroup label={tr("Countries")}>{options(value)}</optgroup>
      </NativeSelect>
    </div>
  );
}

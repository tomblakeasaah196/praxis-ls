/** The search of a register, between its totals and its rows. The words go with `useNarrowed()`. */
import { Input } from "@/components/ui/input";
import { tr } from "@/lib/i18n";
import type { useNarrowed } from "@/lib/use-narrowed";

export function RegisterSearch({ by, label }: { by: ReturnType<typeof useNarrowed>; /** Says what is searched, "Search work orders". */ label: string }) {
  return (
    <div className="mb-3">
      <Input
        type="search"
        aria-label={label}
        placeholder={tr("Search")}
        value={by.term}
        onChange={(e) => by.setTerm(e.target.value)}
        className="w-full sm:w-64"
      />
    </div>
  );
}

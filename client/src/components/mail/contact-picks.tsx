/** The client's contacts on file, one press each, in the Send windows of a paper. */
import { cn } from "@/lib/cn";
import { tr } from "@/lib/i18n";

export function ContactPicks<C extends { name: string; email: string; role: string | null }>({
  contacts,
  chosen,
  onPick,
}: {
  contacts: C[];
  chosen: C | undefined;
  onPick: (contact: C) => void;
}) {
  // One contact is already in To: there is nothing to pick.
  if (contacts.length < 2) return null;
  return (
    <div role="group" aria-label={tr("Contacts on File")} className="flex flex-wrap gap-2">
      {contacts.map((c) => {
        const on = c === chosen;
        return (
          <button
            key={c.email}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(c)}
            className={cn(
              "min-h-9 rounded-md border px-3 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              on ? "border-primary bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {c.name}
            {c.role ? ` · ${c.role}` : ""}
          </button>
        );
      })}
    </div>
  );
}

/**
 * An address no screen has (APP-53, 31/12/2026).
 *
 * It used to be Home, without a word: a link that had gone wrong, or an address
 * typed with a mistake, looked like a page that would not open. It says so now,
 * and shows the address, which is what the person checks or sends to somebody.
 *
 * It is drawn in the signed-in frame, so the call somebody is on goes on.
 */
import { Link, useLocation } from "react-router-dom";
import { useLeavePage } from "@/app/layout/nav-trail-context";
import { SearchIcon } from "@/components/ui/icons";
import { Button } from "@/components/ui/button";
import { pageShell } from "@/lib/layout";
import { tr } from "@/lib/i18n";

export function PageNotFound() {
  const { pathname } = useLocation();
  const leavePage = useLeavePage();
  return (
    <section className={pageShell.reading}>
      <div className="lux-card p-8">
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-[rgb(var(--ink)_/_0.05)] text-muted-foreground">
          <SearchIcon width={20} height={20} />
        </span>
        <h1 className="mt-5 font-display text-2xl tracking-tight">{tr("Page Not Found")}</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {tr("There is no page at this address. The link may be old, or the address has a mistake in it.")}
        </p>
        <p className="mt-3 break-all rounded-md bg-muted px-3 py-2 font-mono text-xs text-foreground">{pathname}</p>
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Button variant="outline" icon={null} onClick={leavePage}>
            {tr("Go Back")}
          </Button>
          <Link to="/" className="rounded-sm px-2 text-sm font-semibold text-primary-ink hover:underline">
            {tr("Home")}
          </Link>
        </div>
      </div>
    </section>
  );
}

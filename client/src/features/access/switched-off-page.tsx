/**
 * What the address of a module switched off for the company looks like
 * (decision D3, 15/12/2026).
 *
 * Not the no-access page: nobody in the company can grant this, so there is no
 * "Request Access", and the screen behind it never mounts, so there is no
 * "New vehicle" over a refusal. Only Praxis switches a module, in its console,
 * which is the one thing the reader can act on.
 */
import { Link } from "react-router-dom";
import { useLeavePage } from "@/app/layout/nav-trail-context";
import { Button } from "@/components/ui/button";
import { pageShell } from "@/lib/layout";
import { tr, tv } from "@/lib/i18n";
import { SecurityIcon } from "@/app/layout/nav-icons";
import { describeModule } from "./describe-module";

export function SwitchedOffPage({ moduleKey }: { moduleKey: string }) {
  const { title } = describeModule(moduleKey);
  const leavePage = useLeavePage();
  return (
    <section className={pageShell.reading}>
      <div className="lux-card p-8">
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-[rgb(var(--ink)_/_0.05)] text-muted-foreground">
          <SecurityIcon width={20} height={20} />
        </span>
        <h1 className="mt-5 font-display text-2xl tracking-tight">
          {tv("{{name}} is switched off for your company", { name: title })}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {tr("Praxis switches modules on and off. If you need this one, ask your administrator to contact Praxis.")}
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Button variant="outline" icon={null} onClick={leavePage}>
            {tr("Go Back")}
          </Button>
          <Link
            to="/"
            className="rounded-sm px-2 text-sm font-semibold text-primary-ink hover:underline"
          >
            {tr("Control Tower")}
          </Link>
        </div>
      </div>
    </section>
  );
}

export default SwitchedOffPage;

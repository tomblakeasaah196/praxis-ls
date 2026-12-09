/**
 * Control Tower hero — greeting, headline, standing brief, two primary actions.
 *
 * The headline mirrors the DATA ENVIRONMENT. The mock hardcoded "Your network,
 * live." — which is a lie in TEST mode, where every figure on this page comes
 * from the sandbox schema. The accent word carries that, and takes the warning
 * colour in TEST so the page reads differently at a glance, matching the shell's
 * sandbox banner.
 *
 * `<h1>` lives here, and it is the page's only one (audit F13: ~116 of 117 pages
 * had none at all).
 */
import { useCanOpenRoute } from "@/lib/route-access";
import * as React from "react";
import { tr } from "@/lib/i18n";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { greeting } from "../model";

export function TowerHero({
  firstName,
  activeFiles,
  approvals,
  isTest,
}: {
  firstName: string;
  activeFiles: number;
  approvals: number;
  isTest: boolean;
}) {
  const navigate = useNavigate();
  const canOpen = useCanOpenRoute();
  // Computed once per mount: an operator who leaves the tower open across noon
  // does not need the greeting to change under them, and re-rendering on a timer
  // would be motion for its own sake.
  const hello = React.useMemo(
    () => greeting(new Date(), firstName),
    [firstName],
  );

  // Each figure only for someone who can open the screen it counts (owner
  // decision 08/12/2026): the file count is Operations, the approvals count
  // is the approvals queue.
  const showFiles = canOpen("/operations/files");
  const showApprovals = !!approvals && canOpen("/governance/approvals");
  const subline = [
    showFiles &&
      `${activeFiles} operations file${activeFiles === 1 ? "" : "s"} in motion.`,
    // The reader's own approvals since 09/12/2026 (the server counts only
    // tasks for their roles, themselves and their modules).
    showApprovals && `${approvals} awaiting your approval.`,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        <p className="text-sm font-medium text-muted-foreground">{hello}</p>
        {/*
          A deliberate exception to the type scale. The scale's `h1` (28px) is
          the right size for a page title inside a hub; this is the product's
          front door and the one place a larger optical size earns its keep. It
          is one call site, not the nineteen ad-hoc sizes F14 counted.
        */}
        <h1 className="font-display mt-1 text-[clamp(1.75rem,3.2vw,2.75rem)] font-semibold leading-[1.05] tracking-[-0.02em]">
          Your network,{" "}
          <span
            className={cn(
              "not-italic",
              isTest ? "text-[rgb(var(--warn))]" : "text-primary-ink",
            )}
          >
            {isTest ? "test" : "live"}
          </span>
          .
        </h1>
        {subline && (
          <p className="mt-2 max-w-[52ch] text-base text-muted-foreground">
            {subline}
          </p>
        )}
      </div>

      {/* Each button only for someone who can open where it goes. Both were
          drawn for every role, so a warehouse clerk's first screen offered
          "New invoice" and answered with a refusal. Named for where they go
          (09/12/2026): they open the lists, and were called "New operations
          file" and "New invoice", which promised a form they never opened. */}
      <div className="flex flex-wrap gap-2">
        {canOpen("/operations/files") && (
          <Button onClick={() => navigate("/operations/files")}>
            {tr("Operations Files")}
          </Button>
        )}
        {canOpen("/finance/invoices") && (
          <Button variant="outline" onClick={() => navigate("/finance/invoices")}>
            {tr("Invoices")}
          </Button>
        )}
      </div>
    </header>
  );
}

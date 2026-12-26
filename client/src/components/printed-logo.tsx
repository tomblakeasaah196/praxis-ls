/**
 * WHICH LOGO PRINTS (LAN-05). A company's papers and email signatures print the
 * logo on its own record when there is one, and the main logo from Appearance
 * when there is not. The rule is `@shared` printedLogo, the one the printer
 * follows; this says it on the two screens where a logo is chosen.
 *
 * `PrintedLogo` is one company's answer: the logo itself, one line naming where
 * it comes from, and the button that goes back to the main one.
 * `PrintedLogoList` is Appearance's side of it: the companies that do NOT print
 * the logo being changed there.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { useList, errMsg } from "@/lib/use-resource";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { updateEntity, type Entity } from "@/lib/masterdata-api";
import { printedLogo as rule } from "@shared";

type LogoRecord = Pick<Entity, "entity_id" | "legal_name" | "logo_light_ref">;

function Thumb({ src }: { src: string | null }) {
  const box = "h-10 w-20 shrink-0 rounded border p-1";
  return src ? (
    // White whatever the theme: it is the paper the logo is printed on.
    <img src={src} alt="" className={cn(box, "bg-white object-contain")} />
  ) : (
    <span
      className={cn(
        box,
        "flex items-center justify-center border-dashed micro text-muted-foreground",
      )}
    >
      {tr("No logo")}
    </span>
  );
}

/**
 * Takes the company's own logo off its record. Asked first, because the picture
 * has to be uploaded again to come back. Both of the record's logos go: the
 * dark one alone would be the mark of a logo this company no longer prints.
 */
function useSwitchToMain(entity: LogoRecord, onChanged: (updated: Entity) => void) {
  const [confirm, dialog] = useConfirm();
  const [busy, setBusy] = React.useState(false);
  const toast = useToast();

  async function run() {
    const ok = await confirm({
      title: tv("Print the main logo for {{name}}?", { name: entity.legal_name }),
      body: tr(
        "Its own logo is taken off its record, so its papers and email signatures print the main logo from Appearance. Copies already sent or filed do not change.",
      ),
      confirmLabel: tr("Use the Main Logo"),
      cancelLabel: tr("Keep Its Own"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      const updated = await updateEntity(entity.entity_id, {
        logo_light_ref: null,
        logo_dark_ref: null,
      });
      toast.success(
        tv("{{name}} prints the main logo now.", { name: entity.legal_name }),
      );
      onChanged(updated);
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return { run, busy, dialog };
}

/** The button, offered only when pressing it changes what prints. */
function UseMainLogo({
  entity,
  onChanged,
}: {
  entity: LogoRecord;
  onChanged: (updated: Entity) => void;
}) {
  const main = useSwitchToMain(entity, onChanged);
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        loading={main.busy}
        disabled={main.busy}
        onClick={() => void main.run()}
      >
        {tr("Use the Main Logo")}
      </Button>
      {main.dialog}
    </>
  );
}

export function PrintedLogo({
  entity,
  mainLogo,
  canEdit,
  onChanged,
}: {
  entity: LogoRecord;
  /** Appearance's logo, as saved. */
  mainLogo: string | null | undefined;
  /** May this reader change the company's record? */
  canEdit: boolean;
  onChanged: (updated: Entity) => void;
}) {
  const { source, logo } = rule.printedLogo(entity, mainLogo);
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm" data-field="printed-logo">
      <Thumb src={logo} />
      <p className="min-w-0 flex-1 basis-40 text-foreground">
        {source === "own" && tr("Papers print this company's own logo.")}
        {source === "main" && (
          <>
            {tr("Papers print the main logo, from")}{" "}
            <AccessLink
              to="/settings/appearance?field=logo"
              className="font-medium text-primary-ink hover:underline"
            >
              {tr("Appearance")}
            </AccessLink>
            .
          </>
        )}
        {source === "none" && tr("There is no logo yet, so papers print the company's name.")}
      </p>
      {source === "own" && mainLogo && canEdit && (
        <UseMainLogo entity={entity} onChanged={onChanged} />
      )}
    </div>
  );
}

export function PrintedLogoList({ mainLogo }: { mainLogo: string | null | undefined }) {
  const can = useCan("MOD-01");
  const mayView = useCanOpenRoute()("/master/corporate-entities");
  const list = useList<Entity>(mayView ? "/entities?limit=200" : null);
  const own = (list.rows ?? []).filter(
    (e) => e.is_active !== false && rule.ownLogo(e),
  );

  let line: string | null = null;
  if (!mayView || list.error)
    line = tr("A company with its own logo prints that one. Every other company prints the main logo.");
  else if (list.rows && own.length) line = tr("Every other company prints the main logo.");
  else if (list.rows)
    line = mainLogo
      ? tr("Every company prints the main logo.")
      : tr("There is no logo yet, so papers print the company's name.");

  return (
    <div className="mt-4 space-y-2 border-t pt-4" data-field="printed-logo">
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-medium text-foreground">{tr("Which Logo Prints")}</h3>
        <InfoHint label={tr("About Which Logo Prints")}>
          {tr("On papers and email signatures. A company's own logo is set on its record, under Corporate Entities, and it prints before the main one.")}
        </InfoHint>
      </div>
      {own.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {own.map((e) => (
            <li key={e.entity_id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
              <Thumb src={rule.ownLogo(e)} />
              <p className="min-w-0 flex-1 basis-40 text-foreground">
                {tv("{{name}} prints its own logo.", { name: e.legal_name })}
              </p>
              {mainLogo && can("edit") && <UseMainLogo entity={e} onChanged={list.reload} />}
            </li>
          ))}
        </ul>
      )}
      {line && <p className="text-sm text-muted-foreground">{line}</p>}
    </div>
  );
}

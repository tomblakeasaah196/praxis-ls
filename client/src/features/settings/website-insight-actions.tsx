/**
 * What an article can do, on its own page (owner, 31/12/2026: a row of the list
 * opens the article, and nothing is pressed on the row).
 *
 * Publish is the next step of a draft, so it is the page's main button until
 * something is typed: then Save is, because publishing sends what was SAVED and
 * not what is in the boxes. Unpublish and Delete are behind the three dots. The
 * server decides who may (`edit` on MOD-80) exactly as it did from the list.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { MoreMenu } from "@/components/ui/more-menu";
import { useConfirm } from "@/components/ui/use-confirm";
import { errMsg, useRefresh } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/insights-api";
import { fmtDay } from "./website-insight-dates";

/** Publishing needs an address and a body, and the server refuses without them. */
const readyToPublish = (r: api.InsightArticle) =>
  Boolean((r.slug_fr || r.slug_en) && (r.body_fr || r.body_en));

export function ArticleActions({
  article,
  dirty,
  onChanged,
  onDeleted,
  onError,
}: {
  article: api.InsightArticle;
  /** Something is typed and not saved. */
  dirty: boolean;
  onChanged: () => void;
  onDeleted: () => void;
  onError: (message: string | null) => void;
}) {
  const can = useCan("MOD-80");
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = React.useState(false);
  const refresh = useRefresh();
  const live = article.is_published;
  const waits = dirty
    ? tr("Save your changes first.")
    : readyToPublish(article)
      ? undefined
      : tr("Give it an address and a body first.");

  async function run(act: () => Promise<unknown>, done: () => void) {
    setBusy(true);
    onError(null);
    try {
      await act();
      // The list answers from a copy: it must not still say Draft.
      refresh();
      done();
    } catch (err) {
      onError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function publish(on: boolean) {
    const ahead = article.published_at && new Date(article.published_at).getTime() > Date.now();
    const ok = await confirm({
      title: on ? tr("Publish this article?") : tr("Take this article off the site?"),
      body: !on
        ? tr("It stays here as a draft and its address stops answering. Anyone holding the link gets a not-found.")
        : ahead
          ? tv("Its date is still ahead, so it is scheduled: it appears on your site on {{date}}.", { date: fmtDay(article.published_at) })
          : tr("It goes live at its address and appears on the Insights page of your site, under its date."),
      confirmLabel: on ? tr("Publish") : tr("Unpublish"),
      cancelLabel: tr("Cancel"),
      destructive: !on,
    });
    if (ok) await run(() => api.publishInsight(article.insight_article_id, on), onChanged);
  }

  async function remove() {
    const ok = await confirm({
      title: tr("Delete this article?"),
      body: tr("The text goes with it and cannot be brought back. To take a published article off the site without losing it, unpublish it instead."),
      confirmLabel: tr("Delete"),
      cancelLabel: tr("Cancel"),
      destructive: true,
    });
    if (ok) await run(() => api.deleteInsight(article.insight_article_id), onDeleted);
  }

  if (!can("edit")) return null;
  return (
    <>
      {!live && (
        // Disabled rather than hidden: a writer needs to know the button
        // exists and what it is waiting for, which the title says.
        <Button
          variant={dirty ? "outline" : "default"}
          loading={busy}
          disabled={busy || !!waits}
          title={waits}
          onClick={() => void publish(true)}
        >
          {tr("Publish")}
        </Button>
      )}
      <MoreMenu label={tr("More Actions")} disabled={busy}>
        {live && (
          <>
            <DropdownItem onSelect={() => void publish(false)}>{tr("Unpublish")}</DropdownItem>
            <DropdownSeparator />
          </>
        )}
        {/* The server refuses to delete what is on the site: unpublish it first. */}
        <DropdownItem destructive disabled={live} onSelect={() => void remove()}>
          {tr("Delete")}
        </DropdownItem>
      </MoreMenu>
      {confirmDialog}
    </>
  );
}

/**
 * Financial dictionary: the two checks behind the header's gear.
 *
 *   Lines to Pair    the services charged several ways that nobody linked yet
 *   Posting Review   every line's posting beside the AI suggestion
 *
 * The lists its forms pick from (sub-categories, units, proof sources and the
 * rest) are on Operating Standards since 29/12/2026.
 */
import * as React from "react";
import { localName, screenLang, tr, tv, tn } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { CONFIDENCE } from "./posting-confidence";
import { AccessLink } from "@/components/ui/access-link";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Pill } from "@/components/ui/pill";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useResource, errMsg } from "@/lib/use-resource";
import * as api from "@/lib/masterdata-api";
import { DictionaryFinder } from "@/components/dictionary-finder";
import { useCan } from "@/lib/route-access";
import { num } from "@/lib/format";
import { directionLabel } from "./financial-dictionary-labels";
import { standardListPath } from "./operating-standards-lists";

/* ── Lines to pair (14342, meeting 6 F2) ──────────────────────────────────── */

const REASON: Record<api.UnpairedDictLine["reason"], string> = {
  NO_PARTNER:
    "Named as one way of charging a service, but no other line of that service was found.",
  MODE_CONTRADICTS_NAME:
    "Its name says one way of charging, its direction says another.",
};

/**
 * The lines the sibling backfill could not pair, for a person to settle: link
 * each to the other line of the same service, or confirm it stands alone.
 * Nothing here was guessed by the migration; a row leaves the list once
 * someone answers it.
 */
export function SiblingPairing() {
  const toast = useToast();
  // POST /financial-dictionary/:id/siblings is `edit`.
  const can = useCan("MOD-05");
  const list = useResource(() => api.unpairedDictLines(), []);
  const [busy, setBusy] = React.useState<string | null>(null);

  async function settle(
    id: string,
    body: { link_to: string } | { stands_alone: true },
  ) {
    setBusy(id);
    try {
      await api.linkDictSibling(id, body);
      toast.success(
        "stands_alone" in body
          ? tr("Confirmed as a line of its own")
          : tr("Linked"),
      );
      list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  if (list.error) return <ErrorState message={list.error} />;
  if (!list.data) return <LoadingRow label={tr("Loading…")} />;
  if (!list.data.length)
    return (
      <EmptyState
        title={tr("Every line is paired")}
        hint={tr(
          "Each service charged several ways is linked, so pickers show it once and ask how it is charged.",
        )}
      />
    );
  return (
    <div className="space-y-2">
      <p className="micro">
        {tr(
          "Pickers show a service once and ask whether it is billed to the client at cost or our own cost. These lines could not be paired automatically: link each one, or confirm it stands alone.",
        )}
      </p>
      {list.data.map((r) => (
        <div
          key={r.dictionary_item_id}
          className="space-y-2 rounded-lg border px-3 py-2"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-muted-foreground">
              {r.code}
            </span>
            <span className="text-sm text-foreground">
              {localName(r.label_en, r.label_fr)}
            </span>
            <Pill tone="mute">{directionLabel(r.direction)}</Pill>
          </div>
          <p className="micro">{tr(REASON[r.reason])}</p>
          {can("edit") && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-[14rem] flex-1">
                <DictionaryFinder
                  label={tv("Link {{code}} to", { code: r.code })}
                  placeholder={tr("Link to the other line of this service…")}
                  allowEmpty={false}
                  groupSiblings={false}
                  onPick={(id) =>
                    id
                      ? void settle(r.dictionary_item_id, { link_to: id })
                      : undefined
                  }
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                loading={busy === r.dictionary_item_id}
                onClick={() =>
                  void settle(r.dictionary_item_id, { stands_alone: true })
                }
              >
                {tr("Stands alone")}
              </Button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/* ── One review of the existing postings (meeting 6, F8) ────────────────── */

/** A review line's stored suggestion, in the shape the edit form shows. */
function reviewSuggestion(
  l: api.PostingReview["lines"][number],
): api.PostingSuggestion | null {
  if (!l.suggestion) return null;
  return {
    source: l.source ?? "cache",
    model: l.model,
    cache_entry_id: null,
    answered_at: null,
    direction: l.suggestion.direction,
    is_disbursement: l.suggestion.is_disbursement,
    vat_treatment: l.suggestion.vat_treatment,
    rules: l.suggestion.rules,
    needs_mint: l.suggestion.rules.some(
      (r) => !r.debit_account || !r.credit_account,
    ),
    confidence: l.confidence ?? "low",
    check_needed: (l.confidence ?? "low") === "low",
    rationale: l.reasons.map(serverWords).join(screenLang() === "fr" ? " ; " : "; "),
    sources: [],
    search_suggestion_html: null,
    matched_label: null,
    similarity: null,
    fallback_reason: null,
    cost: { native: 0, currency: null, search: 0 },
  };
}

/**
 * Start the review, watch it run, and open a mismatched line through the
 * ORDINARY edit with the suggestion beside its posting. The review itself
 * changes nothing; past postings never change.
 */
export function PostingReviewPanel({
  onOpenItem,
}: {
  onOpenItem?: (id: string, suggestion: api.PostingSuggestion | null) => void;
}) {
  const toast = useToast();
  // POST /financial-dictionary/posting-review is `edit`, and "Open in edit"
  // opens the PATCH form.
  const can = useCan("MOD-05");
  const res = useResource(() => api.getPostingReview(), []);
  const [starting, setStarting] = React.useState(false);
  const review = res.data?.review ?? null;
  const running = review?.status === "queued" || review?.status === "running";
  const { reload } = res;
  React.useEffect(() => {
    if (!running) return;
    const h = setInterval(reload, 4000);
    return () => clearInterval(h);
  }, [running, reload]);

  async function start() {
    setStarting(true);
    try {
      const out = await api.startPostingReview();
      toast.success(
        out.already_running
          ? tr("A review is already running")
          : tr("Review started"),
      );
      reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setStarting(false);
    }
  }

  if (res.error) return <ErrorState message={res.error} />;
  if (!res.data) return <LoadingRow label={tr("Loading…")} />;
  const mismatches = res.data.lines.filter((l) => l.outcome === "mismatch");
  const unanswered = res.data.lines.filter(
    (l) => l.outcome === "no_suggestion",
  );
  return (
    <div className="space-y-3">
      <p className="micro">
        {tr(
          "Compares every line's posting with the AI suggestion and lists those that differ. It changes nothing: apply a suggestion line by line through the ordinary edit.",
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {can("edit") && (
          <Button
            size="sm"
            loading={starting}
            disabled={running}
            onClick={() => void start()}
          >
            {review ? tr("Review again") : tr("Start the review")}
          </Button>
        )}
        {review && (
          <span className="micro">
            {running
              ? `${tr("Running")} · ${review.examined}/${review.total}`
              : review.status === "failed"
                ? tv("Stopped: {{reason}}", { reason: serverWords(review.error ?? "") })
                : `${tr("Done")} · ${tv("{{n}} to look at", { n: num(review.mismatches) })} · ${tn(review.fresh_calls, "{{n}} web search", "{{n}} web searches")}`}
          </span>
        )}
      </div>
      {mismatches.length === 0 && !running && review?.status === "done" ? (
        <EmptyState
          title={tr("Every posting matches")}
          hint={tr("No line's posting differs from the suggestion.")}
        />
      ) : (
        mismatches.map((l) => (
          <div
            key={l.dictionary_item_id}
            className="space-y-1 rounded-lg border px-3 py-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-muted-foreground">
                {l.code}
              </span>
              <span className="text-sm text-foreground">
                {localName(l.label_en, l.label_fr)}
              </span>
              {l.confidence && (
                <Pill tone={CONFIDENCE[l.confidence].tone}>{tr(CONFIDENCE[l.confidence].label)}</Pill>
              )}
              {onOpenItem && can("edit") && (
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-auto"
                  onClick={() =>
                    onOpenItem(l.dictionary_item_id, reviewSuggestion(l))
                  }
                >
                  {tr("Open in edit")}
                </Button>
              )}
            </div>
            <ul className="list-disc pl-5 text-xs text-muted-foreground">
              {l.reasons.map((r, i) => (
                <li key={i}>{serverWords(r)}</li>
              ))}
            </ul>
          </div>
        ))
      )}
      {unanswered.length > 0 && (
        <p className="micro">
          {tn(
            unanswered.length,
            "{{n}} line could not be compared this run (no web search answer): run the review again later.",
            "{{n}} lines could not be compared this run (no web search answer): run the review again later.",
          )}
        </p>
      )}
    </div>
  );
}

type SettingsTab = "PAIRING" | "POSTING_REVIEW";

export function FinancialDictionarySettings({
  open,
  onClose,
  onOpenItem,
}: {
  open: boolean;
  onClose: () => void;
  /** Open a line in the ordinary edit, with a suggestion beside its posting. */
  onOpenItem?: (id: string, suggestion: api.PostingSuggestion | null) => void;
}) {
  const [kind, setKind] = React.useState<SettingsTab>("PAIRING");
  if (!open) return null;
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Dictionary Settings")}
    >
      <SectionTabs
        label={tr("Dictionary Settings")}
        value={kind}
        onChange={setKind}
        className="mb-4"
        tabs={[
          { value: "PAIRING", label: tr("Lines to Pair") },
          { value: "POSTING_REVIEW", label: tr("Posting Review") },
        ]}
      />
      <div className="max-h-[60vh] overflow-auto pr-1">
        {kind === "PAIRING" ? (
          <SiblingPairing />
        ) : (
          <PostingReviewPanel onOpenItem={onOpenItem} />
        )}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">
        {/* The way to the lists that were here, for whoever comes back for them. */}
        <AccessLink className="text-primary-ink underline" to={standardListPath("sub-categories")}>
          {tr("Sub-categories, units and the other lists are in Operating Standards")}
        </AccessLink>
      </p>
    </Modal>
  );
}

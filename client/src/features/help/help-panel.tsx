/**
 * The Help panel (doc/HELP_CENTER.md §3), opened by `praxis:open-help` from the
 * rail's Help, the floating button's Help, the `?` key and the Back to Help chip.
 *
 * SIDE BY SIDE, NOT IN FRONT (decision of 07/12/2026). On a desktop it is a
 * non-modal panel on the right: no scrim, the screen beside it stays clickable,
 * and it stays open at the step while the person does what the step says.
 * Escape or ✕ closes it. On a phone it is a bottom sheet over the screen; a
 * link followed from it closes the sheet and leaves Back to Help · Step N.
 *
 * Top to bottom: the search box (with Ask when the organisation has AI on), For
 * This Screen (the guide's sections whose screen is the route in view, cut to
 * the reader, then the video moments spoken on it, at most three), replaced by
 * the results (and the Answer card) while there are words in the box, and Open
 * Help Center. A screen with no section and no moment shows the search and
 * Getting Started, never an empty panel.
 *
 * One drawer at a time: opening Help closes Praxis AI and the other way round.
 */
import * as React from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { Link, useLocation } from "react-router-dom";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { openRaiseTicket } from "@/features/support/raise-ticket-bus";
import { LoadingRow } from "@/components/ui/states";
import { tr, tv } from "@/lib/i18n";
import { useMediaQuery } from "@/lib/use-media-query";
import {
  helpHref,
  type HelpBlock,
  type HelpChapter,
  type HelpForScreen,
} from "./help-api";
import {
  OPEN_HELP_EVENT,
  announceDrawer,
  onOtherDrawer,
  type OpenHelpDetail,
} from "./help-bus";
import { GuideBody, GuideInlines } from "./guide-body";
import { AnswerCard, AskButton } from "./help-answer";
import { HelpResults, MomentList } from "./help-results";
import {
  useForScreen,
  useHelpAnswer,
  useHelpChapter,
  useHelpContents,
  useHelpSearch,
} from "./use-help";

const CloseIcon = () => (
  <svg
    viewBox="0 0 24 24"
    width={16}
    height={16}
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    aria-hidden
  >
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export function HelpPanel() {
  const [open, setOpen] = React.useState(false);
  const [focus, setFocus] = React.useState<{
    id: string;
    step: number | null;
  } | null>(null);
  const wide = useMediaQuery("(min-width: 768px)", true);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<OpenHelpDetail>).detail || {};
      setFocus(d.id ? { id: d.id, step: d.step ?? null } : null);
      setOpen(true);
      announceDrawer("help");
    };
    window.addEventListener(OPEN_HELP_EVENT, onOpen);
    const off = onOtherDrawer("help", () => setOpen(false));
    return () => {
      window.removeEventListener(OPEN_HELP_EVENT, onOpen);
      off();
    };
  }, []);

  const close = React.useCallback(() => setOpen(false), []);
  // A link followed from the phone's sheet closes it, so the screen it opened
  // is the screen the person sees; the chip brings them back.
  const onFollow = wide ? undefined : close;

  return (
    <RadixDialog.Root open={open} onOpenChange={setOpen} modal={false}>
      <RadixDialog.Portal>
        <RadixDialog.Content
          aria-describedby={undefined}
          // The screen beside it stays the person's: a click there neither
          // closes the panel nor is swallowed by it.
          onInteractOutside={(e) => e.preventDefault()}
          onOpenAutoFocus={(e) => {
            // The box on a desktop; on a phone, not the keyboard over the sheet.
            e.preventDefault();
            if (wide) inputRef.current?.focus();
          }}
          className={
            wide
              ? "fixed bottom-0 right-0 top-[var(--titlebar-h)] z-40 flex w-[400px] max-w-[100vw] flex-col border-l border-t border-border bg-card shadow-2xl outline-none data-[state=open]:animate-fade-in"
              : "fixed inset-x-0 bottom-0 z-50 flex max-h-[85vh] flex-col rounded-t-2xl border-t border-border bg-card shadow-2xl outline-none data-[state=open]:animate-fade-in"
          }
        >
          <header className="flex items-center gap-3 border-b border-border px-4 py-3">
            <RadixDialog.Title className="min-w-0 flex-1 text-sm font-semibold">
              {tr("Help")}
            </RadixDialog.Title>
            <RadixDialog.Close asChild>
              <button
                type="button"
                aria-label={tr("Close Help")}
                className="tap-24 grid h-8 w-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <CloseIcon />
              </button>
            </RadixDialog.Close>
          </header>
          {open ? (
            <PanelBody
              focus={focus}
              clearFocus={() => setFocus(null)}
              inputRef={inputRef}
              onFollow={onFollow}
            />
          ) : null}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

function PanelBody({
  focus,
  clearFocus,
  inputRef,
  onFollow,
}: {
  focus: { id: string; step: number | null } | null;
  clearFocus: () => void;
  inputRef: React.RefObject<HTMLInputElement>;
  onFollow?: () => void;
}) {
  const location = useLocation();
  const [q, setQ] = React.useState("");
  const route = `${location.pathname}${location.search}`;
  const screen = useForScreen(focus ? null : route);
  const search = useHelpSearch(q, { limit: 8 });
  const contents = useHelpContents();
  const canAsk = Boolean(contents.data?.ask);
  const answer = useHelpAnswer(q);
  const typed = q.trim().length > 0;

  return (
    <>
      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <form
          role="search"
          className="flex gap-2"
          onSubmit={(e) => {
            // Enter asks, with AI on (§8.4); without it, the results as typed are the whole answer.
            e.preventDefault();
            if (canAsk && typed) answer.ask();
          }}
        >
          <label htmlFor="help-panel-search" className="sr-only">
            {tr("Search Help")}
          </label>
          <Input
            id="help-panel-search"
            ref={inputRef}
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tr("Search Help")}
            autoComplete="off"
            maxLength={120}
            className="min-w-0 flex-1"
          />
          {canAsk ? <AskButton onAsk={answer.ask} busy={answer.loading} disabled={q.trim().length < 2} /> : null}
        </form>
        {typed ? (
          <>
            <AnswerCard {...answer} onPick={onFollow} />
            <HelpResults
              results={search.data ? search.data.results : null}
              moments={search.data ? search.data.moments : []}
              loading={search.loading}
              error={search.error}
              onPick={onFollow}
            />
          </>
        ) : focus ? (
          <Focused focus={focus} onBack={clearFocus} onFollow={onFollow} />
        ) : (
          <ForThisScreen
            screen={screen.data}
            loading={screen.loading}
            error={screen.error}
            onFollow={onFollow}
          />
        )}
      </div>
      {/* The next step when the guide does not answer (owner, 09/12/2026):
          report it to Praxis from here, the screen in view attached, rather
          than leaving the person stuck in Help with nowhere to go. */}
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
        <Link
          to="/help"
          onClick={() => onFollow?.()}
          className="text-sm font-medium text-primary-ink hover:underline"
        >
          {tr("Open Help Center")}
        </Link>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            onFollow?.();
            openRaiseTicket();
          }}
        >
          {tr("Report a Problem")}
        </Button>
      </footer>
    </>
  );
}

function ForThisScreen({
  screen,
  loading,
  error,
  onFollow,
}: {
  screen: HelpForScreen | null;
  loading: boolean;
  error: string | null;
  onFollow?: () => void;
}) {
  if (error)
    return (
      <p className="text-sm text-bad">
        {tr("Help could not be loaded. Try again in a moment.")}
      </p>
    );
  if (!screen) return loading ? <LoadingRow /> : null;
  if (!screen.sections.length && !screen.moments.length) return <GettingStarted onFollow={onFollow} />;
  return (
    <section aria-labelledby="help-for-screen" className="space-y-4">
      <h2
        id="help-for-screen"
        className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
      >
        {tr("For This Screen")}
      </h2>
      {screen.sections.map((s) => {
        // Steps borrowed from one of the section's tasks are headed by that task, so the steps for
        // a phone never read as the section's own on a computer.
        const stepTask = s.steps?.task
          ? s.tasks.find((t) => t.id === s.steps?.task)
          : undefined;
        const others = s.tasks.filter((t) => t.id !== stepTask?.id);
        return (
          <article key={s.id} className="space-y-3 rounded-lg border p-3">
            <h3 className="text-sm font-semibold">{s.title}</h3>
            {s.lead ? (
              <p className="text-sm leading-relaxed">
                <GuideInlines
                  nodes={s.lead}
                  chapter={s.chapter}
                  from="panel"
                  holder={s.id}
                  onFollow={onFollow}
                />
              </p>
            ) : null}
            {stepTask ? (
              <h4 className="text-sm font-medium">{stepTask.title}</h4>
            ) : null}
            {s.steps ? (
              <GuideBody
                blocks={[
                  {
                    kind: "steps",
                    items: s.steps.items.map((it) => ({ ...it, blocks: [] })),
                  } as HelpBlock,
                ]}
                chapter={s.chapter}
                from="panel"
                holder={s.steps.task || s.id}
                onFollow={onFollow}
              />
            ) : null}
            {others.length ? (
              <ul className="space-y-1">
                {others.map((t) => (
                  <li key={t.id}>
                    <Link
                      to={helpHref(t.id)}
                      onClick={() => onFollow?.()}
                      className="text-sm text-primary-ink hover:underline"
                    >
                      {t.title}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
            <Link
              to={helpHref(s.steps?.task || s.id)}
              onClick={() => onFollow?.()}
              className="inline-block text-sm font-medium text-primary-ink hover:underline"
            >
              {tr("Open in Help Center")}
            </Link>
          </article>
        );
      })}
      {screen.moments.length ? (
        <MomentList moments={screen.moments} onPick={onFollow} headingId="help-for-screen-moments" />
      ) : null}
    </section>
  );
}

/** A screen the guide does not cover yet: the way in, never an empty panel. */
function GettingStarted({ onFollow }: { onFollow?: () => void }) {
  const contents = useHelpContents();
  const first = contents.data?.chapters.find((c) => c.order !== null) || null;
  if (!first) return contents.loading ? <LoadingRow /> : null;
  return (
    <section aria-labelledby="help-getting-started" className="space-y-2">
      <h2
        id="help-getting-started"
        className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
      >
        {first.title}
      </h2>
      <ul className="space-y-1">
        {first.sections.map((s) => (
          <li key={s.id}>
            <Link
              to={helpHref(s.id)}
              onClick={() => onFollow?.()}
              className="text-sm text-primary-ink hover:underline"
            >
              {s.title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Opened at a step (the chip's way back): that section or task, the step marked. */
function Focused({
  focus,
  onBack,
  onFollow,
}: {
  focus: { id: string; step: number | null };
  onBack: () => void;
  onFollow?: () => void;
}) {
  const contents = useHelpContents();
  const slug =
    contents.data?.chapters.find((c) =>
      c.sections.some(
        (s) => s.id === focus.id || s.tasks.some((t) => t.id === focus.id),
      ),
    )?.slug || null;
  const chapter = useHelpChapter(slug);
  const part = chapter.data ? findPart(chapter.data, focus.id) : null;

  React.useEffect(() => {
    if (!part || !focus.step) return;
    document
      .getElementById(`${focus.id}-step-${focus.step}`)
      ?.scrollIntoView({ block: "center" });
  }, [part, focus.id, focus.step]);

  if (contents.data && !slug)
    return (
      <p className="text-sm text-muted-foreground">
        {tr("That part of Help is not available to you.")}
      </p>
    );
  if (!part || !chapter.data) return <LoadingRow />;
  return (
    <section aria-labelledby="help-focused" className="space-y-3">
      <button
        type="button"
        onClick={onBack}
        className="text-sm font-medium text-primary-ink hover:underline"
      >
        {tr("For This Screen")}
      </button>
      <h2 id="help-focused" className="text-sm font-semibold">
        {part.title}
        {focus.step ? (
          <span className="font-normal text-muted-foreground">
            {" "}
            · {tv("Step {{n}}", { n: focus.step })}
          </span>
        ) : null}
      </h2>
      <GuideBody
        blocks={part.blocks}
        chapter={chapter.data.slug}
        from="panel"
        holder={part.id}
        focus={focus}
        onFollow={onFollow}
      />
    </section>
  );
}

function findPart(
  chapter: HelpChapter,
  id: string,
): { id: string; title: string; blocks: HelpBlock[] } | null {
  for (const s of chapter.sections) {
    if (s.id === id) return { id: s.id, title: s.title, blocks: s.blocks };
    for (const b of s.blocks)
      if (b.kind === "task" && b.id === id)
        return { id: b.id, title: b.title, blocks: b.blocks };
  }
  return null;
}

export default HelpPanel;

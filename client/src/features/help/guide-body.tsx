/**
 * The guide as a reader sees it (doc/HELP_CENTER.md §4): renders the tree the
 * API sends, already cut to this reader. It parses nothing and decides nothing
 * about access; a link it receives is a link the reader may follow.
 *
 * Names on screen are bold, exactly as the screen reads them; sample data is
 * italic; what to type is code (doc/manual/README.md §4.6). A screen link
 * records the way back, so the reader who follows "Open Finance · Journals"
 * from step 4 gets Back to Help · Step 4 (§3).
 */
import * as React from "react";
import { Link } from "react-router-dom";
import { AccessLink } from "@/components/ui/access-link";
import { Dialog } from "@/components/ui/dialog";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { frenchSpaces, screenLang, tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { useMediaQuery } from "@/lib/use-media-query";
import { formatMoment } from "./help-format";
import { helpHref, type HelpBlock, type HelpInline } from "./help-api";
import { rememberWayBack } from "./help-bus";
import { useHelpPicture } from "./use-help-picture";

export type GuideContext = {
  /** The chapter the blocks belong to: pictures are fetched from it. */
  chapter: string;
  /** Where the reader is reading: a followed link remembers it. */
  from: "page" | "panel";
  /** The section or task being read, for the way back. */
  holder?: string;
  /** The step the reader was sent to, highlighted and scrolled to. */
  focus?: { id: string; step: number | null } | null;
  /** Called after a link is followed (the phone's sheet closes). */
  onFollow?: () => void;
  /**
   * The level of the heading the blocks sit under: 2, a section's, unless the
   * page itself is the section and its title is the h1 (a part read on its own).
   */
  under?: 1 | 2;
};

const Ctx = React.createContext<GuideContext>({ chapter: "", from: "page" });
/** The step an inline sits in, so its link can say which one to come back to. */
const StepCtx = React.createContext<number | null>(null);

export function GuideBody({ blocks, ...ctx }: GuideContext & { blocks: HelpBlock[] }) {
  return (
    <Ctx.Provider value={ctx}>
      <Blocks blocks={blocks} />
    </Ctx.Provider>
  );
}

/** Only the inline words, for a search result's line or a panel's lead. */
export function GuideInlines({ nodes, ...ctx }: GuideContext & { nodes: HelpInline[] }) {
  return (
    <Ctx.Provider value={ctx}>
      <Inlines nodes={nodes} />
    </Ctx.Provider>
  );
}

function Blocks({ blocks }: { blocks: HelpBlock[] }) {
  return (
    <>
      {blocks.map((b, k) => (
        <Block key={k} block={b} />
      ))}
    </>
  );
}

function Block({ block: b }: { block: HelpBlock }) {
  const ctx = React.useContext(Ctx);
  switch (b.kind) {
    case "para":
      return (
        <p className="text-sm leading-relaxed text-foreground">
          <Inlines nodes={b.inlines} />
        </p>
      );
    case "heading": {
      const Heading = ctx.under === 1 ? "h3" : "h4";
      return <Heading className="pt-2 text-sm font-semibold">{b.title}</Heading>;
    }
    case "note":
      return (
        <div
          role="note"
          className={cn(
            "rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed",
            b.label === "Important" ? "border-warn/40 bg-warn-fill/10" : "border-brand-blue/40 bg-brand-blue/10",
          )}
        >
          {b.paras.map((p, k) => (
            <p key={k} className={k ? "mt-1.5" : undefined}>
              {k === 0 && b.label ? (
                <strong className={b.label === "Important" ? "text-warn" : "text-brand-blue-ink"}>{tr(`${b.label}:`)} </strong>
              ) : null}
              <Inlines nodes={p} />
            </p>
          ))}
        </div>
      );
    case "code":
      return <pre className="overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-xs">{b.text}</pre>;
    case "picture":
      return <Picture shot={b.shot} alt={b.alt} devices={b.devices} marks={b.marks} chapter={ctx.chapter} />;
    case "table":
      return (
        <Table density="compact" maxHeight="none">
          <THead>
            <TR>
              {b.head.map((c, k) => (
                <TH key={k}>
                  <Inlines nodes={c} />
                </TH>
              ))}
            </TR>
          </THead>
          <TBody>
            {b.rows.map((r, k) => (
              <TR key={k}>
                {r.cells.map((c, j) => (
                  <TD key={j} className="align-top text-sm">
                    <Inlines nodes={c} />
                  </TD>
                ))}
              </TR>
            ))}
          </TBody>
        </Table>
      );
    case "list":
      return (
        <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed">
          {b.items.map((it, k) => (
            <li key={k}>
              <Inlines nodes={it.inlines} />
              {it.blocks.length ? (
                <div className="mt-2 space-y-2">
                  <Blocks blocks={it.blocks} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      );
    case "steps":
      return <Steps items={b.items} />;
    case "task": {
      const Heading = ctx.under === 1 ? "h2" : "h3";
      return (
        <section id={b.id} aria-labelledby={`${b.id}-title`} className="scroll-mt-24 space-y-3 pt-2">
          <Heading id={`${b.id}-title`} className="text-base font-semibold">
            {b.title}
          </Heading>
          <Ctx.Provider value={{ ...ctx, holder: b.id }}>
            <Blocks blocks={b.blocks} />
          </Ctx.Provider>
        </section>
      );
    }
    default:
      return null;
  }
}

function Steps({ items }: { items: Extract<HelpBlock, { kind: "steps" }>["items"] }) {
  const ctx = React.useContext(Ctx);
  const focused = ctx.focus && ctx.focus.id === ctx.holder ? ctx.focus.step : null;
  return (
    <ol className="space-y-3">
      {items.map((it) => {
        const on = focused === it.n;
        return (
          <li
            key={it.n}
            id={ctx.holder ? `${ctx.holder}-step-${it.n}` : undefined}
            aria-current={on ? "step" : undefined}
            className={cn(
              "flex scroll-mt-24 gap-3 rounded-lg px-2 py-1.5 transition-colors",
              // Plain tokens: --primary is a bare variable, so `bg-primary/10` is never generated.
              on && "bg-accent ring-1 ring-primary",
            )}
          >
            <span
              aria-hidden
              className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-primary bg-card text-xs font-semibold text-primary-ink"
            >
              {it.n}
            </span>
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-sm leading-relaxed">
                <span className="sr-only">{tv("Step {{n}}", { n: it.n })}: </span>
                <StepCtx.Provider value={it.n}>
                  <Inlines nodes={it.inlines} />
                </StepCtx.Provider>
              </p>
              {it.blocks.length ? (
                <StepCtx.Provider value={it.n}>
                  <Blocks blocks={it.blocks} />
                </StepCtx.Provider>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const LINK = "font-medium text-primary-ink underline decoration-primary/40 underline-offset-2 hover:decoration-primary";

function Inlines({ nodes }: { nodes: HelpInline[] }) {
  return (
    <>
      {nodes.map((n, k) => (
        <Inline key={k} node={n} />
      ))}
    </>
  );
}

/** A chapter is typed with ordinary spaces, as the dictionary is: « and » stay on the line of the words they hold. */
const spaced = (text: string) => (screenLang() === "fr" ? frenchSpaces(text) : text);

function Inline({ node: n }: { node: HelpInline }) {
  const ctx = React.useContext(Ctx);
  const step = React.useContext(StepCtx);
  switch (n.t) {
    case "text":
      return <>{spaced(n.v)}</>;
    case "b":
      return <strong className="font-semibold">{spaced(n.v)}</strong>;
    case "i":
      return <em>{spaced(n.v)}</em>;
    case "code":
      return <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.92em]">{n.v}</code>;
    case "link":
      // The server sent it, so the reader may open it; AccessLink is the
      // shell's own answer too, and keeps the words should the two ever differ.
      return (
        <AccessLink
          to={n.to}
          whenDenied="text"
          className={LINK}
          onClick={() => {
            if (ctx.holder) rememberWayBack({ from: ctx.from, id: ctx.holder, step, to: n.to });
            ctx.onFollow?.();
          }}
        >
          <Inlines nodes={n.text} />
        </AccessLink>
      );
    case "ref":
      return (
        <Link to={helpHref(n.id)} className={LINK} onClick={() => ctx.onFollow?.()}>
          <Inlines nodes={n.text} />
        </Link>
      );
    case "video":
      return (
        <Link
          to={`/help/videos/${encodeURIComponent(n.slug)}?t=${Math.floor(n.at)}`}
          className={LINK}
          onClick={() => ctx.onFollow?.()}
        >
          <Inlines nodes={n.text} /> <span className="tabular-nums text-muted-foreground">· {formatMoment(n.at)}</span>
        </Link>
      );
    case "ext":
      return (
        <a href={n.href} target="_blank" rel="noopener noreferrer" className={LINK}>
          <Inlines nodes={n.text} />
        </a>
      );
    default:
      return null;
  }
}

/* ── pictures ────────────────────────────────────────────────────────────── */

function Picture({
  chapter,
  shot,
  alt,
  devices,
  marks,
}: {
  chapter: string;
  shot: string;
  alt: string;
  devices: ("desktop" | "phone")[];
  marks?: { n: number; legend: string }[];
}) {
  // The phone's picture on a phone, the desktop's on anything wider, and
  // whichever exists when a picture was taken on one device only.
  const wide = useMediaQuery("(min-width: 768px)", true);
  const device = devices.includes(wide ? "desktop" : "phone") ? (wide ? "desktop" : "phone") : devices[0];
  const { url, error } = useHelpPicture(chapter, shot, device);
  const [open, setOpen] = React.useState(false);
  const legendId = React.useId();
  // Pictures are taken at twice their size on screen (scripts/guide/shoot.js). Below lg they are never
  // larger than life: a cropped window stretched to a phone's width reads as a different screen. On a
  // computer they fill the reading column (decision 31), up to their own pixels, so never blurred.
  const [pixels, setPixels] = React.useState<number | null>(null);
  const lifeSize = pixels ? Math.round(pixels / 2) : null;
  React.useEffect(() => {
    if (!url) return undefined;
    let alive = true;
    const probe = new Image();
    probe.onload = () => alive && setPixels(probe.naturalWidth);
    probe.src = url;
    return () => {
      alive = false;
    };
  }, [url]);

  return (
    <figure className="space-y-2">
      {error ? (
        <div className="grid min-h-24 place-items-center rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
          {alt}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={tv("Enlarge: {{alt}}", { alt })}
          className={cn(
            "block overflow-hidden rounded-lg border bg-muted shadow-[var(--shadow-s)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            device === "phone" ? "mx-auto max-w-[260px]" : "w-full",
            device !== "phone" && lifeSize && "max-w-[var(--life)] lg:max-w-[var(--pixels)]",
          )}
          style={
            device === "phone" || !lifeSize
              ? undefined
              : ({ "--life": `${lifeSize}px`, "--pixels": `${pixels}px` } as React.CSSProperties)
          }
        >
          {url ? (
            <img src={url} alt={alt} className="block h-auto w-full" aria-describedby={marks?.length ? legendId : undefined} />
          ) : (
            <span className={cn("block animate-pulse bg-muted", device === "phone" ? "aspect-[390/844]" : "aspect-[1440/900]")} />
          )}
        </button>
      )}
      <figcaption className="text-xs text-muted-foreground">{alt}</figcaption>
      {marks?.length ? <Legend id={legendId} marks={marks} /> : null}
      <Dialog open={open} onClose={() => setOpen(false)} title={alt} size="screen">
        {url ? <img src={url} alt={alt} className="mx-auto block h-auto max-w-full rounded-md border" /> : null}
        {marks?.length ? <Legend marks={marks} className="mt-3" /> : null}
      </Dialog>
    </figure>
  );
}

function Legend({ marks, id, className }: { marks: { n: number; legend: string }[]; id?: string; className?: string }) {
  return (
    <ol id={id} className={cn("grid gap-1 text-xs sm:grid-cols-2", className)}>
      {marks.map((m) => (
        <li key={m.n} className="flex items-start gap-2">
          <span
            aria-hidden
            // The markers' own blue, not the tenant's colour: the pictures are always drawn in it.
            className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-blue-deep text-[11px] font-semibold text-white"
          >
            {m.n}
          </span>
          <span className="pt-0.5">
            <span className="sr-only">{tv("Marker {{n}}", { n: m.n })}: </span>
            {m.legend}
          </span>
        </li>
      ))}
    </ol>
  );
}

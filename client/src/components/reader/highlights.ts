/**
 * Coloured highlights: words marked on a page, seen by the person who marked
 * them and by nobody else.
 *
 * One is kept where it stands on the page, not by its words: the file never
 * changes, and the same words can stand twice on it. It shows at once and is
 * sent behind; refused, it goes and we say why.
 */
import * as React from "react";
import { errMsg } from "@/lib/use-resource";
import { tr } from "@/lib/i18n";
import { newId } from "@/features/notes/note-sessions";
import { readingApi, type Area, type Colour, type Highlight, type ReadingItem } from "@/lib/reading-api";
import { useToast } from "@/components/ui/toast";

export const COLOURS: { key: Colour; mark: () => string }[] = [
  { key: "yellow", mark: () => tr("Highlight in Yellow") },
  { key: "green", mark: () => tr("Highlight in Green") },
  { key: "blue", mark: () => tr("Highlight in Blue") },
  { key: "pink", mark: () => tr("Highlight in Pink") },
];

/** A hair's breadth, in ten-thousandths of a page: words selected twice are never on the very same spot. */
const NEAR = 60;
const covers = (over: readonly Area[], [page, x, y, w, h]: Area) =>
  over.some(([p, ox, oy, ow, oh]) => p === page && ox <= x + NEAR && ox + ow >= x + w - NEAR && oy <= y + h / 2 && oy + oh >= y + h / 2);

/** The highlight at a point of a page, the one on top first. `slack` for a finger. */
export const highlightAt = (list: readonly Highlight[], page: number, x: number, y: number, slack = 0): Highlight | null =>
  [...list].reverse().find((h) => h.areas.some(([p, ax, ay, aw, ah]) => p === page && x >= ax - slack && x <= ax + aw + slack && y >= ay - slack && y <= ay + ah + slack)) ?? null;

export const topOf = (h: Highlight) => h.areas.find((a) => a[0] === h.page) ?? h.areas[0];
/** How far down its page it starts, from 0 to 1. */
export const downThePage = (h: Highlight) => topOf(h)[2] / 10_000;

/** `kept`: those of the text just opened; null when they did not arrive. */
export function useHighlights(place: ReadingItem | undefined, kept: readonly Highlight[] | null) {
  const toast = useToast();
  const [list, setList] = React.useState<readonly Highlight[]>([]);
  React.useEffect(() => setList(kept ?? []), [kept]);
  const now = React.useRef(kept);
  now.current = kept;

  /** Shown, then sent; put back as it was when it is refused, unless another text is open by then. */
  const change = async (show: (l: readonly Highlight[]) => readonly Highlight[], undo: (l: readonly Highlight[]) => readonly Highlight[], send: () => Promise<unknown>) => {
    const of = now.current;
    setList(show);
    try {
      await send();
      return true;
    } catch (e) {
      if (now.current === of) setList(undo);
      toast.error(errMsg(e));
      return false;
    }
  };
  const without = (ids: readonly string[]) => (l: readonly Highlight[]) => l.filter((h) => !ids.includes(h.highlight_id));

  const keep = (h: Highlight) => {
    if (!place) return;
    const gone = list.filter((o) => o.highlight_id !== h.highlight_id && o.areas.every((a) => covers(h.areas, a)));
    const ids = gone.map((o) => o.highlight_id);
    void change((l) => [...without([...ids, h.highlight_id])(l), h], (l) => [...without([h.highlight_id])(l), ...gone], () => readingApi.highlight(place, h, ids));
  };
  return {
    /** Offered only on what this person's highlights can be kept for, once theirs are known. */
    on: Boolean(place && kept),
    list,
    add: (s: { text: string; page: number; areas: Area[] }, colour: Colour) => keep({ highlight_id: newId(), page: s.page, colour, words: s.text, areas: s.areas }),
    recolour: (h: Highlight, colour: Colour) => {
      if (h.colour === colour) return;
      const to = (c: Colour) => (l: readonly Highlight[]) => l.map((o) => (o.highlight_id === h.highlight_id ? { ...o, colour: c } : o));
      void change(to(colour), to(h.colour), () => readingApi.recolour(h.highlight_id, colour));
    },
    remove: async (h: Highlight) => {
      const done = await change(without([h.highlight_id]), (l) => [...l, h], () => readingApi.unhighlight(h.highlight_id));
      if (done) toast.info(tr("Highlight removed."), { open: { label: tr("Undo"), onOpen: () => keep(h) } });
    },
  };
}

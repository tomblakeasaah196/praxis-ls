/**
 * The navigation trail, wired to the router.
 *
 * This is the only thing that watches `useLocation()` and folds it into the
 * model in `nav-trail.ts`. Everything else — the arrows, the hold-menu, the
 * keyboard shortcuts, the screens that name their own entry — reads it through
 * `useNavTrail()` in `nav-trail-context.ts`.
 *
 * THE ARROWS NAVIGATE THE REAL STACK. `goTo()` calls `navigate(delta)`, so the
 * browser's own back button, the thumb buttons on a mouse, and a swipe gesture
 * on a trackpad all move the same cursor these arrows do. The trail is a
 * labelled shadow, never a second source of truth — see nav-trail.ts.
 */
import * as React from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import {
  applyVisit,
  behindOutside,
  canGo,
  loadTrail,
  saveTrail,
  stepsFrom,
  targetOf,
  titleEntry,
  visitOf,
  type NavKind,
  type Trail,
  type TrailEntry,
  type Visit,
} from "./nav-trail";
import { NavTrailContext, type NavTrailValue } from "./nav-trail-context";
// Alt+← must not fire while somebody is editing a field — on Windows that chord
// also moves the caret, and stealing it mid-sentence would navigate away from a
// half-filled form. Shared with the rail's Alt+R refresh, which has the same
// problem for the same reason (Option+R types "®").
import { isEditing } from "@/lib/is-editing";
import { historyIndex } from "@/lib/history-index";
import { isApple } from "@/lib/keys";

/** The trail, how many visits are in it, and whose it is. */
type State = { trail: Trail; folded: number; owner: string | null };

type Action =
  | { type: "visits"; visits: Visit[]; upTo: number }
  | { type: "title"; label: string }
  | { type: "owner"; owner: string | null };

function reduce(state: State, action: Action): State {
  switch (action.type) {
    case "visits":
      return { ...state, trail: action.visits.reduce(applyVisit, state.trail), folded: action.upTo };
    case "title": {
      const trail = titleEntry(state.trail, action.label);
      return trail === state.trail ? state : { ...state, trail };
    }
    case "owner": {
      // Learning who this is changes nothing. Somebody ELSE starts from the page
      // in front of them. Neither sign-out nor "Not you?" comes through here:
      // both take this provider down with the shell.
      const { entries, at } = state.trail;
      const trail = state.owner === null ? state.trail : { entries: entries.slice(at, at + 1), at: Math.min(at, 0) };
      return { ...state, trail, owner: action.owner };
    }
  }
}

export function NavTrailProvider({
  owner = null,
  children,
}: {
  /** Whose steps these are (`user_id`). A stored trail of anybody else's is not
   *  read. */
  owner?: string | null;
  children: React.ReactNode;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType() as NavKind;
  const [state, dispatch] = React.useReducer(reduce, owner, (whose) => ({
    trail: loadTrail(whose),
    folded: 0,
    owner: whose,
  }));
  const { trail, folded } = state;

  /*
   * Fold every location into the trail — DURING RENDER, not in an effect.
   *
   * This is React's "adjust state when the input changes" pattern, and here it
   * is load-bearing rather than a micro-optimisation. Effects run child-first:
   * a screen calling `useTrailTitle("Dossier SLS-2481")` fires its effect
   * BEFORE this component's, so an effect-based fold would overwrite the name
   * the screen just set with the route's generic "Files" on every single
   * navigation. Deriving here runs ahead of every child effect, so the title a
   * screen sets is the last word on its own entry.
   *
   * A RENDER CAN BE THROWN AWAY, and that decides what is kept where. The router
   * navigates in a transition: while the next page's code is still loading, or
   * when something urgent interrupts, React drops the render it was doing and
   * does it again later. State set in that render goes with it. A ref does not.
   * This used to keep "have I seen this location" in a ref beside a trail in
   * state, so the retry found the location already seen, folded nothing, and on
   * a slow line nearly every first visit was lost and Back stayed grey.
   *
   * So the ref keeps only what is true whatever becomes of the render: which
   * entries the router has stood on, in order, numbered. How many of them are IN
   * the trail is state, beside the trail, and the two are kept or lost together.
   * A visit whose render was dropped is folded by the next one, also when the
   * person has moved on since: it is on the real stack all the same.
   *
   * Keyed on `location.key` rather than on the url: the router mints a fresh
   * key for every history entry and restores the original one on a POP, so it
   * is the only identity that changes on a navigation to the URL you are
   * already on.
   */
  const seen = React.useRef<{ count: number; key: string | null; waiting: { n: number; visit: Visit }[] }>({
    count: 0,
    key: null,
    waiting: [],
  });
  if (seen.current.key !== location.key) {
    // Null while the window is already on a later entry than the page being
    // drawn. That one is folded when its own turn comes.
    const visit = visitOf(location, navigationType);
    if (visit) {
      const n = seen.current.count + 1;
      seen.current = { count: n, key: location.key, waiting: [...seen.current.waiting, { n, visit }] };
    }
  }
  // Only while drawing the entry last seen: the page still on screen may render
  // again while the next one loads, and the cursor is not on that one yet.
  if (folded < seen.current.count && seen.current.key === location.key) {
    dispatch({
      type: "visits",
      visits: seen.current.waiting.filter((w) => w.n > folded).map((w) => w.visit),
      upTo: seen.current.count,
    });
  }
  if (state.owner !== owner) dispatch({ type: "owner", owner });

  React.useEffect(() => {
    seen.current.waiting = seen.current.waiting.filter((w) => w.n > folded);
  }, [folded]);

  // Persistence is the one thing that must NOT happen during render.
  React.useEffect(() => {
    saveTrail(trail, state.owner);
  }, [trail, state.owner]);

  /**
   * Open the page an entry names.
   *
   * By the difference of `idx`, measured from where the window really stands:
   * the trail can have a gap, and a page still loading is already a step on the
   * real stack while the one before it is on screen.
   */
  const goTo = React.useCallback(
    (entry: TrailEntry) => {
      const from = historyIndex() ?? trail.entries[trail.at]?.idx ?? entry.idx;
      if (entry.idx !== from) navigate(entry.idx - from);
    },
    [trail, navigate],
  );

  const go = React.useCallback(
    (delta: number) => {
      if (!delta) return;
      // Bounded by our own record rather than fired blindly. The browser would
      // happily take a user back past the entry Praxis was opened on and out of
      // the app entirely — inside an installed window, with no address bar to
      // get back from.
      const target = targetOf(trail, delta);
      if (target) goTo(target);
    },
    [trail, goTo],
  );

  const setTitle = React.useCallback((label: string) => dispatch({ type: "title", label }), []);

  const behind = React.useCallback((inside: (url: string) => boolean) => behindOutside(trail, inside), [trail]);

  /*
   * ALT+← / ALT+→, and ⌘[ / ⌘] on a Mac.
   *
   * Registered even though browsers bind Alt+← themselves, because the two are
   * not equivalent here: ours stops at the entry the app was opened on, and the
   * browser's does not. In an installed window there is no address bar to
   * return from, so a back press that walks out of Praxis is a dead end. Taking
   * the chord means the shortcut and the arrow beside it behave identically.
   */
  React.useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.repeat) return;
      if (isEditing(e.target)) return;
      const mac = isApple();
      const back =
        (e.altKey && !e.ctrlKey && !e.metaKey && e.key === "ArrowLeft") ||
        (mac && e.metaKey && !e.altKey && e.key === "[");
      const forward =
        (e.altKey && !e.ctrlKey && !e.metaKey && e.key === "ArrowRight") ||
        (mac && e.metaKey && !e.altKey && e.key === "]");
      if (!back && !forward) return;
      e.preventDefault();
      go(back ? -1 : 1);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [go]);

  const value = React.useMemo<NavTrailValue>(
    () => ({
      trail,
      canBack: canGo(trail, -1),
      canForward: canGo(trail, 1),
      backTarget: targetOf(trail, -1),
      forwardTarget: targetOf(trail, 1),
      steps: (direction: -1 | 1) => stepsFrom(trail, direction),
      go,
      goTo,
      setTitle,
      step: folded,
      behind,
    }),
    [trail, go, goTo, setTitle, folded, behind],
  );

  return (
    <NavTrailContext.Provider value={value}>
      {children}
    </NavTrailContext.Provider>
  );
}

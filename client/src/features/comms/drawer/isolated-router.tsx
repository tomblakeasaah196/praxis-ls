/**
 * A router of the drawer's own (COMMS-02).
 *
 * The Chat and Mail screens keep their place in the address: `?channel=` is
 * the open conversation, `?summary=` the pinned call summary. Drawn in the
 * drawer over another page, they must not write to THAT page's address, or
 * opening a chat would change the Leads list underneath. So the drawer gives
 * them a memory router of their own, starting at the address the tab was left
 * on.
 *
 * React Router refuses a router inside a router; it decides that from the
 * location context alone, so the outer one is masked for this subtree (the
 * documented `UNSAFE_` contexts, stable across v6). The route context is
 * reset too, so the inner screens do not read the page's own route as their
 * parent.
 *
 * Leaving the tab's own address is how a screen says "go there": a call
 * record, a client, an ERP card, Email Setup. The drawer hands that address to
 * the real router (and steps aside), and puts the tab back where it was. The
 * other tab's address (Chat's "where is my email?" pointer) switches tabs.
 */
import * as React from "react";
import {
  MemoryRouter,
  UNSAFE_LocationContext,
  UNSAFE_RouteContext,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { TAB_BASE, tabOfEntry, type DrawerTab } from "./drawer-store";

const NO_ROUTE = { outlet: null, matches: [], isDataRoute: false };

function Watch({
  tab,
  onEntry,
  onSwitch,
  onLeave,
}: {
  tab: DrawerTab;
  onEntry: (entry: string) => void;
  onSwitch: (tab: DrawerTab) => void;
  onLeave: (to: string) => void;
}) {
  const loc = useLocation();
  const navigate = useNavigate();
  const last = React.useRef(TAB_BASE[tab]);
  React.useEffect(() => {
    const entry = `${loc.pathname}${loc.search}${loc.hash}`;
    const owner = tabOfEntry(entry);
    if (owner === tab) {
      last.current = entry;
      onEntry(entry);
      return;
    }
    // Put this tab back where it was, then act on where it was asked to go.
    navigate(last.current, { replace: true });
    if (owner) onSwitch(owner);
    else onLeave(entry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.pathname, loc.search, loc.hash]);
  return null;
}

export function IsolatedRouter({
  tab,
  entry,
  onEntry,
  onSwitch,
  onLeave,
  children,
}: {
  tab: DrawerTab;
  /** Where the tab starts: where it was left. */
  entry: string;
  onEntry: (entry: string) => void;
  onSwitch: (tab: DrawerTab) => void;
  onLeave: (to: string) => void;
  children: React.ReactNode;
}) {
  return (
    <UNSAFE_LocationContext.Provider value={null as unknown as React.ContextType<typeof UNSAFE_LocationContext>}>
      <UNSAFE_RouteContext.Provider value={NO_ROUTE}>
        <MemoryRouter initialEntries={[entry]}>
          <Watch tab={tab} onEntry={onEntry} onSwitch={onSwitch} onLeave={onLeave} />
          {children}
        </MemoryRouter>
      </UNSAFE_RouteContext.Provider>
    </UNSAFE_LocationContext.Provider>
  );
}

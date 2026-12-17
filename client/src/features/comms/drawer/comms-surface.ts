/**
 * Where a Smart Comms screen is drawn: on its own page, or inside the Chat and
 * Mail drawer (COMMS-02).
 *
 * The drawer is a phone-wide panel on a desktop screen, so the screens it
 * holds must lay themselves out as they do on a phone even though the
 * viewport is wide. Their breakpoints are media queries, which only know the
 * viewport, so a screen reads `useCommsCompact()` and picks its one-pane
 * layout itself. On its own page nothing changes.
 */
import * as React from "react";

export type CommsSurface = { compact: boolean; inDrawer: boolean };

const Ctx = React.createContext<CommsSurface>({ compact: false, inDrawer: false });

export const CommsSurfaceProvider = Ctx.Provider;

export function useCommsSurface(): CommsSurface {
  return React.useContext(Ctx);
}

/** True inside the drawer: draw the phone's one-pane layout. */
export function useCommsCompact(): boolean {
  return React.useContext(Ctx).compact;
}

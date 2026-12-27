import type { CallScreen } from "@/lib/smartcomm-api";

/** The surface each call design is drawn on. Solid in both, in either theme. */
export const callGround = (design: CallScreen) => (design === "route" ? "call-ground bg-background" : "bg-card");

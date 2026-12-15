/** My HR › Documents: what the tab, its count and the Overview agree on. */
import type { MyPaperRequest } from "@/lib/hr-api";

/** A request still waiting on the person: asked for, or sent back. */
export const waitingOnMe = (r: MyPaperRequest) => r.status === "OPEN" || r.status === "REJECTED";

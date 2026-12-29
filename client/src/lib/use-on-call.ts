import * as React from "react";
import { activity } from "./activity";

/** Is this tab on a call right now? For what must stay quiet meanwhile. */
export const useOnCall = (): boolean => React.useSyncExternalStore(activity.subscribeCall, activity.onCall, activity.onCall);

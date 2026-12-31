/**
 * What a page sends about a group call, word for word as the API reads it
 * (packages/shared/schemas/group-call.js). The call screens type their requests
 * with these (chapter G3 of doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md), so
 * a body the API would refuse does not compile.
 */
import type { z } from "zod";
import { type groupCall } from "@shared";

type Contract = typeof groupCall;
type Body<K extends Exclude<keyof Contract, "APP_LEVEL">> = z.input<Contract[K]>;

export type StartGroupCall = Body<"start">;
/** Answer, join, or come back: with `stay` when it is the same page. */
export type JoinGroupCall = Body<"join">;
/** `closing`: only the page closes, and it may be opening again. */
export type LeaveGroupCall = Body<"leave">;
export type AddToGroupCall = Body<"people">;
export type LockGroupCall = Body<"lock">;
/** `user_id`: hand over now. `next`: who leads when I leave. One of the two. */
export type GroupCallHost = Body<"host">;
/** Show a screen, or stop. `user_id`: whose picture the host stops. */
export type ShowOnGroupCall = Body<"show">;

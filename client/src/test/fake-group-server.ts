/**
 * Praxis, as far as one person's group call uses it: who is on it, with a
 * counter; the number of each coming in; and who is told. It answers the calls
 * of lib/group-call-api.ts by their name, with the refusals of the real service
 * (smartcomm.group-call.service.js).
 */
import { ApiError } from "@/lib/api-client";
import type { GroupCallState, GroupNoticeWhat, GroupPerson, GroupPersonState } from "@/lib/group-call-api";

const refuse = (code: string, status = 409, message = code) => new ApiError(code, message, status);
const HERE = new Set(["JOINED", "WAITING", "RINGING"]);

export class FakeGroupServer {
  call: GroupCallState | null = null;
  /** The group I am on, while `call` is another one: End and Join ends it. */
  left: GroupCallState | null = null;
  /** My coming in that counts. */
  stay = 0;
  /** Every request, in its order. */
  log: Array<{ name: string; args: unknown[] }> = [];
  /** No answer to anything; or this refusal to the next one of that name. */
  down = false;
  refusals: Record<string, ApiError | undefined> = {};
  /** The company records its calls. */
  records = false;

  constructor(private readonly me: string, private readonly tell: (event: string, payload: unknown) => void) {}

  asked = (name: string) => this.log.filter((l) => l.name === name);

  /** A call with these people on it; `me` is where I am on it. */
  has(people: Partial<Record<string, GroupPersonState>>, more: Partial<GroupCallState> = {}): GroupCallState {
    const now = new Date();
    const ids = Object.keys(people);
    this.call = {
      call_id: "gc1", kind: "GROUP", rev: 5, status: "IN_CALL", end_reason: null, group_id: "ops", channel_name: "Operations",
      from_call_id: null, caller_id: ids[0], host_id: ids[0], next_host_id: null, presenter_id: null, mics_locked: false,
      started_at: now.toISOString(), connected_at: now.toISOString(), ends_at: new Date(+now + 30 * 60_000).toISOString(), ended_at: null,
      duration_seconds: null, recording_enabled: false, recording_on_at: null, max_people: 8,
      people: ids.map((id, i): GroupPerson => ({ user_id: id, name: this.nameOf(id), avatar_ref: null, seat: i + 1, state: people[id]!, in_room: true, invited_by: ids[0] })),
      server_now: now.toISOString(),
      ...more,
    };
    return this.call;
  }
  nameOf = (id: string) => (id === this.me ? "Me" : id[0].toUpperCase() + id.slice(1));

  state(): GroupCallState {
    return { ...structuredClone(this.call!), server_now: new Date().toISOString() };
  }
  /** Something changed: a new number, and everybody hears it. */
  moves(change: Partial<GroupCallState> = {}, people: Partial<Record<string, GroupPersonState>> = {}): void {
    const { call } = this;
    if (!call) return;
    Object.assign(call, change, { rev: call.rev + 1 });
    for (const [id, state] of Object.entries(people)) {
      const p = call.people.find((x) => x.user_id === id);
      if (p) p.state = state!;
      else call.people.push({ user_id: id, name: this.nameOf(id), avatar_ref: null, seat: call.people.length + 1, state: state!, in_room: false, invited_by: call.host_id });
    }
    this.tell("call:group_state", this.state());
  }
  ends(reason: string, status: GroupCallState["status"] = "ENDED"): void {
    const c = this.call!;
    Object.assign(c, { status, end_reason: reason, ended_at: new Date().toISOString(), rev: c.rev + 1 });
    this.tell("call:group_ended", { call_id: c.call_id, rev: c.rev, group_id: c.group_id, from_call_id: c.from_call_id, status, reason });
  }
  says(what: GroupNoticeWhat, by: string, who: string | null = null): void {
    const one = (id: string | null) => (id ? { user_id: id, name: this.nameOf(id) } : null);
    this.tell("call:group_notice", { call_id: this.call!.call_id, what, by: one(by), who: one(who), at: Date.now() });
  }
  rings(from = "amadou"): void {
    const c = this.call!;
    this.tell("call:group_ringing", this.ring(from, c));
  }
  ring(from: string, c = this.call!) {
    return {
      call_id: c.call_id, group_id: c.group_id, channel_name: c.channel_name, from: { user_id: from, name: this.nameOf(from) },
      people: 3, recording_enabled: false, ring_timeout_s: 60,
    };
  }

  private get mine() { return this.call?.people.find((p) => p.user_id === this.me); }
  private standing() {
    const c = this.call!;
    return {
      call_id: c.call_id, kind: "GROUP", status: c.status, end_reason: c.end_reason, rev: c.rev, my_state: this.mine!.state, stay: this.stay,
      server_now: new Date().toISOString(),
    };
  }
  private live() {
    if (!this.call) throw refuse("NOT_FOUND", 404);
    if (!["RINGING", "IN_CALL"].includes(this.call.status)) throw refuse("CALL_MOVED_ON");
    return this.call;
  }
  private entry() {
    return {
      ...this.state(), seat: this.mine!.seat, stay: this.stay, pass: `pass-${this.stay}`, url: "wss://calls.test",
      relay: { iceServers: [], turnConfigured: false }, call_key: `key-${this.call!.call_id}`, noise_suppression: false,
      recording_available: this.records && this.call!.caller_id === this.me,
    };
  }

  private enters(stay: number | null | undefined) {
    const c = this.live();
    const was = this.mine;
    if (was?.state === "REMOVED") throw refuse("CALL_REMOVED", 403, "removed");
    if (!(was && HERE.has(was.state)) && c.people.filter((p) => HERE.has(p.state)).length >= c.max_people) {
      throw refuse("CALL_FULL", 409, "full");
    }
    if (!(was?.state === "JOINED" && stay && stay === this.stay)) this.stay += 1;
    const first = c.status === "RINGING";
    this.moves(first ? { status: "IN_CALL", connected_at: new Date().toISOString(), ends_at: new Date(Date.now() + 30 * 60_000).toISOString() } : {}, { [this.me]: "JOINED" });
    return this.entry();
  }

  answer(name: string, args: unknown[]): unknown {
    this.log.push({ name, args });
    if (this.down) throw new ApiError("NETWORK", "offline", 0);
    const no = this.refusals[name];
    if (no) {
      this.refusals[name] = undefined;
      throw no;
    }
    switch (name) {
      case "getCurrentCall": {
        const s = this.mine?.state;
        const on = this.call && ["RINGING", "IN_CALL"].includes(this.call.status) && (s === "JOINED" || s === "RINGING");
        return on ? { ...this.state(), my_state: s, may_join: true } : null;
      }
      case "getRingingCalls":
        return this.mine?.state === "RINGING" ? [{ ...this.ring(this.call!.host_id!), kind: "GROUP", status: this.call!.status, ring_seconds_left: 50 }] : [];
      case "getCall":
        if (!this.call) throw refuse("NOT_FOUND", 404);
        return { ...this.state(), my_state: this.mine?.state ?? null, may_join: true };
      // With the call's own key: how it stands, and I on it.
      case "getCallState":
        if (!this.call) throw refuse("NOT_FOUND", 404);
        return this.standing();
      case "startGroupCall": {
        const ring = args[1] as string[];
        this.has({ [this.me]: "JOINED", ...Object.fromEntries(ring.map((id) => [id, "RINGING"])) }, {
          group_id: args[0] as string, status: "RINGING", connected_at: null, ends_at: null,
          recording_enabled: this.records && args[2] !== false,
        });
        this.stay += 1;
        return this.entry();
      }
      case "joinGroupCall":
        return this.enters(args[1] as number | null | undefined);
      case "endAndJoinGroupCall": {
        const entry = this.enters(null);
        const { left } = this;
        this.left = null;
        // Its people are told before this answer is there.
        if (left) {
          left.people.find((p) => p.user_id === this.me)!.state = "LEFT";
          this.tell("call:group_state", { ...structuredClone(left), rev: left.rev + 1, server_now: new Date().toISOString() });
        }
        return entry;
      }
      case "leaveGroupCall": {
        const { stay, closing } = args[1] as { stay?: number | null; closing?: boolean };
        const now = this.mine?.state;
        if (!closing && this.call && now && (!stay || stay === this.stay)) {
          this.moves({}, { [this.me]: now === "JOINED" || now === "WAITING" ? "LEFT" : "DECLINED" });
        }
        return this.standing();
      }
      case "declineCall":
        if (this.mine?.state === "RINGING" || this.mine?.state === "BUSY") this.moves({}, { [this.me]: "DECLINED" });
        return this.standing();
      case "groupCallAlive": {
        if (!this.call) throw refuse("NOT_FOUND", 404);
        const s = this.standing();
        return { ...s, here: this.call.status !== "ENDED" && s.my_state === "JOINED" && args[1] === this.stay };
      }
      case "addToGroupCall":
        this.moves({}, Object.fromEntries((args[1] as string[]).map((id) => [id, "RINGING"])));
        return { ...this.state(), not_rung: [] };
      case "lockGroupCall":
        this.moves({ mics_locked: args[1] as boolean });
        return this.state();
      case "showGroupCall": {
        const { on, user_id: whose = this.me } = args[1] as { on: boolean; user_id?: string };
        const shows = this.live().presenter_id;
        if (on && shows && shows !== this.me) throw new ApiError("SOMEONE_IS_SHOWING", "taken", 409, { user_id: shows } as never);
        if (on ? !shows : shows === whose) this.moves({ presenter_id: on ? this.me : null });
        return this.state();
      }
      case "setGroupCallHost":
        this.moves({ host_id: args[1] as string });
        return this.state();
      case "removeFromGroupCall":
        this.moves({}, { [args[1] as string]: "REMOVED" });
        return this.state();
      case "endGroupCall":
        this.ends("ended_by_host");
        return this.state();
      case "setCallRecording": {
        const on = args[1] as boolean;
        const c = this.live();
        if (c.caller_id !== this.me) throw refuse("NOT_CALLER", 403);
        if (!on && c.status === "IN_CALL") throw refuse("RECORDING_STAYS_ON");
        this.moves({ recording_enabled: on, recording_on_at: on && c.status === "IN_CALL" ? new Date().toISOString() : null });
        return { call_id: c.call_id, recording_enabled: on, recording_on_at: c.recording_on_at };
      }
      case "uploadCallPart":
      case "completeCallRecording":
        return {};
      case "muteOnGroupCall":
      case "muteAllOnGroupCall":
        return { call_id: this.call!.call_id, muted: [] };
      default:
        throw new Error(`the fake server does not know ${name}`);
    }
  }
}

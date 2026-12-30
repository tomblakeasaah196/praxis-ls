/**
 * The calls of ONE person, as the server keeps them: enough of
 * smartcomm.call.service.js and smartcomm.call.hold.js for a page to be
 * refreshed, moved, put on hold and given a second call against it. What it
 * refuses, the real one refuses, with the same codes.
 *
 * `say` is how an event reaches the page; what a page asks is in `asked`.
 */
import { ApiError } from "@/lib/api-client";

const ICE = { iceServers: [], turnConfigured: false };
type Side = "caller" | "callee";
type Row = {
  call_id: string; group_id: string; caller_id: string; callee_id: string;
  caller_name: string; callee_name: string; status: string; started_at: string;
  connected_at: string | null; end_reason: string | null; waiting: boolean;
  caller_away_since: string | null; callee_away_since: string | null; recording_enabled: boolean; recording_on_at: string | null;
};

export class FakeCallServer {
  readonly rows = new Map<string, Row>();
  readonly parts = new Map<string, Array<{ index: number; started_ms?: number; duration_ms?: number }>>();
  readonly declared: Array<[string, number]> = [];
  readonly asked: Array<[string, ...unknown[]]> = [];
  /** Every request fails as if there were no network. */
  down = false;
  /** What the next request with this name answers instead. */
  readonly refuse = new Map<string, ApiError>();

  constructor(readonly me: string, readonly say: (event: string, payload: unknown) => void) {}

  /* ── What happens there ────────────────────────────────────────────────── */

  add(id: string, mySide: Side, over: Partial<Row> = {}): Row {
    const them = `them-${id}`;
    const row: Row = {
      call_id: id, group_id: `g-${id}`, status: "RINGING", started_at: new Date().toISOString(), connected_at: null,
      end_reason: null, waiting: false, caller_away_since: null, callee_away_since: null, recording_enabled: true, recording_on_at: null,
      caller_id: mySide === "caller" ? this.me : them, callee_id: mySide === "caller" ? them : this.me,
      // @french:keep people's names, in a test
      caller_name: mySide === "caller" ? "Me" : `Peer ${id}`, callee_name: mySide === "caller" ? `Peer ${id}` : "Me",
      ...over,
    };
    this.rows.set(id, row);
    return row;
  }
  /** They pick up. */
  accepted(id: string) {
    this.connect(this.row(id));
    this.say("call:accepted", { call_id: id, recording_enabled: this.row(id).recording_enabled });
  }
  /** The caller chose: ticked or unticked while it rings, turned on during it. */
  recorded(id: string, on: boolean, tell = true) {
    const row = this.row(id);
    Object.assign(row, { recording_enabled: on, recording_on_at: on && row.status === "IN_CALL" ? new Date().toISOString() : null });
    if (tell) this.say("call:recording", { call_id: id, on, at: row.recording_on_at, by: { user_id: row.caller_id } });
  }
  end(id: string, reason: string, tell = true) {
    const row = this.row(id);
    Object.assign(row, { status: "ENDED", end_reason: reason });
    if (tell) this.say("call:ended", { call_id: id, status: "ENDED", reason });
  }
  /** The other person is away, or back. */
  theyAre(id: string, away: boolean, tell = true) {
    const row = this.row(id);
    row[`${this.theirSide(row)}_away_since`] = away ? new Date().toISOString() : null;
    if (tell) this.say("call:hold", this.hold(row));
  }
  /** Somebody calls while I am on a call. */
  calls(id: string, name: string, recorded = true) {
    const row = this.add(id, "callee", { waiting: true, caller_name: name, recording_enabled: recorded });
    this.say("call:waiting", {
      call_id: id, group_id: row.group_id, from: { user_id: row.caller_id, name }, waiting: true, recording_enabled: recorded,
    });
  }

  /* ── What a page asks ──────────────────────────────────────────────────── */

  answer(name: string, args: unknown[]): unknown {
    this.asked.push([name, ...args]);
    if (this.down) throw new ApiError("NETWORK", "offline", 0);
    const no = this.refuse.get(name);
    if (no) {
      this.refuse.delete(name);
      throw no;
    }
    const fn = (this as unknown as Record<string, (...a: unknown[]) => unknown>)[name];
    return fn.apply(this, args);
  }
  times(name: string) {
    return this.asked.filter((a) => a[0] === name).map((a) => a.slice(1));
  }

  dialCall(groupId: string) {
    return this.started(this.add(groupId.replace(/^g-/, ""), "caller"));
  }
  acceptCall(id: string, opts: { hold?: boolean } = {}) {
    const row = this.live(id, "RINGING");
    const current = this.talking(id);
    if (current && !opts.hold) throw new ApiError("ON_ANOTHER_CALL", "busy", 409);
    if (current) this.setAway(current, true);
    row.waiting = false;
    this.connect(row);
    return this.started(row);
  }
  rejoinCall(id: string, device: string) {
    const row = this.live(id);
    this.say("call:moved", { call_id: id, device });
    const last = Math.max(0, ...(this.parts.get(id) ?? []).map((p) => p.index));
    return {
      ...this.started(row), side: this.mySide(row), elapsed_ms: Date.now() - Date.parse(row.connected_at!),
      last_part: last, next_part: last + 3,
    };
  }
  setCallRecording(id: string, on: boolean) {
    const row = this.row(id);
    if (this.mySide(row) !== "caller") throw new ApiError("NOT_CALLER", "no", 403);
    this.recorded(id, on);
    return { call_id: id, recording_enabled: on, recording_on_at: row.recording_on_at };
  }
  holdCall(id: string, of: "me" | "them") {
    const row = this.live(id);
    if (of === "them") row[`${this.theirSide(row)}_away_since`] ??= new Date().toISOString();
    else this.setAway(row, true);
    return this.hold(row);
  }
  resumeCall(id: string) {
    const row = this.live(id);
    if (row[`${this.mySide(row)}_away_since`] && this.talking(id)) throw new ApiError("ON_ANOTHER_CALL", "busy", 409);
    this.setAway(row, false);
    return this.hold(row);
  }
  switchCall(id: string) {
    const row = this.live(id);
    const current = this.talking(id);
    if (current) this.setAway(current, true);
    this.setAway(row, false);
    return this.hold(row);
  }
  reportCallView(id: string) {
    const row = this.row(id);
    return { ...this.hold(row), status: row.status };
  }
  reportCallAlive(id: string) {
    return this.getCallState(id);
  }
  getCallState(id: string) {
    const row = this.row(id);
    return { ...row, ...this.hold(row) };
  }
  getCall(id: string) {
    return this.getCallState(id);
  }
  getCurrentCall() {
    const mine = [...this.rows.values()].filter((r) => r.status === "RINGING" || r.status === "IN_CALL");
    const shown = (r?: Row) => (r ? { ...r, ...this.hold(r), ...this.choice(r), side: this.mySide(r), since: r.started_at, ring_seconds_left: 40 } : null);
    const waits = mine.find((r) => r.waiting && this.mySide(r) === "callee");
    const talking = this.talking() ?? mine.find((r) => r.status === "IN_CALL") ?? mine.find((r) => r !== waits);
    if (!talking) return null;
    return { ...shown(talking), held_call: shown(mine.find((r) => r !== talking && r.status === "IN_CALL")), waiting_call: shown(waits) };
  }
  getRingingCalls() {
    return [];
  }
  getCallTurn() {
    return ICE;
  }
  hangupCall(id: string) {
    const row = this.row(id);
    if (row.status !== "ENDED") this.end(id, "hangup", false);
    return { ...row };
  }
  reportCallFailure(id: string) {
    const row = this.row(id);
    if (row.status !== "ENDED") this.end(id, "disconnected", false);
    return { ...row };
  }
  uploadCallPart(id: string, _file: File, fields: { part_index: number; started_ms?: number; duration_ms?: number }) {
    const mine = this.parts.get(id) ?? [];
    this.parts.set(id, [...mine, { index: fields.part_index, started_ms: fields.started_ms, duration_ms: fields.duration_ms }]);
    return {};
  }
  completeCallRecording(id: string, { parts }: { parts: number }) {
    this.declared.push([id, parts]);
    return {};
  }

  /* ── Inside ────────────────────────────────────────────────────────────── */

  row(id: string): Row {
    const row = this.rows.get(id);
    if (!row) throw new ApiError("NOT_FOUND", "no", 404);
    return row;
  }
  hold(row: Row) {
    return { call_id: row.call_id, caller_away_since: row.caller_away_since, callee_away_since: row.callee_away_since, at: Date.now() };
  }
  private live(id: string, status = "IN_CALL"): Row {
    const row = this.row(id);
    if (row.status !== status) throw new ApiError("CALL_MOVED_ON", "over", 409);
    return row;
  }
  private connect(row: Row) {
    Object.assign(row, { status: "IN_CALL", connected_at: new Date().toISOString() });
  }
  private mySide = (row: Row): Side => (row.caller_id === this.me ? "caller" : "callee");
  private theirSide = (row: Row): Side => (row.caller_id === this.me ? "callee" : "caller");
  /** The caller's to make, and nobody else's. */
  private choice = (row: Row) => ({ recording_available: this.mySide(row) === "caller" });
  private setAway(row: Row, away: boolean) {
    row[`${this.mySide(row)}_away_since`] = away ? new Date().toISOString() : null;
  }
  /** The call I talk on, if it is another than `id`. */
  private talking(id?: string): Row | undefined {
    return [...this.rows.values()].find((r) => r.call_id !== id && r.status === "IN_CALL" && !r[`${this.mySide(r)}_away_since`]);
  }
  private started(row: Row) {
    return { ...row, ...this.hold(row), ...this.choice(row), ice: ICE, call_key: `key-${row.call_id}`, noise_suppression: false };
  }
}

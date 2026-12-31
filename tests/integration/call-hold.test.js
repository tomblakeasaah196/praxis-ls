"use strict";
/**
 * Hold, a second caller who waits, and going from one call to the other (owner,
 * 29/12/2026), against the real tables: the unique indexes of 16510 are half of
 * the rule, so a stand-in for the database would prove nothing.
 *
 * One transaction, rolled back; a refused statement has its own savepoint.
 * Redis, the queue and the sockets are faked, and every job queued and every
 * event sent is kept. Self-skips without DATABASE_URL.
 */
jest.mock("../../src/config/redis", () => {
  const fake = require("../helpers/fake-redis").createFakeRedis();
  return { getClient: () => fake, __fake: fake };
});
const mockJobs = [];
jest.mock("../../src/jobs/queue-producer", () => ({
  enqueue: jest.fn(async (queue, name, data, opts) => { mockJobs.push({ queue, name, data, opts }); }),
}));
const mockSent = [];
jest.mock("../../src/realtime", () => ({
  publish: jest.fn(),
  publishToUser: jest.fn(),
  publishToCommsUser: jest.fn((slug, userId, event, payload) => mockSent.push({ userId, event, payload })),
}));

const requestContext = require("../../src/config/request-context");
const mockRedis = require("../../src/config/redis").__fake;
const calls = require("../../src/modules/smartcomm/smartcomm.call.service");
const repo = require("../../src/modules/smartcomm/smartcomm.call.repo");

const d = process.env.DATABASE_URL ? describe : describe.skip;
const TENANT = { slug: "citenant" };

d("hold, waiting and switching, against the real schema", () => {
  let su;
  let db;
  let people;

  beforeAll(async () => {
    const { Client } = require("pg");
    su = new Client({ connectionString: process.env.DATABASE_URL });
    await su.connect();
    let n = 0;
    db = {
      query: async (...args) => {
        // The code's own question whether a transaction is open.
        if (/^(SAVEPOINT|RELEASE)/.test(args[0])) return su.query(...args);
        const point = `s${(n += 1)}`;
        await su.query(`SAVEPOINT ${point}`);
        try {
          const out = await su.query(...args);
          await su.query(`RELEASE SAVEPOINT ${point}`);
          return out;
        } catch (err) {
          await su.query(`ROLLBACK TO SAVEPOINT ${point}`);
          throw err;
        }
      },
    };
  }, 60_000);
  afterAll(async () => { if (su) await su.end(); });

  beforeEach(async () => {
    await su.query("BEGIN");
    mockJobs.length = 0;
    mockSent.length = 0;
    mockRedis._reset();
    people = {};
    for (const name of ["ann", "bob", "cat", "dan"]) {
      const { rows } = await su.query(
        "INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, $2, 'x') RETURNING user_id",
        [`hold-${name}-${Date.now()}@example.test`, `Hold ${name}`],
      );
      people[name] = { user_id: rows[0].user_id };
    }
  });
  afterEach(async () => { await su.query("ROLLBACK"); });

  async function direct(a, b) {
    const { rows } = await su.query("INSERT INTO comms_group (kind, name) VALUES ('DIRECT', 'hold') RETURNING group_id");
    await su.query("INSERT INTO comms_member (group_id, user_id) VALUES ($1, $2), ($1, $3)", [rows[0].group_id, a.user_id, b.user_id]);
    return rows[0].group_id;
  }
  const inTenant = (fn) => requestContext.run({ tenant: TENANT.slug }, fn);
  const go = (name, id, actor, more = {}) => inTenant(() => calls[name](db, { id, actor, tenantMeta: TENANT, ...more }));
  const dial = async (a, b) => inTenant(async () => calls.createCall(db, { groupId: await direct(a, b), actor: a, tenantMeta: TENANT }));
  async function talking(a, b) {
    const call = await dial(a, b);
    await go("acceptCall", call.call_id, b);
    mockJobs.length = 0;
    mockSent.length = 0;
    return call.call_id;
  }
  const row = async (id) => (await su.query("SELECT * FROM comms_call WHERE call_id = $1", [id])).rows[0];
  const sent = (event) => mockSent.filter((s) => s.event === event);
  const told = (event) => sent(event).map((s) => Object.keys(people).find((n) => people[n].user_id === s.userId)).sort();
  const refusal = (promise) => promise.then(() => null, (e) => e.code);
  const ago = (id, column, seconds) => su.query(
    `UPDATE comms_call SET ${column} = now() - make_interval(secs => $2) WHERE call_id = $1`, [id, seconds],
  );
  const job = (name) => mockJobs.filter((j) => j.queue === "comms-call-clock" && j.name === name);

  describe("on hold", () => {
    it("is on the row, with who is away and since when, and both people are told", async () => {
      const { ann, bob } = people;
      const id = await talking(ann, bob);
      const state = await go("hold", id, bob);
      expect(state.caller_away_since).toBeNull();
      expect(new Date(state.callee_away_since).getTime()).toBeGreaterThan(Date.now() - 5_000);
      expect(told("call:hold")).toEqual(["ann", "bob"]);
      expect(sent("call:hold")[0].payload).toMatchObject({ call_id: id, caller_away_since: null, callee_away_since: state.callee_away_since });
      // Saying it twice changes nothing.
      expect((await go("hold", id, bob)).callee_away_since).toEqual(state.callee_away_since);
      expect(sent("call:hold")).toHaveLength(2);
    });

    it("is over when that person is back, and not before the other one is", async () => {
      const { ann, bob } = people;
      const id = await talking(ann, bob);
      await go("hold", id, bob);
      await go("hold", id, ann);
      expect((await go("resume", id, bob)).caller_away_since).not.toBeNull();
      const over = await go("resume", id, ann);
      expect([over.caller_away_since, over.callee_away_since]).toEqual([null, null]);
      expect((await row(id)).status).toBe("IN_CALL");
    });

    it("is refused to a stranger and on a call that is over", async () => {
      const { ann, bob, cat } = people;
      const id = await talking(ann, bob);
      expect(await refusal(go("hold", id, cat))).toBe("NOT_FOUND");
      await go("hangup", id, ann);
      expect(await refusal(go("hold", id, bob))).toBe("CALL_MOVED_ON");
    });

    it("ends the call by itself after five minutes, with its own reason", async () => {
      const { ann, bob } = people;
      const id = await talking(ann, bob);
      await go("hold", id, bob);
      const [due] = job("hold");
      expect(due.opts.delay).toBeGreaterThan(299_000);
      expect(due.opts.delay).toBeLessThan(302_000);

      // Too early: it is queued again and nothing ends.
      expect(await inTenant(() => calls.expireHold(db, { callId: id, tenantMeta: TENANT }))).toMatchObject({ moved: false });
      await ago(id, "connected_at", 400);
      await ago(id, "callee_away_since", 301);
      expect(await inTenant(() => calls.expireHold(db, { callId: id, tenantMeta: TENANT }))).toMatchObject({ moved: true });
      expect(await row(id)).toMatchObject({ status: "ENDED", end_reason: "hold_timeout" });
      expect(told("call:ended")).toEqual(["ann", "bob"]);
    });

    it("does not end the call of somebody who came back at the last moment", async () => {
      const { ann, bob } = people;
      const id = await talking(ann, bob);
      await go("hold", id, bob);
      await ago(id, "callee_away_since", 301);
      const real = repo.transition;
      const spy = jest.spyOn(repo, "transition").mockImplementation(async (client, args) => {
        await su.query("UPDATE comms_call SET callee_away_since = NULL WHERE call_id = $1", [id]);
        return real(client, args);
      });
      expect(await inTenant(() => calls.expireHold(db, { callId: id, tenantMeta: TENANT }))).toMatchObject({ moved: false });
      spy.mockRestore();
      expect((await row(id)).status).toBe("IN_CALL");
    });

    it("does not stop the 30 minutes", async () => {
      const { ann, bob } = people;
      const id = await talking(ann, bob);
      await go("hold", id, bob);
      await ago(id, "connected_at", 1_801);
      expect(await inTenant(() => calls.capCall(db, { callId: id, tenantMeta: TENANT }))).toMatchObject({ moved: true });
      expect(await row(id)).toMatchObject({ status: "ENDED", end_reason: "max_duration", duration_seconds: 1800 });
    });

    it("is not judged by sound, and has a full minute to be heard again afterwards", async () => {
      const { ann, bob } = people;
      const id = await talking(ann, bob);
      await ago(id, "connected_at", 600);
      await mockRedis.set("presence:serving", String(Date.now() - 3_600_000));
      await mockRedis.set(`presence:silent:citenant:live:${id}`, String(Date.now() - 31_000));
      await go("hold", id, bob);
      const check = () => inTenant(() => calls.checkLiveness(db, { callId: id, tenantMeta: TENANT }));
      expect(await check()).toMatchObject({ moved: false, reason: "on hold" });
      await go("resume", id, bob);
      expect(await check()).toMatchObject({ moved: false, reason: "media alive" });
      // Without the hold the very same silence ends it.
      await mockRedis.del(`presence:media:citenant:live:${bob.user_id}`);
      await mockRedis.set(`presence:silent:citenant:live:${id}`, String(Date.now() - 31_000));
      expect(await check()).toMatchObject({ moved: true });
    });

    it("rides back with every beat, for a device that missed the news", async () => {
      const { ann, bob } = people;
      const id = await talking(ann, bob);
      const { callee_away_since: since } = await go("hold", id, bob);
      expect(await go("recordMediaBeat", id, ann)).toMatchObject({ status: "IN_CALL", callee_away_since: since });
    });

    it("counts as busy: a third person waits", async () => {
      const { ann, bob, cat } = people;
      await go("hold", await talking(ann, bob), bob);
      expect(await dial(cat, ann)).toMatchObject({ status: "RINGING", waiting: true });
    });
  });

  describe("a page that left the screen", () => {
    const check = (id, who) => inTenant(() => calls.checkView(db, { callId: id, userId: who.user_id, tenantMeta: TENANT }));

    it("is on hold when it says nothing more, because the phone froze it", async () => {
      const { ann, bob } = people;
      const id = await talking(ann, bob);
      await go("view", id, bob, { out: true });
      expect(told("call:view")).toEqual(["ann"]);
      expect((await row(id)).callee_away_since).toBeNull();
      const [due] = job("view");
      expect(due.data).toMatchObject({ callId: id, userId: bob.user_id });
      expect(due.opts.delay).toBeLessThanOrEqual(4_000);
      expect(await check(id, bob)).toEqual({ held: true });
      expect((await row(id)).callee_away_since).not.toBeNull();
    });

    it("is not, when its microphone works there, or when it came back", async () => {
      const { ann, bob } = people;
      const id = await talking(ann, bob);
      await go("view", id, bob, { out: true });
      await go("view", id, bob, { out: true, mic: true });
      expect(await check(id, bob)).toMatchObject({ held: false });
      await go("view", id, bob, { out: true });
      await go("view", id, bob, { out: false });
      expect(await check(id, bob)).toMatchObject({ held: false });
      expect((await row(id)).callee_away_since).toBeNull();
    });

    it("can be put on hold by the other side's device, and only then", async () => {
      const { ann, bob } = people;
      const id = await talking(ann, bob);
      expect(await go("hold", id, ann, { of: "them" })).toMatchObject({ callee_away_since: null });
      await go("view", id, bob, { out: true, mic: true });
      expect((await go("hold", id, ann, { of: "them" })).callee_away_since).not.toBeNull();
    });
  });

  describe("a second caller", () => {
    it("waits: a quiet line for the person on the call, no ring and no push", async () => {
      const { ann, bob, cat } = people;
      await talking(ann, bob);
      const call = await dial(cat, bob);
      expect(call).toMatchObject({ status: "RINGING", waiting: true });
      expect(told("call:waiting")).toEqual(["bob"]);
      expect(sent("call:waiting")[0].payload).toMatchObject({ call_id: call.call_id, from: { name: "Hold cat" } });
      expect(sent("call:ringing")).toEqual([]);
      expect(mockJobs.filter((j) => j.queue === "comms-call-ring-escalate")).toEqual([]);
      // Their other devices do not ring for it either.
      expect(await inTenant(() => calls.listRinging(db, bob))).toEqual([]);
    });

    it("is a missed call when nobody takes it, whether the time runs out or they give up", async () => {
      const { ann, bob, cat } = people;
      await talking(ann, bob);
      const first = (await dial(cat, bob)).call_id;
      await ago(first, "started_at", 61);
      await inTenant(() => calls.expireRing(db, { callId: first, tenantMeta: TENANT }));
      expect(await row(first)).toMatchObject({ status: "BUSY", end_reason: "busy" });
      expect(told("call:busy")).toEqual(["bob"]);
      expect(told("call:ended")).toEqual(["cat"]);
      mockSent.length = 0;
      const second = (await dial(cat, bob)).call_id;
      await go("hangup", second, cat);
      expect(await row(second)).toMatchObject({ status: "BUSY", end_reason: "busy" });
      expect(sent("call:busy")[0].payload).toMatchObject({ call_id: second, from: { name: "Hold cat" }, reason: "busy" });
    });

    it("rings for the time that is left once the first call is over", async () => {
      const { ann, bob, cat } = people;
      const first = await talking(ann, bob);
      const second = (await dial(cat, bob)).call_id;
      await ago(second, "started_at", 20);
      mockSent.length = 0;
      await go("hangup", first, ann);
      expect(await row(second)).toMatchObject({ status: "RINGING", waiting: false });
      expect(told("call:ringing")).toEqual(["bob"]);
      expect(sent("call:ringing")[0].payload.ring_timeout_s).toBeLessThanOrEqual(40);
      expect(told("call:rings")).toEqual(["cat"]);
      expect(mockJobs.some((j) => j.queue === "comms-call-ring-escalate" && j.name === "ring")).toBe(true);
      expect(await go("acceptCall", second, bob)).toMatchObject({ status: "IN_CALL" });
    });

    it("is one at a time: the next one hears that the person is on another call", async () => {
      const { ann, bob, cat, dan } = people;
      await talking(ann, bob);
      await dial(cat, bob);
      expect(await refusal(dial(dan, bob))).toBe("CALLEE_BUSY");
      // Nor does anybody wait for a phone that is still ringing.
      expect(await refusal(dial(dan, cat))).toBe("CALLEE_BUSY");
    });
  });

  describe("Hold and Answer", () => {
    async function two() {
      const { ann, bob, cat } = people;
      const first = await talking(ann, bob);
      const second = (await dial(cat, bob)).call_id;
      mockSent.length = 0;
      const answer = await go("acceptCall", second, bob, { holdFirst: true });
      return { first, second, answer };
    }

    it("puts the first call on hold and answers the second, both or neither", async () => {
      const { bob } = people;
      const { first, second, answer } = await two();
      expect(answer).toMatchObject({ status: "IN_CALL", waiting: false, on_hold: { call_id: first } });
      expect((await row(first)).callee_away_since).not.toBeNull();
      expect(told("call:hold")).toEqual(["ann", "bob"]);
      expect(told("call:accepted")).toEqual(["bob", "cat"]);
      const mine = await inTenant(() => calls.currentCall(db, bob));
      expect(mine).toMatchObject({ call_id: second, held_call: { call_id: first }, waiting_call: null });
    });

    it("without Hold, a second call is not answered over the first", async () => {
      const { ann, bob, cat } = people;
      const first = await talking(ann, bob);
      const second = (await dial(cat, bob)).call_id;
      expect(await refusal(go("acceptCall", second, bob))).toBe("ON_ANOTHER_CALL");
      expect((await row(first)).callee_away_since).toBeNull();
    });

    it("moves between the two, and back", async () => {
      const { bob } = people;
      const { first, second } = await two();
      mockSent.length = 0;
      expect(await go("switchTo", first, bob)).toMatchObject({ call_id: first, callee_away_since: null, on_hold: { call_id: second } });
      expect((await row(second)).callee_away_since).not.toBeNull();
      expect((await row(second)).waiting).toBe(false);
      expect(told("call:hold")).toEqual(["ann", "bob", "bob", "cat"]);
      await go("switchTo", second, bob);
      expect((await row(first)).callee_away_since).not.toBeNull();
      expect((await row(second)).callee_away_since).toBeNull();
    });

    it("when one call ends I am back on the other", async () => {
      const { bob, cat } = people;
      const { first, second } = await two();
      expect(await refusal(go("resume", first, bob))).toBe("ON_ANOTHER_CALL");
      await go("hangup", second, cat);
      expect((await go("resume", first, bob)).callee_away_since).toBeNull();
      expect(await inTenant(() => calls.currentCall(db, bob))).toMatchObject({ call_id: first, held_call: null });
    });

    it("a third caller is told I am busy, and so is one who calls the person on hold and talking", async () => {
      const { bob, dan } = people;
      await two();
      expect(await refusal(dial(dan, bob))).toBe("CALLEE_BUSY");
    });

    it("one call on hold per person: a second hold is refused, on the caller's side and on the other", async () => {
      const { bob, cat } = people;
      const { first, second } = await two();
      // Mine: Bob, called on both, already has one on hold.
      expect(await refusal(go("hold", second, bob))).toBe("CALL_CANNOT_HOLD");
      // The other person of the live call: it is Bob's second one all the same.
      expect(await refusal(go("hold", second, cat))).toBe("CALL_CANNOT_HOLD");
      expect(await row(second)).toMatchObject({ caller_away_since: null, callee_away_since: null });
      expect((await row(first)).status).toBe("IN_CALL");
    });

    it("does not leave me with two on hold when the first person has gone to another call too", async () => {
      const { ann, bob, dan } = people;
      const { first } = await two();
      const third = (await dial(dan, ann)).call_id;
      await go("acceptCall", third, ann, { holdFirst: true });
      expect(await row(first)).toMatchObject({ status: "IN_CALL", caller_away_since: expect.any(Date), callee_away_since: expect.any(Date) });
      expect(await inTenant(() => calls.currentCall(db, ann))).toMatchObject({ call_id: third, held_call: { call_id: first } });
      expect(await refusal(go("switchTo", first, bob))).toBe("CALL_STILL_AWAY");
    });
  });

  describe("the database's own rule", () => {
    const insert = (a, b, more = {}) => {
      const cols = { status: "IN_CALL", caller_away_since: null, callee_away_since: null, waiting: false, ...more };
      return direct(a, b).then((g) => db.query(
        `INSERT INTO comms_call (group_id, caller_id, callee_id, status, caller_away_since, callee_away_since, waiting, connected_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now())`,
        [g, a.user_id, b.user_id, cols.status, cols.caller_away_since, cols.callee_away_since, cols.waiting],
      ));
    };
    const away = new Date().toISOString();

    it.each([["the caller", (p, q) => [p.ann, q]], ["the one called", (p, q) => [q, p.ann]]])(
      "one live call and one on hold for %s, and no more", async (_, pair) => {
        const { bob, cat, dan } = people;
        const live = (q, more) => insert(...pair(people, q), more);
        await live(bob);
        await expect(live(cat)).rejects.toMatchObject({ code: "23505" });
        await live(cat, { caller_away_since: away });
        await expect(live(dan, { callee_away_since: away })).rejects.toMatchObject({ code: "23505" });
      });

    it("one caller waiting for a person who is on a call", async () => {
      const { ann, bob, cat, dan } = people;
      await insert(ann, bob);
      await insert(cat, bob, { status: "RINGING", waiting: true });
      await expect(insert(dan, bob, { status: "RINGING", waiting: true })).rejects.toMatchObject({ code: "23505" });
      await expect(insert(dan, bob, { status: "RINGING" })).rejects.toMatchObject({ code: "23505" });
    });
  });

  describe("taking the call up again", () => {
    it("gives the page what dial and answer gave the first one, and tells the others to let go", async () => {
      const { ann, bob } = people;
      const id = await talking(ann, bob);
      await ago(id, "connected_at", 90);
      const back = await go("rejoin", id, ann, { device: "page-2" });
      expect(back).toMatchObject({ call_id: id, side: "caller", status: "IN_CALL", callee_name: "Hold bob", next_part: 3 });
      expect(back.elapsed_ms).toBeGreaterThanOrEqual(89_000);
      expect(back.call_key).toEqual(expect.any(String));
      expect(back.ice).toBeTruthy();
      expect(back.turn_token).toBeUndefined();
      expect(sent("call:moved")).toEqual([{ userId: ann.user_id, event: "call:moved", payload: { call_id: id, device: "page-2" } }]);
      expect(await refusal(go("rejoin", id, people.cat, { device: "x" }))).toBe("NOT_FOUND");
      await go("hangup", id, bob);
      expect(await refusal(go("rejoin", id, ann, { device: "page-2" }))).toBe("CALL_MOVED_ON");
    });

    it("a phone's page that was closed had said it left the screen: the new one is not put on hold for it", async () => {
      const { ann, bob } = people;
      const id = await talking(ann, bob);
      await go("view", id, ann, { out: true });
      await go("rejoin", id, ann, { device: "page-2" });
      expect(await calls.checkView(db, { callId: id, userId: ann.user_id, tenantMeta: TENANT, env: "live" })).toMatchObject({ held: false });
    });
  });

  // The caller decides if a call is recorded (G0; owner, 29/12/2026).
  describe("the caller's recording choice", () => {
    beforeEach(async () => {
      await su.query(`INSERT INTO feature_state (feature_key, state, source) VALUES ('call_recording', 'on', 'default')
        ON CONFLICT (feature_key) DO UPDATE SET state = 'on'`);
      await su.query(`INSERT INTO setting (section, key, value) VALUES ('comms', 'call_recording', '{"enabled": true}'::jsonb)
        ON CONFLICT (section, key) DO UPDATE SET value = setting.value || '{"enabled": true}'::jsonb`);
    });
    const start = async (a, b, record = true) => inTenant(async () => (
      (await calls.createCall(db, { groupId: await direct(a, b), actor: a, tenantMeta: TENANT, record, app: 1 })).call_id));
    const choose = (id, actor, on) => go("setRecording", id, actor, { on });
    const mine = (who) => inTenant(() => calls.currentCall(db, who));

    it("somebody waits: the line says it, a change of mind too, and no notification goes to the phone", async () => {
      const { ann, bob, cat } = people;
      await talking(ann, bob);
      const id = await start(cat, bob, false);
      expect(sent("call:waiting")[0].payload).toMatchObject({ call_id: id, recording_enabled: false });
      expect((await mine(bob)).waiting_call).toMatchObject({ call_id: id, recording_enabled: false, recording_available: false });
      await choose(id, cat, true);
      expect(sent("call:recording")).toHaveLength(2);
      expect(sent("call:recording")[0].payload).toMatchObject({ call_id: id, on: true, at: null });
      expect((await mine(bob)).waiting_call).toMatchObject({ recording_enabled: true });
      // They were not rung, so there is no text on a locked phone to put right.
      expect(await inTenant(() => calls.ringRecording(db, { callId: id }))).toMatchObject({ pushed: false });
    });

    it("the wait is over: it rings as the caller chose, not as the company has it", async () => {
      const { ann, bob, cat } = people;
      const first = await talking(ann, bob);
      const id = await start(cat, bob, false);
      await go("hangup", first, ann);
      expect(sent("call:ringing")[0].payload).toMatchObject({ call_id: id, recording_enabled: false });
      expect(await go("acceptCall", id, bob, { app: 1 })).toMatchObject({ recording_enabled: false });
    });

    it("Hold and Answer keeps the choice of each call, and an old page is refused before anything is held", async () => {
      const { ann, bob, cat } = people;
      const first = await start(ann, bob, false);
      await go("acceptCall", first, bob, { app: 1 });
      const second = await start(cat, bob);
      expect(await refusal(go("acceptCall", second, bob, { record: false, holdFirst: true }))).toBe("CALL_IS_RECORDED");
      expect((await row(first)).callee_away_since).toBeNull();
      expect(await go("acceptCall", second, bob, { app: 1, holdFirst: true })).toMatchObject({ recording_enabled: true });
      expect(await mine(bob)).toMatchObject({
        call_id: second, recording_enabled: true, held_call: { call_id: first, recording_enabled: false },
      });
    });

    it("turned on during a hold: both are told, and the hold goes on", async () => {
      const { ann, bob } = people;
      const id = await start(ann, bob, false);
      await go("acceptCall", id, bob, { app: 1 });
      await go("hold", id, bob);
      expect(await choose(id, ann, true)).toMatchObject({ recording_enabled: true });
      expect(told("call:recording")).toEqual(["ann", "bob"]);
      expect(await row(id)).toMatchObject({ recording_on: true, callee_away_since: expect.any(Date) });
    });

    it("a page that takes the call up is told all of it, and whether the choice is its own", async () => {
      const { ann, bob } = people;
      const id = await start(ann, bob, false);
      await go("acceptCall", id, bob, { app: 1 });
      const back = (who, more) => go("rejoin", id, who, { device: "page-2", app: 1, ...more });
      expect(await back(ann)).toMatchObject({ recording_enabled: false, recording_on_at: null, recording_available: true });
      expect(await back(bob)).toMatchObject({ recording_enabled: false, recording_available: false });
      const { recording_on_at: since } = await choose(id, ann, true);
      expect(await back(bob)).toMatchObject({ recording_enabled: true, recording_on_at: new Date(since) });
      expect(await mine(ann)).toMatchObject({ recording_enabled: true, recording_on_at: new Date(since), recording_available: true });
    });

    it("the other person went on in an old page: it cannot be turned on until that page is new", async () => {
      const { ann, bob } = people;
      const id = await start(ann, bob, false);
      await go("acceptCall", id, bob, { app: 1 });
      await go("rejoin", id, bob, { device: "old", app: 0 });
      expect(await refusal(choose(id, ann, true))).toBe("OTHER_APP_OLD");
      await go("rejoin", id, bob, { device: "new", app: 1 });
      expect(await choose(id, ann, true)).toMatchObject({ recording_enabled: true });
    });
  });
});

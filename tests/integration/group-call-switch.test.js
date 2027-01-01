"use strict";
/**
 * End and Join (guide §3.10): from the call a person is on into a group, in one
 * transaction. What these prove: the call they are on ends exactly when they are
 * on the other, and never without it, whoever does what at the same moment.
 *
 * As in the tests of races, requests really run side by side, on connections of
 * their own. Self-skips without DATABASE_URL.
 */
const mockStand = () => require("./helpers/group-call-stand-ins").mocks;
jest.mock("../../src/config/redis", () => mockStand().redis());
jest.mock("../../src/jobs/queue-producer", () => mockStand().queue());
jest.mock("../../src/realtime", () => mockStand().realtime());
jest.mock("../../src/shared/push/push.service", () => mockStand().push());
jest.mock("../../src/modules/smartcomm/smartcomm.room.service", () => mockStand().room());
jest.mock("../../src/services/tenant/db-credential.service", () => mockStand().login());
jest.mock("../../src/shared/http/rate-limit", () => mockStand().limits());

const { Client } = require("pg");
const { open } = require("./helpers/group-call-world");
const APP = require("../../src/modules/smartcomm/smartcomm.call.vocab").APP_LEVELS.groupCalls;

const d = process.env.DATABASE_URL ? describe : describe.skip;
jest.setTimeout(180_000);

d("End and Join", () => {
  let w;
  let ann; let bob; let cat; let dan; let eve;
  let crowd;
  let chat; let other;
  let bobAndCat;

  beforeAll(async () => {
    w = await open();
    [ann, bob, cat, dan, eve] = await w.hire("Ann", "Bob", "Cat", "Dan", "Eve");
    crowd = await w.hire("E1", "E2", "E3", "E4", "E5", "E6");
    const all = [ann, bob, cat, dan, eve, ...crowd];
    chat = await w.chat("Everybody", all);
    other = await w.chat("Some", all);
    bobAndCat = await w.direct(bob, cat);
  });
  afterEach(() => w.clean());
  afterAll(() => w && w.close());

  const times = async (n, fn) => { for (let i = 0; i < n; i += 1) { await fn(i); await w.clean(); } };
  const go = (who, id) => who.post(`/calls/${id}/join`, { app: APP, leave_current: true });
  const plain = (who, id) => who.post(`/calls/${id}/join`, { app: APP });
  const calm = (...answers) => { for (const a of answers) expect([a.status, a.code]).not.toEqual([500, expect.anything()]); };
  /** The calls somebody is on, by id. */
  async function on(who) {
    const { rows } = await w.su.query(
      `SELECT call_id FROM comms_call WHERE (caller_id = $1 OR callee_id = $1) AND kind = 'DIRECT' AND status IN ('RINGING','IN_CALL')
       UNION ALL
       SELECT p.call_id FROM comms_call_participant p JOIN comms_call c USING (call_id)
        WHERE p.user_id = $1 AND p.state IN ('JOINED','WAITING') AND c.status IN ('RINGING','IN_CALL')`, [who.id]);
    return rows.map((r) => r.call_id);
  }
  /** Everything the database and the others know of these calls. */
  async function picture() {
    const { rows } = await w.su.query(
      `SELECT to_jsonb(c) AS call, (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.seat) FROM comms_call_participant p WHERE p.call_id = c.call_id) AS people,
              (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.user_id, s.stay) FROM comms_call_stay s WHERE s.call_id = c.call_id) AS stays
         FROM comms_call c WHERE c.group_id = ANY($1::uuid[]) ORDER BY c.call_id`, [w.made.chats]);
    return { rows, events: w.state.events.length, jobs: w.state.jobs.length, pushes: w.state.pushes.length };
  }
  /** A group in the other conversation with this many people on it, led by Ann. */
  async function busy(people, from = chat) {
    const a = await ann.start(from, []);
    for (const p of people) expect((await plain(p, a.callId)).status).toBe(200);
    return a.callId;
  }

  describe("what ends with it", () => {
    it("a call of two: it ended by them, the other one is told, and they are on the group", async () => {
      const id = await busy([]);
      const two = await w.talking(bob, cat);
      w.forget();
      expect(await go(cat, id)).toMatchObject({ status: 200, data: { call_id: id, status: "IN_CALL", stay: 1 } });
      expect(await w.row(two)).toMatchObject({ status: "ENDED", end_reason: "hangup" });
      expect(w.lastTo(bob, "call:ended")).toMatchObject({ call_id: two, status: "ENDED", reason: "hangup" });
      expect(await w.states(id)).toEqual({ Ann: "JOINED", Cat: "JOINED" });
      expect(await on(cat)).toEqual([id]);
      expect(await on(bob)).toEqual([]);
    });

    it("the one on hold as well, and that one first: a page goes back to the call it holds", async () => {
      const id = await busy([]);
      const held = await w.talking(bob, cat);
      const ring = await dan.ok.post("/calls", { group_id: await w.direct(dan, cat), app: APP });
      expect((await cat.post(`/calls/${ring.call_id}/accept`, { app: APP, hold: true })).status).toBe(200);
      w.forget();
      expect((await go(cat, id)).status).toBe(200);
      const ended = w.state.events.filter((e) => e.event === "call:ended" && e.userId === cat.id).map((e) => e.payload.call_id);
      expect(ended).toEqual([held, ring.call_id]);
      expect(await on(cat)).toEqual([id]);
    });

    it("a call they are only placing: it is cancelled, and the ring stops", async () => {
      const id = await busy([]);
      const ring = await bob.ok.post("/calls", { group_id: bobAndCat, app: APP });
      expect((await go(bob, id)).status).toBe(200);
      expect(await w.row(ring.call_id)).toMatchObject({ status: "CANCELLED", end_reason: "cancelled" });
      expect(w.lastTo(cat, "call:cancelled")).toMatchObject({ call_id: ring.call_id });
      expect(await on(cat)).toEqual([]);
    });

    it("a group they lead: it goes on, and somebody else leads it", async () => {
      const id = await busy([]);
      const theirs = await bob.start(other, []);
      await cat.join(theirs.callId);
      await dan.join(theirs.callId);
      w.forget();
      expect((await go(bob, id)).status).toBe(200);
      expect(await w.states(theirs.callId)).toEqual({ Bob: "LEFT", Cat: "JOINED", Dan: "JOINED" });
      expect(await w.row(theirs.callId)).toMatchObject({ status: "IN_CALL", host_id: cat.id });
      expect(w.lastTo(dan, "call:group_notice")).toMatchObject({ what: "host", who: { name: "Cat" } });
      expect(w.lastTo(dan, "call:group_state")).toMatchObject({ call_id: theirs.callId, host_id: cat.id });
      expect(await on(bob)).toEqual([id]);
    });

    it("a group they were alone on is over", async () => {
      const id = await busy([]);
      const theirs = await bob.start(other, []);
      expect((await go(bob, id)).status).toBe(200);
      expect((await w.row(theirs.callId)).status).toBe("CANCELLED");
      expect(await on(bob)).toEqual([id]);
    });

    it("a call of two that is becoming a group: before the answer both are over, after it the others go on", async () => {
      const id = await busy([]);
      const early = await w.talking(bob, cat);
      const grown = (await bob.ok.post(`/calls/${early}/people`, { user_ids: [dan.id], app: APP })).call_id;
      expect((await go(cat, id)).status).toBe(200);
      expect((await w.row(early)).status).toBe("ENDED");
      expect((await w.row(grown)).status).toBe("CANCELLED");
      expect(await on(dan)).toEqual([]);

      const late = await w.talking(bob, eve);
      const second = (await bob.ok.post(`/calls/${late}/people`, { user_ids: [dan.id], app: APP })).call_id;
      await dan.join(second);
      await bob.join(second);
      expect((await go(eve, id)).status).toBe(200);
      expect((await w.row(late)).status).toBe("ENDED");
      expect(await w.states(second)).toEqual({ Bob: "JOINED", Eve: "LEFT", Dan: "JOINED" });
      expect((await w.row(second)).status).toBe("IN_CALL");
      expect(await on(eve)).toEqual([id]);
    });

    it("whoever rings them, or waits for them, reads that they are on a call", async () => {
      const id = await busy([]);
      await w.talking(bob, cat);
      const waits = await dan.ok.post("/calls", { group_id: await w.direct(dan, cat), app: APP });
      expect((await go(cat, id)).status).toBe(200);
      expect((await w.row(waits.call_id)).status).toBe("BUSY");
      expect(await on(cat)).toEqual([id]);
    });

    it("pressed with nothing to end, or twice, it is a join", async () => {
      const id = await busy([]);
      expect((await go(bob, id)).data).toMatchObject({ stay: 1 });
      expect((await go(bob, id)).data).toMatchObject({ stay: 2 });
      expect(await on(bob)).toEqual([id]);
    });
  });

  describe("when there is no way in, everything is as it was", () => {
    const refusals = {
      "it is full": ["CALL_FULL", () => busy([dan, eve, ...crowd.slice(0, 5)])],
      "the last places are kept for people who are being called": ["CALL_FULL", async () => (await ann.start(chat, [dan, eve, ...crowd.slice(0, 5)])).callId],
      "it is over": ["CALL_MOVED_ON", async () => {
        const id = await busy([dan]);
        await ann.ok.post(`/calls/${id}/end`);
        return id;
      }],
      "they were taken out of it": ["CALL_REMOVED", async () => {
        const id = await busy([dan, cat]);
        await ann.ok.del(`/calls/${id}/people/${cat.id}`);
        return id;
      }],
      "the call server is away": ["GROUP_CALLS_UNAVAILABLE", async () => {
        const id = await busy([dan]);
        w.sfu.up = false;
        return id;
      }],
    };
    for (const [why, [code, prepare]] of Object.entries(refusals)) {
      it(`${why}: from a call of two, and from a group they lead`, async () => {
        const id = await prepare();
        try {
          w.sfu.up = code !== "GROUP_CALLS_UNAVAILABLE";
          const two = await w.talking(bob, cat);
          await w.settle();
          const before = await picture();
          expect((await go(cat, id)).code).toBe(code);
          expect(await picture()).toEqual(before);
          expect(await on(cat)).toEqual([two]);
          await bob.ok.post(`/calls/${two}/hangup`);

          if (code === "GROUP_CALLS_UNAVAILABLE") return;
          const theirs = await cat.start(other, []);
          await bob.join(theirs.callId);
          await w.settle();
          const then = await picture();
          expect((await go(cat, id)).code).toBe(code);
          expect(await picture()).toEqual(then);
          expect((await w.row(theirs.callId)).host_id).toBe(cat.id);
        } finally {
          w.sfu.up = true;
        }
      });
    }

    it("a page from before, which only says join, is still told to end its own call first", async () => {
      const id = await busy([]);
      const two = await w.talking(bob, cat);
      const theirs = await dan.start(other, []);
      await w.settle();
      const before = await picture();
      expect(await plain(cat, id)).toMatchObject({ status: 409, code: "ON_ANOTHER_CALL" });
      expect(await plain(dan, id)).toMatchObject({ status: 409, code: "ON_ANOTHER_CALL" });
      expect(await picture()).toEqual(before);
      expect([await on(cat), await on(dan)]).toEqual([[two], [theirs.callId]]);
    });
  });

  describe("at the same moment", () => {
    it("somebody else takes the last place, fifty times: one is in, and nobody is on neither", async () => {
      let lost = 0;
      await times(50, async (i) => {
        const id = await busy([eve, ...crowd.slice(0, 5)]);
        // From a call of two and from a group, in turn.
        const mine = i % 2 ? await w.talking(bob, cat) : (await cat.start(other, [])).callId;
        const [came, theirs] = await Promise.all(i % 4 < 2 ? [go(cat, id), plain(dan, id)] : [plain(dan, id), go(cat, id)].reverse());
        expect([came, theirs].map((r) => r.status).sort()).toEqual([200, 409]);
        expect([came, theirs].find((r) => r.status === 409).code).toBe("CALL_FULL");
        expect(await on(cat)).toEqual([came.status === 200 ? id : mine]);
        lost += came.status === 200 ? 0 : 1;
      });
      // Both ways round, or the fifty have shown nothing.
      expect(lost).toBeGreaterThan(0);
      expect(lost).toBeLessThan(50);
    });

    it("two people cross between the same two calls, fifty times: each is where they went", () => times(50, async (i) => {
      const [a, b] = [await busy([bob]), (await cat.start(other, [])).callId];
      await dan.join(b);
      // Bob from the first to the second, Dan from the second to the first.
      const answers = await Promise.all(i % 2 ? [go(bob, b), go(dan, a)] : [go(dan, a), go(bob, b)].reverse());
      calm(...answers);
      expect(answers.map((r) => r.status)).toEqual([200, 200]);
      expect([await on(bob), await on(dan)]).toEqual([[b], [a]]);
      expect(await w.states(a)).toEqual({ Ann: "JOINED", Bob: "LEFT", Dan: "JOINED" });
      expect(await w.states(b)).toEqual({ Cat: "JOINED", Dan: "LEFT", Bob: "JOINED" });
    }));

    // The fifty above may never have met. This does not leave it to luck: the row
    // both ask for first is held, and then neither may hold the other one.
    it("two who cross ask for the same call first, and wait there with nothing in hand", async () => {
      const [a, b] = [await busy([bob]), (await cat.start(other, [])).callId];
      await dan.join(b);
      const [first, second] = [a, b].sort();
      const holder = new Client({ connectionString: process.env.DATABASE_URL });
      await holder.connect();
      try {
        await holder.query("BEGIN");
        await holder.query("SELECT 1 FROM comms_call WHERE call_id = $1 FOR NO KEY UPDATE", [first]);
        let done = 0;
        const asked = [go(bob, b), go(dan, a)].map((p) => p.then((r) => { done += 1; return r; }));
        await new Promise((r) => { setTimeout(r, 700); });
        expect(done).toBe(0);
        const waiting = await w.su.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%FOR NO KEY UPDATE%' AND datname = current_database()");
        expect(waiting.rows[0].n).toBe(2);
        // Taken by either of them, this would throw.
        await holder.query("SELECT 1 FROM comms_call WHERE call_id = $1 FOR NO KEY UPDATE NOWAIT", [second]);
        await holder.query("ROLLBACK");
        expect((await Promise.all(asked)).map((r) => r.status)).toEqual([200, 200]);
      } finally {
        await holder.end();
      }
      expect([await on(bob), await on(dan)]).toEqual([[b], [a]]);
    });

    it("the other of the two hangs up, thirty times: they are on the group, and nothing is refused", () => times(30, async () => {
      const id = await busy([]);
      const two = await w.talking(bob, cat);
      const [end, came] = await Promise.all([bob.post(`/calls/${two}/hangup`), go(cat, id)]);
      calm(end);
      expect(came.status).toBe(200);
      expect((await w.row(two)).status).toBe("ENDED");
      expect(await on(cat)).toEqual([id]);
    }));

    it("the group they go to ends, thirty times: on it before that, or still on their own call", () => times(30, async () => {
      const id = await busy([dan]);
      const two = await w.talking(bob, cat);
      const [end, came] = await Promise.all([ann.post(`/calls/${id}/end`), go(cat, id)]);
      calm(end, came);
      expect((await w.row(id)).status).toBe("ENDED");
      const left = (await w.row(two)).status === "ENDED";
      if (came.status === 200) return expect(left).toBe(true);
      // Refused before they moved: still on their own call. Or the group ended
      // after they had moved, while their answer was being written: on nothing,
      // and only then, so they must have been on the group.
      expect([came.code, await on(cat)]).toEqual(["CALL_MOVED_ON", left ? [] : [two]]);
      const { rows } = await w.su.query("SELECT 1 FROM comms_call_participant WHERE call_id = $1 AND user_id = $2", [id, cat.id]);
      return expect(rows).toHaveLength(left ? 1 : 0);
    }));

    it("somebody who waits for one of the two of a growing call goes to that call: nothing waits for ever", () => times(20, async () => {
      const two = await w.talking(ann, bob);
      const grown = (await ann.ok.post(`/calls/${two}/people`, { user_ids: [cat.id], app: APP })).call_id;
      const waits = await dan.ok.post("/calls", { group_id: await w.direct(dan, bob), app: APP });
      await bob.ok.post(`/calls/${two}/people`, { user_ids: [dan.id], app: APP });
      const answers = await Promise.all([plain(cat, grown), go(dan, grown)]);
      expect(answers.map((r) => r.status)).toEqual([200, 200]);
      expect((await w.row(waits.call_id)).status).not.toBe("RINGING");
      expect(await on(dan)).toEqual([grown]);
    }));

    // Of the two who talk with each other, one can be left on none: the other went, and
    // the call this one wanted was over by then. That is somebody hanging up on them.
    it("ten people between three calls, all at once: every answer is meant, and nobody loses a call by their own press", () => times(12, async (i) => {
      const third = await w.chat("Third", [ann, bob, cat, dan, eve, ...crowd]);
      const ids = [await busy([bob, cat, dan]), (await eve.start(other, [])).callId, (await crowd[5].start(third, [])).callId];
      for (const p of crowd.slice(0, 2)) await p.join(ids[1]);
      const pair = await w.talking(crowd[2], crowd[3]);
      const movers = [bob, cat, dan, eve, crowd[0], crowd[1], crowd[2], crowd[3], crowd[5]];
      const wanted = (n) => ids[(n + i) % 3];
      const before = [];
      for (const p of movers) before.push(await on(p));
      const answers = await Promise.all(movers.map((p, n) => go(p, wanted(n))));
      calm(...answers);
      const came = (n) => answers[n].status === 200;
      const two = [6, 7];
      for (const [n, p] of movers.entries()) {
        const left = two.includes(n) && came(two.find((x) => x !== n));
        expect([p.name, await on(p)]).toEqual([p.name, came(n) ? [wanted(n)] : left ? [] : before[n]]);
        if (!came(n)) expect(answers[n].code).toBe("CALL_MOVED_ON");
      }
      expect((await w.row(pair)).status).toBe(two.some(came) ? "ENDED" : "IN_CALL");
    }));
  });

  it("how many places are left: whoever is being called keeps one, in the line, the list and the answer", async () => {
    const a = await ann.start(chat, [bob, cat]);
    const list = async (who) => (await who.ok.get("/channels?limit=50")).find((c) => c.group_id === chat).group_call;
    expect(w.lastTo(dan, "call:group_progress")).toMatchObject({ call_id: a.callId, people: 1, places_left: 5 });
    expect(await list(dan)).toMatchObject({ people: 1, places_left: 5, my_state: null });
    expect(await list(bob)).toMatchObject({ places_left: 5, my_state: "RINGING" });
    await bob.ok.post(`/calls/${a.callId}/decline`);
    await w.pass(3);
    expect(w.lastTo(dan, "call:group_progress")).toMatchObject({ people: 1, places_left: 6 });
    await ann.ok.post(`/calls/${a.callId}/people`, { user_ids: [eve, ...crowd.slice(0, 5)].map((p) => p.id), app: APP });
    await w.pass(3);
    expect(w.lastTo(dan, "call:group_progress")).toMatchObject({ people: 1, places_left: 0 });
    expect(await list(dan)).toMatchObject({ people: 1, places_left: 0 });
    expect((await plain(dan, a.callId)).code).toBe("CALL_FULL");
    // The rings run out, and the places are free again.
    await w.pass(65);
    expect(w.lastTo(dan, "call:group_progress")).toMatchObject({ people: 1, places_left: 7 });
    expect(await list(dan)).toMatchObject({ places_left: 7 });
  });
});

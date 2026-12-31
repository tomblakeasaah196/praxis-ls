"use strict";
/**
 * Opening the recordings of group calls (src/services/ai/speech-audio.service.js):
 * two at a time in one process, however many jobs ask, and a recording that waits
 * for its turn is not running out of time.
 */
const mockSpawn = jest.fn();
jest.mock("child_process", () => ({ ...jest.requireActual("child_process"), spawn: (...args) => mockSpawn(...args) }));

const { EventEmitter } = require("events");
const { AT_ONCE, samplesOf } = require("../../src/services/ai/speech-audio.service");

/** Every ffmpeg that was started, and has not ended by itself. */
const started = [];
beforeEach(() => {
  started.length = 0;
  mockSpawn.mockReset().mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    child.kill = (signal) => child.emit("close", null, signal);
    child.gives = (...samples) => {
      const pcm = Buffer.alloc(samples.length * 2);
      samples.forEach((s, i) => pcm.writeInt16LE(s, i * 2));
      child.stdout.emit("data", pcm);
      child.emit("close", 0, null);
    };
    child.fails = () => { child.stderr.emit("data", "Invalid data found"); child.emit("close", 1, null); };
    started.push(child);
    return child;
  });
});
/** Until so many have been started; files are written first. */
const until = async (n) => { for (let i = 0; i < 400 && started.length < n; i += 1) await new Promise((r) => { setTimeout(r, 5); }); };
const quiet = () => new Promise((r) => { setTimeout(r, 60); });

test("two at a time, the next as soon as one is done or has failed, and every caller gets its own", async () => {
  const asked = [1, 2, 3, 4, 5].map((n) => samplesOf(Buffer.from([n])).then((s) => [...s], (e) => e.message));
  await until(AT_ONCE);
  await quiet();
  expect([AT_ONCE, started.length]).toEqual([2, 2]);
  started[1].fails();
  await until(3);
  await quiet();
  expect(started).toHaveLength(3);
  started[0].gives(1, -1);
  started[2].gives(3);
  await until(5);
  expect(started).toHaveLength(5);
  started[4].gives(5);
  started[3].gives(4);
  const got = await Promise.all(asked);
  expect(got.filter((x) => typeof x === "string")).toEqual(["ffmpeg exited 1: Invalid data found"]);
  expect(got.filter((x) => Array.isArray(x)).map((x) => x.length).sort()).toEqual([1, 1, 1, 2]);
  // Nothing is left held: two more go at once.
  const more = [samplesOf(Buffer.from([6])), samplesOf(Buffer.from([7]))];
  await until(7);
  started.slice(5).forEach((c) => c.gives(0));
  await Promise.all(more);
});

test("its time runs from when it is opened: one that hangs is stopped, and the one behind it is not blamed", async () => {
  const stuck = [1, 2].map((n) => samplesOf(Buffer.from([n]), { timeoutMs: 150 }).catch((e) => e.message));
  const behind = samplesOf(Buffer.from([3]), { timeoutMs: 150 });
  expect(await Promise.all(stuck)).toEqual(["ffmpeg exited SIGKILL: no output", "ffmpeg exited SIGKILL: no output"]);
  await until(3);
  started[2].gives(7);
  expect([...(await behind)]).toEqual([7]);
});

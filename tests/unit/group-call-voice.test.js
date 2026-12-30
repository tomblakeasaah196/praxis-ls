"use strict";
/**
 * What of a group call's parts goes to a speech service, and how each sentence
 * finds its way back to its own part and its own second (guide §G4).
 */
const { listen, lengthOf, isSilent } = require("../../src/modules/smartcomm/smartcomm.call.voice");
const { MOST_MS, BETWEEN_MS, LONGEST_PIECE_MS, clipsOf, secondsOf, nextRequest, lay, place, piecesOf } = require("../../src/modules/smartcomm/smartcomm.call.clips");
const { wavOf, samplesOf, RATE } = require("../../src/services/ai/speech-audio.service");
const { hasFfmpeg, record, tonesIn } = require("../helpers/spoken-tones");

const db = (d) => 10 ** (d / 20);

/** `seconds` of a room at `room` dB, with a sound at `level` dB from `at` for `long`. */
function sound(seconds, said, { room = null, hz = 440 } = {}) {
  const out = new Int16Array(seconds * RATE);
  let seed = 1;
  for (let i = 0; i < out.length; i += 1) {
    seed = (seed * 16807) % 2147483647;
    let x = room === null ? 0 : db(room) * Math.sqrt(3) * (2 * (seed / 2147483647) - 1);
    for (const [at, long, level] of said) {
      if (i >= at * RATE && i < (at + long) * RATE) x += db(level) * Math.SQRT2 * Math.sin((2 * Math.PI * hz * i) / RATE);
    }
    out[i] = Math.round(Math.max(-1, Math.min(1, x)) * 32767);
  }
  return out;
}
const spans = (voice) => voice.reduce((all, [from, to]) => {
  const last = all[all.length - 1];
  if (last && last[1] === from) last[1] = to;
  else all.push([from, to]);
  return all;
}, []);
/** To the tenth of a second: a sound dies away over one look at it more. */
const heard = (...o) => spans(listen(sound(...o), RATE)).map((x) => x.map((ms) => Math.floor(ms / 100) * 100));

describe("where a voice is", () => {
  test("in a quiet room and in a loud one, a loud voice and a soft one", () => {
    expect(heard(10, [[2, 1, -20]])).toEqual([[2000, 3000]]);
    expect(heard(10, [[2, 1, -45]], { room: -70 })).toEqual([[2000, 3000]]);
    expect(heard(10, [[2, 1, -20]], { room: -50 })).toEqual([[2000, 3000]]);
    expect(heard(10, [[2, 1, -20]], { room: -35 })).toEqual([[2000, 3000]]);
  });

  test("a muted microphone, and a room where nobody speaks, have none", () => {
    expect(heard(10, [])).toEqual([]);
    expect(heard(10, [], { room: -45 })).toEqual([]);
    expect(isSilent({ voice_ms: 0 })).toBe(true);
  });

  test("a pause inside a sentence does not cut it, a longer one does; a click is not a word", () => {
    expect(heard(10, [[2, 1, -20], [3.2, 1, -20]])).toEqual([[2000, 4200]]);
    expect(heard(10, [[2, 1, -20], [3.5, 1, -20]])).toEqual([[2000, 3000], [3500, 4500]]);
    expect(heard(10, [[2, 0.04, -10], [5, 0.3, -20]])).toEqual([[5000, 5300]]);
  });

  test("the hum of a lorry is no voice, and neither hides one", () => {
    expect(heard(10, [[0, 10, -30]], { hz: 30 })).toEqual([]);
  });

  test("behind a noise filter, which leaves nothing between two words, somebody further away counts too", () => {
    expect(heard(20, [[1, 1.5, -15], [2.8, 1.5, -15], [10, 1, -40]])).toEqual([[1000, 4300], [10_000, 11_000]]);
  });

  test("typing is no voice, however long; a word said while typing is, and so is a whisper", () => {
    // A key that goes down: noise that dies away within a few hundredths of a second.
    const typed = (samples, { level = -8, to = 28 } = {}) => {
      let seed = 3;
      const any = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      for (let t = 1; t < to; t += 0.1 + 0.2 * any()) {
        for (let i = 0, at = Math.round(t * RATE); i < 0.08 * RATE; i += 1) {
          const x = samples[at + i] + db(level) * 32767 * (2 * any() - 1) * Math.exp(-i / (0.012 * RATE));
          samples[at + i] = Math.max(-32768, Math.min(32767, Math.round(x)));
        }
      }
      return samples;
    };
    expect(listen(typed(sound(30, [])), RATE)).toEqual([]);
    expect(listen(typed(sound(30, [], { room: -60 }), { level: -20 }), RATE)).toEqual([]);
    const both = spans(listen(typed(sound(30, [[12, 0.4, -20]], { room: -60, hz: 180 })), RATE));
    expect(both.some(([from, to]) => from <= 12_000 && to >= 12_400)).toBe(true);
    // Whispered: noise in syllables, with no pitch anywhere.
    const whisper = sound(10, [], { room: -25 }).map((x, i) => (i > 2 * RATE && i < 4 * RATE ? x * Math.max(0.02, Math.sin((i / RATE) * Math.PI * 4) ** 2) : 0));
    expect(spans(listen(whisper, RATE)).map((x) => x.map((ms) => Math.round(ms / 500) * 500))).toEqual([[2000, 4000]]);
  });

  test("a room too loud to tell counts as a voice: too much is sent, and never too little", () => {
    expect(heard(10, [], { room: -20 })).toEqual([[0, 10_000]]);
  });

  test("a long stretch is kept in pieces of two seconds, each as loud as it was", () => {
    const voice = listen(sound(10, [[1, 4, -20], [5, 1, -35]], { room: -70 }), RATE);
    expect(voice.map(([from, to]) => [from, to])).toEqual([[1000, 3000], [3000, 5000], [5000, 6000]]);
    expect(voice.map(([, , level]) => level).map((l) => Math.round(l / 5) * 5)).toEqual([-20, -20, -35]);
    expect(lengthOf(voice)).toBe(5000);
  });
});

const part = (index, voice, more = {}) => ({ part_index: index, voice: voice.map(([from, to]) => [from, to, -20]), ...more });

describe("what goes in one request", () => {
  test("a voice with a little around it; two sentences close together are one", () => {
    expect(clipsOf(part(3, [[1000, 2000], [2700, 3000], [9000, 9500]]))).toEqual([
      { index: 3, from: 700, to: 3300 }, { index: 3, from: 8700, to: 9800 },
    ]);
    expect(clipsOf(part(1, [[0, 1000]]))).toEqual([{ index: 1, from: 0, to: 1300 }]);
  });

  test("somebody who is still there and said little waits; when no more is coming it all goes together", () => {
    const parts = [part(2, [[5000, 9000]]), part(1, [[1000, 4000]])];
    expect(nextRequest(parts, { more: true })).toBeNull();
    const all = nextRequest(parts, { more: false });
    expect(all.parts.map((p) => p.part_index)).toEqual([1, 2]);
    expect(all).toMatchObject({ seconds: 8.2, silent: false });
    expect(nextRequest([], { more: false })).toBeNull();
  });

  test("a minute of voice goes while the call is on", () => {
    const parts = [part(1, [[0, 40_000]]), part(2, [[0, 30_000]])];
    expect(nextRequest(parts, { more: true }).parts).toHaveLength(2);
  });

  test("never more than two minutes together, and the oldest first", () => {
    const parts = [1, 2, 3, 4].map((n) => part(n, [[0, 50_000]]));
    const first = nextRequest(parts, { more: true });
    expect(first.parts.map((p) => p.part_index)).toEqual([1, 2]);
    expect(first.seconds * 1000).toBeLessThanOrEqual(MOST_MS);
    // What is over the limit is not less worth sending for being short.
    expect(nextRequest([part(1, [[0, 30_000]]), part(2, [[0, 110_000]])], { more: true }).parts).toHaveLength(1);
    // A part that is a voice from end to end is one request, as it always was.
    expect(nextRequest([part(1, [[0, 125_000]])], { more: true }).parts).toHaveLength(1);
  });

  test("a hundred short words are not one request of a hundred pieces", () => {
    const words = (n) => part(n, Array.from({ length: 30 }, (_, i) => [i * 3000, i * 3000 + 400]));
    expect(nextRequest([words(1), words(2)], { more: false }).parts).toHaveLength(1);
  });

  test("a yes goes along with the rest of what somebody said; breaths alone go nowhere", () => {
    const next = (parts, ms, all = true) => nextRequest(parts, { more: false, said: { ms, all } });
    expect(next([part(1, [[5000, 5400]]), part(2, [[0, 3000]])], 3400)).toMatchObject({ silent: false, clips: [{ index: 1 }, { index: 2 }] });
    expect(next([part(1, [[5000, 5400]]), part(2, [[0, 300]])], 700)).toMatchObject({ silent: true });
  });

  test("a last yes alone in its part is sent when its person has spoken before; what is not known yet waits", () => {
    const yes = [part(5, [[60_000, 60_800]])];
    expect(nextRequest(yes, { more: false, said: { ms: 90_800, all: true } })).toMatchObject({ silent: false, clips: [{ index: 5 }] });
    // Their other parts are still on the way: it may be all they said, or not.
    expect(nextRequest(yes, { more: false, said: { ms: 800, all: false } })).toBeNull();
    expect(nextRequest(yes, { more: false, said: { ms: 800, all: true } })).toMatchObject({ silent: true });
  });
});

const seg = (start, end, text) => ({ start, end, text });
const words = (...w) => w.map(([word, start, end]) => ({ word, start, end }));
const flat = (map) => [...map].flatMap(([index, list]) => list.map((s) => [index, s.start, s.end, s.text]));

describe("every sentence back in its own part, at its own second", () => {
  const partMs = () => 120_000;
  // Part 1: 10 s to 12 s and 60 s to 63 s. Part 4: 5 s to 6 s.
  const clips = [{ index: 1, from: 10_000, to: 12_000 }, { index: 1, from: 60_000, to: 63_000 }, { index: 4, from: 5000, to: 6000 }];
  const laid = lay(clips, { partMs });

  test("the clips one after another, with a short silence between", () => {
    expect(laid.map((c) => c.at)).toEqual([0, 2000 + BETWEEN_MS, 5000 + 2 * BETWEEN_MS]);
    expect(laid.map((c) => c.run)).toEqual([0, 1, 2]);
  });

  test("a sentence of each", () => {
    expect(flat(place(laid, { segments: [seg(0.2, 1.8, "Good morning."), seg(2.8, 5.4, "It is late."), seg(6.4, 7, "Yes.")] }))).toEqual([
      [1, 10.2, 11.8, "Good morning."], [1, 60.2, 62.8, "It is late."], [4, 5.2, 5.8, "Yes."],
    ]);
  });

  test("two sentences a minute apart that the service heard as one are two again", () => {
    const out = place(laid, {
      segments: [seg(0, 5.5, "Good morning, it is late.")],
      words: words(["Good", 0.2, 0.6], ["morning", 0.6, 1.4], ["it", 2.9, 3.1], ["is", 3.1, 3.4], ["late", 3.4, 4]),
    });
    expect(flat(out)).toEqual([[1, 10.2, 11.4, "Good morning,"], [1, 60.3, 61.4, "it is late."]]);
  });

  test("a sentence that is said to begin in the silence before it begins where its first word is", () => {
    // Whisper lets a sentence begin where the last one ended.
    const out = place(laid, { segments: [seg(1.8, 5, "It is late.")], words: words(["It", 3, 3.2], ["is", 3.2, 3.4], ["late", 3.4, 4]) });
    expect(flat(out)).toEqual([[1, 60.4, 61.4, "It is late."]]);
  });

  test("a word the service writes in another way in its two lists loses nobody a word", () => {
    const out = place(laid, {
      segments: [seg(0, 5.5, "We load 25 tonnes - tomorrow at l'entrepôt.")],
      words: words(["We", 0.2, 0.4], ["load", 0.4, 0.8], ["twenty-five", 0.8, 1.2], ["tonnes", 1.2, 1.6], ["tomorrow", 2.8, 3.2], ["at", 3.2, 3.3], ["l'entrepôt", 3.3, 4]),
    });
    expect(flat(out).map((x) => x[3]).join(" ")).toBe("We load 25 tonnes - tomorrow at l'entrepôt.");
    expect(flat(out).map(([index, start]) => [index, start])).toEqual([[1, 10.2], [1, 60.2]]);
  });

  test("without a time for each word a sentence goes where most of it is", () => {
    expect(flat(place(laid, { segments: [seg(1.5, 5, "It is late.")] }))).toEqual([[1, 60, 62.4, "It is late."]]);
  });

  test("a sentence that is only text is not lost", () => {
    expect(flat(place(laid, { segments: null, text: " Good morning. " }))).toEqual([[1, 10, 10, "Good morning."]]);
    expect(flat(place(laid, { segments: [], text: "" }))).toEqual([]);
  });

  test("a sentence that goes on over the end of a part into the next stays whole", () => {
    const over = lay(
      [{ index: 1, from: 118_000, to: 120_300 }, { index: 2, from: 0, to: 2000 }, { index: 3, from: 0, to: 1000 }],
      { partMs, startMs: (i) => ({ 1: 0, 2: 120_050, 3: 400_000 })[i] },
    );
    // No silence inside the sentence, and one before a part that began later.
    expect(over.map((c) => [c.at, c.run])).toEqual([[0, 0], [2000, 0], [4000 + BETWEEN_MS, 1]]);
    const out = place(over, { segments: [seg(0.5, 3, "The truck is at the gate.")], words: words(["The", 0.5, 0.7], ["truck", 0.7, 1.2], ["is", 1.2, 1.4], ["at", 1.9, 2.1], ["the", 2.1, 2.3], ["gate", 2.3, 3]) });
    expect(flat(out)).toEqual([[1, 118.5, 121, "The truck is at the gate."]]);
  });

  test("a clip never reaches past the end of its part", () => {
    expect(lay([{ index: 1, from: 9000, to: 10_300 }], { partMs: () => 10_000 })).toMatchObject([{ from: 9000, to: 10_000 }]);
  });
});

describe("for a service that gives no times", () => {
  test("short pieces, cut where the person paused, with nothing left out", () => {
    const voice = [[1000, 13_000], [13_400, 26_000], [26_350, 45_000]];
    const p = part(1, voice);
    const clips = clipsOf(p);
    expect(clips).toHaveLength(1);
    const pieces = piecesOf(clips, [p]);
    expect(pieces.map((x) => [x.from, x.to])).toEqual([[700, 13_200], [13_200, 26_175], [26_175, 45_300]]);
  });

  test("somebody who does not pause is cut all the same", () => {
    const p = part(1, Array.from({ length: 30 }, (_, i) => [i * 2000, (i + 1) * 2000]));
    const pieces = piecesOf(clipsOf(p), [p]);
    expect(pieces.every((x) => x.to - x.from <= LONGEST_PIECE_MS)).toBe(true);
    expect(pieces[0].from).toBe(0);
    expect(pieces[pieces.length - 1].to).toBe(60_300);
    pieces.slice(1).forEach((x, i) => expect(x.from).toBe(pieces[i].to));
    expect(secondsOf(pieces)).toBeCloseTo(60.3);
  });
});

(hasFfmpeg ? describe : describe.skip)("real sound", () => {
  test("a recording of a browser as samples, in its own time, and out again as a file", async () => {
    for (const format of ["webm", "ogg"]) {
      const samples = await samplesOf(record({ seconds: 6, said: [{ tone: 2, at: 1, for: 1 }, { tone: 9, at: 4, for: 1 }], format }));
      expect(samples.length / RATE).toBeCloseTo(6, 1);
      const voice = spans(listen(samples, RATE));
      expect(voice).toHaveLength(2);
      [[1000, 2000], [4000, 5000]].forEach(([from, to], i) => {
        expect(Math.abs(voice[i][0] - from)).toBeLessThanOrEqual(100);
        expect(Math.abs(voice[i][1] - to)).toBeLessThanOrEqual(100);
      });
      const cut = wavOf([samples.slice(4 * RATE, 5 * RATE), new Int16Array(RATE), samples.slice(1 * RATE, 2 * RATE)]);
      expect(tonesIn(cut).map((x) => [x.tone, Math.round(x.start)])).toEqual([[9, 0], [2, 2]]);
    }
  });

  test("bytes that are no sound are refused", async () => {
    await expect(samplesOf(Buffer.from("this is not a recording"))).rejects.toThrow(/ffmpeg/);
  });
});

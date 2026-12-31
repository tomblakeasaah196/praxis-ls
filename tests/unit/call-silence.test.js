"use strict";
/**
 * The words nobody said, in a call of two: which sentences of a speech service
 * are left out, and, above all, which stay (smartcomm.call.silence.js).
 */
const { listen, CAREFUL } = require("../../src/modules/smartcomm/smartcomm.call.voice");
const { saidIn, withoutInvented } = require("../../src/modules/smartcomm/smartcomm.call.silence");

const RATE = 16_000;
const db = (d) => 10 ** (d / 20);
const s = (start, end, text) => ({ start, end, text });
const texts = (sentences) => sentences.map((x) => x.text);

/** `seconds` of steady noise at `room` dB, with a sound at `level` dB from `at` for `long`. */
function sound(seconds, said, room = null) {
  const out = new Int16Array(seconds * RATE);
  let seed = 1;
  for (let i = 0; i < out.length; i += 1) {
    seed = (seed * 16807) % 2147483647;
    let x = room === null ? 0 : db(room) * Math.sqrt(3) * (2 * (seed / 2147483647) - 1);
    for (const [at, long, level] of said) {
      if (i >= at * RATE && i < (at + long) * RATE) x += db(level) * Math.SQRT2 * Math.sin((2 * Math.PI * 220 * i) / RATE);
    }
    out[i] = Math.round(Math.max(-1, Math.min(1, x)) * 32767);
  }
  return out;
}

describe("the careful ear of a call of two", () => {
  const usual = (...o) => listen(sound(...o), RATE).length;
  const careful = (...o) => listen(sound(...o), RATE, CAREFUL).length;

  test("a word hardly above the noise, a very soft one and a very short one count, which a group does not send", () => {
    for (const [said, room] of [[[[5, 0.3, -38]], -45], [[[5, 0.3, -54]], null], [[[5, 0.05, -20]], -70]]) {
      expect([usual(12, said, room), careful(12, said, room)]).toEqual([0, 1]);
    }
  });

  test("among key presses a word with little voice in it counts, which a group does not send, and the keys alone do not", () => {
    /** Four keys, and between them 80 ms of a voice that is mostly breath: `voiced` of it is a tone. */
    const typing = (voiced) => {
      const out = sound(12, [], -70);
      let seed = 5;
      const noise = () => { seed = (seed * 16807) % 2147483647; return 2 * (seed / 2147483647) - 1; };
      for (const at of [5, 5.2, 5.45, 5.65]) {
        for (let i = 0; i < 0.05 * RATE; i += 1) out[at * RATE + i] += 20_000 * noise() * Math.exp(-i / (0.006 * RATE));
      }
      for (let i = 0; voiced && i < 0.08 * RATE; i += 1) {
        const tone = Math.SQRT2 * Math.sin((2 * Math.PI * 200 * i) / RATE);
        out[5.32 * RATE + i] += 600 * (Math.sqrt(voiced) * tone + Math.sqrt(1 - voiced) * Math.sqrt(3) * noise());
      }
      return out;
    };
    expect([listen(typing(0.6), RATE).length, listen(typing(0.6), RATE, CAREFUL).length]).toEqual([0, 1]);
    expect(listen(typing(0), RATE, CAREFUL)).toEqual([]);
  });

  test("where nobody speaks there is still nothing: muted, a quiet room, an office, beside a road", () => {
    for (const room of [null, -70, -45, -35]) expect(careful(60, [], room)).toBe(0);
  });
});

describe("what was said", () => {
  test("a sentence where there is a voice stays, one in a long silence goes", () => {
    const voice = [[10_000, 12_000], [70_000, 70_300]];
    const sentences = [s(10, 12, "Le camion est là."), s(30, 32, "Thank you for watching!"), s(50, 50.5, "you"), s(70, 70.4, "Oui.")];
    expect(texts(saidIn(sentences, voice))).toEqual(["Le camion est là.", "Oui."]);
  });

  test("a time that is wrong by two seconds takes nobody's word away, before it or after it", () => {
    const voice = [[20_000, 20_250], [60_000, 62_000]];
    for (const at of [17.8, 18.5, 21, 22.2]) expect(texts(saidIn([s(at, at + 0.2, "Oui."), s(60, 62, "On y va.")], voice))).toContain("Oui.");
  });

  test("a sentence that touches a voice stays whole, however much silence it covers", () => {
    expect(saidIn([s(0, 29, "Allô ?")], [[28_500, 28_800]])).toHaveLength(1);
  });

  test("a voice that has no sentence keeps one that may be its own, put at a wrong moment", () => {
    // "Oui, d'accord." was said at 14 s, and the service puts it at 5.
    const voice = [[14_000, 14_900], [40_000, 41_000]];
    const sentences = [s(5, 6, "Oui, d'accord."), s(40, 41, "À vendredi.")];
    expect(texts(saidIn(sentences, voice))).toEqual(["Oui, d'accord.", "À vendredi."]);
    // Once that voice has its sentence, the other one is nobody's.
    expect(texts(saidIn([s(5, 6, "Thank you."), s(14, 15, "Oui, d'accord."), s(40, 41, "À vendredi.")], voice)))
      .toEqual(["Oui, d'accord.", "À vendredi."]);
  });

  test("a cough is too short for a whole sentence, and a second of voice is enough for any", () => {
    const words = s(5, 7, "Thank you for watching!");
    expect(saidIn([words], [[20_000, 20_350]])).toEqual([]);
    expect(saidIn([words], [[20_000, 20_950]])).toEqual([words]);
    const long = s(5, 9, "Le conteneur sort du port vendredi à huit heures, et le chauffeur attend.");
    expect(saidIn([long], [[20_000, 20_600], [21_100, 21_300]])).toEqual([long]);
    // Further away than the service can be wrong.
    expect(saidIn([words], [[60_000, 62_000]])).toEqual([]);
  });
});

describe("an answer without what nobody said", () => {
  const answer = { text: "Oui. Thank you.", segments: [s(3, 3.4, "Oui."), s(60, 61, "Thank you.")], detected_language: "french", provider: "groq" };

  test("the words and the times lose the same sentence, and nothing else changes", () => {
    expect(withoutInvented(answer, [[3000, 3400]])).toEqual({ ...answer, text: "Oui.", segments: [answer.segments[0]], leftOut: 1 });
  });

  test("nothing to leave out: the text is the service's own, to the letter", () => {
    const own = { ...answer, text: " Oui.  Thank you. " };
    expect(withoutInvented(own, [[3000, 3400], [60_000, 61_000]])).toEqual({ ...own, leftOut: 0 });
  });

  test("a part nobody could listen to, and words with no times, stay as they are", () => {
    expect(withoutInvented(answer, null)).toEqual({ ...answer, leftOut: 0 });
    for (const segments of [null, undefined, []]) {
      expect(withoutInvented({ text: "Oui.", segments }, [[3000, 3400]])).toEqual({ text: "Oui.", segments, leftOut: 0 });
    }
  });

  test("somebody coughs and says nothing: no words are left", () => {
    expect(withoutInvented({ text: "Thank you for watching!", segments: [s(30, 32, "Thank you for watching!")] }, [[40_000, 40_300]]))
      .toMatchObject({ text: "", segments: [], leftOut: 1 });
  });
});

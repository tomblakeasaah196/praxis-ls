/**
 * Smart Comms calls: the words of a call, put together
 * (doc/SMART_COMMS_CALLS_AUDIT.md PR-2; guide §4.2).
 *
 * Each side is recorded in parts and transcribed on its own. Here the parts are
 * laid on the call's own clock, what is missing is named, and the sentences
 * become one conversation. Nothing here reads a database, a store or a service:
 * it is given the call, its parts and its rows, and answers.
 *
 * In a group (G4) `people` are the people of the call with all their stays
 * (smartcomm.call.pipeline.service.js peopleOn). Each stay is laid out by itself,
 * and what lies between two of them is not missing: they were not there.
 */
"use strict";

const { sidesOf, runsOf, partsOfRun, personAt } = require("./smartcomm.call.sides");
const { isGroup } = require("./smartcomm.call.vocab");
const { isSilent, usableSegments } = require("./smartcomm.call.voice");
const { withoutEchoes } = require("./smartcomm.call.echo");

/** Finalise runs by this long after hang-up even if a side never declared. */
const FINALISE_DEADLINE_MS = 10 * 60 * 1000;
/** The length assumed for a part that never arrived. */
const PART_NOMINAL_SECONDS = 120;

/* In a group. */
/** Somebody whose page never came into the room is waited for this long after the
 *  call, and not for the whole ten minutes. */
const NEVER_ARRIVED_MS = 60 * 1000;
/** A stay as short as this has nothing in it that could be missing, and nothing
 *  waits for it. */
const SHORT_STAY_SECONDS = 5;
/** A page that died is noticed about a minute late (smartcomm.group-call.clock.js).
 *  An end with no recording is only said to be missing when it is longer. */
const LATE_END_SECONDS = 60;

/** ENDED, or FAILED after media connected (both have audio). */
function isPipelineEligible(call) {
  if (!call) return false;
  if (call.status === "ENDED") return true;
  return call.status === "FAILED" && !!call.connected_at;
}

const highestOf = (mine, base = 0) => mine.reduce((m, p) => Math.max(m, Number(p.part_index) - base), 0);

/** Declared part count of one run of a side; past the deadline an undeclared one
 *  is taken at what it uploaded. Null means "still waiting for it". `mine` are
 *  the parts of this run. */
function declaredParts(call, run, mine, now = Date.now()) {
  if (run.declared !== null && run.declared !== undefined) return Number(run.declared);
  const since = call.ended_at ? now - Date.parse(call.ended_at) : -1;
  if (since >= FINALISE_DEADLINE_MS) return highestOf(mine, run.base);
  if (run.from && !mine.length) {
    const { from, to } = spanOf(call, run);
    // Gone before the recording began, or a page that was there for a moment.
    if (to !== null && to - from <= SHORT_STAY_SECONDS) return 0;
    if (!run.arrived && since >= NEVER_ARRIVED_MS) return 0;
  }
  return null;
}

/**
 * When one run was recorded, in seconds from the answer: from the start of the
 * recording, or from the person's arrival when that came later, until they left.
 * The one run of a call of two has no end of its own (`to` null).
 */
function spanOf(call, run) {
  const startS = recordingStartS(call);
  if (!run.from || !call.connected_at) return { from: startS, to: null };
  const secondsIn = (v) => (new Date(v) - new Date(call.connected_at)) / 1000;
  return { from: Math.max(startS, secondsIn(run.from)), to: run.to ? secondsIn(run.to) : null };
}

/** Two parts this close are one after the other: nothing is missing between
 *  them. A return leaves about a second. */
const PART_SEAM_SECONDS = 3;

/**
 * The part numbers from 1 to `count` of one run of a side (after `base`, where it
 * has numbers of its own), each with where it lies, in seconds from the answer:
 * `{ index, part, from, to, unused }`. `startS` is when the recording started:
 * nothing can lie before it, nor what never arrived after `endS`.
 *
 * A part says where it begins (`started_ms`, 16510). One recorded before that
 * begins where the one before it ends, the rule it was recorded under, and a
 * number that never arrived takes its nominal two minutes. Adding lengths up
 * would pull everything after a hold or a return out of step with the other
 * person, which is why they are not added up any more.
 *
 * A number that is missing between two parts that follow each other was never
 * used: a call taken up on another device leaves two for the first one's last
 * pieces (smartcomm.call.service.js rejoin). Nothing is missing there, and the
 * two devices may even lie over each other. A stay in a group (`stay`) is one page
 * recording one part after another: there a part that begins well BEFORE what is
 * in front of it says that a clock is wrong, and not that a number was unused. It
 * is missing, and before the first part it is given its two minutes.
 */
function layOut(mine, count, startS = 0, { base = 0, endS = null, stay = false } = {}) {
  const slots = [];
  const nominal = (from) => (endS === null ? PART_NOMINAL_SECONDS : Math.min(PART_NOMINAL_SECONDS, Math.max(0, endS - from)));
  for (let i = 1, end = startS; i <= count; i += 1) {
    const part = mine.find((p) => Number(p.part_index) === base + i) || null;
    const from = startOf(part) ?? end;
    end = from + (part ? Number(part.duration_seconds) || 0 : nominal(from));
    slots.push({ index: base + i, part, from, to: end, unused: false });
  }
  // The numbers that never arrived, between a part and one that knows its start.
  for (let i = 0; i < slots.length; i += 1) {
    if (slots[i].part) continue;
    const from = i ? slots[i - 1].to : startS;
    let next = i;
    while (next < slots.length && !slots[next].part) next += 1;
    const to = next < slots.length ? startOf(slots[next].part) : null;
    if (to !== null) {
      const missing = slots.slice(i, next);
      if (stay && from - to > PART_SEAM_SECONDS) {
        const [begins, ends] = i ? [to, from] : [Math.max(0, to - missing.length * PART_NOMINAL_SECONDS), to];
        missing.forEach((slot, n) => Object.assign(slot, { from: n ? ends : begins, to: ends }));
      } else {
        const unused = to - from <= PART_SEAM_SECONDS;
        missing.forEach((slot, n) => Object.assign(slot, { from: n ? to : from, to: Math.max(from, to), unused }));
      }
    }
    i = next;
  }
  return slots;
}

/** Where a part says it begins, in seconds, or null. */
function startOf(part) {
  const ms = part ? part.started_ms : null;
  return ms === null || ms === undefined ? null : Number(ms) / 1000;
}

const isSettled = (p) => !!p && (p.transcript_status === "OK" || p.transcript_status === "FAILED");

/** Has everything one side recorded come in, and is `done` true of each part? In
 *  a group, of every time this person came in. */
function sideIsIn(call, side, parts, done, now = Date.now(), people = null) {
  if (!isPipelineEligible(call)) return false;
  const mine = parts.filter((p) => p.side === side);
  return runsOf(call, side, people).every((run) => {
    const own = partsOfRun(mine, run);
    const declared = declaredParts(call, run, own, now);
    if (declared === null) return false;
    return layOut(own, declared, spanOf(call, run).from, { base: run.base, stay: isGroup(call) }).every((slot) => slot.unused || (slot.part && done(slot.part)));
  });
}

/** Every declared part of every side has a result, on an ended call. */
function finaliseReady(call, parts, now = Date.now(), people = null) {
  if (!isPipelineEligible(call)) return false;
  return sidesOf(call, people).every((side) => sideIsIn(call, side, parts, isSettled, now, people));
}

/**
 * How many seconds into the call its recording started: 0 when it was on from
 * the answer, else the moment the caller turned it on (`recording_on_at`, G0).
 * Every time below is counted in the CALL's seconds, so what was said at 04:12
 * reads 04:12 whenever the recording started.
 */
function recordingStartS(call) {
  if (!call || !call.recording_on_at || !call.connected_at) return 0;
  const s = (new Date(call.recording_on_at) - new Date(call.connected_at)) / 1000;
  return Number.isFinite(s) && s > 0 ? Math.round(s) : 0;
}

/**
 * The stretches of each side with no certified words, in seconds from the
 * answer. A part that failed, never settled or never arrived is a gap; adjacent
 * gaps merge. A hold is not one, nor is what came before the recording was
 * turned on: nothing was recorded then, on purpose.
 *
 * In a group a stay that recorded nothing is one, and so is the end of a stay
 * whose page died with it. Somebody with no recording at all is not listed here
 * but named once (`unrecordedSides`).
 */
function transcriptGaps({ call, parts, people = null }) {
  const gaps = [];
  for (const side of sidesOf(call, people)) {
    const mine = parts.filter((p) => p.side === side);
    if (isGroup(call) && !mine.length) continue;
    for (const run of runsOf(call, side, people)) {
      const own = partsOfRun(mine, run);
      const span = spanOf(call, run);
      const count = Math.max(Number(run.declared) || 0, highestOf(own, run.base));
      let open = null;
      const missing = (from, to, index) => {
        if (open && from - open.to_s <= PART_SEAM_SECONDS) {
          open.to_s = to;
          open.parts.push(index);
        } else {
          open = { side, from_s: from, to_s: to, parts: [index] };
          gaps.push(open);
        }
      };
      const slots = layOut(own, count, span.from, { base: run.base, endS: span.to, stay: isGroup(call) });
      for (const { index, part, from, to, unused } of slots) {
        if (unused) continue;
        if (part && part.transcript_status === "OK") open = null;
        else missing(from, to, index);
      }
      const end = unrecordedEnd(run, span, slots);
      if (end !== null) missing(end, span.to, run.base + count + 1);
    }
  }
  return gaps;
}

/** From where a stay in a group has no recording until the person left, or null:
 *  the whole of it, or its end when its page never said how many parts it made. */
function unrecordedEnd(run, span, slots) {
  if (span.to === null) return null;
  if (!slots.length) return run.arrived && span.to - span.from > SHORT_STAY_SECONDS ? span.from : null;
  const last = slots[slots.length - 1].to;
  const said = run.declared !== null && run.declared !== undefined;
  return !said && span.to - last > LATE_END_SECONDS ? last : null;
}

/**
 * The sides nothing was recorded of. In a group only somebody who was there while
 * it was being recorded: whoever had left by then, never arrived, or came for a
 * moment has nothing that could be missing.
 */
function unrecordedSides(call, parts, people = null) {
  const without = sidesOf(call, people).filter((side) => !parts.some((p) => p.side === side));
  if (!isGroup(call)) return without;
  return without.filter((side) => runsOf(call, side, people).some((run) => unrecordedEnd(run, spanOf(call, run), []) !== null));
}

const hasWords = (row) => !!String(row.text || "").trim();

/**
 * What became of each person's words in a group: the line the reader finds beside
 * a name that says nothing in the transcript.
 *
 *   SPOKE              their words are in it
 *   SAID_NOTHING       they were recorded, and did not speak
 *   NOT_RECORDED       they were there, and their device recorded nothing
 *   NOT_TRANSCRIBED    they were recorded, and no service could write it down
 *   PENDING            being written down
 *   NOTHING_TO_RECORD  they left before the recording began, or came for a moment
 *   ERASED             their words were deleted for them
 *   DELETED            the company's time limit for texts has passed
 */
function heardOf({ call, people, parts, rows, names = {}, gaps = [] }) {
  const missing = unrecordedSides(call, parts, people);
  return sidesOf(call, people).map((side) => {
    const person = personAt(people, side);
    const mine = parts.filter((p) => p.side === side);
    const said = rows.filter((r) => r.side === side);
    const answered = (p) => isSilent(p) || said.some((r) => Number(r.part_index) === Number(p.part_index));
    let status = "DELETED";
    if (person.words_erased_at) status = "ERASED";
    else if (said.some(hasWords)) status = "SPOKE";
    else if (!mine.length) status = missing.includes(side) ? "NOT_RECORDED" : "NOTHING_TO_RECORD";
    else if (mine.some((p) => p.transcript_status === "PENDING")) status = "PENDING";
    else if (gaps.some((g) => g.side === side)) status = "NOT_TRANSCRIBED";
    else if (mine.every(answered)) status = "SAID_NOTHING";
    return { side, user_id: person.user_id, name: names[side] || null, status };
  });
}

/** "02:05" */
function clock(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

const UNNAMED = Object.freeze({
  en: { caller: "the caller", callee: "the callee", anyone: "someone" },
  fr: { caller: "l'appelant", callee: "l'appelé", anyone: "quelqu'un" },
});

/**
 * The sentence that labels what the draft is missing, in the draft language.
 * Empty when nothing is missing.
 */
function gapNote({ gaps, unrecorded = [], names = {}, language = "en" }) {
  const who = (side) => names[side] || UNNAMED[language === "fr" ? "fr" : "en"][side] || UNNAMED[language === "fr" ? "fr" : "en"].anyone;
  const lines = [];
  if (gaps.length) {
    const spans = gaps.map((g) => `${clock(g.from_s)}–${clock(g.to_s)} (${who(g.side)})`).join(", ");
    lines.push(language === "fr" ? `Non transcrit : ${spans}.` : `Not transcribed: ${spans}.`);
  }
  for (const side of unrecorded) {
    lines.push(language === "fr"
      ? `Aucun enregistrement du côté de ${who(side)}.`
      : `No recording from ${who(side)}'s side.`);
  }
  return lines.join(" ");
}

/**
 * The attributed transcript (guide §4.2): `Caller:` then `Callee:`, each part
 * labelled with its detected language, and each gap marked where it falls. It
 * opens with when the recording started, where that was during the call.
 *
 * A group (`call` and its `people`) is told as the conversation it was, each
 * sentence at its moment under the name of whoever said it: blocks of one person
 * after another would not say who answered whom. What two phones in one room both
 * heard is there once, and `people` says what became of everybody's words.
 */
function buildAttributedTranscript({ rows: all, names = {}, gaps = [], parts = [], startS = 0, call = null, people = null }) {
  const group = isGroup(call);
  const voices = sidesOf(call, people);
  const own = group ? withoutEchoes({ rows: all, parts, offsets: partOffsets(parts, startS, { call, people }) }) : all;
  const rows = group ? own.filter(hasWords) : all;
  const sides = voices.map((side) => {
    const mine = rows
      .filter((r) => r.side === side)
      .sort((a, b) => Number(a.part_index) - Number(b.part_index));
    const label = LABELS[side] || names[side] || "Someone";
    const lines = [
      ...mine.map((r) => ({ at: Number(r.part_index), text: `[${r.language}] ${String(r.text || "").trim()}` })),
      ...gaps.filter((g) => g.side === side).map((g) => ({
        at: g.parts[0] - 0.5,
        text: `[${clock(g.from_s)}–${clock(g.to_s)} not transcribed]`,
      })),
    ].sort((a, b) => a.at - b.at);
    return {
      side,
      label,
      name: names[side] || null,
      provider: mine[0]?.provider || null,
      certified: mine.length > 0 && mine.every((r) => r.certified === true),
      parts: mine.map((r) => ({
        part_index: Number(r.part_index),
        text: r.text,
        language: r.language,
        provider: r.provider,
        certified: r.certified === true,
      })),
      text: lines.length ? lines.map((l) => l.text).join("\n") : null,
    };
  });
  const said = sides
    .filter((s) => s.parts.length)
    .map((s) => `${s.label}${s.name && s.name !== s.label ? ` (${s.name})` : ""}:\n${s.text}`)
    .join("\n\n");
  const told = buildTurns({ rows, parts, names, gaps, startS, call, people });
  const words = group && told.timed ? conversationText(told.turns) : said;
  const text = words && startS ? `Recording started at ${clock(startS)}\n\n${words}` : words;
  return { sides, text, ...told, ...(group ? { people: heardOf({ call, people, parts, rows: own, names, gaps }) } : {}) };
}

const LABELS = Object.freeze({ caller: "Caller", callee: "Callee" });

/** The conversation as lines of text: `[02:05] Berthe: ...`. `who` names the
 *  person of a turn, by default with their own name. */
function conversationText(turns, { who = (t) => t.name || "Someone", language = "en" } = {}) {
  const missing = language === "fr" ? "non transcrit" : "not transcribed";
  return turns.map((t) => (t.gap
    ? `[${clock(t.at_s)}–${clock(t.to_s)}] ${who(t)}: ${missing}`
    : `[${clock(t.at_s)}] ${who(t)}: ${t.text}`)).join("\n");
}

/** A pause this long inside one person's speech starts a new turn. */
const TURN_PAUSE_SECONDS = 6;

/**
 * Seconds from the answer to the start of each part, keyed `side:part_index`
 * (`layOut`: a part's own start where it has one, else the lengths before it,
 * from when the recording started, `startS`). Of a group, given its `call` and
 * `people`, stay by stay.
 */
function partOffsets(parts = [], startS = 0, { call = null, people = null } = {}) {
  const at = new Map();
  for (const side of sidesOf(call, people)) {
    const mine = parts.filter((p) => p.side === side);
    const runs = isGroup(call) ? runsOf(call, side, people) : [{ base: 0, size: Infinity }];
    for (const run of runs) {
      const own = partsOfRun(mine, run);
      const from = run.from ? spanOf(call, run).from : startS;
      for (const slot of layOut(own, highestOf(own, run.base), from, { base: run.base, stay: isGroup(call) })) at.set(`${side}:${slot.index}`, slot.from);
    }
  }
  return at;
}

/**
 * The call as a CONVERSATION: who said what, in order, with when.
 *
 * Each side is recorded and transcribed on its own, so the two transcripts
 * know nothing of each other; what joins them is time. A part starts a known
 * number of seconds into its side (`partOffsets`), and the speech service
 * says how far into the part each sentence was said (`segments`, 14570). Both
 * sides count from the answer, so the two clocks are one to within about a
 * second, which is enough to say who spoke after whom.
 *
 * Sentences are laid on that one clock and gathered into turns: a turn runs
 * until the other person speaks, or the same person pauses for more than
 * `TURN_PAUSE_SECONDS`.
 *
 * `timed` is false, with no turns, when NO row has times: a call transcribed
 * before the times were kept. Those are shown as they always were, one block
 * per person (owner decision, 17 Nov 2026: old calls are left as they are),
 * because an order invented from two-minute blocks would look like a
 * conversation and not be one. When SOME parts have no times (a part that went
 * to the fallback provider) the part appears as one turn at the moment it
 * began, marked `exact: false`.
 *
 * A stretch with no transcript is a turn of its own (`gap: true`), where it
 * falls, so a missing answer reads as missing rather than as silence.
 */
function buildTurns({ rows = [], parts = [], names = {}, gaps = [], startS = 0, call = null, people = null }) {
  const sides = sidesOf(call, people);
  const offsets = partOffsets(parts, startS, { call, people });
  const pieces = [];
  let timed = false;
  for (const r of rows) {
    const index = Number(r.part_index);
    const key = `${r.side}:${index}`;
    const base = offsets.has(key) ? offsets.get(key) : startS + (index - 1) * PART_NOMINAL_SECONDS;
    const segments = usableSegments(r);
    if (segments.length) {
      timed = true;
      for (const s of segments) {
        pieces.push({
          side: r.side, at: base + s.start, end: base + (Number.isFinite(s.end) && s.end >= s.start ? s.end : s.start),
          text: s.text, language: r.language, exact: true,
        });
      }
    } else if (String(r.text || "").trim()) {
      pieces.push({ side: r.side, at: base, end: base, text: String(r.text).trim(), language: r.language, exact: false });
    }
  }
  if (!timed) return { timed: false, turns: [] };
  for (const g of gaps) {
    pieces.push({ side: g.side, at: Number(g.from_s) || 0, end: Number(g.to_s) || 0, gap: true });
  }
  // Earliest first. At the same instant the caller is listed first (in a group,
  // the lowest seat), so the order never depends on which side's rows the
  // database returned first.
  pieces.sort((a, b) => a.at - b.at || sides.indexOf(a.side) - sides.indexOf(b.side));

  const turns = [];
  for (const p of pieces) {
    const last = turns[turns.length - 1];
    if (p.gap) {
      turns.push({ side: p.side, name: names[p.side] || null, at_s: Math.round(p.at), to_s: Math.round(p.end), gap: true });
      continue;
    }
    const continues = last && !last.gap && last.side === p.side && last.exact === p.exact
      && p.at - last.end_s <= TURN_PAUSE_SECONDS;
    if (continues) {
      last.text = `${last.text} ${p.text}`;
      last.end_s = Math.max(last.end_s, p.end);
    } else {
      turns.push({
        side: p.side, name: names[p.side] || null, at_s: Math.max(0, Math.round(p.at)), end_s: p.end,
        text: p.text, language: p.language, exact: p.exact,
      });
    }
  }
  return {
    timed: true,
    turns: turns.map(({ end_s: _end, ...t }) => t),
  };
}

module.exports = {
  FINALISE_DEADLINE_MS,
  PART_NOMINAL_SECONDS,
  NEVER_ARRIVED_MS,
  isPipelineEligible,
  finaliseReady,
  sideIsIn,
  recordingStartS,
  transcriptGaps,
  unrecordedSides,
  clock,
  gapNote,
  buildAttributedTranscript,
  conversationText,
  partOffsets,
  buildTurns,
};

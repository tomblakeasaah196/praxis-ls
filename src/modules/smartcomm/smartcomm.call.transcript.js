/**
 * Smart Comms calls: the words of a call, put together
 * (doc/SMART_COMMS_CALLS_AUDIT.md PR-2; guide §4.2).
 *
 * Each side is recorded in parts and transcribed on its own. Here the parts are
 * laid on the call's own clock, what is missing is named, and the sentences
 * become one conversation. Nothing here reads a database, a store or a service:
 * it is given the call, its parts and its rows, and answers.
 */
"use strict";

const { SIDES, sidesOf } = require("./smartcomm.call.sides");

/** Finalise runs by this long after hang-up even if a side never declared. */
const FINALISE_DEADLINE_MS = 10 * 60 * 1000;
/** The length assumed for a part that never arrived. */
const PART_NOMINAL_SECONDS = 120;

/** ENDED, or FAILED after media connected (both have audio). */
function isPipelineEligible(call) {
  if (!call) return false;
  if (call.status === "ENDED") return true;
  return call.status === "FAILED" && !!call.connected_at;
}

/** Declared part count for a side; past the deadline an undeclared side is
 *  taken at what it uploaded. Null means "still waiting for it". */
function declaredParts(call, side, parts, now = Date.now()) {
  const declared = call[`${side}_parts_declared`];
  if (declared !== null && declared !== undefined) return Number(declared);
  const pastDeadline = call.ended_at && now - Date.parse(call.ended_at) >= FINALISE_DEADLINE_MS;
  if (!pastDeadline) return null;
  return parts.filter((p) => p.side === side).reduce((m, p) => Math.max(m, Number(p.part_index)), 0);
}

/** Two parts this close are one after the other: nothing is missing between
 *  them. A return leaves about a second. */
const PART_SEAM_SECONDS = 3;

/**
 * One side's part numbers from 1 to `count`, each with where it lies, in
 * seconds from the answer: `{ index, part, from, to, unused }`. `startS` is when
 * the recording started: nothing can lie before it.
 *
 * A part says where it begins (`started_ms`, 16510). One recorded before that
 * begins where the one before it ends, the rule it was recorded under, and a
 * number that never arrived takes its nominal two minutes. Adding lengths up
 * would pull everything after a hold or a return out of step with the other
 * person, which is why they are not added up any more.
 *
 * A number that is missing between two parts that follow each other was never
 * used: a call taken up on another device leaves two for the first one's last
 * pieces (smartcomm.call.service.js rejoin). Nothing is missing there.
 */
function layOut(mine, count, startS = 0) {
  const slots = [];
  for (let i = 1, end = startS; i <= count; i += 1) {
    const part = mine.find((p) => Number(p.part_index) === i) || null;
    const from = startOf(part) ?? end;
    end = from + (part ? Number(part.duration_seconds) || 0 : PART_NOMINAL_SECONDS);
    slots.push({ index: i, part, from, to: end, unused: false });
  }
  // The numbers that never arrived, between a part and one that knows its start.
  for (let i = 0; i < slots.length; i += 1) {
    if (slots[i].part) continue;
    const from = i ? slots[i - 1].to : startS;
    let next = i;
    while (next < slots.length && !slots[next].part) next += 1;
    const to = next < slots.length ? startOf(slots[next].part) : null;
    if (to !== null) {
      const unused = to - from <= PART_SEAM_SECONDS;
      slots.slice(i, next).forEach((slot, n) => Object.assign(slot, { from: n ? to : from, to: Math.max(from, to), unused }));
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

const isSettled = (p) => p && (p.transcript_status === "OK" || p.transcript_status === "FAILED");

/** Every declared part of every side has a result, on an ended call. */
function finaliseReady(call, parts, now = Date.now(), people = null) {
  if (!isPipelineEligible(call)) return false;
  return sidesOf(call, people).every((side) => {
    const declared = declaredParts(call, side, parts, now);
    if (declared === null) return false;
    return layOut(parts.filter((p) => p.side === side), declared, recordingStartS(call)).every((slot) => slot.unused || isSettled(slot.part));
  });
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
 */
function transcriptGaps({ call, parts, people = null }) {
  const gaps = [];
  const startS = recordingStartS(call);
  for (const side of sidesOf(call, people)) {
    const mine = parts.filter((p) => p.side === side);
    const declared = call[`${side}_parts_declared`];
    const highest = mine.reduce((m, p) => Math.max(m, Number(p.part_index)), 0);
    const count = Math.max(Number(declared) || 0, highest);
    let open = null;
    for (const { index, part, from, to, unused } of layOut(mine, count, startS)) {
      if (unused) continue;
      if (part && part.transcript_status === "OK") {
        open = null;
      } else if (open && from - open.to_s <= PART_SEAM_SECONDS) {
        open.to_s = to;
        open.parts.push(index);
      } else {
        open = { side, from_s: from, to_s: to, parts: [index] };
        gaps.push(open);
      }
    }
  }
  return gaps;
}

/** "02:05" */
function clock(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * The sentence that labels what the draft is missing, in the draft language.
 * Empty when nothing is missing.
 */
function gapNote({ gaps, unrecorded = [], names = {}, language = "en" }) {
  const who = (side) => names[side] || (language === "fr"
    ? (side === "caller" ? "l'appelant" : "l'appelé")
    : (side === "caller" ? "the caller" : "the callee"));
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
 * `sides` are the call's (`sidesOf`), a call of two's unless they are given.
 */
function buildAttributedTranscript({ rows, names = {}, gaps = [], parts = [], startS = 0, sides: voices = SIDES }) {
  const sides = voices.map((side) => {
    const mine = rows
      .filter((r) => r.side === side)
      .sort((a, b) => Number(a.part_index) - Number(b.part_index));
    const label = side === "caller" ? "Caller" : "Callee";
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
    .map((s) => `${s.label}${s.name ? ` (${s.name})` : ""}:\n${s.text}`)
    .join("\n\n");
  const text = said && startS ? `Recording started at ${clock(startS)}\n\n${said}` : said;
  return { sides, text, ...buildTurns({ rows, parts, names, gaps, startS, sides: voices }) };
}

/** A pause this long inside one person's speech starts a new turn. */
const TURN_PAUSE_SECONDS = 6;

/**
 * Seconds from the answer to the start of each part, keyed `side:part_index`
 * (`layOut`: a part's own start where it has one, else the lengths before it,
 * from when the recording started, `startS`).
 */
function partOffsets(parts = [], startS = 0, sides = SIDES) {
  const at = new Map();
  for (const side of sides) {
    const mine = parts.filter((p) => p.side === side);
    const highest = mine.reduce((m, p) => Math.max(m, Number(p.part_index)), 0);
    for (const slot of layOut(mine, highest, startS)) at.set(`${side}:${slot.index}`, slot.from);
  }
  return at;
}

/** The segments a transcript row holds, if they can be used. */
function usableSegments(row) {
  const raw = typeof row.segments === "string" ? safeParse(row.segments) : row.segments;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((s) => ({ start: Number(s && s.start), end: Number(s && s.end), text: String((s && s.text) || "").trim() }))
    .filter((s) => Number.isFinite(s.start) && s.start >= 0 && s.text);
}

function safeParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    /* @silent:parse a segments value that is not JSON is a row with no times:
       it is shown as its part's words, which is what the row always was. */
    return null;
  }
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
function buildTurns({ rows = [], parts = [], names = {}, gaps = [], startS = 0, sides = SIDES }) {
  const offsets = partOffsets(parts, startS, sides);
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
  isPipelineEligible,
  finaliseReady,
  recordingStartS,
  transcriptGaps,
  clock,
  gapNote,
  buildAttributedTranscript,
  partOffsets,
  buildTurns,
};

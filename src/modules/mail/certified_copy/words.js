/**
 * A text as only its words, for comparing two copies of it: no spaces, no
 * invisible characters, one spelling of each letter. A file saved again breaks
 * its lines elsewhere and spells "fi" with one sign; neither is a change.
 */
"use strict";

// One alternative each, not a class: two of these are combining marks.
const NOTHING = /(?:\s|\u00ad|\u034f|\u061c|[\u115f\u1160]|\u17b4|\u17b5|\u180e|[\u200b-\u200f]|[\u202a-\u202e]|[\u2060-\u206f]|\ufeff)+/g;

const words = (text) => String(text || "").normalize("NFKC").replace(NOTHING, "");

module.exports = { words };

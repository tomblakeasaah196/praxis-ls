"use strict";
/**
 * Case and accents ignored: "Sécurité" and "securite" read the same, curly and
 * straight apostrophes are one, and runs of spaces are one space. ⌘K's own rule
 * (schemas/search.js re-exports it for the server and the client), kept here
 * with no zod so the in-page list filter (fuzzy-match.js) can fold in the
 * platform console, which has no zod of its own (16/12/2026).
 */
const FOLD_FROM = "àáâãäåāăąçćĉċčďđèéêëēĕėęěĝğġģĥħìíîïĩīĭįıĵķĺļľŀłñńņňòóôõöøōŏőœŕŗřśŝşšţťŧùúûüũūŭůűųŵýÿŷźżžæ";
const FOLD_TO = "aaaaaaaaacccccddeeeeeeeeegggghhiiiiiiiiijklllllnnnnoooooooooorrrsssstttuuuuuuuuuuwyyyzzza";
const FOLD = new Map([...FOLD_FROM].map((ch, i) => [ch, FOLD_TO[i]]));
const fold = (s) => {
  let out = "";
  for (const ch of String(s == null ? "" : s).toLowerCase()) out += FOLD.get(ch) || ch;
  return out.replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
};

module.exports = { fold, FOLD_FROM, FOLD_TO };

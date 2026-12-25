/**
 * A code of ours in the words the app shows for it: "IN_PROGRESS" → "In progress".
 * For a sentence a person reads: the French of "In progress" is in the dictionary,
 * and nobody should meet the code itself (doc/TRANSLATION_GUIDE.md §6).
 */
"use strict";

function codeWords(code) {
  const words = String(code || "").toLowerCase().replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

module.exports = { codeWords };

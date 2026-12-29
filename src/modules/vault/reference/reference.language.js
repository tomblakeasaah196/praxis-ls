/**
 * Which language a reference document is written in, page by page and as a
 * whole. The app fills it at upload and a person may correct it (owner,
 * 29/12/2026); each page keeps its own, so a voice can follow it.
 *
 * An official bulletin is often printed in both languages: side by side on a
 * page, or one after the other. Both make a file "both".
 */
"use strict";
const { scoreLanguage } = require("@praxis/shared/text/which-language");

/** Under this many signal words a page (a title, a table of figures) is not called. */
const MIN_WORDS = 5;
/** A page is in both when its lesser language carries this share of its signal. */
const PAGE_SHARE = 0.35;
/** A file is in both when its lesser language fills this share of its called pages. */
const FILE_SHARE = 0.15;
/** A page with less text than this is a picture of a page. */
const SCAN_CHARS = 25;
/** A file with this share of such pages is a scan. */
const SCAN_SHARE = 0.6;

function ofPage(words) {
  const { fr, en } = scoreLanguage(words);
  const most = Math.max(fr, en);
  if (most < MIN_WORDS) return null;
  if (Math.min(fr, en) / (fr + en) >= PAGE_SHARE) return "both";
  return fr > en ? "fr" : "en";
}

/** The file's language from its pages', or null when too few pages could be called. */
function ofFile(pageLanguages) {
  const n = (l) => pageLanguages.filter((p) => p === l).length;
  const fr = n("fr");
  const en = n("en");
  const both = n("both");
  const called = fr + en + both;
  if (!called) return null;
  if ((Math.min(fr, en) + both) / called >= FILE_SHARE) return "both";
  return fr >= en ? "fr" : "en";
}

const isScan = (pages) => pages.length > 0 && pages.filter((w) => w.replace(/\s/g, "").length < SCAN_CHARS).length / pages.length >= SCAN_SHARE;

module.exports = { ofPage, ofFile, isScan };

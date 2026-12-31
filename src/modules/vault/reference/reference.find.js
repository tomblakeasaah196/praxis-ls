/**
 * Praxis AI finds the page (doc/DOCUMENT_LIBRARY.md §12; owner, 29/12/2026): a
 * question in French or in English, answered with the page of a Learning text
 * and the sentence that is on it.
 *
 * IT FINDS AND IT DOES NOT EXPLAIN. No model writes anything here: the sentence
 * is cut out of the page, word for word, so a law can never be misquoted.
 *
 * WHAT IS SEARCHED is what everyone in the company may open: the published text
 * of each document, ours and the company's own, each in its own database. By
 * words always, and by meaning when that is available: that is what finds a page
 * whose words are in the other language. The company's own are found by meaning
 * only while its AI memory is on.
 *
 * HALF OF THE LAWS EXIST IN FRENCH ONLY, the ones that apply here among them. The
 * assistant gives the question in both languages (`other`), and a law with no edition
 * in the reader's is asked in its own: it then answers as well as any other.
 *
 * A PAGE THAT WAS HARD TO READ (a scan) is opened and never quoted, and so is a
 * sentence holding a word we were not sure of, or on any scan a figure or a date:
 * a 6 read for an 8 looks as sure as the right one, so people check it on the page.
 */
"use strict";
const { reference: shared } = require("@praxis/shared");
const { scoreLanguage } = require("@praxis/shared/text/which-language");
const { logger } = require("../../../config/logger");
const platformDb = require("../../../services/platform/db");
const embeddings = require("../../../services/ai/embeddings.service");
const { isVectorizationOn } = require("../../../services/ai/memory-access");
const { ARTICLE, sentences, termsOf, askedOf } = require("./reference.passages");
const { says } = require("./reference.abbreviations");
const { better, rank, rarity } = require("./reference.ranking");
const { unzip } = require("./reference.scan");
const { included, own } = require("./reference.service");

/** Pages offered: the best, and others nearly as good. */
const MOST = 3;
const NEARLY = 0.7;
/** What a page in the other language is worth when its document can be read in the reader's too. A law with no such edition loses nothing. */
const OTHER_LANGUAGE = 0.8;
/** And a page that cannot be quoted, beside one that can: a doubtful copy never hides a clean one of the same sentence. */
const HARD_TO_READ = 0.9;
/** Passages looked at closely on each shelf. */
const LOOKED_AT = 60;
/** The person is waiting: a meaning that is late is done without. */
const VECTOR_MS = 4000;
const LONGEST = 500;
/** Under this share of the question, a sentence was not found by its words. */
const SAID = 0.34;

const query = (forms) => forms.map((f) => `(${f.split("&").map((t) => `'${t}'`).join(" & ")})`).join(" | ");

/** The chapters a place on a page is in, the widest first. A heading printed further down the page (`at`) is not one yet. */
function chaptersAt(chapters, page, at) {
  const open = [];
  for (const c of chapters) {
    if (c.page > page || (c.page === page && (c.at ?? 0) > at)) break;
    open.splice(c.depth || 0, open.length, c.title);
  }
  return open.filter(Boolean);
}

const keyOf = (r) => `${r.file_id}:${r.page}:${r.part}`;

/** The pages of the chapters called by one of `names`: under "Société à responsabilité limitée" the articles say "la société". */
function named({ file_id, pages, chapters }, names) {
  return chapters.flatMap((c, i) => {
    const terms = termsOf(c.title, null);
    if (!names.some((forms) => says(forms, (t) => terms.has(t)))) return [];
    const next = chapters.slice(i + 1).find((o) => (o.depth || 0) <= (c.depth || 0));
    return [{ file_id, first: c.page, last: next ? next.page : pages }];
  });
}

/** The best passages of one shelf. A question that came in both languages is asked of each document in the reader's when it has that edition, else in the other. */
async function onShelf(engine, db, scope, { asks, wanted, model, within, byMeaning }) {
  const list = await engine.repo.shelfChapters(db, within);
  const theirs = new Set(list.filter((f) => f.answers && f.language !== OTHER[wanted]).map((f) => f.document_id));
  const chapters = new Map(list.map((f) => [f.file_id, { ...f, theirs: theirs.has(f.document_id) }]));
  const found = [];
  for (const { asked, vector, of } of asks) {
    const files = of && list.filter((f) => (f.language === OTHER[wanted] ? of === "other" && !theirs.has(f.document_id) : of === "own")).map((f) => f.file_id);
    found.push(...(await inWords(engine, db, scope, { asked, files, vector: byMeaning ? vector : null, model, within, chapters })));
  }
  return found;
}

/** The best passages for the question in one language, of `files` or of every text. */
async function inWords(engine, db, scope, { asked, files, vector, model, within, chapters }) {
  const queries = asked.words.map(query);
  const { total, counts } = await engine.repo.having(db, queries, within, files);
  if (!total) return [];
  const weights = rarity(total, counts);
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const about = {
    queries, weights: weights.map((w) => w / sum), articles: asked.articles.length ? query(asked.articles) : null,
    vector: vector ? `[${vector.join(",")}]` : null, model: vector ? model : null, within, files, limit: LOOKED_AT,
  };
  const rows = await engine.repo.nearest(db, about);
  const inside = asked.names.length ? [...chapters.values()].flatMap((f) => named(f, asked.names)) : [];
  if (inside.length) {
    const had = new Set(rows.map(keyOf));
    rows.push(...(await engine.repo.nearest(db, { ...about, inside })).filter((r) => !had.has(keyOf(r))));
  }
  const list = rows.map((r) => ({
    ...r, scope, asked: vector, theirs: chapters.get(r.file_id).theirs, chapters: chapters.get(r.file_id).chapters, under: termsOf(chaptersAt(chapters.get(r.file_id).chapters, r.page, r.start_at).join(" "), null), text: r.words.slice(r.start_at, r.end_at), terms: new Set(r.terms), title: termsOf(`${r.title_en || ""} ${r.title_fr || ""}`, null),
  }));
  return rank(list, asked, weights);
}

/** The same document in the language of the question where it answers in it, and before a page of its other edition. */
function inLanguage(list, wanted) {
  const theirs = (p) => p.language === wanted || p.language === "both";
  const has = new Set(list.filter(theirs).map((p) => p.document_id));
  const worth = (p) => (!theirs(p) && p.theirs ? OTHER_LANGUAGE : 1);
  return list
    .filter((p) => theirs(p) || !has.has(p.document_id))
    .map((p) => ({ ...p, score: p.score * worth(p) * (quoted(p) === null ? HARD_TO_READ : 1) }))
    .sort(better);
}

const OTHER = { fr: "en", en: "fr" };

/** The language of a question. It is a few words, so the first one that tells is enough. */
function languageOf(question) {
  const { fr, en } = scoreLanguage(question);
  if (fr === en) return null;
  return fr > en ? "fr" : "en";
}

/** The best, and others nearly as good that say something else: laws repeat themselves, and so does one document. */
function choose(list) {
  const out = [];
  const said = new Set();
  for (const p of list) {
    if (out.length === MOST || p.score < list[0].score * NEARLY) break;
    const words = p.sentence ? p.text.slice(p.sentence.start, p.sentence.end).replace(/\s+/g, " ").toLowerCase() : "";
    if ((words && said.has(words)) || out.filter((o) => o.document_id === p.document_id).length === 2) continue;
    said.add(words);
    out.push(p);
  }
  return out;
}

const similar = (a, b) => {
  let dot = 0;
  let x = 0;
  let y = 0;
  for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; x += a[i] ** 2; y += b[i] ** 2; }
  return dot / (Math.sqrt(x * y) || 1);
};

/** The sentence of a passage found by its meaning: its words are not the question's, so each is compared. */
async function sentencesByMeaning(list) {
  const cuts = list.map((p) => sentences(p.text));
  const texts = list.flatMap((p, i) => cuts[i].map((s) => p.text.slice(s.start, s.end).slice(0, 1000)));
  const vectors = await embeddings.embedBatch(null, texts, { timeoutMs: VECTOR_MS });
  if (vectors.length !== texts.length) return;
  let at = 0;
  list.forEach((p, i) => {
    const of = cuts[i].map((s) => ({ ...s, near: similar(p.asked, vectors[at++]) }));
    p.sentence = of.reduce((best, s) => (!best || s.near > best.near ? s : best), null);
  });
}

/** Whether a word between `from` and `to` of a page is one we were not sure of. */
function doubted(page, from, to) {
  const words = unzip(page.places);
  if (!words) return false;
  let at = 0;
  for (const w of words) {
    const i = page.words.indexOf(w.text, at);
    if (i < 0) return true; // the places are not of these words: nothing on this page can be sworn to
    at = i + w.text.length;
    if (w.doubtful && at > from && i < to) return true;
  }
  return false;
}

/** The number of the article a sentence begins, or of its paragraph: it says where the sentence stands, not what the law says. */
const LABEL = new RegExp(`^(?:${ARTICLE.source}[\\s.:–—-]*)?(?:\\(?\\d{1,2}[.)°]\\s*)?`, "u");

/** The words of its sentence on one line; of a scan, without the number it begins with. */
function saidBy(p) {
  const words = p.text.slice(p.sentence.start, p.sentence.end).replace(/\s+/g, " ").trim();
  return p.places ? words.replace(LABEL, "") : words;
}

/** Why its sentence is not given as the text's own: `hard` to read, `figures` read on a scan; null when it is given. */
function unquoted(p) {
  if (!p.sentence || p.unsure) return "hard";
  const from = p.start_at + p.sentence.start;
  if (doubted(p, from, p.start_at + p.sentence.end) || !saidBy(p)) return "hard";
  return p.places && /\d/.test(saidBy(p)) ? "figures" : null;
}

/** The sentence as it is on the page, on one line, or null. */
function quoted(p) {
  if (unquoted(p)) return null;
  const words = saidBy(p);
  return words.length <= LONGEST ? words : `${words.slice(0, LONGEST).replace(/\s+\S*$/, "")}…`;
}

/** The meaning of each of these words, or none: they then answer alone. */
async function meaningOf(texts) {
  const model = await embeddings.currentModel(null);
  const vectors = model ? await embeddings.embedBatch(null, texts, { timeoutMs: VECTOR_MS }) : [];
  const good = vectors.length === texts.length && vectors.every((v) => Array.isArray(v) && v.length === embeddings.dim);
  return good ? { model, vectors } : { vectors: [] };
}

/** The question in the reader's language and in the other. Alone, or said twice in one language, it is asked of every text. */
function bothWays(question, other, lang) {
  const second = other && languageOf(other);
  const wanted = languageOf(question) || (second && OTHER[second]) || lang;
  const asks = other && second !== wanted
    ? [{ text: question, of: "own" }, { text: other, of: "other" }]
    : [{ text: question, of: null }];
  return { wanted, asks: asks.map((a) => ({ ...a, asked: askedOf(a.text) })).filter((a) => a.asked.words.length || a.asked.articles.length) };
}

/**
 * The pages that answer a question, best first; an empty list when none does.
 *
 * `within`: a file being read. Its document answers first, and the others only
 * when it does not. `lang`: the language to answer in when the question's own
 * cannot be told. `other`: the same question in the other language, when whoever
 * asks can say it. `withDb(fn)` lends the company's connection for a moment: none
 * is held while the embeddings vendor answers.
 */
async function findPages(withDb, { question, other = null, lang = "en", within = null }) {
  const { wanted, asks } = bothWays(question, other, lang);
  if (!asks.length) return [];
  const { model, vectors } = await meaningOf(asks.map((a) => a.text));
  asks.forEach((a, i) => { a.vector = vectors[i] || null; });
  const memory = model ? await withDb((c) => isVectorizationOn(c)) : false;
  const search = async (inside) => {
    const about = { asks, wanted, model, within: inside };
    const ours = onShelf(included, platformDb, "included", { ...about, byMeaning: true }).catch((err) => {
      // taxonomy: degraded-optional: the company's own texts still answer.
      logger.warn({ err: { message: err.message, code: err.code } }, "[reference] the shared texts were not searched for a question");
      return [];
    });
    const mine = withDb((c) => onShelf(own, c, "own", { ...about, byMeaning: memory }));
    const both = [...(await ours), ...(await mine)];
    const pages = new Map();
    for (const p of inLanguage(both, wanted)) if (!pages.has(`${p.file_id}:${p.page}`)) pages.set(`${p.file_id}:${p.page}`, p);
    return choose([...pages.values()]);
  };
  let found = within ? await search(within) : [];
  if (!found.length) found = await search(null);

  const byMeaning = found.filter((p) => p.asked && p.said < SAID && !p.head && !p.unsure);
  if (byMeaning.length) await sentencesByMeaning(byMeaning);
  return found.map((p) => {
    const sentence = quoted(p);
    const at = { document_id: p.document_id, file_id: p.file_id, page: p.page };
    return {
      ...at, scope: p.scope, title_en: p.title_en, title_fr: p.title_fr, edition: p.label, language: p.language,
      chapter: chaptersAt(p.chapters, p.page, p.start_at + (p.sentence ? p.sentence.start : 0)).pop() || null, sentence, check_figures: unquoted(p) === "figures", link: shared.pageLink(at), shown: shared.pageLink({ ...at, words: sentence }),
    };
  });
}

module.exports = { findPages };

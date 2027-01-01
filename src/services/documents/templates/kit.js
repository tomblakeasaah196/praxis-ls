/**
 * Document template kit (doc/DOCUMENT_TEMPLATES_PLAN.md §3). Pure HTML builders —
 * no rendering, no DB. Every template composes these blocks; a resolved config
 * (`cfg`) + entity/branding drive all colour, logo, layout and copy, so beautify
 * is data, never a code edit. One language per paper, French or English (LNG-01).
 * The papers themselves are laid out by `sheet.js`, the payslip by its own file;
 * services/pdf.service.js (Puppeteer) prints them, and the documents/template
 * module previews the same HTML.
 */
"use strict";

const { fontFaceCss, PDF_FONT_BODY, PDF_FONT_MONO } = require("../../pdf.fonts");
const blocks = require("./letterhead-blocks");
const { walkToContrast, parseHex } = require("@praxis/shared/design/color");
const { formatSignerName, formatSignerRole } = require("../../signatures/names");

/**
 * The brand colour as TEXT on white paper (meeting 5).
 *
 * A tenant may choose any colour, black and pale yellow included, and rules and
 * fills print in exactly that colour. Text is different: a number or a heading
 * set in a pale brand colour is unreadable on white, so text uses the least
 * darkened variant that clears WCAG AA (4.5:1). Black, navy and the default
 * orange-on-white headings keep their own value whenever they already clear it.
 */
function accentInk(accent) {
  if (!parseHex(accent)) return accent;
  return walkToContrast(accent, "#ffffff", 4.5, "darker");
}

const esc = (s) => String(s === null || s === undefined ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/**
 * Money in a currency (XAF default), fr-FR grouping. `cfg.currencies` is the
 * tenant's active-currency catalogue (code → { symbol, decimals }); when it is
 * present the DISPLAYED unit is the currency's symbol (e.g. "FCFA") rather than
 * the raw ISO code, and the fraction digits honour the currency's own decimals
 * (0 for XAF, 2 for USD/EUR). Without a catalogue the code is shown unchanged,
 * so this stays safe for callers that never see a resolved config.
 */
/**
 * Money, as it prints.
 *
 * A currency with cents shows them on every amount: "1 000.00" above "192.50"
 * (E2E-120), never "1 000" beside it. A whole amount of francs stays whole,
 * "1 000 000 XAF", which is how a Cameroonian document is written. A fractional
 * one keeps the currency's FULL precision: with a minimum of 0 and a maximum of
 * 2, a VAT total of 312812.5 printed as "312 812,5 XAF", which reads as a
 * truncation and is the kind of thing a client queries.
 */
/**
 * A currency's minor units when the tenant's master does not list it (DT-17).
 * ICU knows ISO 4217, so XAF and XOF come out with 0 and EUR with 2, where the
 * old fallback gave every unknown currency 2.
 */
function isoDecimals(ccy) {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: String(ccy || "XAF") }).resolvedOptions().maximumFractionDigits;
  } catch {
    /* @silent:parse — not an ISO code; two decimals is the safe reading. */
    return 2;
  }
}
const decimalsOf = (ccy, cfg) => {
  const cur = (cfg && cfg.currencies && cfg.currencies[ccy]) || null;
  return cur && Number.isInteger(cur.decimals) ? cur.decimals : isoDecimals(ccy);
};
/**
 * The figure itself. Space grouping on every sheet, as the corridor writes it;
 * the decimal mark follows the sheet's language, so an English document reads
 * "312 812.50" and a French one "312 812,50" (DT-17).
 */
function grouped(v, min, dec, cfg) {
  const out = v.toLocaleString("fr-FR", { minimumFractionDigits: min, maximumFractionDigits: dec });
  return cfg && cfg.language === "en" ? out.replace(",", ".") : out;
}
/** The decimals an amount never prints without: none for whole francs, whatever a company's own table gives them. */
const leastDecimals = (v, ccy, dec) => (Number.isInteger(v) && isoDecimals(ccy) === 0 ? 0 : dec);
const money = (n, ccy = "XAF", cfg = {}) => {
  const cur = (cfg && cfg.currencies && cfg.currencies[ccy]) || null;
  return `${figure(n, ccy, cfg)} ${(cur && cur.symbol) || ccy}`;
};
/**
 * A figure in a document's currency WITHOUT the currency — for the lines and
 * sub-totals of a document that names its one currency in the header and on
 * the grand total (the costing, meeting 5). Same grouping and decimals as
 * `money`, so a line and the total it adds up to print the same way.
 */
const figure = (n, ccy = "XAF", cfg = {}) => {
  const dec = decimalsOf(ccy, cfg);
  const v = Number(n || 0);
  return grouped(v, leastDecimals(v, ccy, dec), dec, cfg);
};
/**
 * A date as it is printed on an OHADA commercial document: dd/mm/yyyy.
 *
 * This is THE date formatter for the whole document family — invoice, proforma,
 * credit note, receipt, proposal, quotation, purchase order, supplier invoice,
 * delivery note, goods-received note, cash voucher — through the ~40 `k.dateFmt`
 * call sites in registry.js. It used to print ISO `2026-07-27`.
 *
 * ISO is not WRONG the way month-first is; it is unambiguous. But these are
 * documents a Douala accountant, a customs broker and a supplier read on paper,
 * and none of them writes a date that way. The invoice date, the due date and
 * the validity date on a statutory document should read the way the people
 * bound by them read dates.
 *
 * ── THE DAY MUST NOT MOVE ──────────────────────────────────────────────────
 *
 * UTC getters, deliberately, because `toISOString()` was UTC and this has to
 * print the SAME day it printed before — only reordered. A `date` column is a
 * calendar date with no zone, and `new Date("2026-07-27")` is midnight UTC; read
 * back with LOCAL getters on a server behind UTC that is the 26th. Changing the
 * format is a presentation change and it must not become a data change.
 *
 * The bare-string fast path never builds a Date at all, so a plain calendar date
 * cannot be moved by anything.
 */
const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/*
 * A TIMESTAMP prints the day it was in the company's time zone (DT-05). Read
 * with UTC getters, a quotation raised at 00:30 in Douala carried the previous
 * day. A bare calendar date never reaches this: it has no zone to move by.
 * The zone is set for the length of one synchronous build by `withTimeZone`.
 */
const DEFAULT_TIME_ZONE = "Africa/Douala";
let currentTimeZone = DEFAULT_TIME_ZONE;
function withTimeZone(tz, fn) {
  const before = currentTimeZone;
  currentTimeZone = tz || DEFAULT_TIME_ZONE;
  try { return fn(); } finally { currentTimeZone = before; }
}
const dateFmt = (d, tz = null) => {
  if (!d) return "";
  if (typeof d === "string") {
    const m = CALENDAR_DATE.exec(d.trim());
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  }
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return String(d);
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz || currentTimeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(dt); // @date-format:parts reads the parts, renders nothing
    const get = (t) => parts.find((p) => p.type === t).value;
    return `${get("day")}/${get("month")}/${get("year")}`;
  } catch {
    /* @silent:parse — an unknown zone name; the UTC day is still a real day. */
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(dt.getUTCDate())}/${pad(dt.getUTCMonth() + 1)}/${dt.getUTCFullYear()}`;
  }
};

/* ── amount in words (FR/EN) ────────────────────────────────────────────────
 * The legacy printed it on the PO ("… AND 00 CENTS") and the final invoice
 * ("ARRÊTÉE LA PRÉSENTE FACTURE À LA SOMME DE :"), and it is a convention of
 * OHADA-zone commercial documents. This is the shared implementation the PO,
 * supplier invoice and invoice family templates call — one number, two
 * languages, so a beautify language switch cannot change the amount.
 */
const WORDS_ONES = {
  en: ["ZERO", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE", "TEN", "ELEVEN", "TWELVE", "THIRTEEN", "FOURTEEN", "FIFTEEN", "SIXTEEN", "SEVENTEEN", "EIGHTEEN", "NINETEEN"],
  fr: ["ZÉRO", "UN", "DEUX", "TROIS", "QUATRE", "CINQ", "SIX", "SEPT", "HUIT", "NEUF", "DIX", "ONZE", "DOUZE", "TREIZE", "QUATORZE", "QUINZE", "SEIZE", "DIX-SEPT", "DIX-HUIT", "DIX-NEUF"],
};
const WORDS_TENS = {
  en: ["", "TEN", "TWENTY", "THIRTY", "FORTY", "FIFTY", "SIXTY", "SEVENTY", "EIGHTY", "NINETY"],
  fr: ["", "DIX", "VINGT", "TRENTE", "QUARANTE", "CINQUANTE", "SOIXANTE", "SOIXANTE-DIX", "QUATRE-VINGT", "QUATRE-VINGT-DIX"],
};
const SCALE = {
  en: ["", "THOUSAND", "MILLION", "BILLION"],
  fr: ["", "MILLE", "MILLION", "MILLIARD"],
};

/** Integer part (< 1e12) in words. */
function wordsInt(n, lang) {
  if (n === 0) return WORDS_ONES[lang][0];
  const ones = WORDS_ONES[lang];
  const tens = WORDS_TENS[lang];
  const scale = SCALE[lang];
  const fr = lang === "fr";
  // French: "cent" and "vingt" take their plural s where they end the numeral
  // or stand before a noun, and "million" is a noun: "deux cents", "deux cents
  // millions", "quatre-vingts"; but "deux cent trois", "deux cent mille",
  // "quatre-vingt mille". `ends` says whether this group may carry it.
  const under100 = (x, ends) => {
    if (x < 20) return ones[x];
    const ten = Math.floor(x / 10);
    const o = x % 10;
    if (o === 0) return tens[ten] + (fr && ten === 8 && ends ? "S" : "");
    if (fr) {
      if (ten === 7) return o === 1 ? "SOIXANTE ET ONZE" : "SOIXANTE-" + ones[10 + o];
      if (ten === 9) return "QUATRE-VINGT-" + ones[10 + o];
      if (o === 1 && ten !== 8) return tens[ten] + " ET UN";
      return tens[ten] + "-" + ones[o];
    }
    return tens[ten] + "-" + ones[o];
  };
  const under1000 = (x, ends) => {
    const h = Math.floor(x / 100);
    const rest = x % 100;
    let out = "";
    if (h > 0) {
      if (fr) out += (h === 1 ? "CENT" : ones[h] + " CENT") + (ends && rest === 0 && h > 1 ? "S" : "");
      else out += ones[h] + " HUNDRED";
    }
    if (rest > 0) out += " " + under100(rest, ends);
    return out.trim();
  };
  const groups = [];
  let v = n;
  while (v > 0) { groups.push(v % 1000); v = Math.floor(v / 1000); }
  const parts = [];
  for (let i = groups.length - 1; i >= 0; i -= 1) {
    const g = groups[i];
    if (g === 0) continue;
    if (i === 0) parts.push(under1000(g, true));
    else if (fr && i === 1) parts.push(g === 1 ? "MILLE" : `${under1000(g, false)} MILLE`);
    else parts.push(`${under1000(g, true)} ${scale[i]}${fr && g > 1 ? "S" : ""}`);
  }
  return parts.join(" ");
}

/**
 * Amount in words: "… AND 00/100" (en) / "… et 00/100" (fr). `decimals` is the
 * currency's minor-unit count (currency.decimals, MOD-08); for a zero-decimal
 * currency (XAF) the fractional "/100" suffix is omitted entirely — "UN MILLION
 * DE FRANCS CFA", never "… ET 00/100 XAF" — because the currency has no
 * subdivision to express. The legacy (print-po.php) always appended "AND 00
 * CENTS" regardless, which is wrong for XAF; this honours the tenant's own
 * currency settings instead.
 */
function words(amount, lang = "en", decimals = 2) {
  const dec = Number.isInteger(decimals) && decimals >= 0 ? decimals : 2;
  const n = Number(amount || 0);
  const neg = n < 0;
  const scale = 10 ** dec;
  const abs = Math.abs(Math.round(n * scale) / scale);
  const whole = Math.floor(abs);
  const frac = Math.round((abs - whole) * scale);
  let body = wordsInt(whole, lang);
  if (dec > 0) {
    const pad = String(frac).padStart(dec, "0");
    body += `${lang === "fr" ? " ET" : " AND"} ${pad}/1${"0".repeat(dec)}`;
  }
  return neg ? "MOINS " + body : body;
}

/** The CFA franc in words, [one, many] in each language. */
const CFA_WORDS = { fr: ["FRANC CFA", "FRANCS CFA"], en: ["CFA FRANC", "CFA FRANCS"] };

/**
 * The name of a currency beside an amount: `unit` is [one, many], or a code that
 * never changes. French keeps the singular below two ("ZÉRO FRANC CFA"); English
 * has it for one alone. The amount is counted as it is printed, so 1.6 in a
 * currency without cents is two.
 */
function unitFor(amount, unit, lang, decimals = 0) {
  if (!Array.isArray(unit)) return unit;
  const n = Math.abs(Number(Number(amount || 0).toFixed(decimals)));
  return (lang === "fr" ? n < 2 : n === 1) ? unit[0] : unit[1];
}

/** A figure in words with its currency: French says "un million DE francs CFA", but "un million deux cent mille francs CFA". */
function wordsWithUnit(body, unit, lang) {
  if (lang !== "fr" || !/(?:million|milliard)s?$/i.test(body)) return `${body} ${unit}`;
  const de = /^[aeiouyéèh]/i.test(unit) ? "d'" : "de ";
  return `${body} ${body === body.toUpperCase() ? de.toUpperCase() : de}${unit}`;
}

/**
 * A label in the document's ONE language: cfg.language is fr or en. A document
 * is never in both (LNG-01, owner 16/12/2026), so anything else prints English
 * rather than "fr / en" (tests/unit/no-bilingual-documents.test.js).
 */
function t(pair, lang = "en") {
  const fr = pair.fr ?? pair.en ?? "";
  const en = pair.en ?? pair.fr ?? "";
  return lang === "fr" ? esc(fr) : esc(en);
}

/**
 * "Port Charges, 40' HC": a charge priced per container says which one, or the
 * same charge stands on the page twice at two prices. `box` is `{ en, fr }`; a
 * name that already says it is left alone. Not escaped: the caller prints it.
 */
function withBox(name, box, lang = "en") {
  const b = box ? (lang === "fr" ? box.fr || box.en : box.en || box.fr) : null;
  return b && !String(name).toLowerCase().includes(b.toLowerCase()) ? `${name}, ${b}` : name;
}

/**
 * The fit scale — the single number that keeps an instrument sheet on one page.
 *
 * Every compressible metric in the sheet stylesheet is `calc(N * var(--k))`, so
 * a template that knows it is about to render nine cargo lines instead of one
 * sets `k` below 1 and the whole page tightens. Nothing is dropped, nothing is
 * summarised, nothing is measured at render time — the value is computed from
 * the record, which is what makes it unit-testable.
 *
 * The model is right to within a millimetre or two, so it is not the only
 * line: `pdf.service.holdToSheets` prints the sheet, and if it ran to a second
 * page tightens `--k` a step and prints again (4 Dec 2026, a payslip 0.4mm too
 * tall). A model that comes out short still costs a second render; fix it.
 *
 * `FIT_FLOOR` is deliberately far below what anyone would call comfortable.
 * A one-page instrument is a CONTRACT, not a preference: the transit order is
 * signed, stamped and filed as a single sheet, and the second sheet is the one
 * that never comes back stamped. So an order with forty cargo lines comes out
 * small rather than coming out as two sheets, and the floor exists only to stop
 * the arithmetic running away with itself — not to decide, on the operator's
 * behalf, that their cargo list is too long.
 *
 * Shrinking stops helping before the floor is reached anyway: a QR has a
 * physical size below which no camera resolves it (§3.7), so the seal and the
 * verification block keep their millimetres however small the type gets. Past
 * that point the page is mostly the blocks that cannot shrink, and it spills.
 * `tests/unit/transit-order-document.test.js` pins where that happens.
 */
const FIT_FLOOR = 0.35;
const clampFit = (k) => {
  const n = Number(k);
  if (!Number.isFinite(n)) return 1;
  return Math.min(1, Math.max(FIT_FLOOR, Math.round(n * 1000) / 1000));
};

/**
 * The printable height of one page, in mm, for the paper and margin in `cfg`.
 * `.sheet` is set to exactly this, which is what pins the foot to the bottom of
 * the page and lets the cargo table absorb the slack above it.
 */
const PAPER_MM = { A4: { w: 210, h: 297 }, LETTER: { w: 215.9, h: 279.4 } };
const sheetHeightMm = (cfg = {}) => {
  const paper = PAPER_MM[String(cfg.paper || "A4").toUpperCase()] || PAPER_MM.A4;
  const margin = Number.isFinite(Number(cfg.margin_mm)) ? Number(cfg.margin_mm) : 16;
  return Math.round((paper.h - 2 * margin) * 10) / 10;
};

/**
 * The height a one-page sheet is actually allowed to occupy — the printable
 * height, less a millimetre.
 *
 * The millimetre is not slack, it is a ROUNDING GUARD. Layout happens in CSS
 * pixels at 96dpi, so 265mm is 1001.57px and lands on whatever the engine
 * rounds it to; a sheet built to exactly the page height measured 265.1mm and
 * paginated to two pages, with the second one carrying nothing but a tenth of
 * a millimetre. `.sheet` and every template's fit budget both come from here,
 * so the guard cannot be applied to one and forgotten on the other.
 */
const fitBudgetMm = (cfg = {}) => Math.round((sheetHeightMm(cfg) - 1) * 10) / 10;

/** Merge a saved config over the branding-derived defaults. */
function defaults(brand = {}) {
  return {
    accent: brand.accent || "#F5821F",
    ink: brand.ink || "#101E34",
    muted: "#6B7A90",
    line: "#E4ECF6",
    // Shipped library faces, embedded by pdf.fonts.js. Was
    // "'Noto Sans', 'Segoe UI', Arial" over "'Noto Sans Mono', ui-monospace":
    // Segoe UI is proprietary and Noto Sans Mono is not in the library, and none
    // of the four was present in the rendering container anyway.
    font: PDF_FONT_BODY,
    monoFont: PDF_FONT_MONO,
    paper: "A4",
    margin_mm: 16,
    // The instrument sheet's two extra greys. `line` is the soft hairline the
    // card-style templates use; a ruled form needs a rule with more presence
    // (it survives a photocopy) and a band behind its labels.
    rule: brand.rule || "#B7C4D6",
    band: brand.band || "#F2F6FB",
    // A single language, always. See template.service.js resolveDocLanguage:
    // the resolver picks fr/en from operator → saved → entity → 'en', and the
    // final cfg is set from that. This default only reaches a caller that
    // rendered the shell without going through the resolver.
    language: "en",
    logo: { url: brand.logo_url || null, show: true, height_mm: 15, align: "left" },
    show: { notes: true, bank: true, signature: true, terms: true, qr: true, words: true },
    footer_text: "",
    terms: "",
    signature: { name: "", title: "", image_url: "" },
    watermark: "",
  };
}
function mergeCfg(brand, saved = {}) {
  const d = defaults(brand);
  return {
    ...d, ...saved,
    logo: { ...d.logo, ...(saved.logo || {}) },
    show: { ...d.show, ...(saved.show || {}) },
    signature: { ...d.signature, ...(saved.signature || {}) },
  };
}

/** Full HTML document. `title` sets <title>; `cfg` themes it; `bodyHtml` is the doc. */
function shell(title, bodyHtml, cfg = {}) {
  const c = { ...defaults(), ...cfg };
  c.accentInk = accentInk(c.accent);
  const sheetMm = fitBudgetMm(c);
  const logoMm = Number(c.logo && c.logo.height_mm) || 15;
  const css = `
    ${fontFaceCss()}
    @page { size: ${c.paper}; margin: ${c.margin_mm}mm; }
    * { box-sizing: border-box; }
    body { font-family: ${c.font}; color: ${c.ink}; font-size: 12px; line-height: 1.5; margin: 0; }
    .accent { color: ${c.accentInk}; }
    .muted { color: ${c.muted}; }
    .num { font-family: ${c.monoFont}; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
    h1 { font-size: 20px; margin: 0 0 2px; letter-spacing: -0.01em; }
    .doc { position: relative; --k: 1; }
    /* Wet-signature reconciliation mark (§8.3). It is deliberately quieter
       than the verification QR: bottom-left, 40% grey, 12mm square, 5pt code.
       The padding is the quiet zone; without it a mathematically valid symbol
       can be unreadable after a photocopy. */
    .wet-code { width: 24mm; text-align: left; break-inside: avoid; page-break-inside: avoid; flex: none; }
    .wet-code .dm { width: 12mm; height: 12mm; padding: 2mm; box-sizing: content-box; display: flex; align-items: center; justify-content: center; }
    .wet-code .dm svg { width: 12mm; height: 12mm; display: block; }
    .wet-code .cap { font-family: ${c.monoFont}; font-size: 5pt; line-height: 1.1; color: #666; white-space: nowrap; }
    .wet-code .copy { font-family: ${c.font}; font-size: 5pt; color: #666; text-transform: uppercase; letter-spacing: 0.08em; }
    .wm { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; z-index: 0; }
    .wm span { font-size: 96px; font-weight: 800; color: ${c.accent}; opacity: 0.08; transform: rotate(-24deg); letter-spacing: 0.1em; }

    /* ══ THE INSTRUMENT SHEET ═══════════════════════════════════════════════
       A transit order, a delivery note, a goods-received note: a header, a
       block of facts a clerk checks at a glance, a cargo table, a few
       elections, two signatures. The blocks below are that vocabulary.

       THEY LOOK LIKE A FORM, NOT LIKE A CARD DECK. The transit order was built
       out of k.section + .box — a rounded, padded card per fact pair — and
       eight of those cost ~55mm of vertical space to carry sixteen short
       values, which is what pushed the signature block onto a second page. The
       legacy print view (transit-order.php) used hard-ruled boxes with grey
       label bands; it fits, and it is what a customs clerk and a filing clerk
       both read faster. This is that anatomy in our own type and colour.

       ── The one-page guarantee ──────────────────────────────────────────────
       Two mechanisms, and they are different things:

       1. THE SHEET IS EXACTLY ONE PAGE TALL (.sheet min-height, computed from
          the paper and the margin). It is a flex column, so the cargo table
          absorbs the slack and the signature strip and foot land at the bottom
          of the page whether the order carries one cargo line or nine —
          instead of floating up under a short table the way a normal flow
          would.

       2. THE CONTENT SCALES TO FIT (--k). Every compressible metric below is
          calc(N * var(--k)); the template computes k from what it is about to
          render and sets it inline. Nothing is ever dropped or summarised —
          a fuller order is set tighter. Deterministic from the data, so it is
          unit-testable and there is no measuring and no script in the page.

       WHAT DOES NOT SCALE: the verification QR. §3.7 measured it — below about
       0.5mm per module a phone camera stops resolving it at arm's length, and
       a symbol that cannot be scanned is worse than none. It keeps its
       millimetres however tight the rest of the page gets. */

    .sheet { display: flex; flex-direction: column; min-height: ${sheetMm}mm; }
    /* The elastic middle. min-height keeps the cargo box looking like the ruled
       area it is on a one-line order (the legacy reserved the same space), and
       flex:1 hands it every millimetre the rest of the page does not use. */
    .grow { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; }
    /* A ruled block inside the elastic area takes the slack ITSELF, so the
       spare millimetres land inside its border as more ruled space to write on
       — not as a gap between two boxes, which reads as a layout fault. */
    .grow > .blk { flex: 1 1 auto; display: flex; flex-direction: column; }

    /* ── Ruled blocks ───────────────────────────────────────────────────────
       One border colour, one radius, one label style, used by every block
       below. A 3px radius rather than the legacy's hard corner: enough to read
       as ours, not enough to read as a card. */
    .blk { border: 0.25mm solid ${c.rule}; border-radius: 3px; margin-top: calc(2.2mm * var(--k)); }
    .blk > .hd { background: ${c.band}; border-bottom: 0.25mm solid ${c.rule};
                 padding: calc(0.9mm * var(--k)) calc(2.2mm * var(--k));
                 font-size: calc(6.4pt * var(--k)); font-weight: 700; letter-spacing: 0.1em;
                 text-transform: uppercase; color: ${c.ink}; }
    .blk > .bd { padding: calc(1.6mm * var(--k)) calc(2.2mm * var(--k)); font-size: calc(8.6pt * var(--k)); line-height: 1.4; }
    /* Two ruled blocks side by side. Stacking a one-line "place of delivery"
       under a one-line "customs regime" costs two label bands and two gaps to
       carry two short values; abreast they cost one row. */
    .pair { display: flex; gap: calc(3mm * var(--k)); margin-top: calc(2.2mm * var(--k)); align-items: stretch; }
    .pair > .blk { flex: 1; min-width: 0; margin-top: 0; display: flex; flex-direction: column; }
    .pair > .blk.w2 { flex: 2; }
    .pair > .blk > .bd { flex: 1 1 auto; }

    /* Facts: a ruled grid, label over value. min-width:0 on the cell or a long
       vessel name widens its track instead of wrapping inside it. */
    .facts { display: grid; grid-template-columns: 1fr 1fr; }
    .facts.c3 { grid-template-columns: repeat(3, 1fr); }
    .facts.c4 { grid-template-columns: repeat(4, 1fr); }
    .facts .c { padding: calc(1.4mm * var(--k)) calc(2.2mm * var(--k));
                border-right: 0.25mm solid ${c.rule}; border-bottom: 0.25mm solid ${c.rule}; min-width: 0; }
    .facts.c2 .c:nth-child(2n), .facts.c3 .c:nth-child(3n), .facts.c4 .c:nth-child(4n) { border-right: 0; }
    .facts .c.last-row { border-bottom: 0; }
    .facts .k { font-size: calc(6.2pt * var(--k)); text-transform: uppercase; letter-spacing: 0.08em; color: ${c.muted}; line-height: 1.3; }
    .facts .v { font-weight: 700; font-size: calc(9.4pt * var(--k)); line-height: 1.3; overflow-wrap: anywhere; }
    /* The document's own reference, in the accent — the proforma's treatment,
       and the value everyone quotes back on the phone. */
    .facts .v.ref { font-family: ${c.monoFont}; color: ${c.accentInk}; letter-spacing: 0.01em; }
    .facts .v.plain { font-weight: 400; }
    /* The centred document name, as the proforma sets it. */
    .dname { text-align: center; margin-top: calc(2.6mm * var(--k)); }
    .dname .ttl { font-size: calc(14pt * var(--k)); font-weight: 800; letter-spacing: 0.18em; text-transform: uppercase; line-height: 1.15; }
    .dname .sub { font-size: calc(7.8pt * var(--k)); color: ${c.muted}; font-style: italic; margin-top: 0.4mm; letter-spacing: 0.04em; }
    .dname .ref { font-family: ${c.monoFont}; font-size: calc(11pt * var(--k)); font-weight: 700;
                  color: ${c.accentInk}; letter-spacing: 0.02em; margin-top: 0.6mm; }

    /* A ticked box. An inline-block square with an ✕ — NOT ☐/☒, which are
       absent from the embedded Noto subsets and print as tofu, i.e. as a box
       nobody can interpret, on the one document where a tick is the meaning. */
    .tick { display: inline-block; width: calc(2.5mm * var(--k)); height: calc(2.5mm * var(--k));
            border: 0.25mm solid currentColor; margin-right: calc(1.1mm * var(--k));
            text-align: center; line-height: calc(2.2mm * var(--k)); font-size: calc(6.2pt * var(--k)); }
    /* An empty box holds a space, so it sits on the same line as a ticked one. */
    .tick:empty::before { content: "\\00a0"; }

    /* ── The signatory strip ────────────────────────────────────────────────
       The block the document exists to collect, and the one thing that must
       never split across a page break — the failure this replaced was a
       transit order whose signature boxes landed alone on page 2, so the copy
       that came back stamped was a sheet with no cargo on it. */
    .strip { display: flex; gap: calc(3mm * var(--k)); margin-top: calc(2.2mm * var(--k));
             break-inside: avoid; page-break-inside: avoid; }
    .strip .sb { flex: 1; min-width: 0; border: 0.25mm solid ${c.rule}; border-radius: 3px;
                 display: flex; flex-direction: column; }
    .strip .sb > .hd { background: ${c.band}; border-bottom: 0.25mm solid ${c.rule};
                       padding: calc(0.9mm * var(--k)) calc(2.2mm * var(--k));
                       font-size: calc(6.4pt * var(--k)); font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; }
    /* The stamp well. A named, ruled area — "sign here" with no box is how a
       rubber stamp lands across the cargo table. 20mm is a Cameroonian round
       company stamp with a signature over it. */
    /* flex:1 so the body fills the box its taller sibling stretched, which is
       what puts the ruled line on the FLOOR of the well. Without it the line
       sits wherever the content happens to end and the two signature boxes
       rule at different heights — which reads as a rendering fault. */
    .strip .sb > .bd { padding: calc(1.6mm * var(--k)) calc(2.2mm * var(--k)); display: flex; flex-direction: column;
                       flex: 1 1 auto; min-height: calc(20mm * var(--k)); }
    .strip .grow2 { flex: 1 1 auto; }
    .strip .stamp { max-height: calc(16mm * var(--k)); max-width: 44mm; align-self: flex-start; display: block; }
    .strip .ln { border-top: 0.25mm solid ${c.ink}; margin-top: calc(1.2mm * var(--k)); padding-top: calc(0.7mm * var(--k));
                 font-size: calc(7.4pt * var(--k)); }
    .strip .hint { font-size: calc(7pt * var(--k)); color: ${c.muted}; line-height: 1.35; }
    /* A seal inside a box that is already bordered drops its own border: two
       rules 1mm apart read as a mistake. It keeps its own type sizes, because
       the evidence rows have their own legibility floor (§3.12). */
    .strip .seal { width: auto; border: 0; padding: 0; max-height: none; margin-top: calc(1mm * var(--k)); }

    /* ── The electronic seal (SIGNATURE_ENGINEERING_GUIDE §3.12) ────────────
       Sized in millimetres, not pixels: this block has a hard 34mm height
       budget on a one-page document, and px would leave that at the mercy of
       the renderer's DPI assumptions.

       MONOCHROME-FIRST. Every value below is a grey except the 0.4mm accent
       rule, which is decoration. A logistics document is photocopied and faxed,
       so nothing may DEPEND on colour to be readable — the original mockup
       leaned on green to read as approved, and green photocopies to a grey
       blob. Designing in grey removes the failure mode instead of testing for
       it afterwards. */
    /* overflow:hidden is a BACKSTOP, not the layout. The sizes below are chosen
       so nothing overflows in the first place — but a signer with an unusually
       long name must never push the evidence rows outside the border, which is
       what an unclipped max-height does. Caught by rendering it, not by reading it. */
    .seal { width: 88mm; max-height: 48mm; overflow: hidden;
            border: 0.25mm solid #9aa0a6; padding: 2.5mm; box-sizing: border-box;
            display: flex; gap: 2.5mm; page-break-inside: avoid; break-inside: avoid; }
    .seal .body { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .seal .for { font-size: 6pt; letter-spacing: 0.09em; text-transform: uppercase;
                 font-weight: 700; color: ${c.accentInk}; display: flex; justify-content: space-between; gap: 2mm; }
    .seal .pos { font-family: ${c.monoFont}; color: #4b5563; font-weight: 400; letter-spacing: 0.04em; white-space: nowrap; }
    .seal .rule { border-top: 0.4mm solid ${c.accent}; margin: 0.9mm 0 1.4mm; }
    .seal .reason { font-size: 9pt; font-weight: 600; color: #111827; line-height: 1.15; }
    /* The signer (owner, 4 Dec 2026): the name on its own line, the job title on
       the line below it, smaller. Never "Name · Role" on one line: a real-length
       "Aïssatou NJOYA · Procurement manager" wrapped wherever it liked. The name
       is a step larger than the title and the title a step lighter, so the eye
       reads who first and what second. */
    .seal .who { margin-top: 0.6mm; }
    .seal .who-name { font-size: 8pt; font-weight: 600; color: #111827; line-height: 1.2; }
    .seal .who-role { font-size: 6.5pt; color: #374151; line-height: 1.25; }
    .seal .reason-sub { font-size: 7pt; color: #374151; line-height: 1.2; margin-top: 0.3mm; }
    /* DRAWN: the signature is the headline, centred, with the name and title
       centred under it. The image box is a FIXED 14mm tall and up to 60mm wide,
       and the picture is contained in it: every signature prints the same size
       whatever was uploaded. It was max 8mm x 44mm, and a signature with paper
       around the ink shrank to a few millimetres inside that. My Signature now
       trims the paper away on save (services/signatures/mark-normalize), so the
       ink fills the box. */
    .seal .signer { display: flex; flex-direction: column; align-items: center; text-align: center; }
    .seal .drawn { display: block; height: 14mm; width: 100%; max-width: 60mm;
                   object-fit: contain; object-position: center; margin: 0 auto 0.6mm; }
    /* Footnotes to the sentence above, and set as such.
       5.5pt, NOT 6pt: at 6pt a monospace character is ~1.27mm, so the 45-character
       date+method line needs ~58mm and the text column is 58.5mm — it wrapped, and
       orphaned the last word onto its own line. 5.5pt gives ~50 characters of room.
       #4b5563 is the lightest grey that survives a second-generation photocopy. */
    .seal .ev { margin-top: auto; padding-top: 1mm; font-family: ${c.monoFont};
                font-size: 5.5pt; color: #4b5563; line-height: 1.45; }
    /* My Signature (14800). A box carrying a company seal or a name stamp is
       wider than the bare 88mm seal: the round seal is ~27mm, the stamp ~27mm
       wide (a 2:1 stamp, a little smaller than the seal), and they stand in
       their own columns so nothing ever overlaps the signature or the QR.
       Images print as uploaded: object-fit only, never a filter. */
    .seal.stamped { width: auto; max-width: 182mm; max-height: 48mm; align-items: center; }
    .seal .cseal { flex: none; width: 27mm; height: 27mm; object-fit: contain; display: block; }
    .seal .nstamp { flex: none; width: 27mm; max-height: 18mm; object-fit: contain; display: block; }
    /* Narrow (a half-width box): the stamps take a row above the signature. */
    .seal.narrow { flex-direction: column; gap: 1.2mm; max-height: none; align-items: stretch; }
    .seal.narrow .stamps { display: flex; gap: 2mm; align-items: center; }
    .seal.narrow .cseal { width: 20mm; height: 20mm; }
    .seal.narrow .nstamp { width: 22mm; max-height: 12mm; }
    .seal.narrow .row { display: flex; gap: 2.5mm; }
    /* The verification block, shared by the seal and the foot (kit.verifyBlock).
       Declared once and narrowed per home below, so the two can never drift
       into printing the same code at two different sizes. */
    .vfy { width: 22mm; text-align: center; flex: none; }
    .vfy svg { display: block; width: 22mm; height: 22mm; }
    /* white-space: nowrap on the code — "A4B7-K92M-XQ1P" breaking across two
       lines at a hyphen reads as two different codes to someone typing it. */
    .vfy .code { font-family: ${c.monoFont}; font-size: 5.5pt; letter-spacing: 0.02em;
                 color: #4b5563; margin-top: 0.8mm; white-space: nowrap; }
    .vfy .hint { font-family: ${c.font}; color: #4b5563; }

    /* ══ THE STANDARD SHELL ═════════════════════════════════════════════════
       ONE header and ONE footer, on every document this product prints, laid
       out from 'letterhead-blocks.compose()' so the arrangement is the tenant's
       rather than ours.

       THE GRID. Twelve columns. '.lhrow' is one row of the zone; '.lhcell' is
       one column stack within it. Blocks abreast cost the tallest cell, blocks
       stacked cost their sum — which is exactly what 'blocks.measure()'
       computes, and the two must agree or the one-page fit model is solving
       against a page that does not exist. */
    .lhz { display: block; }
    .lhrow { display: grid; grid-template-columns: repeat(12, 1fr);
             gap: 0 calc(3mm * var(--k)); align-items: end; }
    .lhrow + .lhrow { margin-top: calc(1.2mm * var(--k)); }
    .lhcell { min-width: 0; }
    .lhcell.a-center { text-align: center; }
    .lhcell.a-right { text-align: right; }
    .lhb { min-width: 0; overflow-wrap: anywhere; }
    .lhb .ln { line-height: 1.45; }
    .lhb.t-muted { color: ${c.muted}; }
    .lhb.t-accent { color: ${c.accentInk}; }
    .lhb.w-bold { font-weight: 800; }
    .lhb.x-upper { text-transform: uppercase; letter-spacing: 0.03em; }
    /* The mark. An EXPLICIT height, never a max-height — an <img> sized only by
       max-height contributes zero width to a grid item in Chrome, and the whole
       letterhead rendered 0×0. */
    .lhb img.mark { height: ${logoMm}mm; width: auto; max-width: 62mm;
                    object-fit: contain; display: block; }
    .lhcell.a-center .lhb img.mark { margin: 0 auto; }
    .lhcell.a-right .lhb img.mark { margin-left: auto; }
    .lhb .wordmark { font-weight: 800; letter-spacing: -0.01em; color: ${c.accentInk}; line-height: 1.1; }
    .lhb .rule { border-bottom: 0.7mm solid ${c.accent}; }

    /* The standard foot. '.lft' takes the composed blocks, '.rgt' the page and
       provenance labels, '.vfy' the verification symbol — which keeps its
       millimetres at every fit, because below ~0.5mm per module a phone camera
       stops resolving it and an unscannable symbol is worse than none. */
    .sfoot { display: flex; align-items: flex-end; justify-content: space-between;
             gap: calc(4mm * var(--k)); margin-top: calc(2.2mm * var(--k));
             padding-top: calc(1.4mm * var(--k)); border-top: 0.25mm solid ${c.rule};
             font-size: calc(7pt * var(--k)); color: ${c.muted}; line-height: 1.45; }
    .sfoot .lft { flex: 1; min-width: 0; }
    .sfoot .rgt { flex: none; text-align: right; }
    .sfoot .vfy { margin-left: calc(3mm * var(--k)); }
    /* The meta pairs that used to sit in a right-hand column beside the title.
       Under it instead, on one line, in the muted grade — a title fighting a
       meta column for the same optical centre is what made the old header read
       as two documents stapled together. */
    .dmeta { text-align: center; margin-top: calc(0.8mm * var(--k));
             font-size: calc(7.4pt * var(--k)); color: ${c.muted}; }
    .dmeta .mi + .mi::before { content: " · "; }

    @media print { .wm span { opacity: 0.08; } }`;
  /*
   * `--k` is emitted as a NUMBER, clamped, never as the raw cfg value.
   *
   * It reaches here from a template's own arithmetic, but `cfg` is merged from
   * a tenant-saved settings row on the way in, so an interpolated string would
   * be a CSS injection point on a stylesheet that themes every document. A
   * clamped Number cannot carry anything but a number, and a nonsense value
   * lands on 1 — a readable page — rather than on a broken one.
   */
  const k = clampFit(c.fit === undefined ? 1 : c.fit);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body><div class="doc" style="--k:${k}">${cfg.watermark ? watermark(cfg.watermark) : ""}${bodyHtml}</div></body></html>`;
}

/**
 * The electronic seal — the visual mark of one signature
 * (doc/SIGNATURE_ENGINEERING_GUIDE.md §3.12).
 *
 * It reads as a sentence, not a form: "For Demo Freight SARL, approved for
 * dispatch, by Jean Mbarga, Commercial Director, on 20 August 2026, verified by
 * email code." Everything below that sentence is a footnote and is typeset as
 * one. An earlier design laid the same facts out as label:value rows of equal
 * weight, which buried the only part a human actually needs.
 *
 * ── What this function deliberately CANNOT do ──────────────────────────────
 * There is no parameter for a verdict, and none for an IP address. Those are
 * not omissions to be validated against later; the function has no way to
 * render them:
 *
 *   NO VERDICT. A static PDF cannot know it is valid. Validity depends on
 *   amendment and revocation, both of which happen AFTER printing — so a
 *   revoked signature would carry a green "VALID" badge on every copy in
 *   existence, forever, contradicting the revocation model outright. The seal
 *   states what it IS; the portal behind the QR states what it EVALUATES TO.
 *
 *   NO IP. §3.13 — it is PII, and this page travels through a warehouse, a
 *   border post and a customer's filing cabinet.
 *
 * Nor is there a vendor name (the product is white-label, so the tenant's
 * client sees the tenant), and `method` must arrive already translated into
 * plain language — never "AES_OTP". A document a court reads should not need a
 * glossary.
 *
 * @param {object} sig
 * @param {string} sig.forParty     whose side this seal speaks for
 * @param {object} [sig.position]   { n, of } — omitted for a lone signature
 * @param {string} [sig.reason]     the attestation, from the controlled list
 * @param {string} sig.signerName
 * @param {string} [sig.signerRole]
 * @param {string} sig.signedAt     already formatted, with the zone named
 * @param {string} [sig.method]     plain language; NOT printed since 14800
 *                                   (§3.12: the verification page states it)
 * @param {string} [sig.docRef]      NOT printed since 14800, for the same reason
 * @param {string} [sig.nameStampB64]   data URL, the signer's name stamp
 * @param {string} [sig.companySealB64] data URL, the company seal
 * @param {string} [sig.contentHash] full digest; truncated to 16 here
 * @param {string} sig.code         verify_code, unformatted
 * @param {string} sig.qrSvg        inline SVG from services/signatures/qr.js
 * @param {string} [sig.markImageB64] data URL, DRAWN only
 */
function sealBlock(sig = {}, cfg = {}, { titled = false, narrow = false } = {}) {
  const c = { ...defaults(), ...cfg };
  const lang = c.language;

  const pos = sig.position && sig.position.of > 1
    ? `<span class="pos">${esc(sig.position.n)} ${t({ fr: "sur", en: "of" }, lang)} ${esc(sig.position.of)}</span>`
    : "";

  // A drawn mark takes the attestation slot and the reason moves below the name,
  // so the block keeps one shape and one height whichever card was chosen.
  //
  // The name is NOT enlarged in the drawn variant: the image already carries the
  // hierarchy, and promoting the name to the reason's 9pt made a real-length
  // "Aïssatou Njoya · Procurement Manager" wrap and overflow the 34mm budget.
  const isDrawn = Boolean(sig.markImageB64);
  const drawn = isDrawn ? `<img class="drawn" src="${esc(sig.markImageB64)}" alt="">` : "";
  const reason = sig.reason
    ? `<div class="${isDrawn ? "reason-sub" : "reason"}">${esc(sig.reason)}</div>`
    : "";
  // Name, then the job title on its own line (services/signatures/names).
  const role = formatSignerRole(sig.signerRole);
  const who = `<div class="who"><div class="who-name">${esc(formatSignerName(sig.signerName))}</div>${
    role ? `<div class="who-role">${esc(role)}</div>` : ""
  }</div>`;

  // §3.12 (14800): under the signature, ONLY the moment and the content hash,
  // labelled. The method and the document number are on the verification
  // page, which is where a reader who needs them is sent by the QR. One given by
  // hand says so, and who of ours confirmed it: the ink is on another copy.
  const hashLine = sig.contentHash
    ? `<br>${t({ fr: "Empreinte du contenu", en: "Content hash" }, lang)} ${esc(String(sig.contentHash).slice(0, 16))}`
    : "";

  // Order matters: drawn mark (if any), then who, then the attestation. For a
  // stamp the reason leads because it is the claim; for a drawn mark the image
  // leads because that is what the eye goes to first.
  const identity = isDrawn ? `<div class="signer">${drawn}${who}${reason}</div>` : `${reason}${who}`;

  /*
   * `titled` — the seal is sitting inside a block that ALREADY names the party
   * (the transit order's signatory box is headed "Pour {company}").
   *
   * §3.12 requires a seal to declare which side it speaks for, and the reason
   * it gives is that two seals on one page are otherwise indistinguishable.
   * That requirement is met by the box, not dropped: what is dropped is the
   * SECOND printing of the same company name, 4mm under the first, in the same
   * accent caps. The position in the chain is kept either way — a box header
   * cannot say "2 of 3".
   */
  const forRow = titled
    ? (pos ? `<div class="for"><span></span>${pos}</div>` : "")
    : `<div class="for"><span>${t({ fr: "Pour", en: "For" }, lang)} ${esc(sig.forParty)}</span>${pos}</div>`;

  /*
   * The company seal and the name stamp (My Signature, 14800), printed EXACTLY
   * as uploaded: no filter, no blend mode, no recolouring. Left to right the box
   * reads company seal, signature, name stamp, QR, and nothing overlaps: each is
   * its own flex column with a fixed width. In a narrow box (two parties side by
   * side) the two stamps move into a row above the signature instead.
   */
  const cseal = sig.companySealB64 ? `<img class="cseal" src="${esc(sig.companySealB64)}" alt="">` : "";
  const nstamp = sig.nameStampB64 ? `<img class="nstamp" src="${esc(sig.nameStampB64)}" alt="">` : "";
  const stamped = Boolean(cseal || nstamp);
  const body = `<div class="body">
    ${forRow}
    <div class="rule"></div>
    ${identity}
    <div class="ev">${sig.byHand ? `${esc(sig.byHand)}<br>` : ""}${esc(sig.signedAt)}${hashLine}</div>
  </div>`;
  const qr = verifyBlock({ code: sig.code, qrSvg: sig.qrSvg }, c);

  if (stamped && narrow) {
    return `<div class="seal stamped narrow">
  <div class="stamps">${cseal}${nstamp}</div>
  <div class="row">${body}${qr}</div>
</div>`;
  }
  return `<div class="seal${stamped ? " stamped" : ""}">
  ${cseal}${body}${nstamp}${qr}
</div>`;
}

/**
 * The height one seal takes in a titled box, in millimetres: what every
 * template's fit budget and every reserved signature well uses.
 *
 * MEASURED, not chosen (Chromium, print scale, Dec 2026): a drawn seal in a
 * titled box is 39.4mm since the signature got its fixed 14mm and the job title
 * its own line (owner, 4 Dec 2026). It was 29. A stamp seal is shorter
 * (~31mm); budgeting it at the drawn height only leaves slack, and slack never
 * costs a second sheet. Re-measure with scripts/dev/render-seal.js after any
 * change to sealBlock or its CSS.
 */
const SEAL_MM = 40;

/**
 * The seals of one signatory box, or the box RESERVED for them (14800).
 *
 * Every signable document reserves its signature box on every copy: an
 * unsigned copy prints an empty well the height of one seal, so signing never
 * reflows the page and the two copies of a document are the same sheet.
 * `reserveMm` is that height (SEAL_MM, the measured seal); nothing is printed in
 * it, not even a placeholder line.
 */
function sealsOrReserve(seals = [], cfg = {}, { narrow = false, titled = true, reserveMm = SEAL_MM } = {}) {
  const list = (Array.isArray(seals) ? seals : []).filter(Boolean);
  if (!list.length) return `<div class="seal-reserve" style="height:${Number(reserveMm) || SEAL_MM}mm"></div>`;
  return list.map((sig) => sealBlock(sig, cfg, { titled, narrow })).join("");
}

/**
 * The wet-signature DataMatrix. It encodes only the print_code — never the
 * verify token, never entity_ref — because a photocopy must not become a public
 * verification credential. `svg` is generated server-side by
 * services/signatures/barcode.js.
 */
function printBarcode(job = {}, cfg = {}) {
  if (!job || !job.code || !job.svg) return "";
  const copy = Number(job.reprintNo || job.reprint_no || 0) > 0
    ? `<div class="copy">${t({ fr: "Copie", en: "Copy" }, cfg.language)} ${esc(job.reprintNo || job.reprint_no)}</div>`
    : "";
  return `<div class="wet-code"><div class="dm">${job.svg}</div><div class="cap">${esc(formatPrintCode(job.code))}</div>${copy}</div>`;
}

/** The millimetres that mark takes at the foot of a page: its quiet zone, its code and a copy's number. */
function barcodeMm(cfg = {}) {
  const job = cfg.show && cfg.show.qr ? cfg.wet_print : null;
  if (!job || !job.code || !job.svg) return 0;
  return 18 + (Number(job.reprintNo || job.reprint_no || 0) > 0 ? 2.6 : 0);
}

function formatPrintCode(code) {
  return String(code || "").toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/(.{6})(?=.)/g, "$1-");
}

/**
 * The verification block — a QR and, beneath it, the same code in type
 * (doc/SIGNATURE_ENGINEERING_GUIDE.md §5.2).
 *
 * ── One element, two homes ─────────────────────────────────────────────────
 * `sealBlock` puts it in the seal's right-hand column; `standardFoot` puts it at
 * the foot of a document that carries a signature. They must render the SAME
 * symbol at the same size from the same code, so there is one function rather
 * than two pieces of markup that agree today.
 *
 * ── Inline SVG, never a data-URI <img> ─────────────────────────────────────
 * Puppeteer rasterises inline SVG at print resolution, so the modules land on
 * exact device pixels instead of being resampled from a bitmap — which is the
 * difference between a symbol that survives a photocopier and one that does
 * not. It also costs no extra request, so nothing depends on the renderer's
 * CSP or on a network the render host may not have.
 *
 * ── What it does NOT print ─────────────────────────────────────────────────
 * The URL. It is 40 characters of `https://…/v/…` that nobody types and that
 * would double the block's height for no reader benefit — the QR carries it
 * for a camera and the code carries it for a human. The foot prints a short
 * line instead (`hint`), so someone holding paper knows the code is typable and
 * where.
 *
 * @param {object} v
 * @param {string} v.code   verify_code, any spelling — grouped for print here
 * @param {string} v.qrSvg  inline SVG from services/signatures/qr.js
 * @param {string} [v.hint] markup under the code: where to type it
 */
function verifyBlock(v = {}) {
  if (!v || !v.code) return "";
  return `<div class="vfy">${v.qrSvg || ""}<div class="code">${esc(formatVerifyCode(v.code))}</div>${v.hint ? `<div class="hint">${v.hint}</div>` : ""}</div>`;
}

/** The site a paper was signed on, where its code can be checked; "" when nothing says. */
function verifyHost(verify) {
  return String((verify && verify.url) || "").replace(/^https?:\/\//i, "").split("/")[0];
}

/** `A4B7K92MXQ1P` → `A4B7-K92M-XQ1P`. Duplicated from services/signatures/tokens
 *  so the kit stays free of service dependencies, per this file's contract. */
function formatVerifyCode(code) {
  return String(code || "").toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/(.{4})(?=.)/g, "$1-");
}

/* ── Instrument builders ────────────────────────────────────────────────────
 * The builders for the sheet stylesheet declared in `shell`. See the comment
 * there for what the sheet is and why it looks like a form. Every one of them
 * takes already-resolved values and returns a string: no measuring, no I/O, and
 * nothing that behaves differently between the HTML preview and the PDF.
 *
 * ⚠ A parameter named `html` is inserted RAW. Those are the seams where a
 *   template composes other kit blocks (a seal, a table, a clause list);
 *   everything carrying a value out of a record goes through `esc` or `t` here.
 */

/**
 * A ticked, or empty, box.
 *
 * An ✕ inside a bordered span rather than ☒/☐: the box-drawing checkbox
 * characters are absent from the embedded Noto subsets (latin + latin-ext) and
 * print as tofu — a box nobody can interpret, on the one document where the
 * tick IS the instruction.
 */
function tick(on) {
  return `<span class="tick">${on ? "&#10005;" : ""}</span>`;
}

/**
 * The facts grid — `cells` = [[label, value], …], two or four to a row.
 *
 * A falsy cell is dropped, so a template can list every fact it MIGHT hold and
 * let the record decide which appear. The last row is padded to full width, or
 * the grid's bottom edge comes out as a step rather than a rule.
 */
function factsGrid(cells, cfg = {}, { cols = 2 } = {}) {
  const n = cols === 3 || cols === 4 ? cols : 2;
  const list = (cells || []).filter((c) => Array.isArray(c) && c.length);
  if (!list.length) return "";
  const pad = (n - (list.length % n)) % n;
  const all = list.concat(Array.from({ length: pad }, () => null));
  const lastRow = all.length - n;
  return `<div class="facts c${n}">${all.map((cell, i) => {
    const cls = `c${i >= lastRow ? " last-row" : ""}`;
    if (!cell) return `<div class="${cls}"></div>`;
    const [label, value, opt] = cell;
    const v = value === null || value === undefined || value === "" ? "—" : value;
    // `opt.html` is the escape hatch for a value that is markup rather than
    // text — the Import/Export tick-pair is the only current user. It is the
    // caller's job to have escaped it; every other path here goes through esc.
    const vh = opt && opt.html ? String(value) : esc(v);
    const vc = ["v", opt && opt.ref ? "ref" : "", opt && opt.plain ? "plain" : ""].filter(Boolean).join(" ");
    return `<div class="${cls}"><div class="k">${t(typeof label === "string" ? { fr: label, en: label } : label, cfg.language)}</div><div class="${vc}">${vh}</div></div>`;
  }).join("")}</div>`;
}

/**
 * A ruled block: a grey label band over its content. `html` is raw.
 *
 * `wide` doubles the block's share when it sits in a `pairRow`; `bare` drops
 * the body padding for content that brings its own (a facts grid).
 */
function ruledBlock(label, html, cfg = {}, { wide = false, bare = false } = {}) {
  if (!html) return "";
  const hd = label
    ? `<div class="hd">${t(typeof label === "string" ? { fr: label, en: label } : label, cfg.language)}</div>`
    : "";
  const body = bare ? html : `<div class="bd">${html}</div>`;
  return `<div class="blk${wide ? " w2" : ""}">${hd}${body}</div>`;
}

/**
 * The document's own name, centred under the letterhead — the proforma's
 * treatment, and the one the tenant asked for. The reference, date and status
 * live in the facts grid beneath it rather than beside it: a title fighting a
 * right-hand meta column for the same optical centre is what made the previous
 * header read as two documents stapled together.
 */
/**
 * `sub` is normally the document's own REFERENCE, not a strapline.
 *
 * A title with the number under it is how everyone identifies the sheet, and it
 * is the pairing the proforma this was modelled on uses. The strapline
 * ("Autorisation de transit") went to the foot: it explains what the document
 * IS, which a reader needs once, at the end — not in the position of greatest
 * emphasis on the page. Pass `{ ref: true }` for the reference treatment (mono,
 * accent, larger); leave it off for an actual subtitle.
 */
function docName(title, sub, cfg = {}, { ref = false } = {}) {
  const line = sub
    ? `<div class="${ref ? "ref" : "sub"}">${ref ? esc(sub) : t(typeof sub === "string" ? { fr: sub, en: sub } : sub, cfg.language)}</div>`
    : "";
  return `<div class="dname"><div class="ttl">${t(title, cfg.language)}</div>${line}</div>`;
}

/** Two (or three) ruled blocks abreast. `w2` on a block doubles its share. */
function pairRow(blocks = []) {
  const list = (blocks || []).filter(Boolean);
  if (!list.length) return "";
  if (list.length === 1) return list[0];
  return `<div class="pair">${list.join("")}</div>`;
}

/**
 * The signatory strip. `blocks` = [{ title, html?, line?, hint? }].
 *
 * `html` fills the well (a stamp image, a seal, or nothing); `line` is the
 * ruled name/date line under it; `hint` is the small print above it. All three
 * are raw — callers compose them from kit blocks or escape them.
 *
 * The CSS marks this `break-inside: avoid`. That is the whole point: the
 * failure this replaced was a transit order whose signature boxes landed alone
 * on a second page, so the sheet that came back stamped had no cargo on it.
 */
function signStrip(blocks = [], cfg = {}) {
  const list = (blocks || []).filter(Boolean);
  if (!list.length) return "";
  return `<div class="strip">${list.map((b) => `<div class="sb"><div class="hd">${
    t(typeof b.title === "string" ? { fr: b.title, en: b.title } : b.title, cfg.language)
  }</div><div class="bd">${b.hint ? `<div class="hint">${b.hint}</div>` : ""}<div class="grow2">${b.html || ""}</div>${
    b.line ? `<div class="ln">${b.line}</div>` : ""
  }</div></div>`).join("")}</div>`;
}

/**
 * The fit scale for a sheet: how far the page must tighten to hold its content.
 *
 * The estimate is the CALLER's, because only the template knows what it is
 * about to render. This is the arithmetic and the clamp, in one place, so two
 * templates cannot disagree about what k means or about where the floor is.
 *
 * ── Why `fixedMm` is a separate argument and not part of the total ─────────
 * Not everything on the page scales. The seal keeps its own type sizes (§3.12
 * sets a legibility floor for the evidence rows) and every QR keeps its
 * millimetres (§3.7 — below ~0.5mm per module a camera stops resolving it), so
 * those blocks are the SAME height at k = 0.5 as at k = 1.
 *
 * Folding them into one total and solving `budget / content` therefore
 * under-shrinks: it assumes 28mm of seal will become 26mm when it will not, and
 * the page comes out a couple of millimetres over — which is a second sheet.
 * Solving `budget = fixed + scaling · k` is exact, and it is the difference
 * between a document that fits and one that fits on the cases you happened to
 * test.
 *
 * @param {number} scalingMm content whose height follows `--k`
 * @param {number} budgetMm  the page's own height (see `fitBudgetMm`)
 * @param {number} [fixedMm] content that keeps its millimetres whatever k is
 */
function fitScale(scalingMm, budgetMm, fixedMm = 0) {
  const budget = Number(budgetMm);
  const scaling = Number(scalingMm);
  const fixed = Number.isFinite(Number(fixedMm)) ? Number(fixedMm) : 0;
  if (!Number.isFinite(budget) || !Number.isFinite(scaling) || scaling <= 0 || budget <= 0) return 1;
  // A page whose UNSHRINKABLE blocks already exceed the paper cannot be solved
  // for. It lands on the floor and spills, which is honest — and it is exactly
  // where the measured ceiling of the transit order comes from.
  return clampFit((budget - fixed) / scaling);
}

function watermark(text) {
  return `<div class="wm"><span>${esc(text)}</span></div>`;
}

/**
 * G2 — the watermark a document render should carry, given the connection it
 * is rendering for. Sandbox renders are forced to "TEST SANDBOX" (PRD §5.5
 * [RULE]: watermarked PDFs in Test mode) no matter what the tenant configured;
 * live renders keep the tenant's own watermark. The env is read off the pooled
 * client (registry tags it at acquire; tenant-context re-tags on switches), so
 * every render path is covered without threading `env` through callers.
 */
function watermarkFor(client, configured) {
  const env = client ? client[Symbol.for("praxis.conn.env")] : null;
  return env === "sandbox" ? "TEST SANDBOX" : configured || "";
}

/* ══ THE STANDARD SHELL ═══════════════════════════════════════════════════ */

/**
 * The composed letterhead for a render.
 *
 * `cfg.letterhead` is normally pre-composed by `template.service.resolveCfg`,
 * which has the entity's addresses, registrations, treasury accounts and saved
 * layout to hand. When it is absent this composes from whatever the entity row
 * carries, so a caller that has not been migrated still renders a true — if
 * thinner — letterhead rather than nothing. `compose` is pure, so the kit
 * calling it costs no I/O and breaks no layering.
 */
function composed(entity = {}, cfg = {}, doc = {}) {
  if (cfg.letterhead && cfg.letterhead.header) return cfg.letterhead;
  return blocks.compose({
    entity,
    config: cfg.letterhead_config || {},
    layout: cfg.letterhead_layout || null,
    customLines: cfg.letterhead_lines || [],
    logo_url: (cfg.logo && cfg.logo.show !== false && cfg.logo.url) || null,
    logo_height_mm: (cfg.logo && cfg.logo.height_mm) || null,
    doc,
  }, cfg.language === "fr" ? "fr" : "en");
}

/** One block's inner HTML. Every value here is escaped; nothing interpolates markup. */
function blockHtml(b) {
  if (!b.visible || !b.lines.length) return "";
  const cls = [
    "lhb",
    b.tone === "muted" ? "t-muted" : b.tone === "accent" ? "t-accent" : "",
    b.weight === "bold" ? "w-bold" : "",
    b.transform === "upper" ? "x-upper" : "",
  ].filter(Boolean).join(" ");

  // The type size is a NUMBER, clamped by `compose`, interpolated into a
  // stylesheet that themes every document — the same rule `--k` follows in
  // `shell`. A string here would be an injection point on tenant-saved data.
  const size = Math.min(2.5, Math.max(0.5, Number(b.size) || 1));
  const basePt = b.zone === "header"
    ? (b.kind === "wordmark" ? 15 : b.id === "company_name" ? 11.5 : 7.4)
    : 7;
  const style = b.kind === "rule" || b.kind === "image"
    ? ""
    : ` style="font-size:calc(${(basePt * size).toFixed(2)}pt * var(--k));"`;

  const inner = b.lines.map((l) => {
    if (l.type === "image") return `<img class="mark" src="${esc(l.src)}" alt="">`;
    if (l.type === "wordmark") return `<div class="wordmark">${esc(l.text)}</div>`;
    if (l.type === "rule") return `<div class="rule"></div>`;
    return `<div class="ln">${esc(l.text)}</div>`;
  }).join("");

  return `<div class="${cls}"${style} data-block="${esc(b.id)}">${inner}</div>`;
}

/**
 * One composed zone as grid HTML.
 *
 * Blocks are grouped by row, then by the column they start in — the same two
 * axes `blocks.measure()` uses, because a header that measures one way and
 * prints another is how a one-page sheet becomes two.
 */
function zoneHtml(list = [], cfg = {}) {
  const live = list.filter((b) => b.visible && b.lines.length);
  if (!live.length) return "";
  const rows = new Map();
  for (const b of live) {
    if (!rows.has(b.row)) rows.set(b.row, new Map());
    const cols = rows.get(b.row);
    if (!cols.has(b.col)) cols.set(b.col, []);
    cols.get(b.col).push(b);
  }
  const html = [...rows.keys()].sort((a, z) => a - z).map((r) => {
    const cols = rows.get(r);
    const cells = [...cols.keys()].sort((a, z) => a - z).map((col) => {
      const cell = cols.get(col);
      const span = Math.min(12 - col, Math.max(...cell.map((b) => b.span || 12)));
      const align = cell[0].align || "left";
      return `<div class="lhcell a-${esc(align)}" style="grid-column:${col + 1} / span ${span};">`
        + cell.map((b) => blockHtml(b)).join("")
        + `</div>`;
    }).join("");
    return `<div class="lhrow">${cells}</div>`;
  }).join("");
  return `<div class="lhz">${html}</div>`;
}

/**
 * THE STANDARD HEADER — the one every document prints.
 *
 * `opts.title` renders the document's own name under the letterhead, which is
 * where the proforma this was modelled on puts it. `opts.meta` are label/value
 * pairs that print under the title rather than beside it, because a title
 * fighting a meta column for the same optical centre reads as two documents
 * stapled together.
 */
function standardHead(entity = {}, cfg = {}, opts = {}) {
  const lh = composed(entity, cfg, opts.doc || {});
  // The payment block may be dragged into the header; it still prints only on
  // a document that opts in (`opts.bank`), wherever it sits.
  const head = zoneHtml(lh.header.filter((b) => opts.bank || b.id !== "payment"), cfg);
  if (!opts.title) return head;
  const meta = (opts.meta || []).filter((m) => m && m[1]).map((m) => `<span class="mi">${
    t(typeof m[0] === "string" ? { fr: m[0], en: m[0] } : m[0], cfg.language)
  }${cfg.language === "fr" ? "\u00a0" : ""}: ${esc(m[1])}</span>`).join("");
  return head + docName(opts.title, opts.number || "", cfg, { ref: Boolean(opts.number) })
    + (meta ? `<div class="dmeta">${meta}</div>` : "");
}

/**
 * THE STANDARD FOOTER.
 *
 * `verify` is the {url, code, qrSvg} object from services/signatures/verify-link
 * and renders only when the document carries a signature and no seal on the
 * page is already carrying one (§3.12a: one QR per page). A non-object is
 * ignored rather than printed — it was once a "praxis:" custom-scheme string no
 * phone could resolve, printed under the words "Verify authenticity".
 *
 * `opts.bank` opts the payment block in. It is OFF by default and that is not
 * an oversight: a transit order is an authorisation to declare cargo, and
 * printing an account number on it hands the tenant's banking details to every
 * warehouse and border post the sheet passes through, for nothing.
 */
function standardFoot(entity = {}, cfg = {}, verify, opts = {}) {
  const lh = composed(entity, cfg, opts.doc || {});
  const list = lh.footer.filter((b) => opts.bank || b.id !== "payment");
  const left = zoneHtml(list, cfg);

  const custom = cfg.footer_text ? `<div class="ln">${esc(cfg.footer_text)}</div>` : "";
  const right = [opts.pageLabel, opts.provenance, opts.checkAt].filter(Boolean)
    .map((x) => `<div>${esc(x)}</div>`).join("");

  const v = verify && typeof verify === "object" && verify.code && cfg.show && cfg.show.qr ? verify : null;
  const vfy = v
    ? verifyBlock({ ...v, hint: `${opts.verifyAt ? esc(opts.verifyAt) : t({ fr: "Vérifiez sur", en: "Verify at" }, cfg.language)}${opts.hostLine ? "<br>" : " "}${esc(verifyHost(v))}` })
    : "";
  // A paper printed to be signed by hand carries its mark bottom-LEFT, away from the code to check (§8.3).
  const wet = cfg.show && cfg.show.qr ? printBarcode(cfg.wet_print, cfg) : "";

  return `<div class="sfoot">${wet}<div class="lft">${left}${custom}</div>${opts.beside || ""}`
    + `<div class="rgt">${right}</div>${vfy}</div>`;
}

/**
 * The millimetres the standard shell occupies, for the one-page fit model.
 *
 * Returns `{ head, foot, fixed, headScaling }`.
 *
 * ── Why `fixed` is the mark's MARGINAL height, not its height ──────────────
 * Not everything on the page scales with `--k`. The mark carries an explicit
 * height in millimetres (an <img> sized only by max-height contributes zero
 * width to a grid item in Chrome — see the CSS), so it is the same height at
 * k = 0.5 as at k = 1, and `fitScale` has to solve `budget = fixed + scaling·k`
 * with it on the fixed side.
 *
 * But the mark sits BESIDE the identity column, and a row costs the taller of
 * the two. On an entity with a long legal name and four identity lines the
 * identity column is already taller than the mark, and the mark then adds
 * nothing to the page — subtracting its full height would tell the solver it
 * has millimetres of unshrinkable content it does not have, and set the sheet
 * tighter than it needed to be for no reason.
 *
 * So the header is measured twice, with the mark and without it, and `fixed` is
 * the DIFFERENCE — exactly what the mark costs this page, which is its height
 * on a short letterhead and zero on a tall one. `headScaling` is the remainder,
 * the part that genuinely follows `--k`.
 *
 * This replaces the per-template `HEIGHT_MM.head` constant. That constant was
 * right on the day somebody measured it and became a lie the moment a tenant
 * added a footer line — which is the feature this rebuild ships, so the lie was
 * going to arrive on its own.
 */
function shellMm(entity = {}, cfg = {}, opts = {}) {
  const lh = composed(entity, cfg, opts.doc || {});
  const footList = lh.footer.filter((b) => opts.bank || b.id !== "payment");

  const headList = lh.header.filter((b) => opts.bank || b.id !== "payment");
  const head = blocks.measure(headList, "header");
  const headNoMark = blocks.measure(headList.filter((b) => b.id !== "logo"), "header");
  // The accent rule and its margin are hairlines either way and already counted
  // by `measure`; what is fixed here is only the mark's marginal contribution.
  const fixed = Math.max(0, Math.round((head - headNoMark) * 10) / 10);

  return {
    head,
    foot: blocks.measure(footList, "footer"),
    fixed,
    headScaling: Math.round((head - fixed) * 10) / 10,
  };
}

module.exports = {
  accentInk, esc, money, figure, dateFmt, withTimeZone, DEFAULT_TIME_ZONE, isoDecimals, decimalsOf, t, withBox, defaults, mergeCfg, words, wordsWithUnit, unitFor, CFA_WORDS,
  shell, tick, factsGrid, ruledBlock, pairRow, docName, signStrip, fitScale, sheetHeightMm, fitBudgetMm, FIT_FLOOR,
  sealBlock, sealsOrReserve, SEAL_MM, printBarcode, barcodeMm, formatPrintCode, verifyBlock, verifyHost, formatVerifyCode, watermark, watermarkFor,
  standardHead, standardFoot, shellMm, composed, zoneHtml, blocks,
};

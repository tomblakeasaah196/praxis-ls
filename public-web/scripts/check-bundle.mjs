#!/usr/bin/env node
/**
 * Post-build gate: the emitted chunk graph is acyclic, and the first-paint
 * payload is inside budget.
 *
 * ── WHY BOTH CHECKS LIVE IN ONE FILE ───────────────────────────────────────
 *
 * They are the two halves of the same decision. `vite.config.ts` keeps ONE
 * `manualChunks` bucket and splits everything else by route, because this app's
 * reason to exist as a third codebase is what a stranger downloads: a visitor who
 * came to check one shipment reference should not pay for the portal's three
 * terminal screens, and a portal user should not pay for the careers form.
 *
 * That design has three ways to fail, and none of them breaks the build:
 *
 *   1. A CYCLE. On 2026-08-04 the ERP shipped a circular chunk graph; one chunk
 *      read another's export before the binding was assigned, a top-level
 *      `createContext` threw during module evaluation — before React rendered —
 *      and production served a blank `<div id="root">`. Rollup WARNED and exited
 *      0. The fix that must not be attempted is a second manual bucket: two
 *      buckets import each other by construction. So the cycle check and the
 *      chunking strategy are asserted in the same gate, on the same file, so a
 *      change to one is reviewed next to the other.
 *   2. BUDGET DRIFT. A route that quietly stops being lazy (a static import of
 *      `portal-app` from the header, say) adds tens of kB to every first paint
 *      and looks identical in review. The number is the only thing that moves.
 *   3. AN UNBOUNDED DEFERRED PAYLOAD. The opposite mistake, and the one a
 *      capability-gated set piece invites: move the weight behind a dynamic
 *      import and the first-paint number stays green while the page grows a
 *      300 kB scene. Deferred is not free — a visitor who scrolls to the band
 *      downloads it. See DEFERRED_BUDGET_KB.
 *
 * ── WHAT IS MEASURED ──────────────────────────────────────────────────────
 *
 * The gzipped bytes of the files `dist/index.html` actually loads up-front: the
 * entry chunk, whatever it statically imports (which is how a lazy route ends up
 * in the payload by accident, and why the HTML's own link tags are the source of
 * truth rather than a filename pattern), and the stylesheet. Font files are
 * reported and NOT counted — they are subset per unicode-range and fetched
 * lazily, and folding them in would let a font swap hide a JS regression.
 *
 * Usage: node scripts/check-bundle.mjs   (after `npm run build`)
 */
import { readdir, readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(dirname, "..");
const DIST = path.join(ROOT, "dist");

/**
 * Read from vite.config.ts rather than assumed.
 *
 * This used to be `path.join(DIST, "assets")`. The moment `build.assetsDir` was
 * given a name of this app's own — it has to differ from the ERP's, or the mount
 * in src/server.js cannot claim it without breaking client/dist — this gate
 * started reporting "dist/assets not found" on a build that was perfectly fine,
 * which is the failure mode where a gate teaches people to ignore it.
 */
const ASSETS_DIR = (() => {
  const cfg = readFileSync(path.join(ROOT, "vite.config.ts"), "utf8");
  const m = cfg.match(/assetsDir:\s*"([^"]+)"/);
  return m ? m[1] : "assets";
})();
const ASSETS = path.join(DIST, ASSETS_DIR);

/** gzip -9-equivalent, which is what a browser actually receives. */
function gz(bytes) {
  return zlib.gzipSync(bytes, { level: 9 }).length;
}

const KB = (n) => (n / 1024).toFixed(1) + " kB";

/**
 * The budget, in gzipped kB, for the entry payload (JS + CSS).
 *
 * Measured at the time of writing: 40.6 (index) + 60.8 (vendor) + 11.9 (css)
 * = 113.3 kB. The cap was 128 kB — about 15 % of headroom, which is deliberately
 * small: it absorbs a dependency patch release or one new shared component, and
 * it cannot absorb a router, a query library or an icon pack. That is the point;
 * a budget with room to spare is a budget nobody will ever consult.
 *
 * ── RAISED ONCE, 128 → 131, AND WHAT THE STRANGER GETS FOR IT ─────────────
 *
 * The site header was rebuilt as a scroll- and pointer-reactive object: the
 * utility strip erodes through a dot mask instead of sliding, the bar deepens
 * its blur and casts a shadow as it condenses, one piece of ink travels between
 * nav items instead of seven backgrounds cross-fading, and the bottom hairline
 * became the page's reading position. It cost **2.4 kB gzip** — 1.2 kB of CSS
 * and 1.2 kB of JS — against 1.5 kB of headroom.
 *
 * This is the raise the header of this file warns about, so here is the working
 * rather than a number that quietly moved:
 *
 *   · IT IS NOT DRIFT. Failure mode 2 above is a route that stopped being lazy.
 *     The chunk graph is unchanged and every route is still split; this is new
 *     code, deliberately written, on a surface every single page renders.
 *   · WHAT WAS TRIED FIRST. The services panel — the largest new piece — is
 *     `React.lazy`, which returned 0.7 kB. Its stylesheet was measured
 *     separately at 335 bytes gzip and left in `index.css` on purpose: moving
 *     it to its own file would take it out of `check:contrast`, `check:motion`
 *     and `check:palette`, all three of which read that one file, and 335 bytes
 *     is not worth a hole in three gates. Its bespoke button, link and eyebrow
 *     rules were deleted in favour of `.btn-primary`, `.more-link` and
 *     `.micro`, which is a saving worth having for its own sake (guide §3.5)
 *     and returned very little here.
 *   · WHAT IS LEFT IS THE FEATURE. Cutting to fit would mean deleting about
 *     half of it. That is a product decision and not a budget one.
 *
 * 131 rather than 130: it restores roughly the 1.5 kB of headroom that existed
 * before, so the next person to add a shared component is refused by their own
 * change rather than by this one. Note the ratio this is defending is still
 * ~87 % vendor-and-framework — the next real win on this number is a dependency,
 * not another 300 bytes of stylesheet.
 *
 * ── THE HOLE THAT BULLET DESCRIBES IS CLOSED (O-13) ───────────────────────
 *
 * That second bullet is why this budget was raised rather than paid for, and it
 * was a correct call against the gates as they then were. It no longer holds:
 * `check:motion` and `check:contrast` walk every `.css` under `src/` now,
 * discovered rather than listed, so a stylesheet moved out of `index.css` stays
 * inside both. (`check:palette` was never in this hole — it walks `git ls-files`
 * and has always read every tracked `.css` in the app. Two gates, not three.)
 *
 * 335 bytes is small. What was blocked on it is not: per-route CSS splitting is
 * now unblocked, and that is the lever the next raise should be spent looking at
 * rather than on the budget.
 *
 * ── WHERE THE NEXT 8.4 kB IS, MEASURED RATHER THAN GUESSED (F-39) ─────────
 *
 * The entry carries BOTH translation dictionaries. Building with `fr` aliased to
 * `en` takes index from 52.7 to 44.3 kB gzip, so every visitor pays 8.4 kB — more
 * than 6 % of this whole budget, and nearly three times what the header cost —
 * for the language they are not reading.
 *
 * It is deliberately not done here, because splitting it naively LOSES. Await
 * the resolved dictionary in `main.tsx` and the saving becomes a serial request
 * the entry did not have before: about 8 kB against one round trip, which on the
 * connections this budget exists for is a wash at best. It pays only with a
 * `<link rel="modulepreload">` for the right dictionary in the server-rendered
 * head (`src/shared/http/public-head.js` already builds it and already knows the
 * request's language), so the two chunks are fetched in parallel. That is the
 * work; the measurement above is the reason it is worth doing, and it is where
 * the next raise should be refused and sent instead.
 *
 * ── RAISED A SECOND TIME, 131 → 131.5, AND WHAT THE STRANGER GETS ────────
 *
 * Website v2's PR 4 (the About page, the trust documents, the legal pages)
 * measured 0.7 kB on the entry against 0.4 kB of headroom.
 *
 *   · IT IS NOT DRIFT, AND THE PAGES ARE NOT IN IT. Every new page is a lazy
 *     route; its styles are `components/site/brand.css`, imported by those
 *     routes; its copy lives in five chunk-local `*-copy.ts` files registered
 *     when the chunk loads (the move `features/tracking/track-copy.ts` made);
 *     the homepage's logo band and the partners form are `React.lazy`. That
 *     took the attempt from 135.8 kB down to 131.3.
 *   · WHAT IS LEFT IS THE FOOTER. Impressum, privacy, Trust and Compliance and
 *     For Partners are links on every page, so their words are in the entry
 *     dictionary in both languages, with their Title Case entries. The
 *     Impressum link is not optional: § 5 DDG requires the notice to be
 *     immediately reachable from every page.
 *
 * Half a kilobyte, not a round number, so the headroom stays thin and the next
 * shared change is refused by its own cost. F-39 above is still where the real
 * saving is.
 *
 * ── A THIRD TIME, 131.5 → 131.8, FOR THE CHROME EVERY PAGE WEARS ─────────
 *
 * The owner's review of staging (25 Nov 2026) changed the parts of the site
 * that are on every page, which is the one thing a lazy route cannot hold:
 * the header turns see-through over every page's photograph (the restore that
 * keeps the Services menu and the phone drawer dark-on-white), the message
 * button is an icon with a tooltip, the footer lists the companies and the
 * published policies, and the not-found page, which the router imports
 * eagerly on purpose, has its photograph. Measured 277 bytes over 131.5.
 *
 * What was moved out first: every page hero draws its picture from
 * `page-hero-art.tsx`, a lazy chunk, so no route carries the picture renderer
 * or the photographs read on its first paint; the footer's companies,
 * policies, small print and social row, and their styles
 * (`footer-extras.css`), load after paint; the not-found photograph is lazy.
 * Three tenths of a kilobyte, so the headroom stays thin.
 *
 * ── A FOURTH TIME, 131.8 → 132.0, FOR A PAGE THAT IS NOT A STRANGER'S ──────
 *
 * The candidate's document upload page (14760, owner request 1 Dec 2026): a
 * recruiter asks an applicant for a diploma or an ID and the applicant gets a
 * private link to send them. The page itself is a lazy chunk (9.6 kB, its copy
 * in its own `documents-copy.ts`, out of the careers chunk); what the entry
 * gains is only what no lazy route can hold: one route in the router table
 * and its five Title Case label keys in `label-keys.generated.ts`. Measured
 * 108 bytes over 131.8 (131.905 kB). Nothing else on the first paint moved,
 * and the careers chunk went DOWN (16.5 → 16.0 kB) in the same change.
 *
 * ── A FIFTH TIME, 132.0 → 132.2, SO A STRANGER'S FAILURE IS HEARD ──────────────
 *
 * Until 08/12/2026 the public site and the portal reported nothing: no window
 * listeners, a crash screen that only wrote to the console, no stale-chunk
 * recovery, so a visitor who hit a white page after a deploy was a lost
 * enquiry nobody heard about (the fault audit of that day). The reporter in the
 * entry measured 1.4 kB over 132.0 against 109 bytes of headroom.
 *
 * What was moved out first: the whole reporter (lib/error-reporting.ts, 1.8 kB)
 * is a chunk of its own, fetched after first paint, and so is the stale-chunk
 * recovery and every report's wording. What the entry keeps is lib/report.ts:
 * one lazy import and three one-line hand-offs (a caught failure, the crash
 * screen, a lazy route's loader), plus the chunk's name in Vite's preload list.
 * Measured 127 bytes over 132.0 (132.124 kB). Two tenths, so the next shared
 * change still has to say why.
 */
const FIRST_PAINT_BUDGET_KB = 132.2;

/**
 * The DEFERRED budget — §5.6, and the thing that keeps a WebGL set piece honest
 * instead of unbounded.
 *
 * ── WHY THIS DID NOT EXIST UNTIL PR 3 ──────────────────────────────────────
 *
 * §5.6 specified it as PR 1 work and PR 1 did not ship it (see the guide's
 * §3.4, F-14). The omission mattered the moment §7.5 arrived: the whole
 * argument for a deferred, capability-gated scene is that it costs a visitor
 * who never sees it nothing, and "deferred" without a number is how a marketing
 * page acquires 300 kB of three.js that only ever loads on somebody else's
 * laptop.
 *
 * WHAT IS COUNTED: every emitted chunk that is NOT in the first-paint set.
 * That is deliberately the whole of the rest rather than a hand-maintained list
 * of "homepage" chunks — a list is a thing that goes stale silently, and the
 * budget is far enough above today's total that counting the portal and the
 * careers form too costs nothing and closes the loophole where a chunk is
 * excused by not being named.
 *
 * ── 220 → 221, FOR THE CAREERS PHOTO (14720) ──────────────────────────────
 *
 * By 27 Nov 2026 `main` sat 22 bytes under 220, so "far enough above today's
 * total" had stopped being true and the next feature on ANY public route would
 * fail here, whatever it was. The careers photo card and the role's photo band
 * cost about 0.6 kB, all of it deferred: the card markup and on-dark variants
 * in the careers route, the card scrim in the lazy `page-hero-art` chunk, and
 * five rules in page-hero.css (moved out of the entry stylesheet, which is why
 * the first-paint budget did NOT move). What a visitor gets for it is a role
 * that arrives with a photograph. One kilobyte, not a round number with room in
 * it: the point of this budget is that the next raise has to say why too.
 *
 * ── 221 → 224.2, FOR THE CANDIDATE'S UPLOAD PAGE (14760) ─────────────────
 *
 * A new public page, not growth in an existing one: the link a candidate gets
 * when a recruiter asks for a diploma, an ID or references, with one upload
 * per item, a preview, a percentage and a tick. Its chunk is 3.3 kB gzipped
 * (the page and its own `documents-copy.ts`); nothing else deferred moved, and
 * the careers chunk shrank because that copy was taken out of it. Sized to the
 * measured total plus two tenths, so the next feature still has to say why.
 *
 * ── 224.2 → 226.2, FOR THE REPORTER THAT LEFT THE ENTRY ─────────────────────
 *
 * The other half of the fifth first-paint raise above: the public reporter is
 * 1.8 kB gzipped and was moved OUT of the entry into a chunk of its own, so it
 * lands here instead. It is fetched at boot rather than on the first failure on
 * purpose: after a deploy the old chunk names are gone, and a reporter requested
 * only then would be gone with them. The portal's guarded parses (a proxy page
 * where JSON should be is a named, reported error rather than "Unexpected token
 * '<'" in the visitor's face) are the rest. Measured 226.0; two tenths over it.
 *
 * ── 226.2 → 227.6, FOR THE AUDITOR'S MESSAGES (SET-19) ──────────────────────
 *
 * A new portal page, not growth in an existing one: the owner replaced the
 * auditor's data room with a conversation in the company's Smart Comms, so an
 * auditor asks any member of staff by name and reads the answer, files and
 * voice notes included. The page reuses the client chat's bubbles, composer and
 * voice player rather than carrying its own; what it adds is the page, the
 * people picker, its API calls and its copy, about 1.2 kB gzipped inside the
 * portal chunk. Nothing on a public route moved. Measured 227.4; two tenths
 * over it.
 *
 * ── 227.6 → 228.3, FOR THE EMPLOYEE'S PAPERS PAGE (15280) ────────────────────
 *
 * A new public page, not growth in an existing one: the link an employee gets
 * when HR asks for a missing or expired paper (an ID card, a driving licence, a
 * work permit). It shares the candidate page's chunk, upload row and progress,
 * so what it adds is the staff variant of the page, its two API calls and its
 * copy, about 0.5 kB gzipped. Nothing on the first-paint path moved. Measured
 * 228.1; two tenths over it.
 *
 * ── 228.3 → 252.3, FOR THE ACCOUNT OPENING FORM (15620) ─────────────────────
 *
 * A new public feature, not growth in an existing one: a company opens a client
 * account online, in English, French or German, and signs it with an emailed
 * code. Its route (13.8 kB) is the page, its status timeline and its copy in
 * three languages, the German written once per tree as `legal-copy.ts` does;
 * its wizard (10.1 kB) loads after the title has painted and reuses the quote
 * wizard's stepper and draft, the portal's code entry and signature pad, and
 * the site's upload row, rather than carrying its own. Nothing a visitor of any
 * other page downloads moved. Measured 252.1; two tenths over it.
 *
 * ── 252.3 → 253.0, FOR A PAGE THAT SURVIVES A MISSING FILE (22/12/2026) ─────
 *
 * One stylesheet that did not arrive replaced a whole page with the crash
 * screen, which is what Bing's, OpenAI's and Meta's crawlers then read (six
 * faults in four days). The reporter's chunk now asks for the file again and
 * lets the page show (`recoverStyles`), and a piece inside a page that will not
 * load leaves the page standing without it (missing-piece.tsx): a visitor's
 * phone lost one small file of the header and got the crash screen in place of
 * the homepage. In this chunk because it is needed when nothing more can be
 * fetched. First paint and every route's own cost are where they were. Measured
 * 252.8; two tenths over it.
 *
 * ── 253.0 → 254.3, FOR A QUOTATION A CLIENT CAN READ ON A PHONE (22/12/2026) ──
 *
 * The client's quotation page shows the PDF's own pages. It framed the
 * document's HTML before, which on a phone dropped the quantity, VAT and amount
 * columns: a client could not read the prices they were asked to accept. The
 * server draws the pages, so no PDF reader is downloaded (that alone is half a
 * megabyte); what the route gains is the desk and its sheets
 * (`document-pages.tsx`, for any public page that shows a document), the total,
 * the contact's card, and their words in two languages. A quarter of a kilobyte
 * of it is not new: the page's Title Case labels left the entry, so the first
 * paint went down by as much. Measured 254.1; two tenths over it.
 *
 * ── 254.3 → 259.6, FOR AN ACCOUNT FORM EACH COMPANY MAKES ITS OWN (23/12/2026) ──
 *
 * The Account Opening Form asks what the company's own form asks (15750):
 * fields taken off or renamed, papers by country, and the company's questions
 * in six kinds, a date among them. All of it is in the form's own chunk, which
 * loads after the page has painted. The page itself went the other way: the
 * words of the form's steps, in three languages, now travel with the form, so
 * `/open-account` adds 10.9 kB to the first paint where it added 16.2. Nothing
 * else moved. Measured 259.4; two tenths over it.
 *
 * ── 259.6 → 259.7, FOR A SHIPMENT THAT ENDS BEFORE ITS LAST STAGE (23/12/2026) ──
 *
 * A file can be completed with stages not done, or cancelled (15758). The
 * tracking page and the portal both say so, and the tracking page names each
 * stage in the visitor's own language. No library came with it: a few
 * sentences in two languages and the rule that picks one, a tenth of a kilobyte
 * on each of the two. Measured 259.5; two tenths over it.
 *
 * ── 259.7 → 264.1, FOR LISTS IN THE TENANT'S COLOURS (24/12/2026) ──
 *
 * A form's choices opened the browser's own list, and on a phone the system's:
 * a black panel in another typeface over a branded page. The site now draws the
 * list itself (components/ui/select-list.tsx), with a search box when it is
 * long. No library came with it. It is fetched after the page has painted, and
 * the contact form's bot check now is too, so that page adds 16.8 kB to the
 * first paint where it would have added 17.5, and the quote page adds what it
 * did. Measured 263.9; two tenths over it.
 *
 * ── 264.1 → 271.6, FOR A PORT FOUND AS IT IS TYPED (24/12/2026) ─────────────
 *
 * A sea or an air quote request chooses its ports from a library of the world's.
 * What a visitor gets for it is an answer before the network's: on a slow 3G line
 * a question to the server is half a second away, so the field holds the 200
 * busiest ports and ranks them itself, with the rules the server uses
 * (`@praxis/shared` rules/place-search). 3.4 kB is that ranking and the asking,
 * 2.6 kB the field and its words in two languages, and only a sea or an air
 * request downloads either. The address search left the quote page's first load at
 * the same time (1.6 kB, now a chunk of its own), so that page went from 17.0 kB
 * to 16.4 kB. The portal's picker shares the ranking and gained 0.3 kB. First
 * paint is where it was. Measured 271.4; two tenths over it.
 *
 * ── 271.6 → 274.9, FOR WHAT AIR FREIGHT IS PRICED ON (24/12/2026) ────────────
 *
 * How many packages and how big, on the website's form and the portal's
 * (E2E-19): `package-sizes`, 2.5 kB with its arithmetic and its words in two
 * languages, loaded only by somebody sending goods by air. The rest is the two
 * forms' wiring and the portal showing the packages back. Measured 274.7; two
 * tenths over it.
 *
 * ── 274.9 → 276.9, FOR A CERTIFIED CONVERSATION'S PROOF (25/12/2026) ─────────
 *
 * Somebody handed a printed conversation as evidence scans its QR code and
 * lands on the verify page: who took part, the period, how many messages, and
 * whether the PDF in their hand is the one that was issued. The file is
 * compared in their own browser and never sent. All of it is in `verify-page`,
 * its words in two languages included, and no library came with it. Only a
 * visitor with a code to check downloads it, and first paint kept to its own limit.
 * Measured 276.7; two tenths over it.
 *
 * ── 276.9 → 278.4, FOR A CERTIFIED COPY OF EMAILS, CHECKED (25/12/2026) ──────
 *
 * The code printed on a certified copy opens the page every printed code opens,
 * and that page now also compares a PDF with the one issued. What a visitor gets
 * for it is the answer a dispute turns on: is this file the one the company
 * issued. It is the list of emails, the upload's progress and nothing else:
 * every word on it comes from the server and the comparison is made there.
 * Loaded only by somebody opening a printed code. Measured 278.2; two tenths
 * over it.
 *
 * ── 278.4 → 280.9, FOR THE PAGE WHERE A CLIENT SIGNS (26/12/2026) ────────────
 *
 * A signing link opened the staff app, so a client met its sign-in screen
 * (SIG-04). The page is on the website now: `sign-page`, 7.9 kB with its words
 * in two languages, and `drawn-mark`, 1.6 kB, the area to sign in, fetched while
 * the reader types the code they were sent. The rest is the wiring. The document
 * is shown by the viewer the quotation page already had, and no library came
 * with it. Only somebody holding a signing link downloads any of it, and first
 * paint is under its own limit. It costs about 10 kB; the portal's own quote
 * form left the same day (POR-01) and gave 8 of them back, which is why the
 * limit moves by so little. Measured 280.7; two tenths over it.
 *
 * ── 280.9 → 281.6, FOR A MILESTONE'S DOCUMENT IN THE PORTAL (27/12/2026) ─────
 *
 * A client opens or saves the document the team put on a step of their
 * shipment (MIL-2). It is one row on that step, and the few lines that open a
 * file in a tab, or save it where a phone refuses the tab. No library came with
 * it, only a signed-in client downloads it, and first paint is untouched.
 * The comments a client may write as they sign a delivery note (DEL-05) came the
 * same night: one box on the signing page. Measured 281.5 with both.
 *
 * ── 281.6 → 281.9, FOR PAPERS AND WEBSITES IN ONE LANGUAGE (27/12/2026) ──────
 *
 * LAN-01 to LAN-03: where the admin console allows a company one language, the
 * signing page, the account opening form, the page a printed code opens and the
 * Impressum are in it, and offer no other. Each learns it in a line or two and
 * together they weigh about 0.2 kB; no word and no library came with it.
 * Measured 281.7 with all three rows and the milestone's document above; two
 * tenths over it.
 *
 * ── 281.9 → 282.3, FOR A WORKER THAT IS ASKED FOR AGAIN (29/12/2026) ─────────
 *
 * One dropped download of the portal's service worker left that page with no
 * offline page and no notifications, and was filed as a fault (8ad684bf). It is
 * tried again now, by the staff app's rule, which this app has to hold a copy
 * of. About 0.4 kB in the portal's own chunk, with no library: only somebody at
 * the portal downloads it, and first paint is untouched. Measured 282.1; two
 * tenths over it.
 *
 * ── 282.3 → 283.1, FOR AN ANSWER THAT IS PROVED (01/01/2027) ─────────────────
 *
 * Refusing a paper, and sending back the copy signed by hand, now take a name
 * and an emailed code, as signing does (SIG-30, SIG-33): the link is in the
 * mailbox of everybody in copy. The step is one component for both, and room for
 * it was made by sharing what the signing page and the quotation page each had
 * of their own, so the total was still under the old limit. The quotation page
 * was not: it went to 18.0 kB, over what one route may add. What it asks after
 * the client has accepted, with its calendar and its ports, is a file of its own
 * now (`quotation/shipment-step.tsx`), fetched once they have. Whoever opens a
 * quotation waits for 14.8 kB in place of 18.0; the cut itself, and words that
 * compress less well apart, cost 0.8 kB here. Measured 282.9; two tenths over it.
 *
 * ── 283.1 → 283.6, FOR A CLIENT'S OWN PLACES ─────────────────────────────────
 *
 * On the portal, the quote request offers the places a client's goods were
 * collected from and delivered to before, ahead of the map search. It is the same
 * field with one more list in it, no library, and it loads with the quote form.
 * Measured 283.4; two tenths over it.
 */
const DEFERRED_BUDGET_KB = 283.6;

/**
 * What ONE route adds to the first paint: its own lazy chunk, plus everything
 * that chunk statically imports which the entry has not already loaded.
 *
 * ── WHY THE ROUTE'S OWN COST AND NOT THE TOTAL — F-18 ─────────────────────
 *
 * A visitor waits for the SUM: React cannot commit a lazy route until the route
 * chunk has arrived too, so the total is the honest number and it is the one
 * printed. It is the wrong thing to put a budget on, because it is already
 * budgeted — every kilobyte the entry gains shows up in all twelve route totals
 * at once, so a single entry regression would redden twelve rows and none of
 * them would be the cause. FIRST_PAINT_BUDGET_KB owns that failure.
 *
 * What nothing owned, which is exactly what F-18 said, is the route's own
 * contribution. `marketing-page` went from 5.5 kB to 11.9 kB across PR 3 with
 * every gate green. So the delta is what is capped here, and the two budgets
 * are then independent: one number moves for one reason.
 *
 * ── THE NUMBER ────────────────────────────────────────────────────────────
 *
 * The worst route today is `marketing-page` at 12.3 kB — the homepage, which
 * legitimately carries the most. 16 kB is about 30 % over that: enough for a
 * band or a form, not enough for a library.
 *
 * It is calibrated against a real defect rather than picked. Turning this check
 * on found `services-page` at 16.3 kB, because it imported the whole quote
 * wizard statically for a form two screens below the fold — so this budget
 * fails on the bug it was written for, and passes at 10.0 kB once
 * `quote-band.tsx` defers it.
 *
 * ── RAISED ONCE, 16 → 16.5, FOR EVERY PAGE'S OWN TITLE ───────────────────
 *
 * The share cards (25 Nov 2026) gave every page a tab title and description
 * from the same Link Previews wording as its WhatsApp card, through one hook,
 * `lib/use-share-meta.ts`: a 0.6 kB chunk every route imports. Its words are
 * NOT in it (a dynamic import fetches them after the page has mounted), and it
 * is not in the entry, which had 0.3 kB of headroom. `quote-page` was already
 * at 15.5 kB, so it alone went 0.1 kB over. Half a kilobyte, so the headroom
 * stays thin and the next route that grows is refused by its own cost.
 *
 * ── RAISED AGAIN, 16.5 → 17, FOR CODE TWO WIZARDS SHARE ──────────────────
 *
 * The Account Opening Form (15620) reuses the quote wizard's `Stepper` and
 * `use-wizard-draft` rather than copying them. Shared by two lazy routes, the
 * two modules left `quote-wizard`'s chunk for one of their own: the same bytes,
 * one more file, and 0.4 kB of compression the split loses. `quote-page` sat at
 * exactly 16.5 kB, so it went over by that overhead alone, with nothing added to
 * what its visitor sees. A copy of each module would have kept the number and
 * cost the codebase two places to fix every bug. Half a kilobyte again, so the
 * next route that grows is still refused by its own cost.
 *
 * ── RAISED AGAIN, 17 → 17.5, FOR THE QUESTION AIR FREIGHT IS PRICED ON ───
 *
 * An air request now asks how many packages and how big (E2E-19): the desk had
 * to telephone for both before it could price anything. The question, its
 * arithmetic and its words load when an air request reaches the step; what
 * stays in `quote-page` (at 16.96 kB before) is the wiring and the two hints
 * that stop speaking of containers to somebody shipping by air, 0.35 kB.
 */
const ROUTE_OWN_BUDGET_KB = 17.5;

/**
 * Static `import`/`export ... from` specifiers only. A DYNAMIC import() is not an
 * edge for this purpose: it resolves after the importing module has finished
 * evaluating, so a cycle through one cannot produce the undefined-binding read
 * this check exists to catch. Route-level code splitting relies on exactly that
 * property, and flagging those edges would make the gate unusable.
 */
const STATIC_IMPORT =
  /(?:^|[;}\s])(?:import|export)\s*(?:[\w*{},\s$]*?\s*from\s*)?["'](\.\/[^"']+\.js)["']/g;

function findCycle(graph) {
  const state = new Map();
  const stack = [];

  function walk(node) {
    if (state.get(node) === "done") return null;
    if (state.get(node) === "visiting")
      return [...stack.slice(stack.indexOf(node)), node];
    state.set(node, "visiting");
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      const cycle = walk(next);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(node, "done");
    return null;
  }

  for (const node of graph.keys()) {
    const cycle = walk(node);
    if (cycle) return cycle;
  }
  return null;
}

async function main() {
  if (!existsSync(ASSETS)) {
    console.error(
      `✗ ${path.relative(process.cwd(), ASSETS)} not found — run \`npm run build\` first.`,
    );
    process.exit(1);
  }

  const files = (await readdir(ASSETS)).filter((f) => f.endsWith(".js"));
  if (files.length === 0) {
    console.error(
      `✗ No JS chunks in dist/${ASSETS_DIR} — the build produced nothing to check.`,
    );
    process.exit(1);
  }

  // ── 1. the graph ──
  const graph = new Map();
  const sources = new Map();
  for (const file of files) {
    const source = await readFile(path.join(ASSETS, file), "utf8");
    sources.set(file, source);
    const edges = new Set();
    for (const [, specifier] of source.matchAll(STATIC_IMPORT)) {
      const target = path.basename(specifier);
      if (target !== file && files.includes(target)) edges.add(target);
    }
    graph.set(file, edges);
  }

  const cycle = findCycle(graph);
  if (cycle) {
    console.error(
      `✗ Circular chunk graph in dist/${ASSETS_DIR} — this ships a blank page.\n`,
    );
    console.error(`    ${cycle.join("\n  → ")}\n`);
    console.error(
      "  One chunk reads another's exports before they are assigned, which throws",
    );
    console.error(
      "  during module evaluation — before React renders, so no ErrorBoundary",
    );
    console.error("  catches it and the reader sees nothing at all.");
    console.error(
      "\n  Do NOT resolve this by adding a second manualChunks bucket; keep the",
    );
    console.error(
      "  single `vendor` bucket in vite.config.ts and split by route instead.",
    );
    process.exit(1);
  }

  // ── 2. the first-paint payload, from what index.html loads ──
  const html = await readFile(path.join(DIST, "index.html"), "utf8");
  const referenced = new Set(
    [...html.matchAll(/["'/.]*([\w.-]+\.(?:js|css))["']/g)].map((m) => m[1]),
  );
  const entry = [...referenced].filter((f) => f.endsWith(".js"));
  if (!entry.length) {
    console.error(
      "✗ dist/index.html references no JS — the build is not an app.",
    );
    process.exit(1);
  }

  // Follow the entry's STATIC imports transitively: those load in the same tick.
  const upFront = new Set();
  const queue = [...entry];
  while (queue.length) {
    const name = queue.shift();
    if (upFront.has(name)) continue;
    upFront.add(name);
    const src = sources.get(name);
    if (!src) continue;
    for (const [, spec] of src.matchAll(STATIC_IMPORT)) {
      const target = path.basename(spec);
      if (files.includes(target)) queue.push(target);
    }
  }
  const cssFiles = [...referenced].filter((f) => f.endsWith(".css"));

  const rows = [];
  let total = 0;
  for (const name of [...upFront, ...cssFiles]) {
    const p = path.join(ASSETS, name);
    if (!existsSync(p)) continue;
    const bytes = await readFile(p);
    const g = gz(bytes);
    total += g;
    rows.push(`    ${name.padEnd(34)} ${KB(g).padStart(9)} gzip`);
  }

  /* ── 2b. the CRITICAL PATH PER ROUTE — F-18 ──────────────────────────────
   *
   * The number above counts the entry, its static imports and the CSS. That is
   * correct as far as it goes and it is not what a visitor waits for: every
   * page here is a `React.lazy` route, so React cannot commit anything until
   * that route's chunk — and everything IT statically imports — has also
   * arrived. The route chunk is the last link of the critical chain.
   *
   * F-18 measured the consequence: PR 3 took `marketing-page` from 5.5 kB to
   * 11.9 kB on the wire while the reported first paint stayed comfortably
   * green. A route chunk could grow without limit and nothing said so.
   *
   * ── THE ROUTES ARE READ FROM THE ROUTER, NOT GUESSED FROM CHUNK NAMES ────
   *
   * The build emits shared chunks too (`card`, `pill`, `corridor-webgl`), and
   * counting each as "a route" would be noise around the handful of numbers
   * that mean something. `router.tsx`'s own `import("@/features/…")` specifiers
   * are the list — derived, so a route added tomorrow is measured, which is the
   * same rule `route-entrances.test.tsx` follows for the same reason.
   */
  const routerSrc = await readFile(
    path.join(ROOT, "src", "app", "router.tsx"),
    "utf8",
  );
  const routeStems = [
    ...new Set(
      [...routerSrc.matchAll(/import\(\s*["']@\/features\/[^"']*?\/([\w-]+)["']\s*\)/g)].map(
        (m) => m[1],
      ),
    ),
  ];

  /**
   * Routes that are NOT a stranger's first paint, with the reason.
   *
   * The budget is a statement about what a visitor who followed a link waits
   * for, on a phone, on a metered connection. The portal is a signed-in
   * application behind a login: its audience has already decided to be here,
   * and holding it to a first-impression budget measures the wrong thing.
   */
  const NOT_FIRST_PAINT = {
    "portal-app": "a signed-in application behind a login, not a stranger's first paint",
  };

  /** A route's own chunk plus everything it statically imports that the entry
   *  has not already loaded. */
  function routeCost(stem) {
    const head = files.find(
      (f) => f.startsWith(`${stem}-`) && f.endsWith(".js") && !upFront.has(f),
    );
    if (!head) return null;
    const seen = new Set();
    const queue = [head];
    while (queue.length) {
      const name = queue.shift();
      if (seen.has(name) || upFront.has(name)) continue;
      seen.add(name);
      const src = sources.get(name);
      if (!src) continue;
      for (const [, spec] of src.matchAll(STATIC_IMPORT)) {
        const target = path.basename(spec);
        if (files.includes(target) && !upFront.has(target)) queue.push(target);
      }
    }
    return { head, chunks: seen };
  }

  const criticalRows = [];
  const over = [];
  let worst = { name: null, own: 0, critical: 0 };
  for (const stem of routeStems.sort()) {
    const cost = routeCost(stem);
    if (!cost) continue;
    let own = 0;
    for (const name of cost.chunks) {
      const full = path.join(ASSETS, name);
      if (existsSync(full)) own += gz(await readFile(full));
    }
    const critical = total + own;
    const exempt = NOT_FIRST_PAINT[stem];
    criticalRows.push(
      `    ${stem.padEnd(20)} ${String(cost.chunks.size).padStart(2)} chunk(s) ` +
        `${KB(own).padStart(9)} own → ${KB(critical).padStart(9)} critical` +
        (exempt ? `  — exempt: ${exempt}` : ""),
    );
    if (exempt) continue;
    if (own > worst.own) worst = { name: stem, own, critical };
    if (own > ROUTE_OWN_BUDGET_KB * 1024) over.push({ stem, own });
  }

  console.log(
    "\nPer route — what the route ADDS, and what the visitor therefore waits for:",
  );
  console.log(criticalRows.join("\n"));
  if (worst.name) {
    console.log(
      `    ${"WORST".padEnd(20)} ${" ".repeat(11)}${KB(worst.own).padStart(9)} own` +
        ` → ${KB(worst.critical).padStart(9)} critical` +
        `  (${worst.name}, budget ${ROUTE_OWN_BUDGET_KB} kB own)`,
    );
  }

  const fonts = (await readdir(ASSETS)).filter((f) => f.endsWith(".woff2"));
  let fontTotal = 0;
  for (const f of fonts) fontTotal += gz(await readFile(path.join(ASSETS, f)));

  const budget = FIRST_PAINT_BUDGET_KB * 1024;
  console.log("First paint (entry + its static imports + css):");
  console.log(rows.join("\n"));
  console.log(
    `    ${"TOTAL".padEnd(34)} ${KB(total).padStart(9)} gzip  (budget ${FIRST_PAINT_BUDGET_KB} kB)`,
  );
  console.log(
    `    ${"fonts, not counted".padEnd(34)} ${KB(fontTotal).padStart(9)} gzip  (${fonts.length} files, subset by unicode-range)`,
  );

  /* Both budget checks report before either exits, so one run tells you
     everything that is over rather than the first thing. */
  let overBudget = false;

  const routeBudget = ROUTE_OWN_BUDGET_KB * 1024;
  for (const { stem, own } of over) {
    console.error(
      `\n✗ The ${stem} route adds ${KB(own)} to the first paint — ` +
        `${KB(own - routeBudget)} over the ${ROUTE_OWN_BUDGET_KB} kB budget.\n` +
        "  F-18: React cannot commit a lazy route until that route's chunk and\n" +
        "  everything it statically imports have arrived, so this is time a visitor\n" +
        "  spends looking at nothing — on top of the entry, not instead of it.\n" +
        "  The usual cause is a static import of something below the fold: check\n" +
        "  what this route imports that the page does not need to render. See\n" +
        "  `components/site/quote-band.tsx` for the shape of the fix, or say in the\n" +
        "  commit message what the stranger gets for the extra kilobytes.",
    );
    overBudget = true;
  }

  if (total > budget) {
    console.error(`\n✗ Over budget by ${KB(total - budget)}.`);
    console.error(
      "  Usual causes, in order: a route stopped being lazy (a static import of a",
    );
    console.error(
      "  feature module from a shared component), or a new dependency in the entry",
    );
    console.error(
      "  graph. Check `git diff -- src/app/router.tsx` first; the fix is almost",
    );
    console.error(
      "  never to raise this number, and if it is, say in the commit message what",
    );
    console.error("  the stranger gets for the extra kilobytes.");
    overBudget = true;
  }

  if (overBudget) process.exit(1);

  // ── 3. the deferred payload ──
  const deferred = files.filter((f) => !upFront.has(f));
  const deferredRows = [];
  let deferredTotal = 0;
  for (const name of deferred) {
    const g = gz(await readFile(path.join(ASSETS, name)));
    deferredTotal += g;
    deferredRows.push([name, g]);
  }
  deferredRows.sort((a, b) => b[1] - a[1]);

  console.log(`\nDeferred (${deferred.length} chunks, none on the first-paint path):`);
  for (const [name, g] of deferredRows.slice(0, 8)) {
    console.log(`    ${name.padEnd(34)} ${KB(g).padStart(9)} gzip`);
  }
  if (deferredRows.length > 8) {
    console.log(`    ${`… and ${deferredRows.length - 8} smaller`.padEnd(34)}`);
  }
  console.log(
    `    ${"TOTAL".padEnd(34)} ${KB(deferredTotal).padStart(9)} gzip  (budget ${DEFERRED_BUDGET_KB} kB)`,
  );

  if (deferredTotal > DEFERRED_BUDGET_KB * 1024) {
    console.error(
      `\n✗ Deferred payload over budget by ${KB(deferredTotal - DEFERRED_BUDGET_KB * 1024)}.`,
    );
    console.error(
      "  A chunk being lazy is not the same as it being free: a visitor who reaches",
    );
    console.error(
      "  the band that loads it still downloads it, usually on the connection this",
    );
    console.error(
      "  app's budget exists for. The usual cause is a rendering or animation",
    );
    console.error(
      "  library pulled in for one set piece — check what the newest dynamic",
    );
    console.error("  import() drags with it before raising this number.");
    process.exit(1);
  }

  const edgeCount = [...graph.values()].reduce((n, e) => n + e.size, 0);
  console.log(
    `\n✓ ${graph.size} chunks, ${edgeCount} static edges, acyclic; first paint is ${(
      (total / budget) *
      100
    ).toFixed(0)}% of budget.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

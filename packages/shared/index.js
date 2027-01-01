"use strict";
/**
 * @praxis/shared — the single definition of "valid" for payloads that cross
 * the API/client boundary. See README.md in this directory for why it is
 * CommonJS, why Zod is a peer dependency, and how to add a schema.
 */
// Zod 3's default wording on the Zod 4 this package runs on, installed once for every schema below
// (see zod-messages.js for why validation messages are product copy and must not change).
require("./zod-messages");
const common = require("./schemas/common");
const finalInvoice = require("./schemas/final-invoice");
const journalEntry = require("./schemas/journal-entry");
const clientMaster = require("./schemas/client-master");
const supplierMaster = require("./schemas/supplier-master");
const partyCommon = require("./schemas/party-common");
const partySignatory = require("./schemas/party-signatory");
const partyConfig = require("./schemas/party-config");
const entityCommon = require("./schemas/entity-common");
const siteSettings = require("./schemas/site-settings");
const siteBrand = require("./schemas/site-brand");
const callSummary = require("./schemas/call-summary");
const groupCall = require("./schemas/group-call");
const chatCleanUp = require("./schemas/chat-clean-up");
const dictionaryPosting = require("./schemas/dictionary-posting");
const expenseRate = require("./schemas/expense-rate");
const carrier = require("./schemas/carrier");
const access = require("./schemas/access");
const moduleNames = require("./data/modules");
const recordModules = require("./data/record-modules");
const clientPortal = require("./schemas/client-portal");
const conversationCertificate = require("./schemas/conversation-certificate");
const compliance = require("./schemas/compliance");
const ledger = require("./rules/ledger");
const marks = require("./rules/marks");
const stageShares = require("./rules/stage-shares");
const containerNumber = require("./rules/container-number");
const customsRegime = require("./rules/customs-regime");
const entityRoute = require("./rules/entity-route");
const linkDetect = require("./rules/link-detect");
const mentionDetect = require("./rules/mention-detect");
const notificationInterrupt = require("./rules/notification-interrupt");
const notificationEmailDefault = require("./rules/notification-email-default");
const workSchedule = require("./rules/work-schedule");
const quickPin = require("./rules/quick-pin");
const kpiRoles = require("./rules/kpi-roles");
const dictionarySibling = require("./rules/dictionary-sibling");
const previewLinks = require("./rules/preview-links");
const packageSizes = require("./rules/packages");
const rounding = require("./rules/rounding");
const lineMoney = require("./rules/line-money");
const coverage = require("./rules/coverage");
const siteLanguages = require("./rules/site-languages");
const paperLanguages = require("./rules/paper-languages");
const paperSubjects = require("./rules/paper-subject");
const officeRegion = require("./rules/office-region");
const pwaDesign = require("./pwa-design");
const countries = require("./data/countries");
const currencies = require("./data/currencies");
const timezones = require("./data/timezones");
const legalForms = require("./data/legal-forms");
const taxRegimes = require("./data/tax-regimes");
const shippedNames = require("./data/shipped-names");
const incoterms = require("./data/incoterms");
const serviceScope = require("./rules/service-scope");
const quoteEngine = require("./rules/quote-engine");
const placeSearch = require("./rules/place-search");
const quotePorts = require("./rules/quote-ports");
const doorPlace = require("./rules/door-place");
const doorPlaceSchemas = require("./schemas/door-place");
const emailDomain = require("./rules/email-domain");
const printedLogo = require("./rules/printed-logo");
const systemEmail = require("./rules/system-email");
const quoteRequest = require("./schemas/quote-request");
const lead = require("./schemas/lead");
const costingRequest = require("./schemas/costing-request");
const mailCopy = require("./schemas/mail-copy");
const workspaceTask = require("./schemas/workspace-task");
const myNote = require("./schemas/my-note");
const clientApplication = require("./schemas/client-application");
const treasuryTransfer = require("./schemas/treasury-transfer");
const quotation = require("./schemas/quotation");
const filePaper = require("./schemas/file-paper");
const emailWindow = require("./schemas/email-window");
const invoicePackage = require("./schemas/invoice-package");
const fileClosing = require("./schemas/file-closing");
const lateMilestones = require("./rules/late-milestones");
const search = require("./schemas/search");
const websiteMessages = require("./schemas/website-messages");
const transitionActions = require("./rules/transition-actions");
const billWithoutOrder = require("./rules/bill-without-order");
const deliveryProof = require("./rules/delivery-proof");
const orderWithoutRequest = require("./rules/order-without-request");
const purchaseOrder = require("./schemas/purchase-order");
const paperBoxes = { ...require("./rules/paper-boxes"), ...require("./schemas/paper-boxes") };
const depositAsked = require("./rules/deposit-asked");
const depositInvoice = require("./schemas/deposit-invoice");
const hrDiscipline = require("./schemas/hr-discipline");
const employeeLeaving = require("./schemas/employee-leaving");
const help = require("./schemas/help");
const featureSurvey = require("./schemas/feature-survey");
const branding = require("./schemas/branding");
const routeAccess = require("./guide/access");

// Named `exports.x =` assignments, NOT `module.exports = { x }`.
//
// Both are identical to Node, so the API is unaffected — but the client is
// BUNDLED, and cjs-module-lexer (which esbuild and Rollup both use to discover
// a CommonJS module's named exports) cannot see through the object-literal
// form. With `module.exports = { … }` the bundlers found no named exports at
// all: `vite build` failed with `"finalInvoice" is not exported by
// packages/shared/index.js`, and in dev the import silently resolved to
// `undefined` — a form arrived at with no validation and a blank screen when
// zodResolver was handed it. See client/config/shared-alias.ts.
exports.common = common;
exports.finalInvoice = finalInvoice;
exports.journalEntry = journalEntry;
exports.clientMaster = clientMaster;
exports.supplierMaster = supplierMaster;
// Nested master-data resources shared by both masters (contacts, addresses,
// banks, documents, registrations, beneficial owners).
exports.partyCommon = partyCommon;
exports.partySignatory = partySignatory;
// Per-tenant field-requirement policy applied on top of the shape schemas.
exports.partyConfig = partyConfig;
// Nested resources owned by a CORPORATE ENTITY (people & shareholding, contacts,
// addresses, registrations, establishments). Deliberately separate from
// partyCommon — same mechanism, different meaning. See schemas/entity-common.js.
exports.entityCommon = entityCommon;
// Website settings — theme, social links, partners, credentials, the group
// About, leadership and an entity's public story. Shared because every one of
// them is a FORM: the settings screen must refuse exactly what the API refuses,
// or a tenant learns their colour was invalid from a 422 after pressing Save.
exports.siteSettings = siteSettings;
exports.siteBrand = siteBrand;
// The call summary contract (guide §4.10): the API parses the provider's JSON
// with it, the caller's screen renders and edits the stored draft with it.
// Shared because the draft is EDITED before it is sent — a shape the client
// believes legal and the API refuses is a draft nobody can send.
exports.callSummary = callSummary;
// What a page sends about a group call: start, join, leave, add, lock, host.
exports.groupCall = groupCall;
// "Clean Up and Send" in a chat: which messages it is offered on, and what the
// API accepts. Shared so the button never appears on a message it would refuse.
exports.chatCleanUp = chatCleanUp;
// The AI-suggested OHADA posting of a dictionary line (meeting 6, F3): the API
// parses the model's answer and the wizard's request with it, the wizard sends
// the provenance it saves with. One shape, so a suggestion the screen shows is
// one the API will take.
exports.dictionaryPosting = dictionaryPosting;
// An expense rate and its VAT basis (meeting 6, F4): the rate dialog previews
// "72 700 TTC = 60 964 HT at 19,25 %" with htFromTtc and the API stores the HT
// it computes with the same function — one division, so the saved rate is the
// one the dialog showed.
exports.expenseRate = expenseRate;
exports.carrier = carrier;
// The client portal's staff-side forms (tenant review 29 Sep 2026, PR 1):
// "Request from client", Accept with the fields a KYC document is filed with,
// and "Send by email" on a team message. Shared because the Accept dialog must
// ask for exactly the fields the API refuses an accept without.
exports.clientPortal = clientPortal;
// Print and Authenticate: a conversation certified as evidence. Shared because
// the dialog and the API must agree on what one certificate can hold.
exports.conversationCertificate = conversationCertificate;
// Compliance flags (Vault › Compliance Flags): Waive with a reason, Request by
// email, Approve and Send back a file that came back. Shared because each
// dialog must refuse what the API refuses, in the same words.
exports.compliance = compliance;
// entity_ref → the screen that shows it. Shared because the API stamps
// `notification.link_url` from it at write time and the client resolves it
// again at draw time for every row written before that column existed.
exports.entityRoute = entityRoute;
// What in a message body is a link. Shared because the API decides which URLs to
// spend a fetch on and what to store, and the client decides what is clickable —
// two copies disagree and the visible failure is a message with nothing to click.
exports.linkDetect = linkDetect;
// Who a chat message names with an @. Shared because the API decides who is
// notified (a mention breaks mute) and the bubble decides what is drawn as a
// name chip; two copies would chip a name nobody was told about.
exports.mentionDetect = mentionDetect;
// Which notifications may interrupt — sound, hold the banner, vibrate.
// Shared because the API stamps it onto the push payload, the socket
// listener uses it to decide whether to make a noise, and the Preferences
// matrix draws the default from it for a user who has set none.
exports.notificationInterrupt = notificationInterrupt;
// Which categories email by default (the tasks opt-out exception to email's
// opt-in rule). Shared for the same reason the interrupt rule is: the API
// hands the default to the EMAIL preference read, and the Preferences matrix
// draws its checkbox from it — two callers, one answer, no drift.
exports.notificationEmailDefault = notificationEmailDefault;
// What a Quick PIN is and which ones are refused. Shared because the API refuses
// a weak PIN at registration and My security says so as the user types — two
// lists disagree, and the visible failure is a 422 after pressing Save.
exports.quickPin = quickPin;
// The KPIs Praxis ships, by role. Shared because the API proposes them and the
// client must know which names are Praxis's own, to say them in French.
exports.kpiRoles = kpiRoles;
// One service, several fulfilment modes (débours / own cost / deposit / own
// service): the mode each direction stands for, the one question a picker asks,
// the preset for a context and the mismatch guard. Shared because the API
// stamps the mode and presets Suggest, and every picker draws the question and
// the guard from the same table (meeting 6, F2).
exports.dictionarySibling = dictionarySibling;
exports.previewLinks = previewLinks;
exports.packageSizes = packageSizes;
// An amount, whole in its currency: francs, or cents (E2E-83). Shared because
// the screen shows the total the server stores, the paper prints and the ledger
// posts, and one of them rounding another way is one franc nobody can explain.
exports.rounding = rounding;
exports.lineMoney = lineMoney;
// Loans and bank credits (BIL-11): what each kind is, its interest and its
// repayment table. Shared because the total to repay a person reads before
// saving is the one the books will hold.
exports.loan = require("./rules/loan");
// A loan as it is recorded, received and followed: the Financing form and the API
// parse with the same shapes.
exports.financing = require("./schemas/financing");
// "Where it operates" (meeting 6, 3.5): what a complete coverage row is, and
// which stored rows name a place in another country (Libreville under GB).
// Shared because the Story tab blocks the save with the same answer the API
// refuses with, and the API flags stored rows with the rule the tab explains.
exports.coverage = coverage;
// Which language a tenant's website REQUIRES (website v2, 25 Nov 2026): English
// only by default, French opt-in. Shared because the API refuses a bilingual
// field without it and every website settings screen marks the same field.
exports.siteLanguages = siteLanguages;
// The four families of papers and the languages a company may print them in
// (LAN-01). Shared because the API decides with it and every screen that offers
// a language asks the same question before it draws the choice.
exports.paperLanguages = paperLanguages;
// The subject of every email about a paper, in the three styles a company picks
// from (LAN-04).
exports.paperSubjects = paperSubjects;
// Canonical ISO country reference (code, name, phone, currency, per-jurisdiction
// registration requirements) — the API, the seed and the client picker's source.
/*
 * design/palette.js and design/color.js are DELIBERATELY NOT re-exported here,
 * and will stay that way until PR 2 of doc/PUBLIC_WEB_EXPERIENCE_GUIDE.md wires
 * both sides to them.
 *
 * Two reasons, and the second is the one that matters:
 *
 *   1. `check:schemas` requires every domain on this object to be imported by
 *      BOTH the API and the client. The palette engine is imported by neither
 *      yet — its consumers arrive with the theme endpoint and the appearance
 *      preview — so listing it here would be claiming a contract that does not
 *      exist, and the gate is right to fail it.
 *   2. This entry point pulls Zod and the ISO country and currency tables.
 *      public-web has ~11 kB of gzipped headroom in its first-paint budget and
 *      must import `@praxis/shared/design/palette` by deep path, which needs
 *      nothing from here. Re-exporting would advertise the expensive path as
 *      the normal one.
 */
exports.countries = countries;
// Canonical ISO 4217 currency reference (code, name, symbol, decimals, numeric,
// and the countries that use each). The currency module enriches tenant rows
// from it and the Smart Currency Picker searches it — by country too. See
// data/currencies.js.
exports.currencies = currencies;
// Canonical IANA tzdb catalogue — all geographic zones plus UTC. Deprecated
// names are search aliases only, so every picker stores one modern identifier;
// API validators consume the same catalogue through schemas/common.js.
exports.timezones = timezones;
// ISO 20275/GLEIF v1.6 plus the verified OHADA Phase-1 supplement. Country-aware
// picker, API and persisted reference validation all consume this one catalogue.
exports.legalForms = legalForms;
// Cameroon tax regimes (REEL, SIMPLIFIE, LIBERATOIRE, FRANCHISE, NORMAL, FORFAIT) —
// the picker, the API schema and the migration all read from one file.
exports.taxRegimes = taxRegimes;
// The French of the names Praxis ships in a company's own lists: document types,
// client and supplier categories. The screens and the Excel templates say them.
exports.shippedNames = shippedNames;
// NOTE: expectedRegistrations() lives in ./data/registrations.js as a ready
// module but is deliberately NOT re-exported here yet. `check:schemas` requires
// every index export to be consumed by BOTH the API and the client; the two
// consumers (the create form and the backend registration validator) land in
// PR3-B, and this export is wired up there — exporting it now would trip the
// gate as an unused "third definition".
// Domain INVARIANTS, not shape. See rules/ledger.js for why they are not a
// Zod refinement.
exports.ledger = ledger;
// How a chain's stages share the time: the screen shows what the server will keep.
exports.stageShares = stageShares;
// Not a Zod schema either — the marks & numbers FORMAT, which must stay
// byte-identical to the legacy generator because five printed documents read
// the string it produces. Nobody types it: the API fills it from the containers,
// or from the packages where there is none, and the client previews the same
// answer while the form is open. See rules/marks.js.
exports.marks = marks;
// A container number and its check digit (ISO 6346): the file's containers window,
// the API and the mailbox read one rule.
exports.containerNumber = containerNumber;
// How a customs regime is written ("IMP (IM4) Home Use", the CAMCIS code first)
// and which way its goods go: the pickers, the file, the transit order's page and
// its emails say it the same way.
exports.customsRegime = customsRegime;
// The lists every form picks from (Operating Standards, MOD-84): the page refuses
// exactly what the API refuses.
exports.standardList = require("./schemas/standard-list");
// The containers of a file: the window refuses exactly what the API refuses, and
// says it under the box it is about.
exports.fileContainers = require("./schemas/file-containers");
// Extra charges on a sea import (MOD-28): the rate cards of a shipping line and
// of a port, and what can be asked of the calculation. The rates window refuses
// exactly what the API refuses.
exports.extraCharge = require("./schemas/extra-charge");
// The Learning library: topics, regions, and what an edition needs before it is
// published. The console and the Library's Learning tab ask the same questions.
exports.reference = require("./schemas/reference");

// Finding typed words in a page's text: the server and the reader count alike.
exports.findWords = require("./rules/find-words");
// Not a Zod schema — the shared *resolution* of the installed-app design (see
// pwa-design.js). It crosses the same boundary for the same reason: the API
// renders the home-screen PNG from it and the client renders the preview.
exports.pwaDesign = pwaDesign;
// The working week per day (worked / hours / on-site or remote). The employee
// form draws it, the API validates it, and both print the contract's line
// through summarise() — so `employee.working_hours` cannot drift from the grid.
exports.workSchedule = workSchedule;
// Incoterms 2020 (tenant review, meeting 6, PR 2): the eleven terms, their
// names, and which four are sea-only. It was written out four times and the
// copies disagreed; the API, the staff form and every service type's own list
// read this one. The website and the portal get it through the API.
exports.incoterms = incoterms;
// Where a service type sits in a quote request: its card (transport_mode) and
// its flow (from territory), plus the key ladder that defaults the card. The
// service-type form suggests a card from it and the API stores and serves it.
exports.serviceScope = serviceScope;
exports.quoteEngine = quoteEngine;
exports.placeSearch = placeSearch;
exports.quotePorts = quotePorts;
// A place of collection or delivery: which fields ask for one, and what is never
// offered there. The API, the file forms and the website read the same answer.
exports.doorPlace = doorPlace;
exports.doorPlaceSchemas = doorPlaceSchemas;
// Which office a client of the portal asks for, as a region (27/12/2026): the
// API offers and refuses by it, and the request panel names the choice.
exports.officeRegion = officeRegion;
// Which part of an email says who the sender works for — and the public
// webmail domains where it says nothing. The API matches a requester to a
// client with it; the quote-request form explains why it did not suggest one.
exports.emailDomain = emailDomain;
// Which logo prints: the company record's own, then Appearance's (LAN-05).
exports.printedLogo = printedLogo;
// The System Email sender: is it an address, which address does a From carry,
// and does it match the SMTP sign-in. The API falls back to the sign-in and
// warns on Test with it; the System Email form pre-fills and checks with it.
exports.systemEmail = systemEmail;
// Quote request payloads for all three doors — the desk, the portal and the
// public website — so "a valid request" is one definition (meeting 6, PR 2).
exports.quoteRequest = quoteRequest;
// The company row of Sales & CRM (lean revamp, PR 2): capture with its one
// required contact way and dated next step, the duplicate check's query, the
// Done write, Archive and Make Client. The capture form and the API parse with
// the same shapes (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.2).
exports.lead = lead;
// Costing requests (ENG-04): Sales asks Operations to price a request.
exports.costingRequest = costingRequest;
// Certified copies of emails: what the window sends and the API accepts.
exports.mailCopy = mailCopy;
exports.workspaceTask = workspaceTask;
// My Notes: what a note may hold and how its lines are read. Shared because the
// window shows a note's first line, its stars and its ticked boxes before the
// save has landed, and the API stores those same answers.
exports.myNote = myNote;
// The Account Opening Form B2B (owner, 18/12/2026): the answers a company signs
// to become a client, the register and tax rules by country, and the staff
// settings. The API parses with it and serves the rules to the website, which
// does not depend on this package (public-web D-1).
exports.clientApplication = clientApplication;
// Treasury transfers (Transact restructure §7.2): the draft, its moves and the
// receipt count, one definition for the Transfers screen and the API.
exports.treasuryTransfer = treasuryTransfer;
// Quotations (meeting 6, PR 4): "Create quotation" on a costing, the per-
// document family order, Settings › Commercial's target margin, and a client
// declining in the portal. Shared because the costing sheet must offer the
// button on exactly the statuses the API prices from, and the settings form
// must refuse exactly the margin the API refuses.
exports.quotation = quotation;
// The papers of an operations file that go to the client (MOD-30, MOD-32):
// approved, then sent from their own page.
exports.filePaper = filePaper;
// From, the conversation and the people in copy of every other email window (MAI-40).
exports.emailWindow = emailWindow;
// The supporting bills of a final invoice and the package a client is sent
// (BIL-05): shared because the page refuses exactly what the API refuses.
exports.invoicePackage = invoicePackage;
// Closing an operations file and completing its milestones: the reason, the
// document or why there is none, and what completes a milestone by itself.
exports.fileClosing = fileClosing;
// Which roles hear of late milestones ("Also Tell"): ticked in the Scheduling
// Policy window, read by the twice-daily scan.
exports.lateMilestones = lateMilestones;
// Search that finds everything (meeting 6, PR 4 — G5): the /search query the
// palette sends and the API validates, the ONE synonym list both read (the
// palette to match pages, the API to read "facture 0042" as a type hint), and
// the accent fold both compare with — the same table as 14382's search_fold().
exports.search = search;
exports.websiteMessages = websiteMessages;
// Which grant a status change asks for, by target state: mounted by the routes
// and read by the screens, so a button and its route cannot disagree.
exports.transitionActions = transitionActions;
// Why a supplier's bill has no purchase order (BIL-06): the reasons the form
// offers, and the ones the API accepts.
exports.billWithoutOrder = billWithoutOrder;
exports.deliveryProof = deliveryProof;
exports.orderWithoutRequest = orderWithoutRequest;
// Purchase orders: what writing, moving and reopening one take.
exports.purchaseOrder = purchaseOrder;

// What every paper prints to be signed, and the number it goes by (SIG-08).
exports.paperBoxes = paperBoxes;
// The deposit a pro forma asks for (BIL-01): the window, the server and the paper read one rule.
exports.depositAsked = depositAsked;
// Deposit invoices (BIL-01): what issuing one takes, checked the same by the window and the API.
exports.depositInvoice = depositInvoice;
// HR discipline (tracker I-07): the sanction types offered, which ones wait for
// the CEO, the default answer deadline and the case stage. Shared because the
// Discipline tab says "needs approval" on exactly the sanctions the API holds.
exports.hrDiscipline = hrDiscipline;
// End Employment (22/12/2026): the reasons the dialog offers and what it sends.
// Shared because Discipline opens the dialog on a reason by link, and the page
// prints the stored code back in words.
exports.employeeLeaving = employeeLeaving;
// Access levels (4 Dec 2026, tracker I-01): No Access, View, Work, Approve,
// Full, as named sets of the nine permission ticks. Shared because the API
// writes a level and the role screen reads a grant back as one: two copies of
// the sets disagree, and the visible failure is a family that says Work over
// a grant the server reads differently.
exports.access = access;
// What every permission is called and what it opens (08/12/2026): the screen
// names, in English and French, that the access editor shows and the server
// lays over platform.module_catalogue. One copy, so the two cannot drift.
exports.moduleNames = moduleNames;
// The module each kind of record belongs to (30/12/2026). The route that tells a
// record's details asks for this module's right to approve, and the pages offer
// them to the same people.
exports.recordModules = recordModules;
// The Help Center (doc/HELP_CENTER.md §9): what the client may ask the help API
// and the tree it receives, already cut to the reader. Shared because the
// panel's search box must refuse exactly what POST /help/search refuses.
exports.help = help;
// Feature Feedback (platform 0149): a short questionnaire about one feature,
// written in the console and answered on Support & Feedback. Shared because the
// answer form must refuse exactly what POST /support/surveys/:id/responses refuses.
exports.featureSurvey = featureSurvey;
// "May this reader open that URL?": the two lists of the shell's route rules
// that are data (own-account pages, record-granted pages) and the server's twin
// of canOpenRoute, which cuts the guide to its reader. The client's
// route-access.ts imports the lists, so the shell and the server cannot drift.
exports.routeAccess = routeAccess;
// Appearance and Login Screen (audit AP-02, 15/12/2026): what a colour and a
// corner radius may be, the one default primary and the sign-in layout default.
// Shared because Save must refuse exactly what PUT /branding refuses, under the
// field, instead of a blank primary button for everyone.
exports.branding = branding;
// Document Numbering (audit DN-01..DN-16, decisions D4 and D5, 15/12/2026): a
// numbering scheme (Code, Padding, Reset, Separator; the prefix is each
// company's), a series' starting number, and the one formatter. Shared because
// the screen's preview must be the number the server will issue.
exports.numbering = require("./schemas/numbering");
// Outflows (Transact restructure §6, TRX-50 to TRX-56): the four families and
// their sub-families in English and French, and what Finance sends to
// reclassify one line. Shared because the screen must offer exactly the pairs
// the API accepts.
exports.outflow = require("./schemas/outflow");
// The client's optional shipment answers on the quotation link (E2E-37,
// 17/12/2026): the link page and the API take the same shape.
exports.shipmentStart = require("./schemas/shipment-start");

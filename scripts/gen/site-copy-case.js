"use strict";
/**
 * LABEL or PROSE — every `site.*` and `portal.*` key, classified. The ONE
 * maintained list behind the Title Case standard.
 *
 * ── THE STANDARD (owner decision D5, tenant review of 29 Sep 2026) ─────────
 *
 * Every LABEL renders in Title Case, in English AND in French: nav and footer
 * links and column titles, buttons and calls to action, page and section
 * headings (the hero headline included), eyebrows, card titles, tabs, form
 * field labels, pills and status chips — "Our Work", "Client Portal",
 * "Request a Quote"; "Nos Réalisations", "Portail Client", "Demander un
 * Devis". The client portal's chrome follows the same rule.
 *
 * PROSE stays exactly as written: sentences and paragraphs, hints,
 * placeholders, toasts and status lines, error messages, legal text, alt text
 * and screen-reader labels — and anything that is DATA rather than words
 * (a filename, a sample reference, a value code compares, a quick-reply chip
 * whose words are sent as the message).
 *
 * The rule is applied at RENDER by one i18next post-processor
 * (public-web/src/lib/label-case.ts) using `titleCase` from
 * packages/shared/text/title-case.js — the financial dictionary's function,
 * unchanged. No string in a dictionary is retyped, so a tenant's own override
 * from the copy editor is cased by the same path, and a tenant who chooses
 * "Label capitalisation: As written" (Website › Theme) gets the words exactly
 * as typed. The staff ERP (client/) is out of scope.
 *
 * ── HOW TO READ AND EDIT THIS FILE ──────────────────────────────────────────
 *
 * Keys are grouped by section: `site.<section>` / `portal.<section>`, and the
 * portal's top-level leaves under `portal`. Each section is either
 *
 *   - `LABEL` or `PROSE` — every key in it, present and future, is that kind;
 *   - `{ LABEL: [...], PROSE: [...] }` — each key below the section, by its
 *     path relative to the section. An array index is written `*`
 *     (`items.*.t`), so a new card in a list is classified with its siblings.
 *
 * Adding a key? Put it in one of the two lists. `npm run check:i18n`
 * (public-web) FAILS on a key this file does not classify, and on an entry
 * that names no key — so no new label escapes the standard and no stale entry
 * outlives its string. Then run `node scripts/gen/gen-site-copy-catalogue.js`:
 * it writes the LABEL sets the site and the portal load at runtime, and its
 * `--check` gate fails CI when they are stale.
 *
 * Deciding? A string a person READS AS A NAME for something — what to click,
 * where they are, what a field or column is called — is a LABEL. A string they
 * read as a statement is PROSE, even when it is short ("Sent — thank you").
 * A heading written as a full sentence with its full stop ("Your CV is on
 * file.") is a statement. A key that ends a split headline (`titleAccent`,
 * `taglineAccent`) continues its `…Main`, so its first word is cased as the
 * middle of a phrase, not the start of one ("The People Behind" + "the
 * Freight").
 */
const LABEL = "LABEL";
const PROSE = "PROSE";

const CASES = {
  "portal": {
    LABEL: [
      "setPasswordTitle", "brandFallback",
    ],
    PROSE: [
      "offline",
    ],
  },
  "portal.account": {
    LABEL: [
      "editName", "nameTitle", "nameLabel", "addName", "security", "device",
      "thisDevice", "lastSeen", "signOutDevice", "deviceOutTitle", "preferences",
      "language", "theme", "light", "dark", "auto", "signOut", "signOutForget",
      "signOutTitle", "forgetTitle", "portal",
    ],
    PROSE: [
      "nameBody", "nameSaved", "deviceOut", "forgetBody",
    ],
  },
  "portal.ask": {
    LABEL: [
      "title", "short", "aboutStep", "aboutThis", "chatInstead", "yourQuestion",
      "addDetail", "send", "yours", "question", "reply", "status.OPEN",
      "status.IN_PROGRESS", "status.RESOLVED",
    ],
    PROSE: [
      "quick.when", "quick.needMe", "quick.faster", "quick.other", "sent",
    ],
  },
  "portal.audit": {
    LABEL: [
      "title", "readOnly", "until", "search", "from", "to", "loadMore", "system",
    ],
    PROSE: [
      "searchHint", "none", "noMatch",
    ],
  },
  // An auditor's questions to staff (SET-19).
  "portal.auditorChat": {
    LABEL: [
      "title", "ask", "searchPeople", "formerStaff", "attachment",
    ],
    PROSE: [
      "askTitle", "noPeople", "none", "noneHint", "pick", "nothingYet", "you",
      "emptyTitle", "emptyHint",
    ],
  },
  "portal.bill": {
    LABEL: [
      "toPay", "nothingDue", "ivePaid", "pay", "inReviewCount", "howToPay", "holder",
      "account", "iban", "swift", "filter", "tab.open", "tab.paid", "tab.payments",
      "allClear", "noPaid", "noProofs", "invoice", "invoices", "dueWhen", "wasDue",
      "state.DUE", "state.OVERDUE", "state.PART_PAID", "state.PAID",
      "state.IN_REVIEW", "state.CANCELLED", "leftToPay", "total", "paidAmount", "creditedAmount",
      "inReviewAmount", "issued", "dueOn", "lines", "docs.title", "docs.count", "docs.all", "docs.show", "docs.hide",
      "docs.about", "proof.SUBMITTED", "proof.CONFIRMED", "proof.REJECTED",
    ],
    PROSE: [
      "overdueAmount", "howToPayHint", "ofTotal", "receiptFile",
      "docs.shared", "docs.downloadOne", "docs.info", "docs.zipName",
    ],
  },
  "portal.chat": {
    LABEL: [
      "open", "title", "send", "emptyTitle", "team", "thisShipment", "untag",
      "general", "shipment", "all", "newAbout", "pickShipment", "noShipments", "you",
      "unread", "earlier", "newMessages", "aboutStage", "removeStage", "attach",
      "aboutQuotation", "removeAbout",
      "takePhoto", "photosFiles", "location", "locationLabel", "sendLocation",
      "openMap", "record", "recording", "sendVoice", "deleteVoice", "play", "pause",
      "viewPhoto", "photo", "downloadOriginal", "kind.IMAGE", "kind.FILE",
      "kind.VOICE", "kind.LOCATION",
    ],
    PROSE: [
      "placeholder", "caption", "emptyHint", "retry", "generalHint", "sending",
      "sent", "seen", "removeFile", "tooMany", "locating", "locationPlaceholder",
      "locationOff", "locationFailed", "micOff", "micUnsupported", "download",
    ],
  },
  "portal.common": {
    LABEL: [
      "back", "close", "notNow", "retry", "seeAll", "cancel", "save", "next",
      "download", "pdf", "copy", "copied", "clear", "calendar",
    ],
    PROSE: [
      "loading", "datePlaceholder",
    ],
  },
  "portal.docs": LABEL,
  "portal.err": PROSE,
  "portal.home": {
    LABEL: [
      "greet.morning", "greet.afternoon", "greet.evening", "hello.morning",
      "hello.afternoon", "hello.evening", "needsYou", "glance", "onTheMove", "toPay",
      "toSend", "moving", "shortcuts",
    ],
    PROSE: [
      "noneMoving", "allClear",
    ],
  },
  "portal.install": {
    LABEL: [
      "title", "button", "done", "howLabel", "iosTitle", "inAppChrome",
    ],
    PROSE: [
      "hint", "ios1", "ios2", "ios3", "inAppTitle", "inAppAndroidHint", "inAppIos1",
      "inAppIos2", "inAppOther",
    ],
  },
  "portal.kind": LABEL,
  "portal.mode": LABEL,
  "portal.nav": {
    LABEL: [
      "home", "shipments", "quotes", "requests", "quotations", "billing", "documents",
      "account", "messages",
    ],
    PROSE: [
      "label",
    ],
  },
  "portal.answer": {
    LABEL: [
      "validUntil", "accept", "acceptSign", "decline", "declineTitle", "declineNote",
      "awaitingCount", "review", "sign.step1", "sign.step2", "sign.codeLabel",
      "sign.resend", "sign.how", "sign.card.STAMP", "sign.card.DRAWN", "sign.name",
      "sign.role", "sign.draw", "sign.clear", "sign.aboutTitle", "sign.submit",
      "sign.signedBy", "sign.verify",
    ],
    PROSE: [
      "acceptBody", "sign.sending", "sign.sentTo", "sign.resent", "sign.rolePlaceholder",
      "sign.about",
    ],
  },
  "portal.noAccess": {
    LABEL: [
      "title",
    ],
    PROSE: [
      "hint",
    ],
  },
  "portal.notify": {
    LABEL: [
      "title", "thisDevice", "switchLabel", "test", "email", "push", "topic.MESSAGES",
      "topic.REQUESTS", "topic.QUOTES", "topic.BILLING", "topic.PROPOSALS",
      "topic.SHIPMENTS", "infoTitle", "blockedTitle",
    ],
    PROSE: [
      "state.on", "state.off", "state.blocked", "state.unsupported",
      "state.installFirst", "state.unconfigured", "turnedOn", "turnedOff", "testSent",
      "testNone", "saved", "infoLabel", "info1", "info2", "info3", "blockedHow",
    ],
  },
  "portal.offer": {
    LABEL: [
      "none", "quotation", "answers",
      "status.SENT", "status.ACCEPTED", "status.REJECTED", "status.EXPIRED",
      "status.CONVERTED", "switchRequests", "switchQuotations", "back", "details",
      "service", "route", "incoterm", "validUntil", "paymentTerms", "onReceipt",
      "request", "file", "pricing", "ttc", "download", "ask",
      "acceptTitle", "declineSend",
    ],
    PROSE: [
      "sub", "noneHint", "awaiting", "daysAfterInvoice", "accepted", "declined",
      "declinedTitle", "signAgree",
    ],
  },
  "portal.passkey": {
    LABEL: [
      "offerTitle.face", "offerTitle.touch", "offerTitle.hello", "offerTitle.finger",
      "turnOn", "label.face", "label.touch", "label.hello", "label.finger",
    ],
    PROSE: [
      "offerBody", "on.face", "on.touch", "on.hello", "on.finger", "off",
      "thisDevice",
    ],
  },
  "portal.pay": {
    LABEL: [
      "step1", "step2", "step3", "progress", "which", "amount", "how", "method.BANK",
      "method.MOBILE_MONEY", "method.CASH", "method.CHEQUE", "wallet", "otherWallet",
      "when", "day.today", "day.yesterday", "day.other", "reference", "txId",
      "chequeNo", "note", "send",
    ],
    PROSE: [
      "oneCurrency", "moreThanPicked", "sent",
    ],
  },
  "portal.place": {
    LABEL: [
      "search", "clear", "change", "recent", "popular", "matches", "world",
      "searchWorld", "useTyped", "none", "results", "kind.SEAPORT", "kind.AIRPORT",
      "kind.TERMINAL", "kind.RAIL_TERMINAL", "kind.BORDER_POST", "kind.WAREHOUSE",
      "kind.INLAND", "kind.CITY", "kind.ADDRESS", "kind.OTHER",
    ],
    PROSE: [
      "nonePick",
      "worldNote", "searchingWorld", "searching", "useTypedHint", "typed",
      "unavailable", "failed",
    ],
  },
  "portal.quote": {
    LABEL: [
      "unnamed",
      "request", "new", "none", "step1", "step2", "step3", "from", "to",
      "sameAsLast", "likeShipment", "describe", "fill", "filledPill", "route.pol", "route.pod", "route.aol", "route.aod",
      "route.collection", "route.collectionAdd", "route.delivery",
      "route.deliveryAdd", "route.doorToDoor", "route.withCollection",
      "route.withDelivery", "incoterm", "notSure", "what", "weight", "send",
      "stage.NEW", "stage.CONTACTED", "stage.MEETING", "stage.QUOTED", "stage.WON",
      "stage.LOST",
      "stepStorage", "stepDocs", "detail.title", "detail.loading", "detail.scope",
      "detail.weight", "detail.packages", "detail.volume", "detail.documents", "detail.document", "detail.progress",
      "detail.answer",
    ],
    PROSE: [
      "describeHint", "filling", "filled", "route.portHint", "route.airportHint",
      "route.placeHint", "route.collectionAddHint", "route.deliveryAddHint",
      "route.doorHint", "route.remove", "whatHint", "sent", "errCargo", "docCount",
      "detail.toBeDetermined", "detail.noDocuments", "detail.added",
      "detail.waiting",
    ],
  },
  "portal.req": {
    LABEL: [
      "status.OPEN", "status.REJECTED", "status.SUBMITTED", "status.ACCEPTED",
      "status.CANCELLED", "due", "upload", "answer", "again", "replace",
      "replaceTitle", "send", "sendAnswer", "sentBack", "fromTeam", "yourAnswer",
    ],
    PROSE: [
      "sent", "acceptedHint", "reviewHint",
    ],
  },
  "portal.setPassword": {
    LABEL: [
      "title", "new", "confirm", "cta", "badLinkTitle",
    ],
    PROSE: [
      "sub", "mismatch", "badLink", "rule.length", "rule.upper", "rule.lower",
      "rule.digit", "rule.symbol",
    ],
  },
  "portal.share": {
    LABEL: [
      "title", "short", "what", "more", "other", "which", "noShipment", "file",
      "note", "send",
    ],
    PROSE: [
      "sent",
    ],
  },
  "portal.ship": LABEL,
  "portal.signin": {
    LABEL: [
      "title", "eyebrow", "taglineMain", "taglineAccent", "trackLink", "openAccount", "whatsInside",
      "email", "continue", "usePassword", "emailMeCode", "welcomeBackNamed",
      "welcomeBack", "keep", "checkEmail", "codeLabel", "resend", "passwordTitle",
      "password", "signIn", "forgot", "back", "showPassword", "hidePassword",
      "bio.face", "bio.touch", "bio.hello", "bio.finger",
    ],
    PROSE: [
      "sub", "themeDark", "themeLight", "feature.track", "feature.documents",
      "feature.send", "feature.pay", "feature.chat", "feature.team", "accessNote",
      "emailPlaceholder", "notYou", "keepHint", "codeSent", "digit", "resendIn",
      "checking", "resetSent",
    ],
  },
  "portal.team": {
    LABEL: [
      "title", "invite", "inviteTitle", "name", "access", "scope.ALL",
      "scope.OPERATIONS", "scope.BILLING", "makeAdmin", "admin", "sendInvite",
      "invited", "you", "remove", "removeTitle",
    ],
    PROSE: [
      "nameHint", "scopeHint.ALL", "scopeHint.OPERATIONS", "scopeHint.BILLING",
      "adminHint", "inviteSent", "saved", "removeBody", "removed",
    ],
  },
  "portal.upload": {
    LABEL: [
      "takePhoto", "chooseFile", "complete", "remove",
    ],
    PROSE: [
      "preparing", "sending", "was", "badType", "tooBig", "unreadable",
    ],
  },
  "site.about": {
    LABEL: [
      "title", "titleMain", "titleAccent", "founded", "hq", "storyKicker",
      "storyTitle", "mission", "vision", "messageKicker",
      "messageTitle", "timelineKicker", "timelineTitle", "timelineYear",
      "peopleKicker", "peopleTitle", "readBio", "linkedin", "networkKicker",
      "networkTitle", "networkPlaces", "entityFocus", "entityCoverage",
      "entityAddress", "entityPeople", "proofKicker", "proofTitle",
      "credentialsTitle", "credentialRef", "credentialIssued", "credentialValid",
      "membershipsTitle", "clientsTitle", "carriersTitle",
    ],
    PROSE: [
      "sub", "linkedinOf", "portraitAlt", "networkLead", "networkLabel",
      "entityCoverAlt", "carriersLead", "markAlt",
    ],
  },
  // PR 4 (14660): the brand layer.
  "site.brand": {
    LABEL: [
      "memberNumber", "requestQuote", "talkToUs", "forPartners", "downloadPdf",
      "phone", "email",
    ],
    PROSE: ["clientsCaption", "memberOf"],
  },
  "site.aboutPage": LABEL,
  "site.partnersPage": {
    LABEL: [
      "title", "eyebrow", "officesTitle", "contactsTitle", "membershipsTitle", "formTitle",
    ],
    PROSE: ["sub", "formLead"],
  },
  "site.trust": {
    LABEL: [
      "title", "eyebrow", "policiesTitle", "legalTitle",
      "membershipsTitle", "version", "effective", "approvedBy", "published",
      "allDocuments", "language",
    ],
    PROSE: ["sub", "notFound"],
  },
  // The `de` strings are the Impressum's German legal wording, the same in both
  // dictionaries, and are never re-cased.
  "site.legal": {
    LABEL: [
      "impressum", "privacy", "company", "registeredOffice", "representedBy",
      "register", "registerCourt", "vatId", "contact", "phone", "email", "website",
      "responsible", "disputes",
    ],
    PROSE: [
      "impressumLead", "disputesText", "pending",
      "de.impressum", "de.lead", "de.company", "de.registeredOffice", "de.representedBy",
      "de.register", "de.registerCourt", "de.vatId", "de.contact", "de.phone", "de.email",
      "de.website", "de.responsible", "de.disputes", "de.disputesText", "de.pending",
    ],
  },
  "site.announce": LABEL,
  // The candidate's document upload page (14760).
  "site.candidateDocs": {
    LABEL: ["title", "choose", "send", "received", "replace"],
    PROSE: [
      "hello", "introRole", "intro", "due", "formats", "sending", "allDone",
      "allDoneNote", "gone", "goneNote", "test",
      // The same page for an employee's papers link (15280).
      "staffIntroEmployer", "staffIntro", "sentBack", "staffAllDone", "staffAllDoneNote", "staffGoneNote",
    ],
  },
  "site.careers": {
    LABEL: [
      "title", "titleMain", "titleAccent", "list", "empty", "quietCta",
      "openCta", "openFormTitle", "openWanted", "openSubmit", "alertTitle",
      "alertEmail", "alertName", "alertCta", "unsubTitle", "cultureTitle",
      "cultureMore", "apply", "lookingFor", "back", "published",
      "applyTitle", "fullName", "email", "phone", "address", "experience",
      "expectedSalary", "portfolio", "coverNote", "cv", "optional", "submit",
      "anotherRole", "moreTitle",
    ],
    PROSE: [
      "sub", "emptyHint", "quietNote", "openLead", "openWantedHint", "openSentTitle",
      "openSentCv", "openSentNoCv", "openSentNote", "alertLead", "alertSending",
      "alertSentTitle", "alertSentNote", "alertConsent", "unsubBusy", "unsubDone",
      "unsubNote", "closeNote", "closed", "closedHint", "testPosting", "salaryFrom",
      "salaryUpTo", "years", "coverHint", "cvHint", "sending",
      "sentTitle", "sentCv", "sentNoCv", "sentNote", "err", "limited", "moreLead",
      "fileTypeWord",
    ],
  },
  "site.chrome": {
    LABEL: [
      "skip", "language", "themeLight", "themeDark", "menu", "closeMenu",
      "portalEntry",
    ],
    PROSE: [
      "toEnglish", "toFrench",
    ],
  },
  "site.contact": {
    LABEL: [
      "title", "kicker", "titleMain", "titleAccent", "bandCta", "otherTitle",
      "offices", "officesTitle", "phone", "email",
      "otherGo", "subject",
      "type", "typeGeneral", "typePartnership", "typeCareers", "typeMedia", "message",
      "send", "promise.*.t", "attach",
    ],
    PROSE: [
      "sub", "bandLead", "otherTrack", "otherPortal",
      "otherQuote", "sending", "sent", "err", "limited", "promise.*.d", "attachTypes",
    ],
  },
  "site.message": {
    LABEL: [
      "open", "title", "close", "email", "next", "change", "body", "details", "name",
      "company", "phone", "attach", "send", "sentTitle", "sentRef", "copy", "copied",
      "another",
    ],
    PROSE: [
      "emailPlaceholder", "emailInvalid", "writingAs", "bodyPlaceholder", "attachTypes",
      "sending", "sentCopy", "limited", "err",
    ],
  },
  "site.upload": {
    LABEL: [
      "complete", "remove",
    ],
    PROSE: [
      "preparing", "sending", "was", "badType", "tooMany", "totalTooBig", "unreadable",
    ],
  },
  "site.corridor": {
    LABEL: [
      "eyebrow", "title",
    ],
    PROSE: [
      "sub", "subAbstract", "figureLabel", "figureLabelAbstract", "present", "files",
      "tilt",
    ],
  },
  "site.crash": {
    LABEL: [
      "title", "reload", "home",
    ],
    PROSE: [
      "hint",
    ],
  },
  // Link previews. A page's share title names the page (LABEL); its sentence
  // is a statement (PROSE). The site name is PROSE so it prints exactly as the
  // tenant spells their brand, capitals and all.
  "site.share": {
    LABEL: [
      "homeTitle", "aboutTitle", "servicesTitle", "insightsTitle", "trackTitle",
      "quoteTitle", "contactTitle", "careersTitle", "partnersTitle", "trustTitle",
      "portfolioTitle", "verifyTitle",
    ],
    PROSE: [
      "siteName",
      "homeDescription", "aboutDescription", "servicesDescription", "insightsDescription",
      "trackDescription", "quoteDescription", "contactDescription", "careersDescription",
      "partnersDescription", "trustDescription", "portfolioDescription", "verifyDescription",
    ],
  },
  "site.esg": {
    LABEL: [
      "kicker", "title", "titleAccent", "environment", "social", "governance",
    ],
    PROSE: [
      "figureAlt",
    ],
  },
  /*
   * The verification portal. LABEL is only what NAMES something — the field
   * labels, the section headings, the submit button. The callout titles
   * ("Signature verified", "This signature has been revoked") are PROSE
   * because the gate classifies by COMPONENT and those render in a callout,
   * which is a message whatever words it carries; so is "How is this
   * verified?", which ends in a question mark and is therefore a sentence.
   */
  "site.verify": {
    LABEL: [
      "title", "enterTitle", "codeLabel", "submit", "signatureH", "signedBy", "onBehalf", "method", "signingWindow", "reason", "signedAt", "network", "device", "asSigned", "changed", "issuer", "code", "contentHash", "howTitle", "close", "identityH", "integrityH", "traceH", "revokedReasonLabel", "langSwitch",
      "convDetails", "convNumber", "convIssued", "convBy", "convFirst", "convLast", "convCount", "convEdited", "convDeleted", "convCalls", "convZone", "convPeople", "convStaff", "convClient", "convAuditor", "convFileTitle", "convFilePick", "convFileAgain", "convHash", "convFileHash",
    ],
    PROSE: [
      "lead", "testEnvTitle", "testEnvBody", "enterLead", "checking", "notFoundTitle", "notFoundBody", "revokedTitle", "revokedBody", "amendedTitle", "amendedBody", "validTitle", "internal", "external", "asSignedNote", "noSummary", "howLink", "identityB", "integrityB", "traceB", "privacy",
      "convValidTitle", "convValidBody", "convBrokenTitle", "convBrokenBody", "convBySystem", "convTeam", "convSomeone", "convNoMessages", "convFileLead", "convFileChecking", "convFileSameTitle", "convFileSameBody", "convFileOtherTitle", "convFileOtherBody", "convFileFailedTitle", "convFileFailedBody",
    ],
  },
  "site.footer": {
    LABEL: [
      "company", "services", "clients", "legal", "powered", "about", "contact",
      "portfolio", "careers", "track", "portal", "openAccount", "quote", "privacy",
      "social", "verify", "partners", "trust", "impressum",
    ],
    PROSE: [
      "rights", "socialOn", "credentials",
    ],
  },
  "site.hero": {
    LABEL: [
      "eyebrow", "title", "titleMain", "titleAccent", "cta", "cta2", "contact", "scrollCue",
    ],
    PROSE: [
      "sub",
    ],
  },
  "site.how": {
    LABEL: [
      "eyebrow", "title", "steps.*.t",
    ],
    PROSE: [
      "sub", "steps.*.d",
    ],
  },
  "site.insights": {
    LABEL: [
      "kicker", "title", "titleMain", "titleAccent", "filterLabel", "kindLabel",
      "kindAll", "kindArticle", "kindAnnouncement", "all", "pagination", "previous",
      "next", "pageOf", "none", "noneForTag", "showAll", "backToIndex", "gone",
      "gallery",
      // 14680, the library.
      "lead", "yearLabel", "allYears", "noneForYear", "minutes", "share",
      "shareLinkedIn", "shareWhatsApp", "shareEmail", "related", "readArticle",
    ],
    PROSE: [
      "sub", "loading", "loadingArticle", "noneHint", "noneForTagHint", "goneHint",
      "otherLanguageOnly",
    ],
  },
  "site.nav": {
    LABEL: [
      "about", "services", "track", "portfolio", "insights", "careers", "contact",
      "servicesAll", "servicesMore",
    ],
    PROSE: [
      "servicesToggle", "servicesPitch",
    ],
  },
  "site.notFound": {
    LABEL: [
      "kicker", "title", "home",
    ],
    PROSE: [
      "hint",
    ],
  },
  "site.portalBand": {
    LABEL: [
      "eyebrow", "title", "cta",
    ],
    PROSE: [
      "sub", "invited",
    ],
  },
  "site.portfolioPage": {
    LABEL: [
      "title", "titleMain", "titleAccent", "unavailable", "back", "summary",
      "execution", "results", "client",
    ],
    PROSE: [
      "sub", "empty",
    ],
  },
  "site.preview": {
    LABEL: [
      "status", "stages.*.label",
    ],
    PROSE: [
      "reference", "stages.*.state",
    ],
  },
  "site.proof": {
    LABEL: [
      "eyebrow", "title", "more", "lanes", "stripLabel",
    ],
    PROSE: [
      "sub", "empty", "lanesSub", "files",
    ],
  },
  // The Account Opening Form (15620). The German subtree is PROSE throughout:
  // it is written in German's own capitalisation, which Title Case would break.
  "site.accountOpening": {
    LABEL: [
      "title", "promiseSign", "promiseSaved", "printBlank", "langSwitch",
      "chooseTitle", "next", "back", "tryAgain", "yes", "no", "more", "steps.company", "steps.contacts", "steps.payment",
      "steps.documents", "steps.review", "company.title", "company.country",
      "company.legalName", "company.tradeName", "company.legalForm", "company.office",
      "company.line1", "company.line2", "company.postalCode", "company.city",
      "company.registrations", "company.website", "company.phone", "company.email",
      "company.representative", "company.firstName", "company.lastName", "company.position",
      "contacts.billing", "contacts.delivery", "contacts.invoiceEmail", "contacts.accounting",
      "contacts.operations", "contacts.name", "contacts.email", "contacts.phone",
      "contacts.services", "contacts.notes", "payment.title", "payment.method",
      "payment.methods.TRANSFER", "payment.methods.SEPA_DEBIT", "payment.methods.PREPAYMENT",
      "payment.methods.OTHER", "payment.methodOther", "payment.terms", "payment.bank",
      "payment.iban", "payment.bic", "payment.bankName", "payment.sepaTitle", "signer.title",
      "signer.fullName", "signer.role", "signer.email", "signer.phone", "signer.place",
      "docs.title", "docs.REGISTER_EXTRACT", "docs.REPRESENTATIVE_ID", "docs.TAX_COMPLIANCE",
      "docs.POWER_OF_ATTORNEY",
      "docs.OTHER", "docs.choose", "docs.replace", "docs.remove", "review.title", "review.edit",
      "review.declaration", "review.readTerms", "review.stamp", "review.send", "sign.codeLabel",
      "sign.digit", "sign.resend", "sign.how", "sign.card.STAMP", "sign.card.DRAWN",
      "sign.draw", "sign.clear", "sign.sign", "done.title", "done.follow", "done.download",
      "status.title", "status.reference", "status.AWAITING_SIGNATURE", "status.SUBMITTED",
      "status.RETURNED", "status.APPROVED", "status.REJECTED", "status.started",
      "status.signed", "status.review", "status.decision", "status.returnedTitle",
      "status.correct", "status.finish", "status.portal", "cta",
    ],
    PROSE: [
      "withCompany", "lead", "printHint", "unavailable", "unavailableHint", "chooseLead",
      "noForms", "optional", "required", "fixErrors", "failed", "badFormat", "badEmail",
      "badPhone", "draftKept", "rulesFailed", "formChanged", "choose", "badNumber", "datePlaceholder",
      "calendar", "signer.isRepPlain", "company.intro", "company.countryPick", "company.legalFormPick",
      "company.legalFormOther", "contacts.sameAsOffice", "contacts.invoiceEmailHint",
      "contacts.sameAsAccounting", "contacts.servicesHint", "payment.days", "payment.bankHint",
      "payment.ibanBad", "payment.ibanOk", "payment.sepaHint", "signer.isRep",
      "signer.emailHint", "docs.intro", "docs.REGISTER_EXTRACT_hint",
      "docs.REPRESENTATIVE_ID_hint", "docs.TAX_COMPLIANCE_hint", "docs.POWER_OF_ATTORNEY_hint",
      "docs.OTHER_hint",
      "docs.onFile", "docs.badType", "docs.tooMany", "docs.tooBig", "docs.unreadable",
      "docs.missing", "review.intro", "review.accuracy", "review.terms", "review.privacy",
      "review.stampHint", "review.saving", "review.uploading", "review.coding", "review.checking", "review.checkFailed",
      "sign.codeSent",
      "sign.resent", "sign.agree", "sign.otp.OTP_INVALID", "sign.otp.OTP_EXPIRED",
      "sign.otp.OTP_EXHAUSTED", "sign.otp.OTP_COOLDOWN", "sign.unavailable", "done.body",
      "status.with", "status.awaitingBody", "status.submittedBody", "status.returnedBody",
      "status.approvedBody", "status.rejectedBody", "status.gone", "status.goneHint",
      "status.keepPrivate", "ctaHint", "de.title", "de.withCompany", "de.lead",
      "de.promiseSign", "de.promiseSaved", "de.printBlank", "de.printHint",
      "de.langSwitch", "de.unavailable", "de.unavailableHint", "de.chooseTitle",
      "de.chooseLead", "de.noForms", "de.next", "de.back", "de.optional", "de.required",
      "de.fixErrors", "de.failed", "de.badFormat", "de.badEmail", "de.badPhone", "de.draftKept",
      "de.tryAgain", "de.rulesFailed", "de.formChanged", "de.yes", "de.no", "de.choose", "de.badNumber",
      "de.datePlaceholder", "de.calendar", "de.more", "de.signer.isRepPlain",
      "de.steps.company", "de.steps.contacts", "de.steps.payment", "de.steps.documents",
      "de.steps.review", "de.company.title", "de.company.intro", "de.company.country",
      "de.company.countryPick", "de.company.legalName", "de.company.tradeName",
      "de.company.legalForm", "de.company.legalFormPick", "de.company.legalFormOther",
      "de.company.office", "de.company.line1", "de.company.line2", "de.company.postalCode",
      "de.company.city", "de.company.registrations", "de.company.website", "de.company.phone",
      "de.company.email", "de.company.representative", "de.company.firstName",
      "de.company.lastName", "de.company.position", "de.contacts.billing",
      "de.contacts.sameAsOffice", "de.contacts.delivery", "de.contacts.invoiceEmail",
      "de.contacts.invoiceEmailHint", "de.contacts.accounting", "de.contacts.operations",
      "de.contacts.sameAsAccounting", "de.contacts.name", "de.contacts.email",
      "de.contacts.phone", "de.contacts.services", "de.contacts.servicesHint",
      "de.contacts.notes", "de.payment.title", "de.payment.method",
      "de.payment.methods.TRANSFER", "de.payment.methods.SEPA_DEBIT",
      "de.payment.methods.PREPAYMENT", "de.payment.methods.OTHER", "de.payment.methodOther",
      "de.payment.terms", "de.payment.days", "de.payment.bank", "de.payment.bankHint",
      "de.payment.iban", "de.payment.ibanBad", "de.payment.ibanOk", "de.payment.bic",
      "de.payment.bankName", "de.payment.sepaTitle", "de.payment.sepaHint", "de.signer.title",
      "de.signer.isRep", "de.signer.fullName", "de.signer.role", "de.signer.email",
      "de.signer.emailHint", "de.signer.phone", "de.signer.place", "de.docs.title",
      "de.docs.intro", "de.docs.REGISTER_EXTRACT", "de.docs.REGISTER_EXTRACT_hint",
      "de.docs.REPRESENTATIVE_ID", "de.docs.REPRESENTATIVE_ID_hint",
      "de.docs.TAX_COMPLIANCE", "de.docs.TAX_COMPLIANCE_hint",
      "de.docs.POWER_OF_ATTORNEY", "de.docs.POWER_OF_ATTORNEY_hint", "de.docs.OTHER",
      "de.docs.OTHER_hint", "de.docs.choose", "de.docs.replace", "de.docs.remove",
      "de.docs.onFile", "de.docs.badType", "de.docs.tooMany", "de.docs.tooBig",
      "de.docs.unreadable", "de.docs.missing", "de.review.title", "de.review.intro",
      "de.review.edit", "de.review.declaration", "de.review.accuracy", "de.review.terms",
      "de.review.readTerms", "de.review.privacy", "de.review.stamp", "de.review.stampHint",
      "de.review.send", "de.review.saving", "de.review.uploading", "de.review.coding",
      "de.review.checking", "de.review.checkFailed",
      "de.sign.codeSent", "de.sign.codeLabel", "de.sign.digit", "de.sign.resend",
      "de.sign.resent", "de.sign.how", "de.sign.card.STAMP", "de.sign.card.DRAWN",
      "de.sign.draw", "de.sign.clear", "de.sign.agree", "de.sign.sign",
      "de.sign.otp.OTP_INVALID", "de.sign.otp.OTP_EXPIRED", "de.sign.otp.OTP_EXHAUSTED",
      "de.sign.otp.OTP_COOLDOWN", "de.sign.unavailable", "de.done.title", "de.done.body",
      "de.done.follow", "de.done.download", "de.status.title", "de.status.reference",
      "de.status.AWAITING_SIGNATURE", "de.status.SUBMITTED", "de.status.RETURNED",
      "de.status.APPROVED", "de.status.REJECTED", "de.status.started", "de.status.signed",
      "de.status.review", "de.status.decision", "de.status.with", "de.status.awaitingBody",
      "de.status.submittedBody", "de.status.returnedTitle", "de.status.returnedBody",
      "de.status.approvedBody", "de.status.rejectedBody", "de.status.correct",
      "de.status.finish", "de.status.portal", "de.status.gone", "de.status.goneHint",
      "de.status.keepPrivate", "de.cta", "de.ctaHint",
    ],
  },
  "site.quotation": {
    LABEL: [
      "title", "download", "total", "contact", "langSwitch", "version", "validUntil",
      "status.SENT", "status.ACCEPTED", "status.CONVERTED", "status.REJECTED",
      "status.EXPIRED", "answer", "accept", "decline", "cancel", "next",
      "name", "role", "sendCode", "codeLabel", "digit", "resend", "how",
      "card.STAMP", "card.DRAWN", "draw", "clear", "sign", "confirm",
      "declineTitle", "declineNote", "declineSend", "signedBy", "verify",
      "ship.title", "ship.ready", "ship.pickup", "ship.delivery", "ship.name",
      "ship.phone", "ship.calendar", "ship.send", "ship.skip",
    ],
    PROSE: [
      "pages.page", "pages.loading", "pages.failed", "pages.more", "ship.sent",
      "codeSent", "resent", "agree", "confirmBody", "accepted",
      "declined", "failed", "answeredAlready", "expired", "otp.OTP_INVALID",
      "otp.OTP_EXPIRED", "otp.OTP_EXHAUSTED", "otp.OTP_NOT_ISSUED", "otp.OTP_COOLDOWN",
      "otp.OTP_REQUIRED", "unavailable", "unavailableHint", "signingUnavailable",
      "ship.body", "ship.datePlaceholder",
    ],
  },
  "site.sign": {
    LABEL: [
      "title", "download", "langSwitch", "requestedBy", "signBefore", "messageFrom",
      "goToSign", "heading", "name", "role", "how", "sendCode", "haveCode", "next",
      "codeLabel", "digit", "checkCode", "resend", "draw", "clear", "picture",
      "pictureOther", "drawInstead", "pictureLabel", "sign", "back", "cancel",
      "paperGet", "paperTitle", "paperOpen", "paperOnline", "decline", "declineTitle", "declineNote",
      "declineSend", "signedBy", "verify",
    ],
    PROSE: [
      "pages.page", "pages.loading", "pages.failed", "pages.more", "test", "nameHint",
      "codeGoes", "codeSent", "resent", "padWait", "padFailed", "pictureType", "pictureFailed", "agree",
      "paperHint", "paperBody", "paperChosen", "signed", "signedNote", "declined", "amended", "closed",
      "noWay", "unavailable", "unavailableHint", "failed", "otp.OTP_INVALID",
      "otp.OTP_EXPIRED", "otp.OTP_EXHAUSTED", "otp.OTP_NOT_ISSUED", "otp.OTP_COOLDOWN",
      "otp.OTP_REQUIRED",
    ],
  },
  "site.quote": {
    LABEL: [
      "title", "kicker", "titleMain", "titleAccent", "whatHappens", "bandCta",
      "bandTrack", "name", "company", "email", "phone", "service", "servicePick",
      "origin", "destination", "incoterm", "incotermPick", "cargo", "stepsLabel",
      "stepNeed", "stepRoute", "stepStorage", "stepDetails", "stepContact", "next",
      "mode", "modeSEA", "modeAIR", "modeROAD", "modeMore", "modeRAIL",
      "modeCUSTOMS", "stepCounter", "originPort", "destinationPort", "originAirport",
      "destinationAirport", "originPlace", "destinationPlace", "placeSuggestions",
      "warehouseLocation", "warehouseDuration", "durationPick",
      "durationLESS_THAN_7_DAYS", "durationDAYS_7_TO_14", "durationDAYS_15_TO_30",
      "durationOVER_30_DAYS", "durationUNKNOWN", "weight", "projectCargo",
      "attachment", "fileRemove", "notes", "submit", "steps.*.t", "modeSTORAGE",
      "stepDocuments", "deliveryAddress",
    ],
    PROSE: [
      "sub", "bandLead", "servicePlaceholder", "originPlaceholder",
      "destinationPlaceholder", "cargoHint", "stepHint_need", "stepHint_route",
      "stepHint_details", "stepHint_contact", "modeSEAHint", "modeAIRHint",
      "modeROADHint", "modeRAILHint", "modeCUSTOMSHint", "placeHint", "incotermHint",
      "warehousePlaceholder", "weightHint", "projectCargoHint",
      "fileType", "fileTooLarge", "fileUnreadable", "notesHint", "errMode",
      "errService", "errOrigin", "errDestination", "errWarehouse",
      "errName", "errEmail", "sending", "sent", "reference", "err", "limited",
      "privacy", "requiredNote", "steps.*.d", "modeSTORAGEHint",
      "stepHint_documents", "deliveryAddressPlaceholder", "errDeliveryAddress",
    ],
  },
  "site.quoteSteps": {
    LABEL: [
      "transport", "otherServices", "flow", "flowIMPORT", "flowEXPORT",
      "flowEND_TO_END", "flowINLAND", "flowHINTERLAND", "hinterland",
      "hinterlandINTO", "hinterlandOUT_OF", "incotermNotSure", "docsKind",
      "docCOMMERCIAL_INVOICE", "docPROFORMA", "docPACKING_LIST", "docBL_AWB",
      "docCARGO_PHOTOS", "docOTHER", "docRecommended", "docsAdd", "docsAddAs",
      "stepTerms",
    ],
    PROSE: [
      "otherServicesHint", "hinterlandINTOHint", "hinterlandOUT_OFHint", "errFlow",
      "errHinterland", "docsWhy", "docsRequired", "docsOptional", "docsWas",
      "docsPreparing", "docsSending", "docsComplete", "docsRemove", "docsTooBig",
      "docsTooMany", "docsTotalTooBig", "docsUnreadable", "errDocs",
      "stepHintTerms", "cargoHintAIR", "projectCargoHintAIR", "cargoHintOther",
      "engineDirectionIMPORTHint",
      "engineDirectionEXPORTHint",
      "engineKnowsNOHint",
      "engineDesk",
      "errTerms",
      "questionDirection",
      "questionKnows",
      "questionIncoterm",
      "questionParty",
      "questionStart",
      "questionEnd",
      "questionInsuredBUYER",
      "questionInsuredSELLER",
      "questionMember",
    ],
  },
  "site.packageSizes": {
    LABEL: ["title", "qty", "length", "width", "height", "add", "remove", "volume"],
    PROSE: ["hint", "volumeHint", "volumeIs", "incomplete"],
  },
  // The port field's lines under and inside the box, every one a statement; the
  // list's name is read by a screen reader only.
  "site.port": PROSE,
  "site.quoteEngine": LABEL,
  "site.services": {
    LABEL: [
      "eyebrow", "title", "more", "all", "items.*.t",
    ],
    PROSE: [
      "sub", "items.*.d",
    ],
  },
  "site.servicesPage": {
    LABEL: [
      "title", "titleMain", "titleAccent", "coverage", "highlights", "faq", "related",
      "gallery", "updated", "cta", "back", "video", "onThisPage", "readMore",
      "readLess",
    ],
    PROSE: [
      "sub", "empty", "unavailable", "noLong",
    ],
  },
  "site.track": {
    LABEL: [
      "kicker", "title", "label", "submit", "reference",
    ],
    PROSE: [
      "placeholder", "hint", "notFound", "empty", "notFoundHint", "limited",
      "limitedHint",
    ],
  },
  "site.trackPage": {
    LABEL: [
      "title", "titleMain", "titleAccent", "progress", "current", "timeline",
      "origin", "destination", "openPortal", "service", "lastUpdate", "noStages",
      "theAnswer", "verdictOpened", "verdictMoving", "verdictDone",
      "verdictFinished", "verdictCancelled", "scheduled", "noMatch", "askDesk", "tooMany", "failedTitle",
    ],
    PROSE: [
      "sub", "ofStages", "needAccount", "lastUpdateNone", "closed", "finished", "noStagesHint",
      "loading", "noSchedule", "whereRef", "notFoundNotLost",
    ],
  },
};

/** `site.quote.steps.2.t` → `["site.quote", "steps.*.t"]`; `portal.offline` → `["portal", "offline"]`. */
function split(key) {
  const parts = String(key).replace(/\.\d+(?=\.|$)/g, ".*").split(".");
  return parts.length > 2
    ? [parts.slice(0, 2).join("."), parts.slice(2).join(".")]
    : [parts[0], parts.slice(1).join(".")];
}

/** LABEL, PROSE, or null when this file does not classify the key. */
function classify(key) {
  const [section, rel] = split(key);
  const entry = CASES[section];
  if (entry === LABEL || entry === PROSE) return entry;
  if (!entry) return null;
  if (entry.LABEL.includes(rel)) return LABEL;
  if (entry.PROSE.includes(rel)) return PROSE;
  return null;
}

/** Every explicit entry, as a full key with `*` for an array index — for the stale-entry check. */
function explicitKeys() {
  const out = [];
  for (const [section, entry] of Object.entries(CASES)) {
    if (typeof entry === "string") continue;
    for (const kind of [LABEL, PROSE]) for (const rel of entry[kind]) out.push({ key: `${section}.${rel}`, kind, section });
  }
  return out;
}

module.exports = { CASES, LABEL, PROSE, split, classify, explicitKeys };

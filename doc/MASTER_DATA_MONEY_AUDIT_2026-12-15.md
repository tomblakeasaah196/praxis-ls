# Master Data money audit, 15/12/2026

The audit behind the Help Center chapter for Master Data, group 2 of 3: **Treasury, Currencies and Tax** (`doc/HELP_CENTER.md` §13). 54 findings (9 high, 21 medium, 24 low), and 6 more found while writing the chapter, met as a user would meet the screens: the three lists, the treasury account 360 and its tabs, the account, category, signatory, document and cash-count forms, the currency 360 with its rates and sync, the tax jurisdiction with its families, codes and versions, for every role that can open them, on a computer and on a phone, in TEST and in LIVE.

The tracker is `doc/MASTER_DATA_MONEY_AUDIT_TRACKER_2026-12-15.xlsx`. This file is its source and the record of the decisions. Group 1 (Clients, Suppliers, Corporate Entities) is `doc/MASTER_DATA_PARTIES_AUDIT_2026-12-14.md`; group 3 (Service Types, Financial Dictionary, Expense Rates) has its own chat. Tax rates for a new Finance Law already have a chapter, `doc/manual/finance-law-rates.md`, and are audited here only where they meet the Tax screen.

## How it was audited

- A local filming copy (`doc/TRAINING_VIDEOS.md` §4.1) on this branch: provisioned tenant, the tenant's look, the invented cast, the TEST sample data. Screens opened in Chromium as Patrick (CEO), Josiane (Super Admin), Serge (Finance), Brice (Operations) and Arlette (Sales), on desktop 1440 x 900 and phone 390 x 844, in TEST and in LIVE. Verify, Deactivate, Set as base, Delete currency, Sync now and Deactivate jurisdiction were tried for real.
- The role grants read from the filming copy's `permission` table.
- A code reading of every file the three screens draw and every route they call, against `CLAUDE.md`'s eight rules and `doc/FRONTEND_GUIDE.md` §5 and §6.
- Evidence: **Seen** means met in the browser; **Code** means read in the code and not reproduced on screen.

### Grants on a new company

| Role | Treasury (MOD-09) | Currencies (MOD-08) | Tax (MOD-07) |
|---|---|---|---|
| Super Admin | create, view, edit, delete | create, view, edit, delete | create, view, edit, delete |
| Accountant | create, view, edit, delete | create, view, edit, delete | create, view, edit, delete |
| Finance | create, view, edit | create, view, edit | create, view, edit |
| Management | view | view | view |
| Operations, Sales | view | none | none |
| CEO | everything (bypasses RBAC) | everything | everything |

No role holds **approve** on Treasury, so Reverse entry and a cash count's Approve are the CEO's alone. Verify uses **edit**, the same grant as typing the bank details (A-02). Operations and Sales hold Treasury **view**, which the account pickers in other screens need, and so they also read every balance and statement (A-03).

## Decisions (JBS Praxis, 15/12/2026, binding)

- **D1 Treasury header (Q1).** Follow group 1's D3. On a treasury account Edit stays in view, plus Verify while the account is unverified. Set Primary, Un-verify, Deactivate and Activate move behind a ⋮ menu, each confirmed; Deactivate on the primary account asks which account takes over (or none).
- **D2 Treasury approvals (Q2).** Like group 1's D1: a Treasury chain in Control · Approval Chains (default one step, the CEO, which a company edits) covers, in LIVE, Verify, bank identity changes (bank, account number, IBAN or SWIFT, Mobile Money number and network), Set Primary and Deactivate. TEST applies at once.
- **D3 Base currency (Q3).** Set as Base is allowed only before the first journal entry, with a destructive confirmation. Once anything is posted the action is gone and the page says why. The server refuses it too.
- **D4 Treasury view (Q4).** Operations and Sales keep Treasury view for the account pickers on other screens. The Treasury page, balances, statement, signatories and documents need Treasury edit, or the CEO or Management.
- **D5 Jurisdiction Deactivate (Q5).** Deactivate shows only on a jurisdiction with no tax codes; otherwise the page says why it stays active.
- **D6 Applies To and Base Rule (Q6).** Pick lists of the values the posting engine reads, with plain names; a value already stored that is not in the list is still shown.
- **D7 Tax family names (Q7).** English first with the acronym kept in the English build: VAT (TVA), Withholding, Corporate Tax (IS), Payroll & Social, Other Taxes. The French build keeps the French names.
- **D8 Treasury categories (Q8).** Edit lets a category be picked once on an account that has none (fixed after that). Custom categories gain Edit and Deactivate on screen. The TEST accounts get categories.

## Findings

Owner: **THIS CHAT** (fixed before the chapter is written), **VIDEO CHAT**, **NONE**.

### Across

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| A-01 | MED | Three names for one screen each. Currencies is "Currencies" in the bar, "Currencies & FX" on the page and its crumb says "Hub › Settings" though it opens under Master Data. Tax is "Tax" in the bar, "Tax Rates & Jurisdictions" on the page, "Tax Jurisdictions" in ⌘K and "Master Data · Tax Jurisdictions" in the Finance Law chapter. | `currencies.tsx:1794-1795; tax-jurisdictions.tsx:1199; screen-registry.json; areas.ts; finance-law-rates.md` | Page titles match the bar: Currencies, Tax. Crumb Master Data on both. ⌘K and the Finance Law chapter follow. | Seen |  | THIS CHAT |
| A-02 | HIGH | Verify (Treasury) is the same `edit` grant as typing the bank details, so the person who keys an account number also confirms it against the bank letter. In LIVE a bank detail change applies at once, while group 1 put the same changes on clients and suppliers through Approval Chains (D1). | `treasury_account.routes.js:24-28` | Per Q2. | Code | D2 | THIS CHAT |
| A-03 | MED | Operations and Sales hold Treasury view, needed by the account pickers on other screens (Receivables, Supplier Invoices), and with it they open every account's balance, statement, signatories and bank letters. | `treasury_account.routes.js:17-22; seeds` | Per Q4. | Seen (Brice, Arlette) | D4 | THIS CHAT |
| A-04 | LOW | Actions that change state give no feedback at all: Verify, Un-verify, Set primary, Activate and Deactivate (Treasury), Activate, Deactivate, Delete and Add (Currencies), Activate (Tax). The page simply redraws. | `dossier.tsx:346-375; currencies.tsx; tax-jurisdictions.tsx:967` | A toast naming what happened ("Afriland First Bank 521-1 verified"). | Seen |  | THIS CHAT |
| A-05 | LOW | Search boxes on all three lists have only a placeholder, no label. | `index.tsx:178; currencies.tsx; tax-jurisdictions.tsx:1223` | aria-label on each. | Code |  | THIS CHAT |
| A-06 | LOW | Em dashes in tenant copy across the three screens (treasury files are in the dash baseline: account form 10, reconciliation 8, 360 5, and the rest), and printed paragraphs over the prose cap. | `scripts/dash-baseline.json; client/scripts/prose-baseline.json` | Clear the three screens from both baselines as the fixes touch them. | Code |  | THIS CHAT |

### Treasury list

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| T-01 | MED | `?open=<id>` (⌘K, other screens) selects only an account on the current page of 20; an older account opens on "No account selected". | `index.tsx:97` | Fetch the opened id on its own when it is not in the page, as group 1 did for parties (X-01). | Code |  | THIS CHAT |
| T-02 | MED | Category chip counts are counted from the rows on the current page, so "Bank (0)" is wrong as soon as there are more than 20 accounts, and wrong today (below). | `index.tsx:128-154` | Counts from the server. | Code |  | THIS CHAT |
| T-03 | LOW | Row pills are glyphs (★, ✓, ?) and a raw kind (Bank, Momo); a missing category shows "—". | `index.tsx:214-236` | Words: Primary, Verified, Unverified; the category's name; nothing when there is none. | Seen |  | THIS CHAT |
| T-04 | LOW | "+ New category" carries a glyph and is sentence case; chips are buttons with no pressed state. | `index.tsx:131-154` | New Category; aria-pressed on the chips. | Seen |  | THIS CHAT |
| T-05 | LOW | The description is jargon ("auto-minted class-5 CoA leaf … one source of truth"). | `index.tsx:121` | Plain words behind the ⓘ. | Seen |  | THIS CHAT |
| T-06 | LOW | "No accounts" for both an empty company and a search that matched nothing. | `index.tsx:188-193` | Two states. | Code |  | THIS CHAT |

### Treasury account 360

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| TD-01 | HIGH | Deactivate on the primary account always fails: "Cannot deactivate primary account without replacement or explicit confirmation" (422). The screen never offers a replacement or the confirmation the server asks for. | `dossier.tsx:375; treasury_account.service.js:227-246` | Deactivate on the primary asks which account becomes primary (or none) and sends it. | Seen | D1 | THIS CHAT |
| TD-02 | HIGH | Verify checks nothing on an account with no category, which is every TEST account: the prerequisites (bank, account number, IBAN or SWIFT; Mobile Money number and network) are read from the category's flags only, so an empty account verifies. Afriland First Bank 521-1 verified without a check. | `treasury_account.rules.js:194-234` | Fall back to the account's kind when it has no category (BANK needs bank, number, IBAN or SWIFT; MoMo needs number and network). | Seen |  | THIS CHAT |
| TD-03 | MED | Too many buttons in the header (Edit, Set primary, Verify or Un-verify, Deactivate), wrapping to two rows on a phone. Group 1 settled the same thing (D3). | `dossier.tsx:340-380` | Per Q1. | Seen (phone) | D1 | THIS CHAT |
| TD-04 | MED | Verify, Un-verify, Set primary and Deactivate take effect on one click with no confirmation. Deactivate closes the account's ledger leaf. | `dossier.tsx:346-375` | Confirm, naming the outcome. | Seen | D1 | THIS CHAT |
| TD-05 | MED | Readiness asks "Category selected: pick a category so the CoA leaf can be minted" on an account that already has its leaf and whose category cannot be set after creation. The TEST accounts all show it and nobody can clear it. "Opening balance recorded" is flagged on an account whose opening balance is 0. | `treasury-360.service.js (readiness); account-modal.tsx:355` | Per Q8. Count 0 as recorded once an opening date is set. | Seen | D8 | THIS CHAT |
| TD-06 | LOW | Chrome not Title Case or not translated: "CoA leaf" tab and subtitle, KPI labels "Debits (posted)", "This month (net)", pills Active and Inactive, detail labels, "← Back to Treasury". | `dossier.tsx` | Title Case, tr(), Ledger Account for CoA leaf. | Seen |  | THIS CHAT |
| TD-07 | LOW | Statement: status pill shows the raw value "validated"; empty state uses an em dash; a printed note paragraph. | `dossier.tsx (Statement)` | Posted; behind the ⓘ. | Seen |  | THIS CHAT |
| TD-08 | MED | Signatories: no edit, so a wrong date or limit means remove and add again; Remove has no error handling or toast; the type shows the raw PRIMARY or JOINT; "Authorisation" and "Authorized" both appear; the letter button is disabled with no reason. | `dossier.tsx:780-820; signatory-modal.tsx` | Edit; toast; words for the type; one spelling (Authorisation); a reason on the disabled button. | Code |  | THIS CHAT |
| TD-09 | MED | Documents: Remove deletes the row and leaves the file nowhere (not in the Library's Trash); Verify and Remove have no error handling or toast; the type shows a raw code. | `dossier.tsx:900-930; treasury_account.service.js (removeDocument)` | Toast and catch; the type's label. The Library question is group 1's (documents engine), noted not fixed here. | Code |  | THIS CHAT |
| TD-10 | LOW | Timeline shows raw action codes ("treasury_account.verified") and the date only. | `dossier.tsx (Timeline)` | Words, date and time. | Seen |  | THIS CHAT |
| TD-11 | LOW | The KPI drill's "View more in Journals" opens the whole journal list, not this account's lines. | `treasury-kpi-drill.tsx` | Filter by the account's ledger code. | Code |  | THIS CHAT |

### Treasury forms

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| TF-01 | HIGH | Correcting the opening balance of an account that has posted entries always fails: the server asks for a reason (OPENING_BALANCE_REASON_REQUIRED) and the form has no field for one. | `account-modal.tsx:324; treasury_account.service.js:158-176` | A Reason field that appears when the opening balance changes on an account with entries. | Code |  | THIS CHAT |
| TF-02 | HIGH | A cash count asks for "Witness user ID (optional)", placeholder "User UUID of count witness": a person is asked to type a database id. | `cash-count-sheet.tsx:212-219` | A person picker. | Code |  | THIS CHAT |
| TF-03 | MED | Currency is free text defaulting to a hard-coded "XAF". | `account-modal.tsx` | The currency picker, defaulting to the company's base. | Code |  | THIS CHAT |
| TF-04 | MED | Mobile Money Network is marked required and not checked: the server answers "a MoMo treasury account needs momo_network (MTN/ORANGE)". Other server refusals arrive raw too ("needs a custodian_user_id"). | `account-modal.tsx; treasury_account.rules.js:44,187` | Check on the form; plain server messages. | Code |  | THIS CHAT |
| TF-05 | LOW | Create stays disabled with no reason; printed hints with em dashes ("Fixed after creation — …", "Not a journal entry — …"), placeholders with em dashes ("Afriland — Main XAF", "— pick —"); " ★" on custom categories unexplained; sentence-case buttons ("Create account", "Save changes"). | `account-modal.tsx` | Say what is missing; hints behind the ⓘ; Title Case. | Seen |  | THIS CHAT |
| TF-06 | LOW | New category: jargon hints (UPPER_SNAKE, "Wide bucket used by legacy readers"), CoA parent typed as free text, no toast. No screen edits, deactivates or deletes a category though the API does. | `new-category-modal.tsx` | Plain hints behind the ⓘ; parent as a picker; toast. Category maintenance per Q8. | Code | D8 | THIS CHAT |
| TF-07 | LOW | Signatory Effective From defaults through toISOString (the UTC day, yesterday before 01:00 in Douala); To can be before From. | `signatory-modal.tsx:31,46` | Local day; To not before From. | Code |  | THIS CHAT |
| TF-08 | LOW | Reconciliation tab: em dashes in its strings, printed paragraphs, sentence-case headings, a raw "tier 1 · 92%". | `reconciliation-tab.tsx` | Clean as A-06. | Code |  | THIS CHAT |

### Currencies

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| C-01 | HIGH | Sync now with a bad provider key answers "Something went wrong on our side, please try again" (500), because the sync throws a plain Error. The banner then prints the provider's own words to the tenant: "exchangerate-api: 404 … Check integration_secret 'fx_exchangerate', the fx.exchangerate_api_key setting, or EXCHANGERATE_API_KEY". | `currency.sync.js:97-107; currencies.tsx:1655` | A coded AppError ("The exchange-rate provider refused the key. Check it under Settings."), and the banner shows that, not the raw reason. | Seen |  | THIS CHAT |
| C-02 | MED | The page loads the FX key settings for everyone, so Finance gets a 403 on every visit (GET /settings/integration_secret). | `currencies.tsx:861-868,1951` | Mount the settings dialog only when it is open and the reader may open it. | Seen |  | THIS CHAT |
| C-03 | MED | The banners speak to an engineer: "Nightly sync is disabled (FX_SYNC_CRON empty)", "Add one under ⚙ Settings"; "No sync has run yet" is shown in the success colour. | `currencies.tsx:1642-1664` | Plain words; neutral tone for "not yet". | Seen |  | THIS CHAT |
| C-04 | HIGH | Set as base is offered at any time, even after entries are posted in the base, with a non-destructive confirmation. Every posted amount would be read in the wrong currency. | `currencies.tsx:1158-1166,1544` | Per Q3. | Seen | D3 | THIS CHAT |
| C-05 | MED | Delete is offered on a currency in use (usage count above 0), and after a delete the page asks for the deleted currency's 360 twice (404). | `currencies.tsx:1193-1199,1595` | Hide Delete when in use (Deactivate instead); clear the selection after a delete. | Seen |  | THIS CHAT |
| C-06 | MED | Edit lets the decimals of a currency in use change, which re-reads every stored amount. | `currencies.tsx (edit)` | Decimals read only once the currency is in use. | Code |  | THIS CHAT |
| C-07 | MED | Dates on the rate history ("As of"), the sparkline and the overrides list print ISO (2026-12-15), and amounts are formatted en-US. | `currencies.tsx:148-191,1373` | dateFmt and the number formatter (rule two). | Code |  | THIS CHAT |
| C-08 | LOW | Sentence-case buttons (Add currency, Sync now, Set as base, Set rate, Save rate, Load more), "⚙ Settings" with a glyph, pills Off, Top and Most used. | `currencies.tsx` | Title Case, icon prop. | Seen |  | THIS CHAT |
| C-09 | LOW | No deep link to a currency: a ⌘K result or a link from elsewhere opens the list. The module has no search provider. | `currency.controller.js (search:none)` | ?open=<code> and a provider. | Code |  | THIS CHAT |

### Tax

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| TX-01 | HIGH | Amend rate with an Effective From on or before the current version's start makes the current version end before it starts, and two versions then cover the same days. The server does not check the order. | `tax_jurisdiction.service.js:112-135` | Refuse an Effective From not after the current version's start, with a plain message; the form's date picker has the same minimum. | Code |  | THIS CHAT |
| TX-02 | HIGH | Deactivate is offered on every jurisdiction and always refused once it has codes: "Cannot deactivate a jurisdiction that still has 22 tax code(s)". | `tax-jurisdictions.tsx:967; tax_jurisdiction.service.js:48` | Per Q5. | Seen | D5 | THIS CHAT |
| TX-03 | MED | No way to remove a version entered by mistake for the future: the only move is another Amend. | `tax-jurisdictions.tsx; tax_jurisdiction.service.js` | Withdraw on a version that has not started yet, reopening the one before it. | Code |  | THIS CHAT |
| TX-04 | MED | Applies To and Base Rule are free text with raw keys as hints (sales, service_ht · turnover · net_taxable…); a typo is accepted and the code is then never picked. | `tax-jurisdictions.tsx:547-560` | Per Q6. | Code | D6 | THIS CHAT |
| TX-05 | MED | The family tab and the selected jurisdiction are not in the address, so a link, Back or a reload loses them. | `tax-jurisdictions.tsx` | useUrlTab and ?open=. | Code |  | THIS CHAT |
| TX-06 | MED | On a phone the codes table is clipped at the right (the rate column cut) and the family tabs scroll under the sticky header with the rows showing above them. | `tax-jurisdictions.tsx` | Cards on a phone, or a table that scrolls inside its frame. | Seen (phone) |  | THIS CHAT |
| TX-07 | LOW | New Jurisdiction takes country and currency as free text, and its button says "Create". Name and currency cannot be edited later though the API allows it. | `tax-jurisdictions.tsx:303-326` | Country and currency pickers; Create Jurisdiction; Edit. | Code |  | THIS CHAT |
| TX-08 | LOW | A native checkbox for Recoverable. | `tax-jurisdictions.tsx:602` | The Checkbox primitive. | Code |  | THIS CHAT |
| TX-09 | LOW | Sentence-case chrome and mixed pills: "Amend rate", "Add code", "Hide history", "Version history", "current", "open"; the header pill "active" lowercase while the list says "Active"; columns "Legal ref", "Effective". | `tax-jurisdictions.tsx:646-767` | Title Case; one pill vocabulary. | Seen |  | THIS CHAT |
| TX-10 | LOW | French family names in the English build: KPIs "TVA Standard", "IS", "Retenues", "Paie & social"; tabs "TVA (VAT)", "Retenue à la source (Withholding)". The code says this is deliberate. | `tax-jurisdictions.tsx:111` | Per Q7. | Seen | D7 | THIS CHAT |
| TX-11 | LOW | Server messages with em dashes or raw names: TAX_CODE_UNMAPPED, ACCOUNT_NOT_POSTABLE, "rate_percent must be 0–100", "no tax code effective at"; the unmapped callout joins with " — ". | `tax_jurisdiction.*; tax-jurisdictions.tsx:1001` | Plain messages. | Code |  | THIS CHAT |
| TX-12 | LOW | "No jurisdictions." for both empty and no match. | `tax-jurisdictions.tsx:1231` | Two states. | Code |  | THIS CHAT |

### Filming ground

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| G-01 | MED | The TEST treasury accounts have no category, so every chip reads (0), every row shows "—" and Readiness asks for a category nobody can set. They have no bank details, signatories, documents or entries, so the 360 has nothing to show. LIVE has no treasury accounts at all. | `scripts/tenant (sandbox seed); scripts/video/ground.js` | ensureMasterDataMoney in ground: categories on the TEST accounts, bank details, a signatory, a bank letter, a few posted entries. | Seen | D8 | THIS CHAT |
| G-02 | LOW | The audit's own tries changed TEST: Afriland verified, USD deleted. | filming copy | The ground function resets both. | Seen |  | THIS CHAT |

### Found while writing the chapter

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| W-01 | MED | While a Verify waited for the chain in LIVE, Verify was still offered, and pressing it raised a second request. Set as Primary and Deactivate the same. | `dossier.tsx` | Hide each action while its own change waits. | Seen (Serge, LIVE) | D2 | THIS CHAT |
| W-02 | LOW | The tax rate summary printed French in the English build ("barème progressif", "plafond 750 000"). | `tax-codes.ts` | Words through `tr()`, numbers through the reader's locale. | Seen | D7 | THIS CHAT |
| W-03 | LOW | The reconciliation tab printed "État de rapprochement" in the English build, and "Build reconciliation" in sentence case. | `reconciliation-tab.tsx` | English key, French in the dictionary; Title Case button. | Seen |  | THIS CHAT |
| W-04 | MED | New Account: the Category list had no accessible name, and in the two-column form it was squeezed to four letters. New Category sat inside the same Field, so the wrapper took the label's id. | `account-modal.tsx` | The list is the Field's only child; New Category is an icon button beside it, its name and tooltip kept. | Seen (picture), axe tree | | THIS CHAT |
| W-05 | LOW | Filming ground: Currencies had no rate and showed the filming copy's failed sync (no provider key); the LIVE Verify was dated on the filming day, after the pictures' clock. | `scripts/video/ground.js` | A week of the feed and a night's sync that worked in TEST; the request dated 30/11/2026. | Seen | D8 | THIS CHAT |
| W-06 | LOW | An empty value prints an em dash ("Routing Code —", Override and Set By in the rate table). It comes from the shared cell formatter used across the product. | `lib/format.ts (cell)` | A product-wide change, not this chat's: left for a sweep of `cell()`. | Seen |  | NONE |

## State at Finish (15/12/2026)

Every THIS CHAT row has a fix: 58 DONE, 1 PARTIAL (TD-11), none OPEN. W-06 is left, as above. The tracker
carries the files, the test and the date of each.

What changed, in short:

- **D1, D8.** A treasury account's header keeps Edit, and Verify while unverified; Set as Primary, Mark
  Unverified and Activate or Deactivate are behind Account Actions, each confirmed. Deactivating the primary
  asks which account takes over. An account with no category can be given one, once; a company's own
  categories have Edit Category and Deactivate Category.
- **D2.** In LIVE, Verify, Set as Primary, Deactivate and a change to the bank details raise a request on the
  chain *Treasury account change approval* (seed 909915, one CEO step). TEST applies at once. The account
  shows what waits, who raised it and who decides it; the requester is never offered Approve.
- **D3.** Set as Base is refused once a journal entry is posted, in words, and the page says why it is not
  offered.
- **D4.** Treasury's page, 360, lines, signatories and documents need Treasury edit or Journals view; the
  account pickers on other screens still read the list with view alone.
- **D5, D6, D7** as decided: no Deactivate on a jurisdiction with codes, Applies To and Base Rule are pick
  lists, the tax families read in English with their acronym.
- **TD-11 is partial.** The KPI drill names the ledger code and offers View in Journals, but Journals has no
  filter by account yet, so the reader searches for the code there.

Checked on a local filming copy while taking the chapter's eleven pictures (TEST and LIVE, desktop 1440
and phone 390), as Serge and Patrick: the three screens open with no refusal and no sideways scroll, and in
LIVE the waiting Verify shows on the account with Approve and Reject for Patrick. D4 for Operations and Sales
(an account on a form, not the Treasury screen) is held by the server and client tests in
`tests/unit/treasury-money-audit.test.js` and `client/src/lib/route-access` rather than re-checked by hand.

Not verified, or left:

- W-06, the em dash for an empty value, is the shared formatter's and left for a product-wide sweep.
- The exchange-rate sync was not run against the real provider: the filming copy has no key, so the
  pictures show a sync seeded by the ground.
- Not checked in a real phone browser; the phone checks were a 390px viewport in Chromium.

## Questions for JBS Praxis

Asked in this chat on 15/12/2026. Each was answered with the recommendation, recorded as D1 to D8 above.

1. Treasury account header: follow group 1's D3 (Edit in view, the rest behind ⋮, destructive confirmed)?
2. Verify and bank detail changes on a treasury account: through an Approval Chain in LIVE, like D1?
3. Changing the base currency once anything is posted?
4. Treasury balances for Operations and Sales?
5. Deactivate on a tax jurisdiction that has codes?
6. Applies To and Base Rule: pick lists?
7. French tax family names in the English build?
8. A treasury account's category after creation, and maintaining categories?

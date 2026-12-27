# Document Templates

How every paper the system prints is designed, built, previewed and filed. What
one paper must always say is written at the top of its own file.

## 0. The rule

**Every document has the approved payslip's look, and holds on one A4 page.**
(Owner, 22 December 2026: "the current payslip, approved by the MD, is the design
every document in the app follows", and a second page "only on very rare
occasions".)

- **One look.** A document is built from the parts of `templates/sheet.js`:
  letterhead, name and number, ruled boxes, one framed table, the total tinted
  and in words, a box for each party to sign. Nobody designs another. The payslip
  itself (`templates/payslip.js`) is the reference: leave it as it is.
- **One page, signed or not.** The sheet works out how tall its content is and
  sets the type tighter for a fuller paper, never below a size that can be read
  (`READABLE`, 0.7 of the full size, the payslip's own). Nothing is cut or
  summarised to make it fit.
- **A second page only for what is truly long**: an agreement, a whole
  conversation, dozens of lines. Then the table's headings and the document's name
  and number are repeated, a total keeps its last rows, a signature stays with
  what it signs, and the last page is never nearly empty.
- **One language** (LNG-01, ENG-05): the record's, else the reader's. Never both.
- **The tenant's own** colours, fonts, logo and letterhead, from settings (§4).

`tests/unit/documents-on-one-page.test.js` prints every document in both
languages, unsigned and signed, with a dozen of whatever it lists, and fails on a
second page. Make room in the document; the few allowed to be longer are named
there, with the reason.

---

## 1. What there is

Every type in `src/services/documents/templates/registry.js` prints on this
design. Outside the registry, on the same parts: the pay list, the client's copy
of a conversation, the website's policies. Four papers have a layout of their own:
the certified copy of a conversation, the certified copy of emails, a note, and
an answer of Praxis AI.

---

## 2. Architecture

```
the record  -> loader (template.service, or the module's own <name>.document.js)
settings    -> resolveCfg: letterhead, colours, language, currencies, time zone
                      |
                      v
              build(data, cfg, entity, verify)   pure: no database, no clock
                      |
                      v
                    HTML -> preview: its pages as pictures
                         -> renderAndStore: PDF, content hash, document vault
```

1. **Registry** (`templates/registry.js`): one entry for each type, `{ docType,
   title: {fr, en}, module, fields, build, sampleData, email? }`. The Studio
   (Settings, Document Templates) lists what is in it.
2. **A document's own file** (`templates/<family>-document.js`): what this paper
   says and in what order. It makes blocks and holds no style.
3. **The sheet** (`templates/sheet.js`): the blocks, their look, their heights,
   the fit and the page breaks.
4. **The kit** (`templates/kit.js`): the page itself, the letterhead's head and
   foot, seals, the verification code, figures, dates and amounts in words.
5. **The service** (`src/modules/documents/template/template.service.js`): loads
   the record, resolves the settings, previews, files and sends.

---

## 3. The sheet and the kit

`sheet.print({ title, number, blocks, foot, … }, cfg, entity)` prints a document.
A block is `null` when the record has nothing for it. The blocks:

| Block     | For                                                                       |
| --------- | ------------------------------------------------------------------------- |
| `facts`   | who, when, which file: a small label over a value. An empty one is left out |
| `table`   | lines, by family when there are families, with sub-totals                  |
| `summary` | what a total is made of, and the total, tinted, in words                   |
| `text`    | notes, terms, articles, a letter's paragraphs; breaks between them         |
| `ticks`   | a list of choices: all printed, the chosen ones ticked                     |
| `sign`    | one box for each party, the same height signed or not                      |
| `pair`    | two blocks side by side                                                    |

For money, use what exists: `priced-document.js` (`paper`, `priced`, `priceTable`,
`totalBlock`, `leftBlock`, `bankDetails`, `signers`) carries the money rules of §5.
Everything a record holds is escaped; only what is passed as `html` is not.

From the kit: `money` and `figure` (thousands apart by a space in both languages,
the decimals of the currency's own), `words`, `dateFmt` (day first, in the
company's time zone), `standardHead`, `standardFoot`, `sealBlock`.

---

## 3a. The letterhead, described once

`letterhead-blocks.js` states what a letterhead holds, as data, and three readers
draw from it: the printed page (`kit.standardHead`, `standardFoot`), the
Letterhead Studio, and `kit.shellMm`, which measures it for the fit.

```
entity_letterhead ─┐
entity_..._line    ├→ blocks.compose() → [{id,row,col,span,align,size,…,lines}]
entity facts       ┘
```

1. **The identifiers depend on the country.** They come from the registration
   rows: NIU and RCCM in Cameroon, SIREN and TVA in France. The address comes
   from `entity_address`, one line for each line of an envelope, with the PO box
   said once. A template never types either.
2. **Head and foot do not repeat each other.** The company and the address stand
   in the head, the legal numbers in the foot.
3. **A saved layout is a preference, not a schema.** `mergeLayout` lays it over
   the default: a block added later still appears, one that is gone is dropped.
4. **The shell measures itself.** `kit.shellMm(entity, cfg)`: a tenant may add a
   line to the foot, so no template assumes its height.

### Tenant-authored lines and tokens

`entity_letterhead_line` holds what cannot be derived: a strapline, a customs
licence, a trade-body membership, in each language, placed by the same layout. It
may carry tokens such as `{{entity.rccm}}`, resolved at print. An unknown token
prints nothing, and a line left with nothing is dropped.

### The Letterhead Studio

`client/src/features/masterdata/letterhead-studio.tsx`, on the company's
Letterhead tab: a canvas at true paper proportions, drawn from the same composed
blocks. It places and styles them and never decides what they say. The places a
mouse drops a block on are buttons, so a keyboard reaches them too. Every block
says where its text is edited (`source: {tab, field}`), checked by
`tests/unit/letterhead-blocks.test.js`.

### Precedence

Brand default, then the **company's letterhead**, then the Studio's setting for
the tenant, then the Studio's for that company, then what one render asks for. A
setting made for one type of document wins over the company's.

---

## 3b. Measuring

Heights are worked out, not measured, so that a page is decided without a browser:
each block knows its height from the sizes in `M` and the width of the words in it
(`text-width.js`). After a change to those sizes, to the sheet's style or to what a
block prints, compare with a real print:

```
DOC=ALL node scripts/dev/measure-instrument.js    # every paper, from its own example
node scripts/dev/measure-instrument.js            # one of them growing: DOC=, LANG_DOC=, CASES=, SWEEP=
node scripts/dev/measure-costing.js
```

They report the pages, the size chosen, and any page taller than its paper.
`pdf.service` tightens a page once more when a real print spills by a hair.

---

## 4. What a tenant can change

For each type of document, and for each company when they have several (Settings,
Document Templates; stored in `document_template_config` as `<docType>:<entity or
default>`):

| Setting                                            | What it does                                  |
| -------------------------------------------------- | --------------------------------------------- |
| Accent, logo, paper, margin                        | the look, from the brand until it is changed  |
| Sections: notes, bank, signature, terms, QR, words | shown or not                                  |
| Terms, footer text                                 | the tenant's words                            |
| Signatory's name and title                         | who signs for the company                     |
| Watermark                                          | a word across the page                        |
| Language                                           | the default for this type                     |

The company's Letterhead tab holds what is true of every paper: colours, paper
size, logo, address, which account to pay into and whether to print it. A document
must honour both (`cfg.show.*`, `cfg.terms`, `cfg.signature`, `cfg.watermark`,
`entity.letterhead_row`).

---

## 5. The documents

| File                       | Prints                                                                          |
| -------------------------- | ------------------------------------------------------------------------------- |
| `quotation-document`       | quotation                                                                       |
| `invoice-document`         | invoice, credit note, advance receipt                                           |
| `receipt-document`         | payment receipt                                                                 |
| `costing-document`         | costing                                                                         |
| `purchase-document`        | purchase order, purchase request, our copy of a supplier's invoice              |
| `cash-document`            | payment request, each payment made on it, cash advance                          |
| `reconciliation-document`  | reconciliation of an operations file                                            |
| `bank-document`            | bank reconciliation, cash count                                                 |
| `pay-list-document`        | the list Finance pays a payroll from                                            |
| `transit-order-document`, `delivery-note-document` | the two papers of an operations file                    |
| `stock-document`, `fleet-document` | goods received, cycle count; trip sheet, work order                     |
| `statement-document`       | the reports, the VAT return, the DSF, the CNPS declaration                      |
| `letter-document`, `procedure-document` | dunning letter, bank authorisation; a procedure                    |
| `employment-contract`, `salary-advance-agreement`, `payslip`, `org-chart-document` | people                  |
| `account-opening`          | the account opening form                                                        |
| `certificate-document`     | the certificate of a signed document                                            |

### Money on paper

**The VAT column is always an amount** (owner, 23/12/2026), on every document
and on every line: what that line's VAT comes to, `0` where there is none, never
a rate, a word or a blank. The rate is said once, beside the total ("VAT 19.25%").
The column adds up to that total to the franc, so each line is taxed at its own
code's rate and the rounding is shared out by `templates/vat-amounts.js`
(`withVat`, `vatRows`); a new template with prices uses it. A document that does
not know each line's VAT (a purchase request) has no VAT column. A line we only
pass on shows `0`, and nothing beside its name (owner, 25/12/2026).
`tests/unit/document-tax-display.test.js` reads the printed column of every
template, in both languages, and fails on anything else.

**A paper adds up as it is read.** The total prints as it was billed and booked;
the parts above it, and the rows, are the whole amounts that reach it
(`templates/printed-amounts.js`, `partsOf`, `rowsReaching`), and so is what comes
off it (`takenOff`: a tax withheld, an advance). A new record is whole in its
currency already; one recorded with parts of a franc before 25/12/2026 needs it.
`tests/unit/printed-amounts.test.js` adds up every priced paper of such a record.

**The currency is named once**, in the headings and on the total, never on every
line. A client's paper prints one row for each family of charges
(`client-headings.js`), and what is ours to know (a real cost, a reason) never
reaches it.

### The papers of an operations file

1. **The file's own words.** The conveyance and its paper are named by the file's
   form (`_shared/file-facts.js`): a vessel and a bill of lading by sea, a flight
   and an air waybill by air, a truck and a waybill by road. An issued paper prints
   the facts and names it froze at issue, never the file as it is today.
2. **Every choice prints.** The transit order's regimes, elections and attached
   documents all print, ticked or not: what was not asked for is part of what the
   client signs. The delivery note always keeps 18 mm for the client's
   reservations, and lists every container.
3. **The shipment on every client paper** (owner, 26 and 27 December 2026). Quotation,
   invoice, credit note, advance receipt, payment receipt and delivery note print
   the costing's own block (`templates/shipment-block.js`), whatever the service: its
   title is Shipment, Storage, Customs Clearance or Service Details. What it says
   leaves the header; the file's number stays there.
   - Every filled field of the service's form, once, in the form's words and order
     (`operations/shipment_details/shipment_details.paper.js`). A service without a
     form has a short one for its kind of transport (migration 15867).
   - The costing prints them all. A client's paper prints those the form shows to the
     client ("Client Sees", Master Data, Service Types): a company decides there.
   - A fact that belongs on some papers only is one line of `SOME_PAPERS` in that
     file, and every paper says which one it is (`paper:`). The driver's name and
     phone are on the delivery note only, the terms agreed on the quotation only.
     The value declared to customs is never on a delivery note, which a driver
     carries. The haulier who works for us is on no client paper.
   - A quotation made before there is a file reads the request. A receipt for several
     files has no block.
   - The facts are frozen when the paper is issued, outside what a signature covers:
     neither the file, nor the form, nor the switch changes it afterwards.

### Reports and tax returns

`statement-document.js` prints what the report's producer returns, under the names
it returns. A rate, a ceiling or a regime the app does not know for that company is
not printed. `POST /reports/run/:key/pdf` files one as a PDF.

---

## 6. Preview, filing, sending

- **What you see is what prints.** A preview shows the pages of the real print
  (`client/src/components/document-preview.tsx`), so margins and breaks match.
- **The Studio** previews a real record when one is chosen, else the document's
  example. An example reads in one language: `sample-language.js` holds its
  sentences in both.
- **Filing.** `template.service.generate` renders a record, stores the PDF and
  records it in the vault with its hash, replacing the last print of that record.
  When a document is issued, its controller calls `enqueueDocument`
  (`src/services/documents/generate.js`) and the worker does the same; the invoice
  is the example to follow. A module whose paper is not one of its records uses
  `renderPdfFromData`.
- **Changed settings** affect the next print of a record.
- **Sending** takes the covering words from the registry (`emailCopy`), in the
  document's language.
- **Permissions**: a print needs the right to see that type of document
  (`moduleKeyForDocType`), and a margin or a salary is masked as on screen.

---

## 7. What holds for every document

- **Signing.** A seal covers the record's content, never the page
  (`services/signatures/canonical.js`): the layout is free, a signed field is not.
  Each side's seal stands in its own box and brings the code a reader checks it
  with; the page then says where to check it. A paper printed to be signed by hand
  carries its mark at the bottom left (SIGNATURE_ENGINEERING_GUIDE §3.12, §8.3).
- **Words, never codes**: a status, a method or a reason prints as the reader's
  word for it, dates are day first, and no dash joins two things.
- **An empty fact is left out**, unless it is there to be written by hand.
- **Tests**: `documents-on-one-page`, `document-tax-display`, `printed-amounts`,
  `document-sample-language`, `document-sheet`, `no-bilingual-documents`, and one
  for each family that reads the page back with `tests/helpers/printed-paper.js`.

---

## 8. Adding a document, or changing one

1. Write `templates/<name>-document.js` from the blocks, with its example. Start
   from the nearest one in §5.
2. Add it to the registry, and its type to `document_vault.types.js` (its module's
   key decides who may read it). If it can be signed, `SIGNATURE_CEILING` and a
   builder in `canonical.js`.
3. Load the record in `template.service.loadRecord`, or in the module.
4. Put the example's sentences in `sample-language.js`; if a View button opens it,
   its name and facts in `document-facts.js`.
5. Run the tests of §7, then **print it and look at it**: both languages, signed
   and unsigned, with a short record and a full one.
6. New words on a paper a client reads: the owner sees the PDF before it merges.

---

## 9. Decisions

1. **Structured settings, no HTML editor** (27/07/2026). A tenant changes what §4
   lists; no combination of them can break a page.
2. **Settings for each company** (27/07/2026): `(docType, entity)`, with the
   tenant's own as the default.
3. **The Studio previews a real record** (27/07/2026), masked as on screen.
4. **A contract is generated, and can be replaced** by the signed copy
   (27/07/2026); the draft stays in its history.
5. **Every report has a printed form** (27/07/2026), beside its CSV and Excel.
6. **One language on a paper** (LNG-01), drafts of a quotation in English
   (ENG-05).
7. **The payslip's design for all, on one page** (22/12/2026): §0.
8. **The VAT column is an amount** (23/12/2026), **and a client's lines stay
   plain** (25/12/2026): §5.

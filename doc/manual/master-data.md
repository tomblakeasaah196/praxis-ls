---
title: Master Data
area: master
summary: The Configure workflow, and the records every other screen reads from: clients, suppliers, your own companies, treasury, currencies, rates, the financial dictionary, tax, service types and the lists every form picks from.
covers: client/src/features/masterdata/master-data-page.tsx, client/src/app/layout/areas.ts
---

Master Data holds the records the rest of Praxis reads from: who your clients and suppliers are, which of
your own companies bills and buys, the bank and cash accounts money moves through, the currencies and
rates you use, the words your costs and invoices are written in, the tax rules, the services you sell and
the lists every form picks from.
Everyone who files, quotes or invoices uses these records. A smaller group keeps them right.

## The Configure Workflow {#md-configure}

**Configure** is a workflow in the ribbon. It holds the areas where your company is set up and governed,
rather than the daily work of one department. Master Data is the first of them.

![The Configure workflow and its areas](shot:md-configure)

| Area | What it is for |
|---|---|
| [Master Data](/master) | The records every other screen reads from: this chapter and the ones it links to |
| [Library](/library) | Every document filed in Praxis, in one place, the Trash where a removed file waits 30 days, and the training videos ([Library](#lib-access)) |
| [Control](/control) | What waits on a decision, the approval chains that decide it, compliance flags, users and roles, the audit log and AI control. The chapter: [Control](#ctl-access) |
| [Settings & Admin](/settings) | How Praxis looks and behaves for your company: appearance, the login screen, the app, website pages, document numbering, signatures and templates, calls and the module catalogue. The chapter: [Settings & Admin](#set-access) |

The row under the ribbon starts with the area you are in, **Master Data**. Press it to switch to another
Configure area. An area your company has not given you is not in that list. On a phone, press
**Configure** in the bar at the bottom, then the area you want ([On a Phone](#gs-find-your-way-phone)).

[Watch: Configure and Master Data](video:mdp1-clients-and-suppliers@00:36)

### Open Master Data {#md-open}

1. Press **Configure** in the ribbon. Master Data opens on its overview of every section.
2. Press a section in the row under the ribbon, such as **Clients**.
3. To come back to the overview, press Master Data Overview at the end of that row. On a screen too narrow
   for it, press **Master Data** at the start of the row, then **Master Data** in the list.

## Master Data's Sections {#md-sections screen=/master}

Master Data has ten sections. Each opens from the row under the ribbon, from
[Master Data Overview](/master) or from Ctrl+K. A section you cannot open is not in the row.

| Section | What it holds | Chapter |
|---|---|---|
| [Clients](/master/clients) | The companies you bill: their legal name, registrations, papers, contacts, terms and who looks after them | [Clients](#mdp-clients) |
| [Suppliers](/master/suppliers) | The companies you buy from: the same, plus how they are paid, withholding and their supplier scorecard | [Suppliers](#mdp-suppliers) |
| [Corporate Entities](/master/corporate-entities) | Your own companies: the legal entities that bill, buy, employ and report, with their registrations, shareholders, tax, letterhead and calendar | [Corporate Entities](#mdp-entities) |
| [Treasury](/master/treasury-accounts) | Your bank, cash and mobile money accounts, their signatories and reconciliation | [Treasury](#mdm-treasury) |
| [Currencies](/master/currencies) | The currencies you trade in and their exchange rates | [Currencies](#mdm-currencies) |
| [Expense Rates](/master/expense-rates) | The rates your providers charge, such as port, shipping line and transport tariffs | [Expense Rates](#mds-rates) |
| [Financial Dictionary](/master/financial-dictionary) | The cost and revenue lines quotations, costing sheets and invoices are written with | [Financial Dictionary](#mds-dictionary) |
| [Tax](/master/tax-jurisdictions) | Tax rates by country: VAT, withholding, corporate and payroll taxes, each dated from when it applies | [Tax](#mdm-tax), [Updating Rates for a New Finance Law](#rates-where) |
| [Service Types](/master/service-types) | The services you sell, their milestones, documents and commercial terms | [Service Types](#mds-service-types) |
| [Operating Standards](/master/operating-standards) | The lists every form picks from, such as customs regimes, Incoterms, container types and units, and the carriers and authorities | [Operating Standards](#mds-standards) |

[Watch: Master Data's sections](video:mdp1-clients-and-suppliers@00:48)

#### Related

- [Clients](#mdp-clients)
- [Corporate Entities](#mdp-entities)
- [Changes That Wait for Approval](#mdp-approvals)

```shot md-configure
open: /master/clients
as: patrick
device: desktop
crop: header.ribbon
sources: client/src/app/layout/ribbon.tsx, client/src/app/layout/areas.ts
marks:
  1: link "Configure" | The Configure workflow
  2: button "Master Data" | The area you are in: press it for Library, Control or Settings & Admin
  3: navigation "Master Data sections" | Master Data's sections
  4: link "Master Data Overview" | Every section on one page
```

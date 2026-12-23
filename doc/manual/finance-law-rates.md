---
title: Updating Rates for a New Finance Law
areas: hr, master
summary: When a Finance Law changes a tax or payroll rate, enter the new rate from the day it applies. Earlier months keep the old one.
covers: client/src/features/hr/payroll-rates.tsx, client/src/features/settings/tax-brackets-editor.tsx, src/services/accounting/payroll-rates.js, src/modules/master/tax_jurisdiction
---

Each year Cameroon's Finance Law (loi de finances) can change a tax or a payroll rate from 1 January.
In Praxis a rate is never typed over. You add a new version from the day it applies, and every month
before that day keeps the rate it had. A December payslip recomputed in February still uses December's
rate. This page is for the person who keeps the rates, usually the accountant.

> **Important:** Enter a rate only from the signed and published law, never from a draft or a press
> article. A draft can still change before it is signed.

## Where the Rates Are {#rates-where needs="MOD-07 view or MOD-17 view"}

Every rate lives on one screen, [Master Data · Tax](/master/tax-jurisdictions), in families:
VAT, withholding, corporate tax, payroll and other taxes. The payroll family, **Payroll & Social**,
holds CNPS, CFC, FNE, CAC, IRPP, RAV and TDL. Payroll reads them from there for the month it computes.

You can also see the payroll rates from [People & HR · Payroll](/hr/payroll): press **Rates**. It lists
each payroll rate in force, the day it applies from and its legal reference. Press **History** on a rate
to see its earlier versions with their dates, for example `01/01/2026 to 31/12/2026`.

| You can | With |
|---|---|
| See the payroll rates | Access to Payroll or to the Tax screen |
| Change a rate | The right to edit the Tax screen |

Without the right to edit the Tax screen, the **Rates** window says **Read only** and has no
**Update** button.

## Enter a New Rate {#rates-enter needs="MOD-07 edit"}

### Change a Percentage {#rates-percentage needs="MOD-07 edit"}

CNPS, CFC, FNE, CAC and VAT are percentages.

1. Open [Master Data · Tax](/master/tax-jurisdictions) and pick your country.
2. Open the family, for example **Payroll & Social**.
3. Press **Amend Rate** on the rate's row. From Payroll you can press **Rates**, then **Update** on the
   rate instead: it opens the same form.
4. Enter the new **Rate %**.
5. Set **Effective From** to the day the law applies, usually `01/01/2027`.
6. Write the article and the year in **Legal Reference**, for example `LF 2027 art. 12`.
7. Press **Amend Rate**.

The old version now ends the day before, and the new one starts on that day. Nothing before it changes.
**Effective From** must be after the day the latest version started: the form offers that day at the earliest.

If the new version has the wrong date and has not started yet, press **History** on the rate, then
**Withdraw** on that version. The version before it runs on as if nothing had been entered.

### Change a Scale or a Table of Amounts {#rates-bands needs="MOD-07 edit"}

IRPP is a scale of percentages by band of income. RAV and TDL are a set amount for each band of pay:
RAV by the monthly gross, per month; TDL by the monthly base salary, per year, withheld as one twelfth
each month.

1. Press **Amend Rate** on IRPP, RAV or TDL (or **Update** from the Payroll **Rates** window).
2. Press **Scales, Caps & Risk Classes (IRPP / CNPS)** if the details are not shown.
3. For RAV or TDL, under **Fixed amounts by band**:

   | Field | What to enter |
   |---|---|
   | **Up to** | The top of the band, in XAF. Each band's limit is higher than the one before |
   | Amount | What is due for pay in that band |
   | **Above** | The amount for all pay above the last limit |
   | **Amounts Are** | **Per Month** for RAV, **Per Year** for TDL, as the law states them |
   | **Nothing Due Below** | The pay under which nothing is due (TDL: `62000`). Leave empty if none |

   Press **+ Add band** for another band. Press ✕ to remove one.
4. For IRPP, change the bands and percentages under **Progressive scale (barème)**.
5. Set **Effective From** and **Legal Reference**, then press **Amend Rate**.

### What Happens to Payroll {#rates-payroll needs="MOD-07 edit"}

When you change a payroll rate, every payroll month that is **Computed** and ends on or after the new
date is computed again with the new rate, straight away. A message names the months. A month that is
already submitted, approved, validated or paid is not changed. A month that is still open picks up the
new rate when it is computed.

If a month could not be computed again, a message names it and says why. That month keeps the old rate
until you compute it again from its run.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Payroll recomputed with the new rate: January 2027 | The months named now use the new rate | Check the run's totals |
| The January 2027 payroll was not recomputed and keeps the old rate: *reason* | That month could not be computed again | Open the run and press **Compute** once the reason is dealt with |
| The table needs one top band, for everything above the last limit. | **Above** has no amount | Enter the amount for the top band |
| Each band's upper limit must be higher than the one before it. | Two limits are equal or out of order | Correct the limits |
| Every band needs an amount of 0 or more. | A band has no amount | Enter `0` for a band where nothing is due |
| Both accounts are required | The debit or the credit account is empty | Leave the accounts as they were: payroll withholdings are debited to 422 |
| The new rate must start after 01/01/2027, the start of the latest version. The earliest date allowed is 02/01/2027. | **Effective From** is on or before the day the latest version starts | Choose a later day, or withdraw the latest version first if its date is wrong |

#### Related

- [Where the Rates Are](#rates-where)

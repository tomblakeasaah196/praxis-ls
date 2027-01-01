# Extra-charge simulation: what was decided, and how it counts

A container that stays too long at the port, or comes back too late, is billed by the shipping line and by the
port: demurrage, storage, yard occupancy, plugging for a reefer, detention. This says how much, before the
bill arrives. Sea imports only.

First written on 23/12/2026 as a list of what was wrong with the old calculator. Rewritten on 26/12/2026, when
it was replaced.

## Decided (owner, 23/12 and 26/12/2026)

1. **It lives in Sales & CRM, Extra-charge Simulation**, and an operations file opens the same card on its own
   containers. One calculation, two places.
2. **Each shipping line has its own rates, and each port its own.** One without them uses the country's
   fallback card and says **Estimate**: one word, the reason behind the ⓘ.
3. **Red until it is its own.** On the Rates tab, a line or a port that borrows its rates, or whose rates
   nobody confirmed, is red. Saving its rates turns it green on every file.
4. **Whoever holds Approve on MOD-28 changes the rates**, and they count at once. A change is a new version
   from its date; nothing is overwritten, and a saved simulation keeps what it said.
5. **Storage is one line**, opened to see what goes to whom.
6. **Counting starts the day the container is unloaded**, box by box. Without that date the ship's arrival is
   used, and the figure is an Estimate.
7. **Yard occupancy after 15 days**, as a terminal's own bill says, not from day 14 as the old calculator had it.
8. **Cameroon, and transit to Chad and the Central African Republic.** No exports.
9. **A discount is an estimate** (owner, 31/12/2026, in place of "a discount is a try" of 26/12/2026). It is saved
   on the file or with the simulation, and the client's PDF and email say it: the charges, "Estimated discount
   (10%)", then the total with VAT counted after it, "Subject to the agreement of the shipping line". It is only
   on demurrage and detention, which the line bills. With none entered the paper says nothing of it.
10. **The client pays the exact cost**, as a disbursement. The fee for having paid first is the service charge
    line that quotations and invoices already carry.
11. **An approved costing is not touched** when the date moves: a new version is proposed for approval.
12. **Comparing with the real bill: not now.**

## How each charge counts

`extra_charge_simulation.rules.js` holds all of it, with no price, no date of today and no database in it.

| Charge | Who bills it | Counted |
|---|---|---|
| Demurrage | The line | Unloading is day 1 and the day it leaves counts. After the free days, `first_days` at the first price, then the second |
| Storage | The port | From the day after unloading, without Sundays and public holidays where the port says so. The steps are days of that same count, the free days included |
| Yard occupancy | The port | Once per container, when it is there more than `after_days` days |
| Plugging | The port | Each day a reefer is there |
| Detention | The line | From the day after it leaves the port until the empty is back, after its own free days |

A box that has left keeps its own dates. A box still in the port is counted to the day being tried. **Free
Until** is the last day before the first of demurrage, storage and yard occupancy starts, so it is a promise
about the bill and not only about the shipping line. **Cost Today** counts what has happened: a box that has
not arrived, or a day to leave that is still to come, is not in it. A file with a container nothing dates gives
no figure at all, because the total would leave that container out.

One file is priced from one version of each card, the one of the day its first container was unloaded. A card
entered for a later date changes nothing before it.

The storage count was checked against a terminal's bill of October 2023: a box charged from 23/09 to 30/10 was
billed 32 days, which is that period without its Sundays.

## On an operations file

The Extra Charges tab, and the button at the top of the file, show for a sea import and for road transit to a
hinterland country (`rules.appliesTo`). Everything is read from the file: nothing is typed to get a figure.

| What | Where it is kept |
|---|---|
| Free Time in Port, Free Time for the Empty | Two fields of the file's own form, in `dossier.details_json` (`free_time_port_days`, `free_time_empty_days`). The milestones read the second one for the empty's reminders. Empty means the line's own days |
| Estimated Gate-Out, days for the empty, a destination somebody chose | `dossier_extra_charge` (migration 15871), one row per file |

`PUT /extra-charge-simulations/file/:dossierId` keeps them, for whoever may edit the file, while it is open.
An estimated gate-out that has gone by is kept but not used: the charges are counted to today, and the tab says so.

**A delivery note gives its containers the day they left the port.** Issuing one fills it where nobody had: the
note's own date, or today for a delivery still to come. A person corrects it on the file. Cancelling the note
takes back only what it wrote. Containers without a number have no row to hold a date, so the note's line does.
Where no container of the file says anything, the day typed on the empty container's stage (`milestone_instance.free_from`,
15922) is taken for all of them, as an estimate.

## On a costing, a quotation and a PDF

`extra_charge_simulation.papers.js` writes them. One line per charge, at exact cost, with the supplier's VAT beside
it: the fee for paying first is a service line those papers already have. The estimated discount is on the PDF
alone: a costing and a quotation keep the full amounts, as the line has not agreed to it. All three read what is SAVED on the file, so the screen offers to save first.

`extra_charge_item` (migration 15872, seed 90999998) says which line of the catalogue each charge is. Writing them
again changes the amount of the lines already there and never adds a second one.

| The file's costing | What Update Costing does |
|---|---|
| None yet, or rejected | Creates a draft with these charges |
| Draft | Changes the draft |
| Approved | Leaves it as it is and sends its **next version** for approval, with a reason |
| Waiting for a decision | Nothing, and says so |

**The next version of an approved costing** (`costing.version.js`, table `costing_version`) is not the unlock. The
approved sheet stays in force, and money can still be asked against it, until the version is approved. Then its
lines replace the sheet's, the revision goes up by one, and whoever listens to an approval hears it as usual.
The signatures of the sheet it replaces end as "replaced" (`signed_paper.end`), and the page says Version 2.
Rejecting it changes nothing on the sheet. One version waits at a time: a newer one takes its place. Whoever
proposed it cannot approve it. A line money was already asked against keeps its place, at zero if it has to.

The PDF is `EXTRA_CHARGES` for a file and `EXTRA_CHARGE_SIMULATION` for a saved simulation, with its own email. A
simulation saved before the present calculation has no detail to print and says so.

Its lines come from each container's own dates (`linesOf` in `extra-charges.js`), never from `charges`, which gives the
first date and the most days of them all: true of a file, false of most of its containers. Beyond 24 lines they are
joined by kind of container, and the page says so. It says "free time", never "nothing is billed": plugging has none.

## The morning warnings

Every morning at 07:10 (`EXTRA_CHARGE_WARNINGS_CRON`, LIVE only) `extra_charge_simulation.warnings.js` looks at
every open file the charges apply to, with the same estimate its tab shows.

| When | Who is told |
|---|---|
| Three days before the free time at the port ends (SOON) | The person in charge of the file |
| The first day that costs (PAID), with the price of each extra day | The person in charge, the roles in Also Tell (Milestones, Scheduling Policy) and the CEO |

One message to a person per morning, by the bell and by email. `dossier_extra_charge.told_step` keeps what was
told, so nothing is said twice; it is emptied when it is no longer true, so a ship that comes later is news
again. A file nobody hears of goes to whoever may change the files. Only the days in the port: the empty to
bring back is told by the file's milestones.

## Where the rates are

`extra_charge_tariff` (migration 15870): one row per card and per date, `scope` LINE or PORT, the prices in
`body` with the shape of `packages/shared/schemas/extra-charge.js`. `is_fallback` marks the card a country's
other lines or ports borrow. `extra_charge_zone` holds the destinations of a country and the words that
recognise them in a file's delivery place.

What the migration puts in, and where each figure was read, is in the rows themselves (`source_name`,
`source_url`) and is shown on the Rates tab.

- **Published and entered:** Maersk, CMA CGM and Hapag-Lloyd for Cameroon; the Douala container terminal.
- **Published, not confirmed yet:** Kribi. The prices were printed by a magazine, not found on the terminal's own
  site, and the article has gone: the link opens the copy the Internet Archive keeps (15874). Its yard occupancy was
  not in it, so Douala's is there.
- **Nothing published:** MSC, Grimaldi, COSCO and PIL. They borrow Maersk's until somebody enters theirs.

A country with no card at all gives no figure and says so: add its fallback line card and its port card by
migration, then its people can edit them.

## What changed from the old calculator

It is worth knowing when a figure of before does not match: free days under 11 changed nothing, the second
demurrage price always began on day 22, storage counted Sundays, the shipping line was never read, and every
container of a file had to leave on one date. A simulation saved before keeps its row as it was: the list and
the window give its total, and changing it saves a new one, because its detail has another shape.

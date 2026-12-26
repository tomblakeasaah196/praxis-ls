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
9. **A discount is a try.** It is never saved on a file.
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

## Where the rates are

`extra_charge_tariff` (migration 15870): one row per card and per date, `scope` LINE or PORT, the prices in
`body` with the shape of `packages/shared/schemas/extra-charge.js`. `is_fallback` marks the card a country's
other lines or ports borrow. `extra_charge_zone` holds the destinations of a country and the words that
recognise them in a file's delivery place.

What the migration puts in, and where each figure was read, is in the rows themselves (`source_name`,
`source_url`) and is shown on the Rates tab.

- **Published and entered:** Maersk, CMA CGM and Hapag-Lloyd for Cameroon; the Douala container terminal.
- **Published, not confirmed yet:** Kribi. Its yard occupancy was not in the list found, so Douala's is there.
- **Nothing published:** MSC, Grimaldi and COSCO. They borrow Maersk's until somebody enters theirs.

A country with no card at all gives no figure and says so: add its fallback line card and its port card by
migration, then its people can edit them.

## What changed from the old calculator

It is worth knowing when a figure of before does not match: free days under 11 changed nothing, the second
demurrage price always began on day 22, storage counted Sundays, the shipping line was never read, and every
container of a file had to leave on one date. A simulation saved before keeps its row as it was: the list and
the window give its total, and changing it saves a new one, because its detail has another shape.

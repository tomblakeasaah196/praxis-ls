# Extra-charge calculator: notes for the next piece of work

Written 23/12/2026, when the calculator moved from Commercial to Sales & CRM, Extra-charge Simulation. **Nothing in
it was changed by the move.** This page is so the decisions already taken are not lost.

## What it is for

A container that stays too long at the port, or comes back too late, is billed by the shipping line and by
the terminal: demurrage, storage, yard occupancy, plugging for a reefer, detention. The calculator says how
much, before the bill arrives.

## Decided (owner, 23/12/2026)

1. **It lives in Sales & CRM**, one tab. Operations reaches it from the file (next point), not from a second
   copy.
2. **On an operations file, a button to estimate the extra charges**, filled from the file.
3. **On an operations file, a second button to update the costing** from a new estimated gate-out date: the
   date changes, the charges are worked out again, and the costing follows.
4. **Sea files only for now.**
5. **A result can go to four places:** a quotation, a costing, a PDF or email to the client, or simply be
   saved on the file.
6. The owner works on it personally before it is built. Do not start it without asking.

## Still to decide

- **The name of the date.** The owner said "estimated port gate out date" and was not sure of the term.
  *Gate-out* is the usual word for a full container leaving the terminal. The product already stores the real
  one per container as `out_of_port_on`; the new one would be its estimate (in French, "date de sortie du
  port prévue").
- **Free days.** Each charge has its own in practice. Today one number is asked for, and it is mostly
  ignored (below).
- **Whose rates.** Demurrage and detention are the shipping line's, storage and plugging the port's or the
  terminal's. Today there is one table for everybody. Real tariff sheets are needed to settle this.
- **What the client pays:** the charge at cost (a disbursement), or with a handling fee (a service, with VAT).
- **What happens to an approved costing** when the date moves: a new version to approve, or a change request.

## What the calculator does today, checked on 23/12/2026

All in `src/modules/commercial/extra_charge_simulation/extra_charge_simulation.rules.js`, `simulateCharges`.

| Finding | Detail |
|---|---|
| Free days under 11 change nothing | Demurrage starts at `Math.max(12, free + 1)`. One 40' HC from 01/08 to 26/08/2026 costs 453,831.20 XAF with 0, 7 or 11 free days, and 319,179.20 XAF with 21 |
| The second demurrage rate starts on day 22 | Written in the code, whatever the free days or the line |
| Storage ignores free days | Its four bands (12 to 20, 21 to 40, 41 to 70, 71 and more) are written in the code |
| Detention always gives 2 free days | Written in the code |
| The shipping line changes nothing | It is saved with the simulation and never read by the calculation |
| It can say EXCEEDED and bill nothing | The status compares with the free days typed, the bill with day 12 |
| It needs a gate-out date | Without one there is no charge at all, so it cannot answer "what if it leaves on the 20th?" |
| One gate-out for every container | A file whose boxes leave on different days is billed as if they left together |
| There is a second, older calculation | `computeDemurrage`, demurrage only, reached when no container list is sent. `doc/LEGACY_PRICING_INTEGRATION_PLAN.md` recommends retiring it |

## What the product already has to build on

- **Dates per container:** `dossier_container_unit` holds `discharged_on`, `out_of_port_on` and `returned_on`
  for each box, with its size and type. The screen's note that the system does not know them is out of date.
- **Rates by provider:** `rate_provider` has shipping lines, port authorities and terminals, and
  `expense_rate` already prices by provider and container type, with a history and a start date. The kickoff
  notes also asked for these rates to come from Master Data, Expense Rates.
- **The tariff in use:** setting `commercial.extra_charge_rates` (seed 9093), edited from the screen.
- **Disbursement or service:** `doc/OHADA_KB.md` covers demurrage billed at cost against demurrage re-billed.
- **Access:** the module is MOD-28. Sales has it by default and Operations does not, so the buttons on the
  file need that access given to Operations.

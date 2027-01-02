---
title: Extra Charges on a Sea Import
areas: sales, operations
summary: What a sea import costs when its containers stay too long at the port or come back late, before the bill arrives, and how to put it on a costing, a quotation or a PDF.
covers: client/src/features/commercial/extra-charge-simulations.tsx, client/src/features/commercial/extra-charge-simulation-360.tsx, client/src/features/commercial/extra-charge-estimate.tsx, client/src/features/commercial/extra-charge-papers.tsx, client/src/features/commercial/extra-charge-rates.tsx, client/src/features/operations/file-extra-charges.tsx, src/modules/commercial/extra_charge_simulation
---

A container that stays too long at the port costs money every day, and so does an empty container that
comes back late. Praxis counts these charges for you: until when everything is free, what is due today, what
each extra day adds, and the total for any day you want to try. It covers sea imports delivered in the
country and those that go on to Chad or the Central African Republic.

Use the operations file when there is one: it already knows its shipping line, its port and its containers.
Use the simulator in Sales & CRM before there is a file, for example to answer a client who asks a price.

## What Is Counted {#xc-charges needs="MOD-28 view or MOD-29 view"}

| Charge | Who bills it | When |
|---|---|---|
| **Demurrage** | The shipping line | Each day the container stays in the port after its free days |
| **Storage** | The port | Each day after the port's own free days. In Douala only working days count |
| **Yard Occupancy** | The port | Once per container, when it stays more than 15 days in Douala |
| **Reefer Plugging** | The port | Each day a refrigerated container is plugged in |
| **Detention** | The shipping line | Each day the empty container comes back late |

The shipping line counts the day the container is unloaded as the first free day. The port counts from the day
after. The free days depend on the shipping line, the kind of container and where the container goes.

### Who Does What {#xc-who}

These are the rights of a new company. Your administrator can change them.

| Who | What they can do |
|---|---|
| Sales | Work the charges out in the simulator, and add them to a quotation. Sales cannot open an operations file |
| Operations | See the charges of a file, change its dates, and update its costing. Operations cannot add them to a quotation |
| Management, Finance | See both. They confirm the rates |
| The CEO | All of it |

So when the charges of a file must go on a quotation, Operations gives Sales the shipping line, the port, the unloading day and the
containers. Sales enters them in the simulator, and presses **Add to a Quotation** there.

### Read the Word Estimate {#xc-estimate needs="MOD-28 view or MOD-29 view"}

A red **Estimate** beside the charges means that a rate or a date is not certain. Press the ⓘ beside it to
see why:

| Reason | What to do |
|---|---|
| The shipping line's own rates are not entered. | Another line's rates are used. Enter the right ones: [Keep the Rates Up to Date](#xc-rates-edit) |
| The port's own rates are not confirmed. | Check them against the port's price list, then save them |
| Some containers have no unloading date, so the ship's arrival is used. | Enter **Discharged** on each container of the file. If there is no box for it, the service counts its containers by type only: see [The Details Tab](#mds-st-details) |
| Some empty containers came back with no day out of the port, so the day they came back is used. | Enter **Out of Port** on those containers |
| No container has its own day out of the port, so the day given on the empty container's stage is used for all of them. | Enter **Out of Port** on each container |
| The destination was not recognised. | Choose the **Destination** yourself |
| No place of delivery was given, so the port's own area is used. | Enter the place of delivery on the file, or choose the **Destination** yourself |
| A container type does not say its size, so 40' is used. | Choose a container type that says 20' or 40' |

Without the word **Estimate**, every rate and every date used is a confirmed one.

## The Extra Charges of a File {#xc-file needs="MOD-29 view"}

Open the file from [Operations · Files](/operations/files), then its **Extra Charges** tab. It is also behind the
three dots, **Operations file actions**. It shows for a sea import, and for road transit to a neighbouring country.
You type nothing: the figures come from the file.

| What you see | What it means |
|---|---|
| **Free Until** | The last free day at the port, for the container whose free days end first. **Reefer Plugging** has no free days: it is billed from the first day |
| **Cost Today** | What is due today, before VAT |
| **Each Extra Day** | What one more day at the port adds, before VAT |
| **Estimated Gate-Out** | The day you expect the containers to leave the port. The table counts to that day |
| **Empty Back After (Days)** | How many days after leaving the port the empty comes back. **Detention** is counted from it |
| **Estimated Discount (%)** | The discount you expect from the shipping line on its own charges, **Demurrage** and **Detention**. Once saved on the file, it prints on the PDF for the client, subject to the agreement of the shipping line |

The table lists each charge with its days, the day it starts and its amount. Press **Storage** to see how the
amount is shared, for example between the port authority and the terminal. With several containers, press
**See Each Container**: each one has its own dates and its own amount. When they do not all pay the same days, the
table gives the fewest and the most, for example 15 to 24, and the day the first one starts. A container that has left
the port keeps the day it left. The date you try is for those still there.

### Change What the Charges Depend On {#xc-file-save needs="MOD-29 edit"}

1. On the file, open the **Extra Charges** tab.
2. Set the **Estimated Gate-Out**. The figures change at once.
3. Under **What They Depend On**, check the **Destination**. The free days and the storage price follow it.
4. When the shipping line agreed something else than its usual free days, enter **Free Time in Port (Days)** or
   **Free Time for the Empty (Days)**. Left empty, the usual days are used, shown in grey.
   With ordinary and refrigerated containers together, both show, **11 / 2** for example: the ⓘ says which is which.
5. When you expect a discount from the shipping line, enter it in **Estimated Discount (%)**.
6. Press **Save on the File**. To go back to what was saved, press **Undo** instead.

The two **Free Time** fields are also on the file's own form, so you can fill them in when you open the file.

> **Tip:** Issue the delivery note when the containers leave. Praxis writes the day they left the port on each
> container of the note, and the charges stop there. You can correct that day on the container, in
> **Out of Port**.

### Update the Costing {#xc-costing needs="MOD-29 view, MOD-46 edit"}

1. On the file's **Extra Charges** tab, press **Update Costing**.
2. If you have changes that are not saved, press **Save and Continue**.
3. Read what will change: each charge with the amount **On the Costing** and the **New Amount**.
4. Press the button at the bottom. Its name says what happens:

   | The costing is | The button | What happens |
   |---|---|---|
   | Not there yet | **Create Costing** | A draft is created with these charges |
   | A draft | **Update Costing** | The amounts are written on the draft |
   | Approved | **Send for Approval** | The approved costing stays as it is. The new amounts go for approval as its next version, with your reason in **Why It Changes** |
   | Waiting for a decision | None | Wait for the decision, then try again |

A version that is approved takes the place of the costing's lines. A version that is rejected changes nothing,
and whoever proposed it reads the reason. The person who proposed a version cannot approve it.

The charges are written at their exact cost, without a margin or a fee.

### Add the Charges to a Quotation {#xc-quotation needs="MOD-27 create or MOD-27 edit"}

1. On the file's **Extra Charges** tab, or in a simulation, press **Add to a Quotation**.
2. Choose **New Quotation**, or **One Already Started** and pick the draft. A quotation that waits for its approval is not in the
   list.
3. When there is no operations file, choose the **Client** of a new quotation. You can also do it later, before you send it.
4. Press **Create Quotation** or **Add to the Quotation**. The quotation opens.

Each charge becomes one line, at the exact amount. Adding them again changes the lines that are there and never
adds them twice. The estimated discount is not included.

The lines carry no profit for your company. To earn something on them, change the prices on the quotation, as in
[Price the Worksheet](#sales-quotations-price).

### Send the Charges to the Client {#xc-pdf needs="MOD-28 view or MOD-29 view"}

1. Press **PDF for the Client**. On a simulation you have saved, press **View** at the top instead.
2. Check the page: it says when the free time ends, each charge, the estimated discount when there is one, and the
   total with VAT. Containers with different
   dates each have their own line. When there are too many dates for one page, there is one line for each kind of
   container.
3. Print it, download it or email it with the buttons of the page.

> **Important:** A page the client has received cannot be taken back. Before it leaves, check the dates, the number of
> containers and the total, and look for the word **Estimate** beside the charges: if it is there, tell the client that the
> amount can change. The client sees what the port and the shipping line charge, and never your margin.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Not enough to count the extra charges yet | The containers, the port or the arrival date are missing. The line under it says which | Press **Add Containers** or **Edit the File** |
| The estimated gate-out of 20/12/2026 has passed and containers are still in the port. The charges are counted to today. | The day you saved has gone by | Set a new **Estimated Gate-Out** and save |
| The costing already has these amounts. There is nothing to change. | The costing is up to date | Nothing |
| The costing is waiting for a decision. Update it once it is decided. | Somebody still has to approve it | Ask the approver, then press **Update Costing** again |
| Creating a costing is not in your access. Ask someone who prepares them. | The file has no costing and you may not create one | Ask the person who prepares the costings |
| No extra charge is due on these dates, so there is nothing to quote. | Everything is still free on that day | Try a later day |
| This operations file is closed. Reopen it to change its papers. | The file is completed or cancelled | A closed file stays closed: its charges are only to read |
| There is no exchange rate between EUR and XAF. Add it in Master Data, Currencies. | A price list is in another currency | Add the rate in [Master Data · Currencies](/master/currencies) |

## Know Before It Costs {#xc-warnings needs="MOD-29 view"}

Praxis looks at every open sea import each morning, a little after 07:00, and tells people by the bell and by
email:

| When | Who is told |
|---|---|
| Three days before the free time at the port ends | The person in charge of the file |
| The first day that costs, with the price of each extra day | The person in charge, the roles ticked under **Also Tell**, and the CEO |

Each of the two is said once per file. If the ship is delayed and the dates move, you are told again when the
new date comes near. Several files due on the same morning come in one message.

A file with nobody in charge is told to everyone who may change the files, so give each file a person in charge.
The roles are chosen in the **Scheduling Policy**: [Choose Who Hears That Work Is Late](#mds-st-late).

In **TEST** nobody is told, because those files are for practice.

## The Simulator {#xc-simulator screen=/sales/extra-charge-simulation}

The simulator answers the same question before there is a file. The **Simulations** tab lists what was worked out
and saved, with its shipping line, the day the containers leave and the total before VAT. Press one to open it.
The figures at the top show only those made **For a File**, or **Without a File**.

![A simulation for one container, with its charges](shot:xc-simulation)

### Work Out the Charges {#xc-simulate needs="MOD-28 view"}

1. Open [Sales & CRM · Extra-charge Simulation](/sales/extra-charge-simulation) and press **New Simulation**. It
   opens on its own page.
2. If there is a file, choose it: everything it knows is filled in. If there is none, or if your role cannot open files, leave it
   empty.
3. Choose the **Shipping Line** and the **Port**.
4. Enter **Unloaded On**, the day the containers come off the ship.
5. Choose the **Destination**.
6. Under **Containers**, enter how many and choose the type. Press **Add a Container** for another type.
7. Set **If They Leave the Port On**. The charges appear beside the form as you type, and under it on a phone.

![The charges of a simulation on a phone](shot:xc-simulation-phone)

### Save a Simulation {#xc-simulation-save needs="MOD-28 create or MOD-28 edit"}

1. Press **Save Simulation**, at the top of the page.
2. To change it later, open it from the list and change what you need.
3. Press **Save Changes** to keep the changes in it. To keep both, press **Simulation actions** (the three dots),
   then **Save as New**.

**View** shows a saved simulation as it prints.

A saved simulation shows what it said that day. Once you change something, it is counted again with the rates of
today.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Fill in the unloading date and the containers | Something needed is still empty | Enter the date, a quantity and a container type |
| Saved before the present calculation | An old simulation. Only its total was kept | Fill it in and press **Save as New** |
| You do not have the right to do this in Operations: Files. Ask an administrator. | You looked for a file, and your role cannot open files | Leave **Operations File** empty and fill in the rest yourself |
| This port is no longer in the list. Choose another one. | The port was removed since | Choose another port |
| This shipping line is no longer in the list. Choose another one. | The shipping line was removed since | Choose another line |
| There are no port rates for this country yet. Ask Praxis support to add the first ones. | No price list exists for that country | Write to Praxis from [Support](/support) |

## The Rates {#xc-rates screen=/sales/extra-charge-simulation?tab=rates}

Every figure comes from the **Rates** tab. It has one price list for each port and one for each shipping line.

![The rates of the ports and the shipping lines](shot:xc-rates)

| Mark | What it means |
|---|---|
| **Own Rates**, in green | The rates were read on the port's or the line's own price list |
| **Estimate**, in red | The rates are borrowed from another port or line, or nobody has confirmed them |

**Where They Come From** says whose rates they are, and **Since** the day they started. Press a row to see the
rates themselves, and the page they were read on when there is one.

### Keep the Rates Up to Date {#xc-rates-edit needs="MOD-28 approve"}

Enter the new rates as soon as a port or a shipping line publishes them. A file already unloaded keeps the rates
it had.

1. On the **Rates** tab, press the port or the shipping line. ![The rates of a shipping line](shot:xc-rates-line)
2. Change what differs. For a shipping line:

   | Part | What to enter |
   |---|---|
   | **Free Days** | For each destination, the free days **In the Port** and **To Return the Empty** |
   | **Days at the First Price** | How many days after the free days are billed at the first price |
   | **Demurrage, First Price** and **Demurrage, Second Price** | The price per day, for each size and kind of container |
   | **Detention** | The price per day of an empty that comes back late |

   For a port:

   | Part | What to enter |
   |---|---|
   | **Storage per Day** | The free days, then the price up to each day. **Transit Price** is for the destinations ticked under **Destinations at the Transit Price** |
   | **Count working days only** | Tick it when Sundays and public holidays are not billed |
   | **Who Gets the Storage** | How the amount is shared. The parts come to 100 % together |
   | **Yard Occupancy, Once per Container** | After how many days, and the amount for each size |
   | **Reefer Plugging per Day** | The price for each size |

3. Set **Applies From** to the first day of the new prices.
4. Write **Where You Read Them** and the **Web Address**, so that anybody can check.
5. Tick **Still an estimate** only if you are not sure of the figures.
6. Press **Save Rates**. Without that tick, the mark turns green, and everybody uses the new rates from that day.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Nobody has confirmed these rates yet. Check them against the official list, then save. | The rates are there but still an estimate | Compare them, then press **Save Rates** without ticking **Still an estimate** |
| The parts must come to 100 % together. | The shares of the storage do not add up | Correct the percentages |
| This day must come after the one before it. | Two steps of the storage are out of order | Correct the days |
| Enter a price, 0 or more. | A price is empty or is not a number | Enter it, or `0` when nothing is billed |
| No rates exist for this country yet, so there is nothing to start from. Ask Praxis support to add the first card. | The country has no price list at all | Write to Praxis from [Support](/support) |

#### Related

- [Choose Who Hears That Work Is Late](#mds-st-late)
- [Quotations](#sales-quotations)

```shot xc-simulation
open: /sales/extra-charge-simulation/new
as: patrick
device: desktop
do:
  - wait: button "Add a Container"
  - select: combobox "Shipping Line" = Maersk
  - fill: role=textbox[name="Unloaded On"] = 12/11/2026
  - select: combobox "Container type, line 1" = 40' HC
  - wait: text "Free Until"
marks:
  1: role=textbox[name="Unloaded On"] | The day the containers come off the ship
  2: button "Add a Container" | One line per type of container
  3: css=div:has(> :text-is("Free Until")) | The last free day at the port
  4: css=div:has(> :text-is("Each Extra Day")) | What one more day adds
  5: button "Save Simulation" | Keeps it in the list
```

```shot xc-simulation-phone
open: /sales/extra-charge-simulation/new
as: patrick
device: phone
do:
  - wait: button "Add a Container"
  - select: combobox "Shipping Line" = Maersk
  - fill: role=textbox[name="Unloaded On"] = 12/11/2026
  - select: combobox "Container type, line 1" = 40' HC
  - wait: text "Free Until"
  - scroll: text "Each Extra Day"
marks:
  1: css=div:has(> :text-is("Free Until")) | The last free day at the port
  2: css=div:has(> :text-is("Each Extra Day")) | What one more day adds
```

```shot xc-rates
open: /sales/extra-charge-simulation?tab=rates
as: nadege
do:
  - wait: heading "Shipping Lines"
marks:
  1: heading "Ports" | One price list per port, and below them one per shipping line
```

```shot xc-rates-line
open: /sales/extra-charge-simulation?tab=rates
as: nadege
do:
  - click: css=button:visible:has-text("Maersk")
  - wait: dialog
crop: modal
marks:
  1: text "Free Days" | Per destination and kind of container
```

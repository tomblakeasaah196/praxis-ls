---
title: Control Tower
area: tower
summary: Your home screen: the files in motion on a map, the ones that need a location, your headline figures, your briefing and Meeting View.
covers: client/src/features/dashboard, src/modules/dashboard/dashboard
---

The Control Tower is the first screen you see after you sign in. It shows your operations network at a
glance: every open operations file on a map and in a list, the files that cannot be drawn yet, your
headline figures, what is waiting on you, and your latest actions. Operations teams run their morning
meeting from it; everyone else uses it as a home page.

What you see depends on what your company gave you access to: a figure, a button or a panel about a
module you cannot open is not shown. The filters, the map, **Live Shipments** and **Meeting View** show only if you
can open [Operations · Files](/operations/files): without them, your figures come first.

A few words used on this screen: a leg is one part of a journey, such as port to port; an itinerary is all the
legs of one file, in order; a milestone is a stage of the work, such as customs clearance; a KPI is a headline figure.

## Your Network {#ct-overview screen=/}

The top of the screen greets you and says which data you are looking at: **live** in LIVE, **test** in
TEST ([LIVE and TEST](#gs-live-test)).

![The top of the Control Tower](shot:ct-overview)

| Part | What it shows |
|---|---|
| The greeting | Good morning, good afternoon or good evening, with your first name |
| Your network, live or test | Which data the screen shows. In TEST the word is red |
| The line under it | How many operations files are in motion, and how many tasks are awaiting your approval. Each count shows only when you can open what it counts. The approvals are your own: the ones waiting for your role, for you by name, or for a module you approve |
| **Operations Files** | Opens [Operations · Files](/operations/files), the full list |
| **Invoices** | Opens [Billing · Invoices](/billing/invoices) |
| **Meeting View** | Lower down, between the filters and the map, on the right: the tower full screen, for a meeting ([Meeting View](#ct-meeting-view)) |

A card may ask you to add a passkey, a quicker way to sign in. Press **Show me where** to do it, or **Dismiss** to hide it
([Quicker Ways In](#gs-quicker-ways)).

On a phone, the top of the screen is the same, and the filters fold into one line under it.

![The top of the Control Tower on a phone](shot:ct-overview-phone)

[Watch: your network at a glance](video:mt1-control-tower@00:32)

## Filter Operations {#ct-filters screen=/}

The filters decide which operations files the map and **Live Shipments** show. They do not change the
count at the top, which is always every file in motion.

There is no filter for one client. To see only one client's cargo, press **Operations Files** at the top and type the
client's name in the search box of that list.

![The filters](shot:ct-filters)

| Filter | What it does |
|---|---|
| **Transport Mode** | **All Modes**, **Air**, **Sea**, **Land**, **Rail**, or **No Transport** for work that moves nothing, such as warehousing or customs brokerage |
| **Territory** | A country code, such as `CM` |
| **Service Type** | One of your company's service types, or **All Service Types** |
| **Date Field** | Which date **From** and **To** look at. It does nothing until one of the two has a date: **Created Date**, **Updated Date**, **Planned Arrival** or **Planned Delivery** |
| **From** and **To** | The window of dates, day first, such as `01/12/2026`. **From** is the earlier day: the other way round, no file is found and nothing warns you |
| **Layer** | **Everything**, **On the Move** (files with a route to draw) or **At a Facility** (work done in one place) |
| **Location** | **Any Location**, **Verified Only**, or **Needs a Location** for files whose place is missing or not verified yet |
| **Completion** | **Open Only**, or **Include Completed** to bring back finished files |
| **Page Size** | How many files one page shows: 25, 50 or 100 rows |

### Filter the Tower {#ct-filter}

1. Change one filter or several. Nothing moves yet.
2. Press **Apply Filters**. The map and the list change. The filters you set show as small labels beside
   **Filter Operations**, such as **Sea** or **Including Completed**.
3. To show everything again, press **Reset**. The filters also go back to everything when you leave the Control Tower.

When there are more files than one page holds, a line under the filters says how many a page shows,
such as "Showing up to 50 operations." Press **Next Page** for the next files, and **First Page** to come back.

On a phone, press **Filters**. The filters open over the screen in four groups: **Transport**, **Place &
Status**, **Dates** and **Results**. Press **Apply Filters**. To show everything again, press **Reset**
beside **Filters**, or press **Clear**, which empties the boxes, then **Apply Filters**. **Next** and **First**
change page.

![The filters on a phone](shot:ct-filters-phone)

[Watch: filtering the tower](video:mt1-control-tower@01:04)

[Watch: the filters on a phone](video:mt1-control-tower@03:59)

## Live Shipment Map {#ct-map screen=/}

The map draws every open file that moves: a line per leg, from where it starts to where it goes, coloured
by how it travels. **Live Shipments**, beside it, lists the same files.

![The map and Live Shipments](shot:ct-map)

| Part | What it shows |
|---|---|
| **Live Shipment Map** | Under the title, how many legs are drawn across how many open files |
| The lines | One per leg. Sea, road, air and rail each have their own colour and icon in the legend under the map |
| A marker | A place. Its shape is the kind of place: a ship for a seaport, a plane for an airport, rooftops for a city, a warehouse for a terminal or a depot |
| A hollow marker | A point near the real address, used as a stand-in on the map. The file keeps the exact address |
| **Updated** | The time of what you see. Praxis reads the map again when you come back to this screen. To read it at once, press the ring under the two arrows at the top left |
| **Full Screen** | The map alone, over the whole screen. Press **Exit Full Screen** or `Esc` to come back |
| **Live Shipments** | The open files on this page, with how many are shown beside the title, such as "12 shown" |

Each row of **Live Shipments** shows the file's reference and status, the client, its route with every
stop on the way, the stage it is at and when it is due, and a bar of its milestones done.

> **Tip:** With the map selected, move between files with the arrow keys and press `Enter` to open one.

### Follow One File {#ct-itinerary}

1. Press a file in **Live Shipments**, or its line on the map. The map zooms to it and the other lines
   fade. **1 selected** shows under the map's title.
2. Its itinerary opens in place of the list. Under the reference are the stage the file is at now and the day it is
   due. Then comes each leg, from where to where, with its dates, who carries it and its notes when the file has them. ![One file's itinerary](shot:ct-itinerary)
3. To see what comes next, press **Open the operations file**, then its **Milestones** tab: the stages done, the one
   it is at, and those still to come.
4. To go back to the list, press **Close**, **Clear Selection** or `Esc`.

On a leg, **Optional** means the journey can do without it, and **No Transport** that nothing moves, as for a customs
clearance. **No Location** beside a place means that Praxis does not know where it is, and **Unverified** that nobody
has confirmed it.

When a leg has no verified place, the itinerary says so: "One leg has no verified location, so it is
not drawn on the map." Fix the place in the file.

[Watch: the map and one file's itinerary](video:mt1-control-tower@01:38)

## Not on the Map {#ct-not-on-map screen=/}

Some open files cannot be drawn: work done in one place, such as warehousing, customs brokerage or
business representation, and files whose place is missing or not verified yet. They are listed under the map,
so nothing open is missed. A file can be in both: one part of its journey is drawn, and another has a place to fix.

![Files that are not on the map](shot:ct-not-on-map)

| Part | What it shows |
|---|---|
| A file | Its reference, its service, the facility and the stage it is at |
| **Needs a Location** | The place of loading is missing although the service needs one, or the place it leaves from or goes to is not verified. These come first |
| A line in orange, such as **Port of loading missing** | What to add to the file. It can also be the departure airport or the departure station. With no such line, the place is in the file but nobody has verified it |
| A count, such as "3 to fix" | How many files need a location |
| **Fix locations in Operations** | Opens [Operations · Files](/operations/files) to add or verify them |

Press a file to open its itinerary, beside the map above ([Follow One File](#ct-itinerary)): **Unverified** or
**No Location** shows beside the place to fix. Press the file again to close it. When no open file has a place to fix
and all are drawn, the panel is not shown.

[Watch: what is not on the map](video:mt1-control-tower@02:20)

## Your KPI Band {#ct-kpi-band screen=/}

Up to four headline figures, chosen for your role, sit under the map, or at the top when you have no map. Press one to see what it counts.

![Your KPI band](shot:ct-kpi-band)

1. Press a figure. A window opens with the figures behind it and a table of what it counts.
2. Press the button at the bottom of the window to open the full list, when you can open it.

What is in another currency is counted in francs, at its rate. A purchase order whose currency has no rate shows
a dash and is left out of the total.

### Choose Your Four Figures {#ct-kpi-edit}

1. Press **Edit Tiles** under the figures. **Your KPI Band** opens. ![Choosing your figures](shot:ct-kpi-picker)
2. Your places are at the top, left to right, four at most. Press `✕` on the figure you no longer want: while all four
   places are taken, the figures in the list are grey and cannot be added.
3. Type in **Search metrics…** to find a figure, and press it to add it. Press `←` or `→` on a figure at the top to
   move it.
4. Press **Apply**. The band changes for you only.

**Restore Role Default** puts back the figures chosen for your role: press **Apply** to keep them. **Clear My Choice**
forgets yours at once and closes the window. Each of the two shows only when it has something to do.
A figure marked **Locked by your role** cannot be taken out. Only figures your role can read are offered.

[Watch: choosing your figures](video:mt1-control-tower@02:42)

## Briefing {#ct-briefing screen=/}

**Briefing**, under your figures, is what is waiting: active operations files, what awaits approval,
open compliance flags (a paper of a client, a supplier or an employee that is missing or out of date) and unposted journals
(accounting entries not yet in the books). Each is a link to its list, and shows only when there is
something to count and you can open the list. **Nothing is waiting on you.** shows when there is
nothing.

[Watch: the Briefing and the activity](video:mt1-control-tower@03:12)

## Applications {#ct-applications screen=/}

**Applications** holds a card for each area you can open. Press a card to open the area, or a page
named on it to go straight there. **More** shows the rest, and **Less** hides them again. **Browse
everything** opens search ([Search With Ctrl+K](#gs-search)).

To choose which cards come first, press your name, then **My appearance**, and tick the areas under **Control Tower
shortcuts**.

![Briefing and Applications](shot:ct-briefing)

## Recent Activity {#ct-recent-activity screen=/}

**Recent Activity** is your own latest actions in Praxis: what you created, changed, approved or
exported. Press a line to see its details, if you can open the company's Audit Log: if you
cannot, a message in red says that you do not have the right. Press **Previous** or **Next** under the list for other
ones. **No activity yet** shows until you have done
something.

## Meeting View {#ct-meeting-view screen=/}

Meeting View shows the tower on a big screen, for a meeting or for visitors: the map large, the headline counts above it
and nothing that can be changed by mistake. The bar at the top of Praxis stays. Everyone in the room can read the
figures and the names of your clients' files. To come back, press **Exit Meeting View** or `Esc`.

1. Press **Meeting View**. **Operations Meeting** opens over the screen. ![Meeting View](shot:ct-meeting)
2. Read the counts across the top: **Active Files**, **Moving**, **At a Facility**, **Need a Location** and,
   when you can open the approvals, **Approvals Waiting**. The filters you set are shown in one line.
3. Press a file's line on the map to show its itinerary beside it. That side is empty until you do.
4. Press **Auto-Refresh Every 2 Min** to keep the screen current through the meeting, and **Pause
   Auto-Refresh** to stop. **Refresh Now** reads it again at once.
5. Press `Alt+N` to open [My Notes](#ws-notes) over the meeting and write down what is said. `Esc` in the
   notes puts them away, and the meeting stays on the screen.
6. Press **Exit Meeting View** or `Esc` to come back.

**Read-Only View** at the bottom means nothing can be changed from Meeting View.

[Watch: Meeting View](video:mt1-control-tower@03:31)

## Getting Started {#ct-getting-started screen=/}

In LIVE, before your company's first operations file, the map and the list have nothing to show. A
**Getting started** list takes their place, and that of your figures and of **Briefing**: the steps that get your
workspace ready, such as creating a client or inviting your team. You see only those you can do. Press a step marked
**To do** to do it. Praxis marks it **Done** by itself once it is done. The list goes away once the first file is open. TEST has its sample
data from the start, so the list never shows there: switch to LIVE to see it ([LIVE and TEST](#gs-live-test)).

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No live shipments | No open file matches the filters. | Press **Reset**. If you typed dates, check that **From** is before **To**. |
| No plottable routes. A file needs a verified origin and destination to be drawn. | The map has no line to draw: the filters leave no file, or none of them has verified places. | Press **Reset**, or look under the map. |
| No routes to plot | None of the files shown has a route to draw. | Look under the map, or press **Reset**. |
| No structured itinerary | The file has no legs yet. | Press **Open the operations file** and add its legs. |
| Nothing is waiting on you. | No count in your briefing. | Nothing. |
| No activity yet | You have not done anything in Praxis yet. | Nothing. |
| Test data: the Control Tower is in TEST. | You are in TEST: the files are sample data. | Switch to LIVE for your real work ([LIVE and TEST](#gs-live-test)). |
| N hidden | Some figures you chose are not available here. | Press **Edit Tiles** to choose others. |

#### Related

- [Operations · Files](/operations/files)
- [Report a Problem](#sf-report)
- [LIVE and TEST](#gs-live-test)

```shot ct-overview
open: /
as: nadege
device: desktop
crop: viewport
marks:
  1: h1 | Your network, and what is in motion
  2: button "Operations Files" | The full list of files
  3: [aria-label="Control Tower filters"] | Narrow what the tower shows
  4: button "Meeting View" | The tower for a meeting
```

```shot ct-overview-phone
open: /
as: nadege
device: phone
crop: viewport
marks:
  1: h1 | Your network, and what is in motion
  2: [aria-label="Control Tower filters summary"] | The filters, in one line
```

```shot ct-filters
open: /
as: nadege
device: desktop
crop: [aria-label="Control Tower filters"]
marks:
  1: combobox "Transport Mode" | How the file moves
  2: combobox "Date Field" | Which date From and To look at
  3: combobox "Completion" | Open files only, or finished ones too
  4: button "Apply Filters" | Shows what you chose
  5: button "Reset" | Shows everything again
```

```shot ct-filters-phone
open: /
as: nadege
device: phone
do:
  - click: [aria-label="Control Tower filters summary"] button[aria-haspopup="dialog"]
  - wait: dialog "Filters"
crop: viewport
marks:
  1: combobox "Transport Mode" | How the file moves
  2: button "Apply Filters" | Shows what you chose
```

```shot ct-map
open: /
as: nadege
device: desktop
do:
crop: viewport
marks:
  1: heading "Live Shipment Map" | Every open file that moves
  2: button "Full Screen" | The map alone, full screen
  3: heading "Live Shipments" | The same files, as a list
  4: li > button[aria-pressed] | Press a file to follow it
```

```shot ct-itinerary
open: /
as: nadege
device: desktop
do:
  - click: li > button[aria-pressed]
  - wait: [aria-label^="Itinerary for"]
crop: viewport
marks:
  1: [aria-label^="Itinerary for"] h2 | The file you picked
  2: button "Close itinerary" | Back to the list
  3: button "Clear Selection" | Shows every line again
```

```shot ct-not-on-map
open: /
as: nadege
device: desktop
do:
  - scroll: region "Not on the Map"
crop: [aria-label="Not on the Map"]
marks:
  1: heading "Not on the Map" | Open files with no route to draw
```

```shot ct-kpi-band
open: /
as: nadege
device: desktop
do:
  - scroll: button "Edit Tiles"
crop: section[aria-label="Headline metrics"]
marks:
  1: section[aria-label="Headline metrics"] button[aria-haspopup="dialog"] | Press a figure for what it counts
  2: button "Edit Tiles" | Choose your four figures
```

```shot ct-kpi-picker
open: /
as: nadege
device: desktop
do:
  - click: button "Edit Tiles"
  - wait: dialog "Your KPI Band"
crop: modal
marks:
  1: input[placeholder^="Search metrics"] | Find a figure
  2: button "Restore Role Default" | Your role's figures
  3: button "Apply" | Saves your choice
```

```shot ct-briefing
open: /
as: nadege
device: desktop
do:
  - scroll: [id="ct-apps"]
crop: viewport
marks:
  1: heading "Briefing" | What is waiting
  2: [id="ct-apps"] | An area per card
```

```shot ct-meeting
open: /
as: nadege
device: desktop
do:
  - click: button "Meeting View"
  - wait: button "Exit Meeting View"
crop: viewport
marks:
  1: heading "Operations Meeting" | The tower for a meeting
  2: button "Auto-Refresh Every 2 Min" | Keeps it current
  3: button "Refresh Now" | Reads it again at once
  4: button "Exit Meeting View" | Back to the tower
```

# Praxis LS — Frontend Guide

**This is the one frontend document. If you read nothing else, read this.**

_Source of truth: `client/src/index.css` + `client/src/components/*` and `client/tailwind.config.ts`.
This doc summarises them so a new screen looks like the rest without reverse-engineering CSS.
**If this doc and the code ever disagree, the code wins — and the doc is a bug.**_

## What this replaces

F15 counted **six overlapping frontend plans**, and named the compounding problem
precisely: _"a new engineer cannot tell which is current — and the one that reads most
authoritative is the one that's wrong."_ Phase 5 consolidates them here. Each of the
others now carries a banner saying so, and each is kept for the history it holds:

| Superseded                  | What it was                   | Where its content lives now                                                       |
| --------------------------- | ----------------------------- | --------------------------------------------------------------------------------- |
| `FE_DESIGN_RULES.md`        | tokens + on-ramp              | **this file** — it was renamed, not rewritten                                     |
| `FRONTEND_PLAN.md`          | the Phase-0 hand-rolled stack | history; the platform-console proposal is still open                              |
| `LOVABLE_FIDELITY_PLAN.md`  | port the mock's look          | done in session 15, then largely undone by Phase 1's token pass (F17)             |
| `UI_DEPTH_OVERHAUL_PLAN.md` | HR / Fleet / WMS archetypes   | done; the screens are the record                                                  |
| `FE_IA_HANDOFF.md`          | module → navigation mapping   | still useful as a **reference**, not a plan                                       |
| `FE_IA_BUILD_MAP.md`        | which screens were scaffolded | superseded by `features/scaffold/screen-specs.ts`, which the app actually renders |
| `FE_WIRING_PLAN.md`         | wire scaffolds to APIs        | done through Phases 3-4                                                           |

Phase records, which are history rather than instruction, stay where they are:
`DESKTOP_UI_AUDIT.md` (the audit and its addenda), `PHASE4_CHECKLIST.md`,
`PHASE5_CHECKLIST.md`. `FORMS_MIGRATION.md` is a live worklist rather than a
plan: it carries the pattern for moving a module's validation into
`packages/shared` and the count of what is left.

**`npm run check:docs` fails the build if this file names a component that does not
exist.** That is not decoration — it is F5, the audit's root-cause finding, made
impossible to reintroduce. The previous version of this document confidently
documented two components, one deleted and one dead, for months.

> **Why that last sentence is in bold.** The previous version of this file told
> every new engineer that the default list screen was `<ResourceList>` and that
> write-capable lists used `<CrudResource>`. `crud-resource.tsx` never existed.
> `resource-list.tsx` existed with **zero call sites**. That is finding **F5** in
> `doc/DESKTOP_UI_AUDIT.md`, and the audit names it the _root cause_ of most
> other drift in the frontend: with no working paved road, 24 feature areas each
> paved their own.
>
> Everything below is verified against the code as of Phase 2. Every component
> named here exists, is imported by real screens, and has tests. If you follow
> this doc and something does not exist, **that is a defect in this doc** — fix
> it in the same PR.

Two hard rules underpin everything:

1. **Never hardcode colours.** Use the semantic tokens (Tailwind utilities like
   `bg-card`, `text-muted-foreground`, `border`) or the `lux-*` classes. Hex belongs only in
   `index.css`. The audit counted **122** raw palette colours; Phase 2 cleared most of them,
   and every one that remains breaks tenant white-labelling.
2. **Every accent resolves to `--primary`** — but **never use `--primary` for text.**
   The white-label loader (`lib/theme.ts`) overrides `--primary` at runtime, so anything
   tinted with it re-colours per tenant. As _type_ it measures **2.59:1** and fails WCAG AA,
   so text uses **`--primary-ink`** (`text-primary-ink`), which is derived per tenant to clear
   4.5:1 in both themes.

---

## 1. Design tokens

Defined on `:root`, re-tuned under `.dark`. Phase 1 retuned every failing pair; the values
below are current.

**Surfaces / text**

| Token                     | Light                  | Purpose                      |
| ------------------------- | ---------------------- | ---------------------------- |
| `--background`            | `rgb(243 246 251)`     | App backdrop                 |
| `--foreground`            | `rgb(16 30 52)`        | Primary text                 |
| `--card` / `--popover`    | `rgb(255 255 255)`     | Panel / dropdown surface     |
| `--muted` / `--secondary` | `rgb(247 250 253)`     | Subtle fills                 |
| `--muted-foreground`      | `rgb(78 98 128)`       | Secondary text (6.21:1)      |
| `--accent`                | `rgb(239 244 250)`     | Hover / selected fill        |
| `--border`                | `rgb(16 30 52 / 0.09)` | Hairline borders             |
| `--input`                 | `rgb(16 30 52 / 0.12)` | Field borders                |
| `--ink-3`                 | `rgb(90 108 133)`      | `.micro` label text (5.36:1) |

**Accent (tenant-overridable at runtime)**

| Token                  | Value                                           | Purpose                                              |
| ---------------------- | ----------------------------------------------- | ---------------------------------------------------- |
| `--primary`            | `rgb(245 130 31)`                               | Brand accent — **fills only**                        |
| `--primary-ink`        | `rgb(169 77 12)` light / `rgb(250 158 78)` dark | Brand accent **as text** (4.93:1 on the pill ground) |
| `--primary-mark`       | `rgb(216 114 27)` light / `rgb(245 130 31)` dark | Brand accent **as a glyph** (`text-primary-mark`): the nearest shade to the brand that clears 3:1, derived per tenant like the ink. My Notes on the rail, a star. Never text |
| `--primary-visible`    | `rgb(245 130 31)`, both themes                  | Brand accent **as the highlight of what is open**: the tint of the open module and the open record, the underline of the open page. The tenant's own colour, moved only when it is too close to the card to be seen (a pale yellow on white, a navy on the dark theme) |
| `--primary-foreground` | `rgb(255 255 255)`                              | Text _on_ primary                                    |
| `--ring`               | `rgb(245 130 31)`                               | Focus ring                                           |
| `--destructive`        | `rgb(210 68 58)`                                | Danger                                               |

**Status.** Used as _text_ (pills, ledger figures), so tuned to clear 4.5:1 **on the tinted
pill ground they actually sit on**, not on `--card`:
`--ok 25 117 73`, `--warn 133 95 11`, `--bad 181 58 50`, `--brand-blue-ink 20 108 161`.

Phase 5 retuned all four. Phase 1 tuned them against `--card` and the gate measured them
against `--card`, and they passed — but `.st-ok` is that colour over `rgb(var(--ok-fill) / 0.13)`,
and measured on the composite every light-theme pill failed AA (3.27–3.98:1). `check:contrast`
now parses the `.st-*` rules out of `index.css` and composites them, so a pill added tomorrow is
measured without anyone remembering to add it to a list.

**Ink vs fill is a real distinction, not tidiness.** `--ok` / `--warn` / `--bad` /
`--brand-blue-ink` / `--primary-ink` are for **type**. `--ok-fill` / `--warn-fill` / `--bad-fill` /
`--brand-blue` / `--primary` are for **grounds, marks and chart series**. Using a fill token as
type is a build failure (`check:contrast`) — `text-primary` measures 2.59:1 and 38 files were
doing it because `primary.DEFAULT` makes it the short spelling.

**Type, radius, shadow**

- `--font-body` and `--font-display` both resolve to **Inter** (self-hosted, `@fontsource-variable/inter`).
  `--font-display` survives as a token so the existing `font-display` call sites keep working;
  it is no longer a second typeface. Body is `13px / 1.45`.
- `--radius: 0.5rem` (8px). Pills use `999px`.
- Shadows: `--shadow-s` (cards), `--shadow-m` (raised), `--shadow-l` (overlays).
- There is **no** full-page mesh gradient any more (F17) — don't add one.

**Scales (`tailwind.config.ts`).** Use the ramp, never an arbitrary pixel value:
`text-micro` (11) · `text-label` (12) · `text-sm` (13, the body default) · `text-base` (14) ·
`text-lg` (16) · `text-title` (18) · `text-h2` (22) · `text-h1` (28).

**Breakpoints.** `sm` (640) and `md` (768) are phone/tablet boundaries and are **not** where
desktop decisions belong. Desktop layout goes in `lg` (1024), `xl` (1280) and `2xl` (1600).
A grid that goes two-up at `sm:` and never changes again is exactly the bug F2 describes.

---

## 2. Signature classes

| Class                        | Use                                                                                                                                                                         |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.lux-card`                  | Legacy panel surface. **New code uses `<Card>` / `<Panel>`.**                                                                                                               |
| `.micro`                     | 11px uppercase tracked label (eyebrows, table captions).                                                                                                                    |
| `.num`                       | Tabular figures for money/quantities — aligns columns.                                                                                                                      |
| `.status` + `.st-*`          | Status pill. Use the **`<Pill>` / `<StatusPill>`** primitive rather than the classes. Variants: `st-ok`, `st-warn`, `st-bad`, `st-blue`, `st-orange`, `st-info`, `st-mute`. |
| `.chip` (+ `.on`)            | Filter token. Use the **`<Chips>`** primitive.                                                                                                                              |
| `.lux-navlink` (+ `.active`) | Top-bar nav item. Nav only.                                                                                                                                                 |
| `.lux-mark`                  | Brand glyph tile.                                                                                                                                                           |

**Pre-auth only:** `landing-*` and `login-*` carry their own dark surface and deliberately
keep their entrance motion. Not for in-app screens.

---

## 3. Building a screen — the real on-ramp

### 3.1 Where things live

Screens are components under `client/src/features/<area>/`, exported, and routed in
`client/src/app/app.tsx`. Two more files decide whether anyone can _find_ them:

- **`client/src/app/layout/areas.ts`** — the area's section list. This is what the ribbon's
  second row draws AND what `hubTabs()` gives the hub, so a section added here appears in both
  or in neither. `areas.test.ts` fails if a hub has a page the list does not know about.
- **`client/src/app/screen-registry.json`** — the route's `module_key`. The ribbon filters on
  it, so an unregistered route is shown to _everyone_ regardless of their grants. Register the
  route when you add it; `areas.test.ts` enforces this for every section.

`NAV` (`app/layout/nav-model.ts`) is still the ⌘K palette's and the phone drawer's index — a
complete map of the product's areas, deliberately not permission-filtered. Unbuilt screens route
to `<Planned/>` (`features/scaffold/screen-scaffold.tsx`).

### 3.2 A list screen — `<ListPage>`

**This is the paved road.** `components/list-page.tsx` composes container + header + toolbar +
`DataList` + all four states + pagination. It exists, it is tested, and it is what the previous
version of this doc was describing when it pointed at components that did not exist.

```tsx
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { money } from "@/lib/format";
import { tr } from "@/lib/i18n";
import { useRecordOpener } from "@/lib/record-360";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";

export function OrdersPage() {
  const find = useListFilters(["status"]); // the search and the filters, in the address
  const list = useRegister<Order>("/orders", find.asked, {
    opensBy: "-created_at",
    bringForward: false, // `?focus=` is the record open over the list on a phone
    pageInAddress: true,
  });
  const { openRecord, sheetId, closeSheet } = useRecordOpener("/orders", list.rows, (r) => r.order_id);
  const [creating, setCreating] = React.useState(false);
  const newOrder = <Button onClick={() => setCreating(true)}>{tr("New Order")}</Button>;

  return (
    <ListPage<Order>
      title={tr("Orders")}
      action={newOrder}
      kpis={
        <StateTiles
          value={find.asked.status}
          onPick={(status) => find.set("status", status)}
          tiles={[
            { value: "", label: tr("All Orders"), count: list.figure("all") },
            { value: "DRAFT", label: tr("Drafts"), count: list.figure("drafts") },
          ]}
        />
      }
      toolbar={<SearchField {...find.search} label={tr("Search orders")} className="sm:max-w-sm" />}
      {...list.table}
      columns={[
        { key: "ref", label: tr("Number") },
        { key: "total", label: tr("Amount"), className: "num text-right", render: (r) => money(r.total, r.currency) },
      ]}
      rowKey={(r) => r.order_id}
      onRowClick={openRecord}
      empty={{ title: tr("No orders yet"), hint: tr("Create the first one from a file."), action: newOrder }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Orders"),
        action: <Button variant="outline" onClick={find.clear}>{tr("Clear Filters")}</Button>,
      }}
    >
      {creating && <OrderForm onClose={() => setCreating(false)} onSaved={openRecord} />}
      {sheetId && <Order360Modal id={sheetId} onClose={closeSheet} onChanged={list.reload} />}
    </ListPage>
  );
}
```

`features/operations/transit-orders.tsx` is this in full, and `components/list-rule.test.tsx` holds
the rule below to it.

#### One rule for every list (owner, 31 December 2026)

**Click the row, the record opens.** Nothing else on the row does anything, except one button where
`doc/MEETING_31_12_ENGINEERING_GUIDE.md` section 5 leaves one.

1. **`onRowClick` on every list.** A record with a page of its own takes `useRecordOpener` (§3.11). One
   that opens in a window takes `useRecordParam` (`app/layout/nav-trail-context.ts`), so its address can
   be sent and the back arrow closes it. The keyboard comes with it: one Tab into the table, the arrows
   from row to row, Enter to open. A row only opens what its reader may open: leave `onRowClick` out for
   somebody without the right (`useCanOpenRoute()`, §3.19).
2. **No buttons on the row.** Whatever stood there goes to the record's page first, behind the same
   right, and only then leaves the row. View, Edit, Submit, Approve and the rest live in the
   header of that page (the worksheet, §3.20). The one button a list may keep goes in `rowAction`, which returns null for a row
   that has none. Never a column of your own for it.
3. **A click on a link, a button, a box or a menu of the row does not open it**, nor does the end of a
   selection. `DataList` sees to it (`lib/row-open.ts`): no `stopPropagation` in a cell.
4. **Search, clickable totals, newest first, page by page.** `useListFilters` + `<SearchField>` +
   `<StateTiles>` + `useRegister`. The server searches, counts and sorts, over every record. A total that
   is an amount, not a state, is a plain `<KpiTile>` in the children of `<StateTiles>`.
5. **Back finds the list as it was left.** The search, the filters and the page are in the address
   (`?q=`, `?status=`, `?list_page=`), written in place, so they are not steps of the back arrow. The
   "← Orders" link of `<Record360Page>` goes there too; a page with its own link uses
   `useListAsLeft(basePath)` and gives the link `state={BACK}` (`lib/page-place.ts`). Nothing else is
   needed for the place on the page: `<KeepPlace>` in the shell puts every page gone back to where it was
   left, and opens any other at its top, so a page never scrolls `<main>` to 0 itself.
6. **New opens the new record**: hand the saved record to `openRecord`.
7. **The page is registered for ⌘K with its French title**, and so is the record (§10.4).

A PR that clears a row carries the table "button of today, where it went, who may press it", one line
for each button. A button nobody can find again is the way this rule goes wrong.

**Pass both empties.** A brand-new list and a filtered-to-nothing list are different situations
and want different actions. Offering "New invoice" to someone who mistyped a search is the
single most common thing screens get wrong here.

**`<ListPage>` does not fetch for you, on purpose.** Half the list screens in this app derive
their rows — filtering, joining an id→name map, merging two endpoints. A scaffold that owned
the fetch would be escaped immediately, which is what happened to `ResourceList`.

#### The grey Updated line, and the order a reader gives a list

Every list shows the day a person last changed each record, in grey under its number or name, and
sorts by it and by the dates it shows (owner, 30 December 2026). Everybody who may open the list
sees both. The server does the sorting: a list is read one page at a time, so an order made in the
browser would hold for fifty rows and be wrong for the rest.

- **A register** gets both from `useRegister(path, filters, { opensBy: "-invoice_date" })`, whose
  `table` goes to `<ListPage>` or `<DataList>`. A column sorts when it names what to sort by:
  `{ key: "due", label: tr("Due"), sort: "due_on", sortAs: "due" }`.
- **A side list** keeps its order with `useListOrder()` (`lib/list-order.ts`), draws `<SortControl>`
  above and gives each row its day: `<IndexRow changedAt={r.changed_at}>`. A board of cards draws
  `<UpdatedOn at={r.changed_at}>` under the name.
- **On the server** the list's repository says what it sorts by with
  `sortable("invoice", "i", { invoice_date: "i.issued_on" })` (`src/shared/records/changed-at.js`).
  Any other name is refused with `INVALID_SORT`.
- **A list opens by the paper's own date**, newest first; people and companies open from A to Z.

`tests/unit/register-sort-names.test.js` checks that what a page offers is what its list takes, and
`tests/integration/register-order.test.js` that every one of them runs, in LIVE and in TEST. Give a
new list its line in `tests/helpers/register-lists.js`.

### 3.3 A write form — `<Form>` + a shared schema

```tsx
import { finalInvoice } from "@shared";            // packages/shared — the API's own schemas
import { useZodForm } from "@/lib/use-zod-form";
import { Form, FormField, FormError } from "@/components/ui/form";
import { Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { useToast } from "@/components/ui/toast";

function SubmitInvoiceForm({ id, open, onClose, onSaved }: { … }) {
  const form = useZodForm(finalInvoice.submit, { defaultValues: { entry_date: todayISO(), source_doc_ref: "" } });
  const toast = useToast();

  return (
    <Dialog open={open} onClose={onClose} title="Submit invoice" description="Posts to the ledger.">
      <Form
        form={form}
        onSubmit={async (values) => {
          await tenant(`/final-invoices/${id}/submit`, { method: "POST", body: values });
          toast.success("Invoice submitted");
          onSaved();
          onClose();
        }}
      >
        <FormField form={form} name="entry_date" label="Entry date" required>
          {(field) => <Input type="date" {...field} />}
        </FormField>
        <FormField form={form} name="source_doc_ref" label="Document reference" required>
          {(field) => <Input {...field} />}
        </FormField>
        <FormError form={form} />
        <FormButtons busy={form.formState.isSubmitting} onCancel={onClose} saveLabel="Submit invoice" />
      </Form>
    </Dialog>
  );
}
```

**Validate with the API's schema, not a copy.** `packages/shared` holds the Zod schemas the
Express validators parse with. Import from `@shared` and the client cannot disagree with the
server about what is valid. Never add a client-side rule the schema does not have — put it in
`packages/shared` so the API enforces it too, or it is not a rule, it is a suggestion.

A 422 from the server is routed back onto the offending **field** automatically.

### 3.4 Data access

`useList(path)` and `useResource(fn, deps)` (`lib/use-resource.ts`) are thin shims over
TanStack Query, so you get caching, deduplication and background revalidation for free. They
return `{ rows | data, error, loading, reload }`.

- **`error` is an already-formatted STRING.** Render it. Do **not** pass it through `errMsg()` —
  that is for a caught exception, and applying it twice replaces the real server message
  (including the 403 permission text) with "Something went wrong." This was a live defect at
  16 sites (F12). There is a test that fails if it comes back.
- After a write, call `useRefresh()` rather than refetching by hand.
- Keep typed helpers in `lib/<area>-api.ts` rather than inline `tenant()` calls in components.
- **Lists are capped at 50 rows server-side** by the API's shared `page()` helper. If a screen
  filters client-side over an unpaginated fetch, its search cannot see past row 50 — pass
  `?limit=&offset=` and use `<Pagination>`, or move the search to the endpoint's `?q=`.

### 3.5 The primitives — don't hand-roll these

| Need                             | Use                                                                                       | Notes                                                                                                                                                           |
| -------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page shell                       | `<PageContainer>`                                                                         | `wide` (2160) · `standard` (1280) · `reading` (768) · `full`. Never write `mx-auto max-w-*`.                                                                    |
| List screen                      | `<ListPage>`                                                                              | §3.2.                                                                                                                                                           |
| The order of a list              | `useRegister` · `useListOrder()` + `<SortControl>` + `<IndexRow changedAt>`               | The grey "Updated" line and the sort menu, sorted by the server. §3.2.                                                              |
| What a list is narrowed to       | `useListFilters()` + `<SearchField>` + `<StateTiles>`                                     | The search, the filters and the clickable totals, kept in the address so Back finds them. §3.2. |
| Who created, changed, approved it | `<RecordDetails kind id readWith>`                                                       | On a record's own page, for those who approve there; draws nothing for the others. §3.16.                                          |
| Table                            | `Table, THead, TBody, TR, TH, TD`                                                         | `components/ui/table.tsx`                                                                                                                                       |
| Surface                          | `<Card>` / `<Panel>`                                                                      | `Panel` = titled card. Never nest cards.                                                                                                                        |
| Modal                            | `<Dialog>`                                                                                | Has the focus trap + restore the old `Modal` lacked. `Modal` is now an alias of it. Asks before what was typed in it is lost: §3.10.                                                                             |
| Confirm                          | `<ConfirmDialog>`                                                                         | Name the object and the action, not "Yes/No".                                                                                                                   |
| Form field                       | `<Field>`                                                                                 | Supplies the label association and `aria-required` / `aria-invalid`.                                                                                            |
| Text input                       | `<Input>` / `<Textarea>`                                                                  | The browser offers no old values in it (`autoComplete="off"` by default). `type="email"` and `type="tel"` still offer theirs; a contact's name asks for it: `autoComplete="on" name="contact_name"`. `<Textarea grow>` is a single paragraph in a list of them: one line like an `<Input>`, and as tall as its words. |
| Filling a dialog's fields when it opens | `useSeedOnOpen(open, record?.id, seed)` (`lib/use-seed-on-open.ts`)                 | **Never an effect that lists the record, or any object or array, as a dependency.** Every list is read again when the window regains focus, so the effect runs on the open form and clears what was typed (launch review, CST-01, APP-01). |
| Date input                       | `<DateField>`                                                                             | **Never `<Input type="date">`.** Reads and writes dd/mm/yyyy whatever the OS locale is; stores ISO. Takes `min`/`max`/`required` and an RHF `{...field}` spread (§3.12). |
| Date **and time** input           | `<DateTimeField>`                                                                         | **Never `<Input type="datetime-local">`** — it renders its date part in the OS locale too. dd/mm/yyyy HH:mm, 24-hour; stores `YYYY-MM-DDTHH:mm` (§3.12). |
| Month input                      | `<MonthSelect>`                                                                           | **Never `<Input type="month">`**: Chrome draws it in the browser's language and Firefox as a plain text box. A labelled list, "December 2026"; stores `YYYY-MM`; `from`/`to` bound it, and an old value outside them is still listed. |
| Choose a client, supplier, vehicle, driver, place, person or stock item | `<ClientSelect>` and its family (`components/record-select.tsx`) | The first 50 names, any other as you type, and Load More for 50 more. It holds the record's name with its id (`Picked`, `lib/picked.ts`), so a saved choice is named whatever page it is on. |
| A list that can pass 50 rows     | `pageUrl()` + `useMorePages()` + `<LoadMore>` · `useListPaged()` + `<Pagination>` for a table | **Never `useList("/clients")` alone**: the server sends 50 and nothing says there are others. A short list of our own is asked for whole (`?limit=200`). `test/every-list-has-a-next-page.test.ts` fails otherwise. |
| Choose one                       | `<Select>` · `<SearchSelect>` (server-backed) · `<EntityPicker>` (server-searched corporate entities, ACTIVE-only) | **Never a native `<select>`.** Its open list is the browser's, and on a phone the system's. `<Select>` takes `<option>` children or an `options` array; a dropdown under the field on every screen, thumb-sized rows under a finger, a search box over ten options. `no-native-select` fails the lint. |
| Tick / pick one                  | `<Checkbox>` / `<RadioGroup>`                                                             |                                                                                                                                                                 |
| On/off switch                    | `<Switch>` (`components/ui/switch`) · `<Toggle>` for a labelled settings row              | **Never a hand-rolled `role="switch"`.** The knob is a child of the track, so it cannot be drawn outside it. Takes `checked`, `onChange(next)`, `label`, `busy`, `disabled`. `no-hand-rolled-switch` fails the lint. |
| View switch                      | `<Segmented>` (2–5 fixed) · `<Chips>` (wrapping filters)                                  |                                                                                                                                                                 |
| Tabs                             | `<Tabs>` / `<TabList>`                                                                    | Real `tablist`/`tab` semantics + arrow keys.                                                                                                                    |
| Sections of one record           | `<SectionTabs>`                                                                           | A `<nav>` of buttons bound to `?tab=` — the 360 strip. One scrollable row on a phone; `sticky` to pin it. §3.16.                                                |
| The strip itself                 | `<ScrollStrip>`                                                                           | Layout only. `data-strip-active="true"` marks the tab; the strip centres it and fades the edges it can scroll towards. Any new tab bar goes inside this.        |
| A row's off-screen actions       | `<MoreMenu>`                                                                              | The `⋯`. One or two actions stay visible on the row; the rest live here, destructive last. §8.1.                                                                |
| The top of a worksheet: a costing, a quotation, an invoice, a request | `<WorksheetHeader>` + `<WorksheetActions>` (`components/worksheet`)                    | One main button (the next step for this reader, or Approve and Reject when it waits for them), View, one icon, and the `⋯`. Never a row of buttons drawn by hand. §3.20. |
| A page header's other actions    | `<PageSettingsButton>` · `<PageActionsMenu>`                                              | The header is ONE main button, an icon-only gear and a `⋮` for the rest, so it fits a phone. An item's `count` shows on the `⋮` as a badge: a queue stays visible. No menu is drawn when the reader holds none of its items.|
| A collection that is a table on a desktop and cards on a phone | `<ResponsiveList>` + `<RecordCard>`                                      | Only one branch mounts — never `hidden md:block` over both. §3.16.                                                                                              |
| Menu                             | `<DropdownMenu>` (actions) · `<Popover>` (content)                                        | A panel with its own buttons is a Popover, not a menu.                                                                                                          |
| Status                           | `<Pill>` / `<StatusPill>`                                                                 | `StatusPill` picks its tone from the value.                                                                                                                     |
| Figures                          | `<Stat>` (tile) · `<KpiRow>`+`<KpiTile>` (strip)                                          |                                                                                                                                                                 |
| States                           | `<EmptyState>` (with `action`) · `<ErrorState>` · `<LoadingRow>` · `<SkeletonTable>`      |                                                                                                                                                                 |
| A screen's fetch failed          | `<ScreenError message={error} what="Corporate entities" onRetry={reload} />`              | **Prefer this over a bare `<ErrorState>` for a failed fetch.** Shows the server's own message when the server answered, and `<ConnectionLost>` when it did not. |
| Unsaved form rescue              | `useFormDraft()` + `<DraftBanner>`                                                        | Autosaves what was typed; offers it back after a drop or a reload. Never restores silently.                                                                     |
| A write that must survive a drop | `submitQueued()` (`lib/outbox.ts`)                                                        | Queues on network failure and replays on reconnect under an `Idempotency-Key`. Still throws a 422/403 — only "nothing answered" is queued.                      |
| Feedback                         | `useToast()`                                                                              | `success` / `error` / `info`.                                                                                                                                   |
| Paging                           | `<Pagination>`                                                                            |                                                                                                                                                                 |
| Crash safety                     | `<ErrorBoundary>`                                                                         | Already at the app root and per route; add around risky widgets.                                                                                                |
| Unknown payload                  | `<DataView>`                                                                              | Never `<pre>{JSON.stringify(…)}</pre>` in the UI.                                                                                                               |
| Edit one field                   | `<InlineEdit>`                                                                            | Descriptive master data only — **never** a field on a posted document (§7.3).                                                                                   |
| Master-detail                    | `<SplitPane>`                                                                             | Keyboard-resizable. Replaces `lg:grid-cols-[260px_1fr]`. Pass `onClose` and a phone opens the record in a `<RecordSheet>` (§3.14).                              |
| A list's open record on a phone  | `<RecordSheet>`                                                                           | Full screen, ✕ top right, Back closes it, the list untouched underneath. `<SplitPane onClose>` renders it for you (§3.14).                                      |
| The list half of a `<SplitPane>` | `<IndexPane>` + `<IndexList>`                                                             | The search box and pager stay, the list scrolls between them, the open row is brought into sight (§3.14).                                                       |
| Row in a master-detail index     | `<IndexRow>`                                                                              | The open record's tint, its name in the accent, `aria-current`. Pair with `<SplitPane activeKind>` (§3.14).                                                    |
| Bulk actions                     | `<BulkBar>` + `useRowSelection`                                                           | Announces the count; scoped to visible rows (§7.2).                                                                                                             |
| Column control                   | `<ColumnsMenu>` + `useColumnVisibility`                                                   | Persists the HIDDEN set, per screen (§7.2).                                                                                                                     |
| The one button of a row          | `rowAction` of `<ListPage>` / `<DataList>`                                                | One at most, where the guide leaves one (§3.2). `<RowActions>` is what draws it and bounds it to the row height (§7.1). |
| A photo to look at closely      | `<PhotoButton name src>`                                                                  | Around an avatar that is the subject (a person's card, a group, an employee's record). Opens it large; nothing is clickable when there is no photo. Never inside a row that is itself a button. |
| A map of places                  | `<GeoMap>`                                                                                | `components/geo-map/geo-map`. Street tiles through our own signed `/api/map-tiles` route (the provider key never reaches a browser), zoom and pinch, geofence circles, pins grouped when close, token colours. Lazy: Leaflet is never in the main bundle. Hand it plain pins and fences; it fetches nothing. |

**One switch.** `<Switch>` is a `<button role="switch" aria-checked>`: Space and Enter, a focus ring,
a `busy` state that blocks a second press while a request is in flight, `bg-primary` for on, `motion-safe:`
transitions. Always give it a name: `label`, or `aria-labelledby` pointing at visible text. For a row with a label
and a hint use `<Toggle label hint checked onChange>` from `components/settings/controls`, which wires the name
and the description for you. The `praxis/no-hand-rolled-switch` ESLint rule is an **error** in all three
frontends and flags `role="switch"`, a `rounded-full` + `transition-transform` + `translate-x-N` knob, and the
`peer-checked:` checkbox recipe; `public-web/` and `platform-console/` carry their own copy of the primitive at
`components/ui/switch.tsx` (they cannot import from `client/`), and that file is the one path the rule allows.
The escape hatch is `eslint-disable-next-line praxis/no-hand-rolled-switch` with a written reason.

**A list to choose from is `<Select>`, never `<select>`.** This guide used to recommend the native one
because a phone "opens its own picker for it". That picker is a system panel in the system's colours and
typeface, over a tenant's form (24/12/2026), and on a computer the open list is the browser's too: only the
closed box was ever ours. Moving a screen over is a change of tag and import. `value`, `onChange={(e) =>
set(e.target.value)}` and the `<option>` / `<optgroup>` children stay as they are; `onValueChange` hands over
the value alone, and an `options` array is for a choice that shows more than words. Four things to know:

- **Its options are elements, not components.** `<Select>` reads its children, so call a function that
  returns `<option>`s (`{effectOptions()}`) rather than rendering one. A component there throws in development.
- **A value that is not in the list is not shown as the first option.** The list's blank choice is shown if it
  has one, else `placeholder`. A native select displays its first option over an empty field.
- **The field's label names the open list too.** It comes from the `<Field>`; outside one, pass `aria-label`.
- **Tests choose the way a person does:** `choose(control, "High")` and `optionsOf(control)` from
  `@/test/choose`, not `userEvent.selectOptions`.

`praxis/no-native-select` is an **error** in all three frontends. No file is exempt: `<Select>` itself holds
no native select. `platform-console/` and `public-web/` each have their own copy, with their own tokens and no
library behind it: `components/ui/select.tsx` is the control and `select-list.tsx` the open list. A public-web
form uses `components/ui/select-field.tsx`, which adds the label, hint and error; it takes `options`, not
`<option>` children, and its list is fetched after the page has painted, to keep the first paint in budget.

**Every drawer starts under the title bar.** A drawer, sheet or side panel starts at `top-[var(--titlebar-h)]`,
never at `top-0`: in the installed app the window's own buttons (extensions, minimise, maximise, close) sit over
the top corner, and a panel pinned there has its header and its Close underneath them. `--titlebar-h` is the
bar's height, never shorter than those buttons, and 0 on a phone screen in immersive mode, where the bar is
hidden; pad the panel's top with `var(--below-titlebar-pad)` for the notch there (`client/src/index.css`).
`<Dialog placement="right">`, `<RecordSheet>` and `<PraxisDrawer>` already do. The `praxis/panel-below-titlebar`
ESLint rule is an **error** in all three frontends and flags a `fixed` panel pinned to a side and the top, or a
`fixed inset-0` column, without `--titlebar-h`; the escape hatch is `eslint-disable-next-line
praxis/panel-below-titlebar` with a written reason.

**A panel's window controls are one set, in one order: minimise, full page, close.** `MinimizeIcon`, `ExpandIcon`
and `PanelCloseIcon` in `components/ui/icons.tsx` (the tenant's CEO chose them, 24/12/2026): a dash, a rounded
square and a cross in a finer line than the other icons. Chat and Mail, Praxis AI, Help and a call all use them;
a new panel does too, and shows only the ones it has. `XIcon` stays the cross of a dialog, a chip or a field.

**A click on the page shrinks the Chat and Mail drawer**, and still does what it was for. A control outside the
drawer that opens or shrinks it carries `data-comms-toggle`, or its own click would shrink the drawer first and
then open it again. A screen drawn inside the drawer calls `useKeepDrawerOpen(active)`
(`features/comms/drawer/comms-surface.ts`) while it holds something a saved draft would not bring back.

**The browser never translates the staff app or the admin console** (owner's decision, 22/12/2026). `client/index.html`
and `platform-console/index.html` carry `translate="no"` and `class="notranslate"` on `<html>`, and
`<meta name="google" content="notranslate">`; `tests/unit/no-browser-translation.test.js` fails without them. The tag
alone is not enough: it stops the browser offering, not a reader who picks Translate from the menu. The public site and
client portal (`public-web`) may still be translated by a visitor's browser.

**Words beside something that comes and goes sit in an element of their own.** A page translator (a browser's, on
`public-web`, or an add-on that ignores the marks above) swaps each run of text for `<font>` elements. React still holds the text node it
made, so the next time it puts something in front of those words, or takes them away, the browser throws
"Failed to execute 'insertBefore' on 'Node'" and the whole screen comes down. Edge goes further than Chrome: it joins
neighbouring texts into the first and drops the others, bare spaces included. It crashed chat (16/12/2026), then Send
and ticking a conversation on the mail page (22/12/2026). So `{busy && <Spinner />}{label}` is wrong and
`{busy && <Spinner />}<span>{label}</span>` is right; write `` {`${n} ${tr("selected")}`} ``, one string, not
`{n} {tr("selected")}`, which also keeps showing the old number after a translation. `<Button>` does it for its
label already. A shared component that draws a caller's `children` beside a sibling of its own uses `textRuns()`
from `lib/text-runs`. Two versions of one button count too: `{open ? <button><CheckIcon />Accept</button> :
<button><ChatIcon />Ask</button>}` is ONE button to React, which puts the new icon in front of the words, so both
labels need their `<span>`. To test a screen, write `describeTranslated()` in place of `describe()`, which
runs the block as each browser translates, call `translatePage()` from `test/page-translator`, and then use the screen
(`features/comms/inbox/page-translation.test.tsx` is the example).

On `public-web` this is what keeps the page up for a visitor who translates it. It has its own copy of both files, the
same as the client's (change both), and the busy spinner in `features/portal/ui/kit.tsx` may stand in front of words. Its examples are
the `page-translation.test.tsx` files under `components/site`, `features/portal`, `features/account-opening` and
`features/insights`.

**See them all:** `npm run workbench` in `client/` opens the Ladle workbench —
every primitive, every state, light and dark, with an a11y panel.
Stories: `src/components/ui/primitives.stories.tsx`.

### 3.6 Layout

The app shell wraps content in `<main>` with responsive padding, so screens **don't** add outer
padding or page chrome. One `<PageContainer>` per screen, at the top; nesting them is a bug.
Don't add `max-w-*` inside one — if a section must be narrower, constrain the section.

**The bottom of a long page is an in-flow spacer, not `<main>`'s padding.** `<main>`'s
`pb-24` is the clearance for the phone's fixed bottom nav, but the pull-to-refresh wrapper
between `<main>` and the page is `h-full` (the chat and AI screens need a definite height), so
a long page OVERFLOWS that wrapper — and a scroll container appends its end padding only after
its in-flow children, never after a descendant's overflow. Every long page lost the clearance:
its last ~66px sat behind the nav with the scroll already at its end, reported as "the 360
won't scroll down". The shell now closes every page with an empty block of the same height
(`app-shell.tsx`, after the routed screen). On a full-height screen it lands exactly in the
space the padding reserves and adds no scroll; on a long page it carries the clearance with the
overflow. **Change `<main>`'s padding and you change that spacer with it.**
`e2e/phone-record-sheet.spec.ts` asserts the end of a long page clears the nav.

### 3.7 Routes and bundle chunks

**Add your screen to `app/app.tsx` with `lazyNamed(...)`, like every other screen.** Routes are
lazy, so each one becomes its own chunk automatically. That is the whole of the chunking strategy
for app code — there is nothing to configure and nothing to add to `vite.config.ts`.

**Never add a `manualChunks` bucket.** This is not a style preference; it is the rule that keeps
the app from serving a blank page, and it has been broken once already:

> On 2026-08-04 production served an empty `<div id="root">`. `manualChunks` split `vendor-react`
> (react, react-dom, react-router) out of `vendor` (everything else) — but react-dom needs
> `scheduler` and react-router-dom needs `@remix-run/router`, and neither matched the react rule,
> so both stayed in `vendor`. The two chunks imported each other. The browser evaluated one, it
> re-entered the other before React's export binding was assigned, and TanStack Query's top-level
> `createContext` read `undefined`:
> `Uncaught TypeError: Cannot read properties of undefined (reading 'createContext')`.
> That throws during module evaluation, _before_ React renders — so neither ErrorBoundary can
> catch it and there is no fallback UI at all. The `feature-*` buckets were circular too
> (settings → hr → wms → fleet → settings).

A hand-drawn partition over an import graph can cut a cycle into it, and a cyclic chunk graph is a
blank page. So there is exactly **one** manual bucket, `vendor` (all of `node_modules`), which is
acyclic because a single bucket cannot import itself. To keep a heavy library out of the
first-load payload, add it to `ROUTE_LOCAL_VENDOR` in `vite.config.ts` and let Rollup place it
next to the route that imports it — never give it a bucket of its own.

Two gates enforce this and both run in CI: `vite.config.ts` throws on Rollup's `CIRCULAR_CHUNK`
warning (it warned last time, and the build went green anyway), and `npm run check:bundle`
re-derives the graph from what was actually written to `dist/`.

### 3.8 The shell — ribbon, rail, and where a screen's command goes

Desktop chrome is three bands, each with one job:

| Band      | Component                 | Contents                                                                                        |
| --------- | ------------------------- | ----------------------------------------------------------------------------------------------- |
| Title bar | `.wco` in `app-shell.tsx` | logo, search, LIVE/TEST, theme, alerts, account                                                 |
| Ribbon    | `<Ribbon>`                | row A the workflow families; row B the family's destinations, and the current screen's commands |
| Rail      | `<IconRail>`              | a constant strip of shortcuts — never route-dependent                                           |

**The six families come from the server.** `GET /permissions/mine` returns `groups` (which verbs
this user has modules in, in catalogue order) and `byGroup` (which modules are under each). That
partition is `platform.module_catalogue.group_key` and there is **no second copy of it in the
client** — do not add one. What the client owns is presentation: a label and glyph per verb
(`ribbon-model.ts`) and the route each module gates (`screen-registry.json`).

**Row B says what is open, in two marks.** The open **module** is a tint of the accent with its
name in `--primary-ink`: the switcher (Operations), or one of a row of modules (Monitor's
Control Tower). The open **page** has the accent line under it that a record's own tabs have. A
module's own address (`/operations`) opens its first page, so that page is the one marked.
Outside the menu (a document viewer) nothing is.

**A hub does not draw its own tabs on desktop.** `<TabbedHub>` renders the strip below `md` only,
because that is where there is no ribbon. Build the tabs with `hubTabs()` so the two lists cannot
diverge:

```tsx
<TabbedHub eyebrow="Fleet" basePath="/fleet" tabs={hubTabs("/fleet", { vehicles: VehiclesPage, … })} />
```

**A screen publishes its own commands** into the ribbon's right cluster with `useRibbonCommands`.
Use it when the command depends on screen state — a create button whose noun follows the active
view — and keep a `md:hidden` copy in the page header, since a phone has no ribbon:

```tsx
useRibbonCommands(
  React.useMemo(
    () => [{ key: "new", label: `New ${noun}`, primary: true, onSelect: go }],
    [noun, go],
  ),
);
```

Pass a memoised array. The registry re-renders its consumers on publish, so a fresh array literal
each render publishes on every render.

### 3.9 Shared schemas (`@shared`)

`import { finalInvoice } from "@shared"` gives you the **same Zod objects the
Express API validates with** — that is the whole point of `packages/shared`, and
`useZodForm` is built on it (§3.3).

Three things make that work, all of them in `client/config/shared-alias.ts`, and
all three were broken until 2026-08-04 because nothing routed imported the
package and so no build ever compiled it:

- **`build.commonjsOptions.include`** covers `packages/shared`. Vite applies
  CommonJS interop only inside `node_modules` by default, and this is _source_.
- **`optimizeDeps.include`** names the package, so the dev server pre-bundles it.
  Without that, `npm run dev` serves its raw `require()` to the browser —
  `commonjsOptions` is build-only.
- **The `zod` alias pins an entry FILE**, not the package directory. Zod ships
  separate ESM and CJS entries, so a directory alias gives client code one and
  `packages/shared` the other — two instances, and `instanceof z.ZodType` false.

You do not need to think about any of it — but **don't hand-edit those settings
without running `npm run check:shared`**, which builds a probe against the real
config and asserts the schemas resolve, parse, and share one Zod. And when you
add a schema, export it as `exports.name = name` — `module.exports = { name }`
is invisible to every bundler (see `packages/shared/README.md`).

### 3.10 Dialogs — never the browser's

**`window.confirm`, `window.alert` and `window.prompt` are banned.** Not
discouraged — banned, by `praxis/no-native-dialogs`, which is an **error** in
`client/`, `platform-console/` and `public-web/`. Lint fails; the PR does not
merge.

This is not a style preference. A native dialog is the one piece of UI a tenant
sees that is drawn by the **browser** rather than by us:

- It renders in OS chrome, titled "app.praxis-ls.com says". Whatever the
  tenant's white-label settings are, this ignores them — at the exact moment the
  product is asking them to destroy something.
- It has no type scale, spacing, shadow or colour from `index.css`, so a warning
  cannot be red and a destructive action cannot look destructive.
- Its buttons are "OK" and "Cancel". They never name the action, which §6 of
  this guide requires of every confirmation.
- `alert` and `confirm` **block the event loop**. Timers, autosave flushes and
  in-flight fetches stall until a human clicks — that produced a real defect
  here, a draft autosave landing *after* a discard.
- None of them can be translated by `tr()`, and none are reachable by the
  focus-management and live-region work the a11y audit paid for.

#### What to use instead

| Instead of       | Use                                                        |
| ---------------- | ---------------------------------------------------------- |
| `window.confirm` | `useConfirm()` — or `<ConfirmDialog>` directly              |
| `window.prompt`  | `usePrompt()` — or a `<Dialog>` with a `<Field>` + `<Input>` |
| `window.alert`   | `<Callout>` for an outcome they are reading, `useToast()` for one they do not need to read to continue |

**A pop-up never stands on the buttons of an open window** (APP-57). The messages of `useToast()` do it by
themselves: beside the window, above it, or in room the window makes over its `<footer>`. Anything else of yours
that is `fixed` above a window (over `z-50`) takes its place from the same rule, `<div ref={place} …>` with
`const place = usePopupPlace()` (`lib/popup-place.ts`); its test names the one that does not.

`useConfirm()` is the one you will reach for most. It gives you an `await`-able
call and the element to render, so the call site keeps reading top-to-bottom
exactly like the `confirm()` it replaces:

```tsx
const [confirm, confirmDialog] = useConfirm();

async function onDelete(row: Row) {
  const ok = await confirm({
    title: "Delete this conversation for ever?",
    body: "The messages and their attachments go with it. This cannot be undone.",
    confirmLabel: "Delete conversation", // names the ACTION, never "OK"
    cancelLabel: "Keep it",
    destructive: true,
  });
  if (!ok) return;
  await api.remove(row.id);
}

return (
  <>
    {/* … */}
    {confirmDialog}
  </>
);
```

Three rules for the copy, and they are the reason the ban is worth the trouble:

1. **The title names the outcome, as a question.** "Delete this conversation for
   ever?" — not "Are you sure?", which tells the reader nothing they can act on.
2. **The buttons name the action.** `confirmLabel: "Delete conversation"`, not
   "OK". A person who reads only the buttons must still know what happens.
3. **`destructive` for anything irreversible.** It carries the warning colour,
   a sign on the road (so the tone is never colour alone — WCAG §1.4.1) and it
   defaults `dismissible` to `false`, so a click outside cannot half-answer a
   question about deleting something.

#### Every question has its road

The picture above a question is drawn by `<ConfirmDialog>` itself (owner, 01/01/2027): a truck where the work is
now, and the end of the road is what the answer leads to. Pointing at a button plays that answer. **A question
writes no code for it**: the verb of `confirmLabel` gives the word at the end, in both languages
(`components/ui/road-outcome.ts`).

| The button says                                | The road                                                         |
| ---------------------------------------------- | ---------------------------------------------------------------- |
| a loss, `destructive` (Delete, Cancel, Reject) | a stop sign and a red end: **Deleted**                           |
| anything else `destructive`                    | a warning sign, the truck goes on                                |
| a step forward (Approve, Send, Publish)        | a tick and a green end: **Approved**                             |
| Close or Leave Without Saving, Discard Changes | an unfinished road to **Saved**; Keep Editing is the main button |
| any other verb                                 | a plain road, no word                                            |

A new verb gets a line in `road-outcome.ts` and its French (`"Deleted_road"`: the `_road` form is masculine and
short). For two places instead of an outcome, `<QuestionDialog road={…}>` takes a picture of its own, as LIVE and
TEST do (`<EnvRoad>`). **LIVE is green and TEST is red**, everywhere.

#### A window never loses what was typed in it

An outside press, Escape and the ✕ ask **"Close without saving?"** when something
typed would go with the window. Cancel and Save are decisions already: they call
`onClose` and nothing is asked. Nothing typed: the window closes at once.

**A form writes no code for this.** `<Dialog>` watches its own text boxes
(`lib/typed-window.ts`), and a file waiting in `<UploadList>` or `<FileDrop>`
counts too. What does not count: a search box (`type="search"`), a list of
choices, a tick, a password, a code.

| When | Write |
| --- | --- |
| the form can tell better, a choice picked from a list for example | `<Dialog dirty={changed}>` |
| the window shows choices that apply at once, or asks by itself | `<Dialog dirty={false}>` |
| a field saves when it is left, or Save keeps the window open | `data-saved-in-place` on it, or around it |
| a text box holds nothing to save: a test address, a page number | `data-not-typed` on it |

A list of files of your own, not `<UploadList>`, calls `useHoldWindow(waiting)`.
Never put a second question in `onClose`: the person would be asked twice.

#### The escape hatch

There isn't a good one, and that is deliberate. If you are genuinely the
exception, `eslint-disable-next-line praxis/no-native-dialogs` still works and
**must** carry a written reason next to it, the same shape every other exception
in these configs uses. Nothing in the tree needs it today. `window.print()` and
`beforeunload` are not matched by the rule and need no disable.

### 3.12 Dates — day-first, always

**Never `<input type="date">`. Use `<DateField>`.**

This is enforced by `scripts/check-date-format.js`, which runs in CI and in
`npm run ci`, so a native date input does not merge.

```tsx
import { DateField } from "@/components/ui/date-field";

<Field label={tr("Expires on")} required>
  <DateField value={expiresOn} onChange={setExpiresOn} min={todayISO()} required />
</Field>

// Inside a <Form>, the react-hook-form spread works unchanged:
<FormField form={form} name="entry_date" label={tr("Entry date")} required>
  {(field) => <DateField {...field} value={String(field.value ?? "")} />}
</FormField>
```

For a date **and** a time, `<DateTimeField>` is the same thing with `HH:mm` on
the end (24-hour, storing `YYYY-MM-DDTHH:mm`). `<input type="datetime-local">`
is banned for exactly the same reason and was missed on the first pass only
because it carries a different `type`. `type="month"` is fine — it has no day in
it, so there is no order to get wrong.

`value` and `onChange` speak ISO `YYYY-MM-DD` — the same string the API wants —
so nothing downstream changes. What the operator sees and types is dd/mm/yyyy.
`onChange` fires with `""` while the date is incomplete or impossible, so a
half-typed `31/02` never reaches your state as a rolled-over 3rd of March.

**Why it is a hard rule and not a preference.** A native `<input type="date">`
renders in the OPERATING SYSTEM's locale, and no HTML attribute overrides it —
`lang` is ignored for the value display. On a US-configured workstation it shows
and accepts mm/dd/yyyy. Praxis serves a corridor that reads dates day-first, so
the operator types 03/07 meaning the 3rd of July and the control stores the 7th
of March.

Nothing catches that. Both readings are real dates, so the value validates, the
API accepts it, the round-trip is clean and every test stays green. It surfaces
months later — a licence that expired in a month nobody expected, a customs
deadline missed by a quarter, a payroll run dated to the wrong period.

The same applies to **displaying** a date. `toLocaleDateString()` with no locale
means "whatever this machine is set to", which is month-first on a US
workstation and in a container with no `LANG`. Use the formatters in
`lib/format.ts` (§5) — `dateFmt` for "21 Jul 2026", `dateDmy` for a strict
numeric dd/mm/yyyy — or pin `en-GB`. Never pass `undefined`, `[]`, `"en"` or
`"en-US"` to a format that renders a day number.

### What a person reads vs. what the wire carries

**ISO `YYYY-MM-DD` is not the bug** — it is unambiguous, and it is the format
the API contract, the `@shared` validators and every `date` column are built on.
Keep it everywhere it is a *value*: request bodies, query params, `DateField`'s
own `value`, state you post back.

Change it only where a **person** reads it. Those surfaces are:

| Surface | Prints |
| --- | --- |
| Document / PDF templates (`services/documents/templates`) | `27/07/2026` via `k.dateFmt` |
| xlsx and CSV exports (`services/spreadsheet`) | `dd/mm/yyyy` number format |
| Screens | `dateFmt` / `dateDmy` / `dateTimeFmt` (§5) |

`check:dates` enforces exactly that split: it flags ISO in the first two paths
and nowhere else. The one exception inside them is a **filename** — `/` is not
legal in one, and ISO is what makes a folder of exports sort — which carries an
`@date-format:filename` marker.

The gate has three escape hatches, each costing a written reason:
`@date-format:foreign` for an incoming third-party format (a bank statement
genuinely arrives month-first, and refusing to parse it does not make it
day-first), `@date-format:parts` for an `Intl.DateTimeFormat` built only to
call `formatToParts()`, which renders nothing, and `@date-format:filename` for
an ISO day in a filename. Whole files are listed per-rule
in the script's `ALLOW_FILES`. Nothing else in the tree needs one today.

### 3.11 A record's detail view — a page on desktop, a sheet on a phone

A 360 is one body with two shells. Write the body as an ordinary component that
takes an id, and give it two entry points:

- a **route** (`lazyNamed` in `app/app.tsx`, §3.7) for desktop — full width, an
  address that can be pasted into an email, and a step the back arrow can reach;
- a **`<Dialog>`** over the list for phones, opened from a URL parameter so the
  sheet is still a step rather than local state.

**The chrome is a component, not a pattern you copy.** `components/record-360.tsx`
holds `<Record360Page>` (the back link, the width, and the redirect that hands a
shared desktop link to the phone's sheet), `<Record360Header>` (the `<h1>`, the
pills, the meta line and the actions) and `<Record360Rail>` / `<Record360Card>`
(what else the record touches). The list's half — `useRecordOpener()`, which
decides what a row click does and exchanges a desktop `?focus=` for the route —
is a hook, so it lives in `lib/record-360.ts`. Only the BODY is per-record:
what a transit order shows has nothing in common with what a delivery note does.

Three worked examples, all on the same chrome:
`features/operations/file-360.tsx`, `transit-order-360.tsx` and
`delivery-note-360.tsx`. Each exports a body plus a `…360Page` and a `…360Modal`
around it — `<OperationFile360>`, `<OperationFile360Page>` and
`<OperationFile360Modal>` are the naming — and neither shell adds content the
other lacks.

Four rules make it hold together:

1. **Branch in JavaScript, with `useIsDesktop()` — not in CSS.** `hidden lg:block`
   is right when both branches are cheap markup and wrong here: it would mount
   the content twice, put a live focus trap in a phone's accessibility tree and
   give a screen reader two of every heading. `lib/use-media-query.ts` opens with
   this reasoning. It asks `matchMedia` on the first render and answers `true`
   only where there is none (jsdom, SSR). It must not answer a fallback and
   correct itself in an effect: an effect in the same commit acts on the wrong
   viewport, and the list's `?focus=` → route exchange did exactly that on a
   phone — the route handed it back, and the pair bounced forever.

   **A CSS wrapper does not hide a PORTAL, which is how this rule gets broken.**
   `<div className="xl:hidden"><Dialog … /></div>` reads like a media query and
   is not one: Radix renders the dialog into `<body>`, so the wrapper never
   becomes an ancestor of anything the user sees and `display: none` on it hides
   nothing. The Tasks board shipped exactly that — the phone sheet opened over
   the board at every width, on top of the detail pane it was supposed to
   replace, and no test in the tree could have caught it because the two were
   never rendered together on purpose. Anything portalled — every `<Dialog>`,
   every Radix surface — branches on a media query in JavaScript
   (`useIsWide()` / `useIsDesktop()`), never on a class on a wrapper.
2. **The body renders from the RESPONSE, never from a row the caller passed in.**
   A modal opened from a list has the row in hand; a page opened from a pasted
   link has a uuid and nothing else. If the detail endpoint returns ids only, add
   the display fields to it — otherwise the two shells drift and the page is the
   one that breaks.
3. **Put the active tab in `useUrlTab()`.** The point of the route is that a
   colleague can be sent to one tab of one record. A `useState` tab passes every
   click-driven test and fails the only thing the route was for.

   **A tab the person PRESSES is a step; a tab the app sets is not.** The setter
   pushes, so the arrows of the left rail (and the browser's) walk back through
   the tabs as they were opened. A default, a corrected address or a tab opened
   to show a field passes `{ replace: true }`. A page that writes its own
   parameters passes `tabStep()` from `lib/pressed-tab.ts` for its tabs and
   `{ replace: true }` for filters, searches, dates, sorting and list pages.

   So "one step back" from inside a record is often another of its tabs, and
   nothing that CLOSES may call `navigate(-1)`. A record opened by a parameter
   closes with `useRecordParam().close`, a page with `useLeavePage()`: both
   leave in one press, however many tabs were opened.
4. **The headline KPI band is `<KpiRow stack>`.** Two lines per tile — the
   figure, then what it is. A record's figures are money at full precision
   ("30,000,000.00 XAF"), five or six to a row, and the one-line layout spends
   the tile's width on the number and then truncates the word naming it: the
   reader is left with "30,000,000.0… Credit ava…". Set `stack` on the ROW, not
   on each tile, so a strip cannot end up half-stacked. List screens stay
   inline — there the strip is chrome above a table and the values are short
   counts.

   **Below `md` the band is a two-up grid of cards and every tile is two-line,
   whatever `stack` says** — §3.16. There is no basis on a compact tile at all,
   and that is deliberate: the tile used to carry `basis-[13rem]`, which is a
   main-size property, so in the row's phone-time `flex-col` it became a 208px
   HEIGHT and a five-tile strip measured ~1100px on a 780px screen.
5. **A tile that counts rows opens them.** "57 costings" is a question the
   reader cannot answer from the number — which ones, for which client, on
   which file. Pass `onClick` and open `<KpiDetailsModal>`
   (`components/kpi-details-modal.tsx`) with the rows behind the
   count, a destination per row, and `viewAll` to the module that owns them.
   When the count can run into the thousands, page on the SERVER (`paging`,
   read with `useListPaged`) so the dialog says "of 3,412" under a tile that
   says 3,412, not "of 200". The rows must come from the same table and filter
   as the count. A figure that is not a list (a percentage, a credit limit
   minus a balance) stays inert.

Both entry points must land: whatever already deep-links to the list with
`?focus=<id>` keeps working, so exchange that parameter for the route on desktop
rather than leaving old links pointing at a list that has to find the row again.
`useRecordOpener()` does this for you.

**A record that grows a route usually wants its file split too.** Once the detail
view is a 360, the list needs it and it needs the form — and one file importing
another both ways is a cycle. The operations screens are `<list>.tsx`,
`<record>-form.tsx` and `<record>-360.tsx`, one job each.

---

### 3.16 A 360 on a phone — three rules

A dossier is the densest screen in the product: a headline band, a dozen
sections, and tables of child records under each one. At 1440px that reads
well. At 390px the same markup produced three separate defects, all of them
"correct at desktop, unusable in the hand", and all of them fixed by a shared
primitive rather than by a screen's own CSS.

**1. The KPI band is a two-up grid, not a column of cards.** `<KpiRow>`
switches to `grid-cols-2` below `md`; each tile becomes a small card with a 3px
leading edge, and every tile is two-line whatever `stack` says, because ~150px
of usable width cannot hold a full-precision money figure and the word naming
it side by side. Do not add a `basis-*` to a compact tile — `flex-basis` is a
MAIN-SIZE property, and in a column it is a height (see §3.11 rule 4 for the
208px tile that produced).

**The accent rule, and it is the reason the band reads as data rather than as
five more buttons: on a phone the default `accent` tone is `--brand-blue`, and
orange stays the colour of ACTION.** The app spends orange on the one primary
button, the active tab and links; a band of five orange-marked figures directly
above an orange "Add document" is five things the reader thinks they can press.
The semantic tones are untouched — `ok`/`warn`/`bad` colour the edge and the
chip, because a figure that needs attention has to look like one. A tile that
drills in gets a chevron, which is the whole affordance on a device with no
hover state.

**2. The section strip is one scrollable row.** `<SectionTabs>` — a named
`<nav>`, a real `<button>` per section, `aria-current="page"` on the live one,
its count as a badge INSIDE the button (a badge that is its own control is a
20px mis-tap beside a 44px one). On a phone the strip scrolls horizontally, the
active section is centred on first paint — so `?tab=Renewals` opens with
Renewals visible rather than off the right-hand edge — and a measured fade
appears only on a side that genuinely has more. From `md` up it wraps, exactly
as it always did. Pass `sticky` when the sections under it are long: a document
list runs several screens deep and without a pinned strip the only way to
another section is back to the top.

**Never `flex-wrap` a tab strip on a phone.** Twelve sections wrapped to four
rows of buttons between the record's header and its content, and the wrap points
moved whenever a label changed.

**A section whose name does not fit gets a `shortLabel`, not a smaller font.**
A strip shows two and a half tabs at 390px, so its value is the number of
sections visible, not the completeness of each name: four two-word names joined
by ampersands spend the whole width on signpost. Give `SectionTab.shortLabel` a
shorter wording of the SAME idea — `"Identity & registrations"` → `"Identity"`,
never a different noun and never an abbreviation the reader has to decode. The
full `label` stays the `?tab=` value, the section heading, the accessible name
(`aria-label`, so it is announced as the full name at every width) and every
deep link. Omit it where the real name already fits — a short label is a fix,
not a house style.

**3. A collection of child records is a table on a desktop and cards on a
phone.** `<ResponsiveList>` takes the existing `<table>` as `children` and a
`renderItem` for the phone, and mounts **one** of them. `RecordCard` gives the
card its fixed reading order — title, pills, facts, actions — so two screens
cannot disagree about where the status goes.

**Do not implement this with `hidden md:block` / `md:hidden`.** It renders both
shells, so a screen reader on a phone announces every row action twice and a
test that queries `getByRole("button", { name: "Verify" })` finds two matches.
Same reasoning as §3.11 rule 1.

**Actions on a card: one visible, the rest behind `⋯`.** `<MoreMenu>` opens the
row's less-used actions; `<ScanCardActions>` is the document-row case of it,
where the visible control changes with the record's own state (View when there
is a file, Attach when there is not) and the menu offers Replace. A row that
needs more than two visible controls on a phone is a row whose actions have not
been ordered yet.

**`"Paste a file"` is a keyboard affordance and is hidden under
`@media (pointer: coarse)`** — not under a width breakpoint. A narrow desktop
window still has a Ctrl+V and should keep the button.

#### Who created it, who changed it, who approved it: `<RecordDetails>`

One card says it on every record's own page: the last card of a 360's Overview, the end of a window
that shows one record, and the panel beside a paper.

```tsx
<RecordDetails kind="client" id={partyId} readWith={data} />
```

- **Only for those who hold `approve` in the record's module** (owner, 30 December 2026). For the
  others it draws nothing and asks nothing, so the page needs no condition of its own. The server
  refuses them too.
- `kind` is the name the audit trail gives the record (`recordModules`, `packages/shared`).
- `readWith` is what the page read of the record, or a list of its parts. When the page reads it
  again after a save, the card is read again.
- **Never show the name of who changed a record to everybody**, on a list or on a page. The day alone
  is the grey line of its register.

A new kind of record gets its card in the same change, or its reason in
`client/src/components/record-details-places.test.ts`.

#### A port, or a place goods are collected from or delivered to

Two questions, two pickers, both in `client/src/components/operations/`:

- **`<PlacePicker>`** for a port, an airport, a station or a town on the route. It
  takes a place the catalogue holds.
- **`<DoorPicker>`** for where a truck loads or unloads. Pass `clientId` or
  `dossierId` and that client's places come first. It never offers a port, and it
  keeps any words typed. `<DoorContactFields>` with `useDoorContacts()` goes under
  it on a file, for who the driver asks for.

Never ask for an address with a plain `<Input>`. The rules are in
[VERIFIED_PLACES.md](VERIFIED_PLACES.md).

---

### 3.13 Uploads — the engine, never a bare input

**Never write `<input type="file">`.** Use the upload engine. This is enforced by
the `praxis/no-raw-upload` ESLint rule as an **error** in all three frontend
apps, so a bare file input does not merge.

Reach for these:

| Situation | Use |
| --- | --- |
| Upload starts as soon as a file is picked | `<ImageUpload profile="…" send={…}>` |
| Upload waits for Save (metadata typed after picking) | `<FilePicker>` + `<UploadList>` + `useUpload({ autoStart: false })` |
| An inline trigger — a table row, a "Replace" beside a file | `<FilePicker variant="inline" trigger={…}>` |
| A `<FileDrop>` in a form | `{...fileDropProps(upload.items[0])}` from one `useUpload()` item |
| Rendering a stored image | `<ResponsiveImage src={…} variant="thumb">` |
| Just the status line | `<UploadProgress>` |
| No upload at all — the image is embedded, not sent | `compressImage()` from `lib/image-compress` |

`public-web/` has its own copy (`components/ui/file-input.tsx`, `lib/image-compress.ts`)
because that app installs only its own dependencies in CI and cannot import from
`client/`. Keep the two in step; `src/services/image-pipeline.service.js` is the
authority for the profile table and the quality numbers.

Every one of these gives the user the same three things, and none of them is a
prop you can turn off:

1. **A preview**, from the moment the picker closes — before compression, before
   the request. You should never upload a scan and be shown only a filename.
2. **A percentage**, 0→100, with the phase named: *Optimising…*, *Uploading…*,
   then **Upload complete** — and that last state appears only once the server
   has answered, not when the last byte was sent.
3. **Compression**, before anything leaves the device.

```tsx
const upload = useUpload<{ doc_id: string }>({
  profile: "document",
  autoStart: false,               // the form's Save button calls upload.start()
  maxBytes: 25 * 1024 * 1024,
  send: (file, ctx) =>
    uploadFile("/tenant/documents", file, {
      fields: { doc_type: docType, original_name: file.name },
      onProgress: ctx.onProgress,
      signal: ctx.signal,
    }),
});

<FilePicker accept=".pdf,.png,.jpg" onPick={(f) => void upload.pick(f)} />
<UploadList items={upload.items} onRemove={upload.remove} onRetry={upload.retry} />
```

#### `profile` is required, and it is not cosmetic

It decides whether the image is tonally corrected, and the wrong choice is the
kind of bug nobody reports:

| Profile | Enhancement | Use for |
| --- | --- | --- |
| `document` | **None.** Downscale + high-quality re-encode only | Vault scans, KYC, customs declarations, invoices |
| `brand` | **None.** Colours come back byte-faithful | Tenant logos, app icons, letterhead marks |
| `photo` | Auto-level, grey-world white balance, post-resize sharpen | Site heroes, success stories, marketing imagery |
| `avatar` | As `photo`, plus a square attention crop | Profile pictures |

`document` and `brand` never touch tone, and that is a requirement rather than a
default. Auto-levelling a faint carbon-copy customs stamp pushes it to white,
and a scan that no longer matches the paper is discovered during an audit, not
in review. Stretching a logo's histogram gives a tenant back a slightly
different green on every screen — the white-label promise, broken by a
"quality" improvement.

#### Why it is a hard rule and not a preference

`FileDrop` has accepted `uploadProgress` and `uploadSuccess` props since the day
it was written. Of roughly thirty upload sites in `client/`, **two** passed
them. Nobody decided those screens should have no progress bar; the raw input
was simply closer to hand than four pieces of state and a cleanup effect. That
asymmetry is what a lint rule removes.

What the user pays when it is skipped: no preview, so picking the wrong scan is
invisible until someone downloads it months later; no percentage, so a 6 MB
photo on a corridor connection is indistinguishable from a frozen screen and
people re-click and double-upload; no compression, so the original sits in
storage and is served back at full size into a 96px table cell on every page
load, forever.

#### Delivery

The backend writes AVIF and WebP derivatives beside every master at `thumb`
(256px), `preview` (1024px) and `full` (2400px). `<ResponsiveImage>` is what
collects on that — a list of forty documents pointed at `variant="thumb"` pulls
forty files of a few KB instead of forty full-size images. The `<img>` inside
keeps the **master** as its `src`, so "Save image as" still yields the portable
JPEG/PNG rather than an AVIF the recipient's software may not open.

A derivative that does not exist yet is generated by `/media` on first request,
so this is safe to point at images uploaded long before the engine existed.
That matters because `<picture>` does **not** fall back: a `<source>` that 404s
renders a broken image rather than dropping to the `<img>`.

#### `<FileDrop>` must report progress too

`praxis/require-upload-progress` fails a `<FileDrop>` that passes neither
`fileDropProps(…)` nor an explicit `uploadProgress`. The short form is:

```tsx
const upload = useUpload({ profile: "photo", send });

<FileDrop
  {...fileDropProps(upload.items[0])}
  onPick={(f) => (f ? void upload.pick([f]) : upload.reset())}
  accept={IMAGE_ACCEPT}
  label="Cover image"
/>
```

That one spread supplies the file, the percentage, the completion state and the
error, and the site gets compression with them.

**Why this is a second rule and not part of the first.** `no-raw-upload` governs
how a file is *picked*; this one governs whether the user is told anything while
it *uploads*. The first rule passed the whole tree while fourteen `<FileDrop>`s
still showed a filename, a spinner and then a tick — `FileDrop` **is** the
sanctioned primitive, so nothing failed when a site left its progress props out.
That is exactly how the props came to be passed by 2 of 10 call sites in the
first place.

A file that rides inside a **larger request** — a CV in the applicant payload, a
scan in the create-employee call — passes `uploadProgress` explicitly from that
request's progress. That is the honest number: the file is most of the request's
weight, and there is no separate upload to measure.

#### Progress without changing transport

`tenantWithProgress()` and `publicApi`'s XHR path report real upload progress for
a **JSON body**, not just multipart. So a site that posts a base64 data URL still
drives a genuine 0→100% bar — converting an endpoint to multipart is a byte
saving, not a prerequisite for the percentage.

The escape hatch is `eslint-disable-next-line praxis/no-raw-upload` with a
written reason beside it. The engine's own primitives are exempt by path;
nothing else in the tree needs one, and there is no baseline allow-list — every
upload site in all three apps is on the engine.

---

### 3.14 Master-detail — the open record has to be visible

**Rows are `<IndexRow>`; the `<SplitPane>` takes `activeKind` and `active`. Both,
on every list-with-360 screen.**

```tsx
<SplitPane
  storageKey="master.service-types"
  label="Service type list width"
  activeKind={tr("Service type")}   // the KIND, already translated
  active={!!selected}
  recordKey={selId}                 // another record starts at its top
>
  <IndexPane>
    <Input placeholder={tr("Search service…")} … />
    <IndexList>
      {rows.map((r) => (
        <IndexRow
          key={r.service_type_id}
          selected={r.service_type_id === selId}
          onClick={() => setSelId(r.service_type_id)}
          className="flex-col gap-0.5"   // LAYOUT only
        >
          <span className="truncate font-medium">{r.name_en}</span>
          <span className="micro">{r.key}</span>
        </IndexRow>
      ))}
    </IndexList>
  </IndexPane>
  {selected ? <ServiceTypeDossier … /> : <EmptyState … />}
</SplitPane>
```

**Why it is a rule and not a preference.** Sixteen screens marked the open record with
one hand-copied string — `bg-primary/10 text-foreground` — and nothing else. **That string
compiles to no CSS at all.** `primary` is declared `DEFAULT: "var(--primary)"` in
`tailwind.config.ts`, and `--primary` is a complete `rgb(245 130 31)` rather than the bare
channels a slash-opacity utility needs, so Tailwind has nowhere to put the alpha and emits
nothing — silently, with the class still in the markup looking like it works. Verified
against the production bundle: `.bg-primary\/10` appears zero times, `.bg-primary` appears.

So the open row and the closed row rendered the **same** ground, and "which record am I
looking at?" — asked once per screen, pre-attentively, before any reading starts — had no
answer on the screen. None of the sixteen carried `aria-current` either, so it was absent
from the accessibility tree too, and a screen reader user had no way to hear which row was
open.

> **This is not local to these rows.** 334 slash-opacity utilities across the tree sit on
> the same opaque tokens and are equally dead — `bg-muted/30` (38), `bg-muted/50` (32),
> `bg-card/40` (27), `bg-accent/60` (16), `border-border/60` (15) and so on. Only the
> status and brand tones (`ok`, `warn`, `bad`, `brand-blue`, `brand-orange`) declare
> `<alpha-value>` and can take a `/NN`. **Do not reach for `/NN` on a core token** — use
> the opacity-free utility, or `color-mix`: in a real stylesheet the way `.index-row-open`
> and `.st-orange` do, or in the class the way `<Avatar>` does for its initials disc
> (`bg-[color-mix(in_srgb,var(--primary)_14%,var(--card))]`, the ground `--primary-ink` is
> derived against). Repairing the config is its own change: it would alter rendering in
> 334 places at once.

**The treatment is a pair, and the pair is the point.** The row gets a tint of the accent and
its name in the accent's ink; the detail pane gets the accent down its leading edge and an
eyebrow naming the kind, in the same ink. One colour on both halves is what makes "this row
opened that pane" seen rather than deduced. A marked row next to an unmarked pane leaves the
reader knowing which row is highlighted and still not knowing what the right half of the screen
is.

**A tint and a name, no line.** `.index-row-open` (index.css) is `--primary-visible` at 14% over
`--card`, via `color-mix`, with the text in `--primary-ink`; `<IndexRow>` takes the name one
weight heavier, the half of the mark that is not colour. It had a 3px rail, then a 2px outline
(24/12/2026); the owner chose this instead on 29/12/2026, so do not bring a line back. It is
hand-written CSS rather than a `bg-*` utility because the utility form *cannot* express it (see
the alpha note above). The 14% is not free: `--primary-ink` is derived against that ground for
every tenant's colour (`lib/theme.ts`), and `check:contrast` and `theme.test.ts` hold it.

**Do not colour the name.** It inherits: `text-foreground` on it keeps it grey-black in the open
row. And a `bg-*` utility on a row beats `.index-row-open`, so a row with a ground of its own puts
it on the closed state only (the mail list lost its tint this way).

**On a desktop nothing moves but the record.** `<SplitPane>` measures the room under the
title and holds both halves at it: the title, its buttons and the list stay, and the record
scrolls in its own half. Before, the page scrolled as one, so reading down a long 360 took
the list away and with it the row saying which record was open. You write nothing for it
beyond the two pieces that fill the left half:

- `<IndexPane>` around everything in it, `<IndexList>` around the rows. The search box and
  the pager keep their place; the list takes what is left and brings the open row into sight
  when it changes. Do not write a `max-h-[70vh]` list by hand.
- `recordKey`, the open record's id, so the next record does not open halfway down.
- Where the title and filters leave under 280px, they scroll away first and the halves take
  the whole screen, so the list is still never lost.
- A screen that gives its panes their own height and scroll passes `ownHeight` (the inbox).

Rows with a positioned child (a tick box's hidden input) are held by the list's `relative`.
Drop it and they are placed against the page, which then scrolls by the length of the list.

**A pinned strip touches what is above it.** `<SectionTabs sticky>` and `<Tabs>` pin at
`--strip-top`, which every padded scroller sets to the padding it puts above its content:
Chrome takes that padding off where a sticky child stops, and without it the record's rows
come out ABOVE the tabs through the gap. So a new scroller with top padding sets
`--strip-top`, and anything `sticky` you write by hand uses
`top-[var(--strip-top,0px)]`, never `top-0`. Pinned, the strip takes the card colour and a
shadow, and on a desktop names the record: a split pane passes the name down
(`pinned-record.ts`), and a record that is a page of its own passes `record`. An ⓘ beside the
tabs goes in `aside`, never in a flex row around the strip, where it could not stick.

**Pass layout in `className`, nothing else.** `flex-col`, `items-center justify-between`,
a tighter `py-1.5` for a dense slot list. Ground, ink, padding and state belong to the
component; a call site that restates them is the sixteen-copy problem starting again.

**A row that cannot be an `<IndexRow>`** (the inbox thread row carries a checkbox, a star and an
open button, so it is an `<li>` with three controls rather than one) imports `INDEX_ROW_OPEN` from
the same module. Padding and weight are local; the meaning of "this is the open one" is shared.
The task board's card does the same (`task-board.tsx`): it is not a row in an index list, but the
open card wears the same tint and `aria-current`, so "which task is the pane showing" is answered
on both halves.

**A pane that holds nothing is not reserved.** The board used to keep a permanent 22rem
column holding "Select a card to see its steps…" — a fifth of every wide screen spent on a
sentence, paid for out of the four kanban columns it squeezed. That is the `SplitPane`
pattern's one bad bargain: `<SplitPane>` always renders both halves, so an empty detail side
becomes a standing tax on the screen. Where the detail is optional rather than the default
(a board you triage without opening anything), render the second column only while a record
is open, give the body the width the rest of the time, and branch the phone's sheet in
JavaScript so the sheet cannot appear beside the pane — `features/workspace/tasks/tasks-page.tsx`.

**On a phone the record is a sheet over the list, not the bottom of the page.** Below `lg` a
`<SplitPane>` without `onClose` stacks its panes, which put the open record under the WHOLE
list: tap a client, scroll past every other client to read it, scroll back to open the next.
Pass `onClose` and the list is the page while the record opens in a full-screen
`<RecordSheet>` over it — a ✕ top right, Back to close, and the reader lands exactly where they
left the list. Every list-with-360 screen does this; the inbox is the one split screen that
keeps the stack (its thread view has its own header and close).

```tsx
<SplitPane
  storageKey="master.suppliers"
  label="Supplier list width"
  activeKind={tr("Supplier")}
  active={!!selected}
  onClose={() => setSelId(null)}   // how the sheet deselects — and the opt-in
  sheetTitle={selected?.name}      // the sheet's header; falls back to activeKind
>
```

Four rules, each of which shipped broken at least once while this was built:

1. **Never open the first row by itself on a phone.** "Select the first row so the pane is
   never empty" is right beside a desktop's detail pane and wrong on a phone, where opening it
   covers the list the reader came to — and, on a screen that re-selects whenever nothing is
   selected, reopens the sheet the moment it is closed. Gate the effect on `isDesktopNow()`
   (`lib/use-media-query.ts`), not on `useIsDesktop()`: the hook answers `true` on its first
   render, and an effect that runs in that commit — a list served from cache — acts on it.
2. **A selection already in the URL passes `selectionInUrl`.** `useRecordParam`'s `?focus=`
   is already the step Back undoes; pass its `close` as `onClose` and the sheet adds nothing.
   Any other screen gets the step from the sheet itself (`?sheet=1`), and its ✕ steps back
   over it rather than pushing a second entry — otherwise Forward reopens a sheet with nothing
   in it.
3. **The list flows with the page on a phone.** A list that scrolls inside the page is two
   thumbs' worth of scrolling once the detail pane is gone. `<IndexList>` scrolls from `lg`
   up only.
4. **Nothing inside the record may offer "Open as a page ↗" on a phone.** The sheet is
   already full screen; that link is a way out of a split pane, so it renders on a desktop
   only.

Closing lands where the reader was because nothing under the sheet moves: the list stays
mounted (the sheet is an overlay, not a route), focus returns to the row with
`preventScroll` (a plain `focus()` scrolls a half-visible row into view), and no scroll is
reset. `e2e/phone-record-sheet.spec.ts` measures it — the list's scroll under the open sheet
against the scroll after ✕ and after Back.

### 3.15 The sign-in screen — the device remembers, and never forgets on its own

`features/auth/login-modal.tsx` is the front door (the lock screen uses the same
`SignInPanel`), and it is **identity-first**: once a device has signed somebody in, it greets
them by name and opens on the fastest route they have *here*. Two device stores decide what
that is — neither is session state:

| Store | Answers |
| --- | --- |
| `lastSessionStore` | whose device this is, and whether their account has a Quick PIN. Turns the screen into a greeting and removes the email field entirely. |
| `passkeyDeviceStore` | which of that person's passkeys live in this browser's authenticator. |

Priority is **passkey → Quick PIN → password**. The passkey leads where this device knows it
holds one: it is two factors in one touch and cannot be phished. The **Quick PIN belongs to
the person, not the device** (migration 14230): set once in My security, it signs them in on
every device, so the PIN boxes appear wherever `has_quick_pin` is true. An account with an
authenticator app is asked for its code after the PIN, as after the password. The passkey is
also offered one tap away ("Use Face ID") on any device with an authenticator of its own,
even with no local record — the browser can erase the record while the passkey is still in
the OS keychain.

**The passkey starts itself only when the window has focus.** Browsers that insist on a user
gesture refuse quietly and the orb waits for a tap; never treat that refusal as a fact about
the credential.

**The device forgets nothing on its own.** Owner decision, 29 Sep 2026: the one thing that
takes a passkey off a device is removing it in My security (which also tells the OS passkey
manager, via the WebAuthn Signal API, `signalPasskeyGone()`). Concretely:

- **Sign-out** is one confirm (`<SignOutDialog>`) with no "forget me" branch. `logout()`
  calls `clearSessionKeepDevice()` (`lib/device-keys.ts`), which removes session keys one by
  one and never reads, rewrites or removes a key on `DEVICE_KEYS`. Add a key there when it
  describes the machine rather than the session; `device-keys.test.ts` checks the stores'
  own keys are listed.
- **"Not you? Switch account"** does not delete anything. It opens a blank form for someone
  else in this tab (`lastSessionStore.someoneElse`) with "Continue as …" back; only a
  different person actually signing in moves the greeting to them, and their predecessor's
  passkey record stays.
- **The browser erasing storage** (Safari's seven-day cap on script-written storage,
  eviction under disk pressure) is undone by `recallDevice()` (`lib/device-memory.ts`),
  which reads `GET /auth/device`. The server remembers the device behind a `__Host-`,
  HttpOnly, SameSite=Strict cookie it set itself — not script-written storage, so outside
  both. It grants nothing; it returns only what localStorage held. `keepDeviceStorage()`
  also asks the browser to make storage persistent when a passkey is set up or used.

**The email field is absent, not read-only, while the device knows you.** That is what
retired the old refill defect — a sync effect that could not tell "the user just deleted the
last character" from "the prefill has not happened yet".

`features/auth/login-modal.email.test.tsx`, `login-modal.identity.test.tsx`,
`app/auth/auth-lock.test.tsx` and `lib/device-keys.test.ts` are the contracts for all of the
above.


### 3.17 Supporting text — the ladder, and the ⓘ at the end of it

**A screen explains itself once. It does not explain itself on every visit, to
everybody, forever.**

Enforced by `scripts/check-prose.mjs` (`npm run check:prose` from `client/`; in
`npm run ci` and CI).

The tenant review of 8 Oct 2026 was blunt: "there is a lot of supporting text on
pages and they are useless at first glance". The count behind it was 805 `hint=`,
485 `description=` and 790 `.micro` paragraphs in `client/src`, 390 of them in
master data alone. Nobody ever decided a screen should carry nine paragraphs.
Each one was added by somebody being helpful about the field in front of them,
and the cost landed on a page none of them was looking at. That is the shape of
defect a gate catches and a style guide does not.

#### The ladder

Work down it. Stop at the first rung that fits.

1. **Delete it.** Does it restate the label, the heading, or what the control
   plainly does? *"A service you sell. Operations files are classified by it"*
   under a heading reading **New Service Type** is zero information.
2. **Fold it into the control.** A format belongs in a `placeholder`, a unit
   belongs in an adornment, a constraint belongs in `min`/`max`. A field that
   shows `SEA_FREIGHT_IMPORT` greyed in the box does not need a sentence saying
   SCREAMING_SNAKE.
3. **Hide it behind `<Field about>` or `<InfoHint>`.** Genuinely useful,
   genuinely longer than a few words, wanted by maybe one user in ten.
4. **Leave it visible.** Rare, and the gate makes you justify it with
   `@prose:keep <reason>`.

#### Point-of-action disclosure

The obvious objection is that some things are too important to hide. That is
right, and hiding is the wrong frame. **Say it at the moment it matters, not on
the page.**

| What | Where it goes | Why not an ⓘ |
| --- | --- | --- |
| "Cannot be changed later" | A `Permanent` pill on the label; a disabled input once it is set | Nobody discovers an irreversible choice by hovering |
| What a destructive action destroys | The `useConfirm()` body, at the point of commit | They are about to do it; that is when they read |
| A legal, tax or OHADA consequence | Behind the ⓘ, shortened | It is reference, not a warning |
| An empty state | Keep the state ("Nobody yet"), hide the consequence | The state is data; the consequence is explanation |

This is why `<InfoHint>`'s own docblock refuses the first two. GitHub does the
same thing: deleting a repository tells you nothing until you click, and then it
tells you everything.

#### Using it

```tsx
<Field
  label={tr("Reference Code")}
  about={tr("Closes this service's file references. Blank generates one.")}
  aboutLabel={tr("About the reference code")}
>
  <Input value={code} onChange={…} />
</Field>
```

Standalone, next to a heading, a stat or a checkbox:

```tsx
<div className="flex items-center gap-1.5">
  <h4 className="text-sm font-medium">{tr("Equipment on the File")}</h4>
  <InfoHint label={tr("About equipment on the file")}>
    {tr("Whether files of this service type record the containers they move.")}
  </InfoHint>
</div>
```

On a settings card, the slot is `<SettingsCard action>`, which renders in the
card's top-right beside the `pending backend` badge. A card whose explanation
runs past a few words puts it there and drops `desc` entirely, rather than
printing a paragraph under every card title on every visit:

```tsx
<SettingsCard
  title="Authenticator App"
  action={
    <InfoHint label={tr("About the authenticator app")}>
      {tr("A phone app shows a 6-digit code that changes every 30 seconds…")}
    </InfoHint>
  }
>
  …
</SettingsCard>
```

`desc` stays for the short captions that genuinely read better in the open; it
is printed, so the length cap in §3.17 applies to it as it does to `hint`.

**The ⓘ is always a SIBLING of the thing it explains, never a child of it.** An
`<InfoHint>` inside a `<label>`, an `<h2>` or a `RadixDialog.Title` puts its
`aria-label` into that element's accessible name, so "Shareholding" announces as
"Shareholding About Shareholding" and every `getByRole("heading", { name })` in
the suite stops matching. This is not theoretical; it is how the first version
shipped and what the test suite caught.

**Hidden is not deleted.** `Field` renders the `about` text in a visually hidden
node and points the CONTROL at it with `aria-describedby`, so a screen-reader
user hears the explanation on focus without opening anything. Hiding visual
noise must never cost a blind operator the information.

**Focus does not open it; hover and click do.** It is a `<button>`, so Enter and
Space work. Opening on focus looked right until the icon landed in a `Dialog`,
where it can be the first focusable element: Radix's open-autofocus landed on
it, the panel covered the first field, Escape closed the panel instead of the
dialog, and the close returned focus to the trigger, stealing it from whatever
input the user had just clicked.

#### What the gate measures

| Rule | Limit | Escape |
| --- | --- | --- |
| A visible hint's length | 80 characters | `@prose:keep <reason>` |
| Visible prose per file | today's count, ratcheted down via `prose-baseline.json` | same |
| A sentence in `.eyebrow` | 24 characters | same |
| Title Case on chrome | see §3.18 | same |

`prose-baseline.json` only ever shrinks, the same shape as
`src/services/ai/write-contract-baseline.json`. New code is held to the rule
immediately; the backlog outside the area you are sweeping does not block you.

#### Which ⓘ, where

Two are in the tree and the difference is deliberate:

- **`<PageHeader description>`** (`components/data-list.tsx`) expands the text
  INLINE under the page title on click. A page-level description is worth a
  paragraph and worth re-reading, and there is room for it.
- **`<InfoHint>`** opens a small popover on hover or tap. Everything else: a
  field, a section heading, a stat, a dialog title.

#### Three classes you will meet

| Class | For | Case |
| --- | --- | --- |
| `.micro` | a short caption over a value ("Account Manager") | Title Case |
| `.hint` | a helper SENTENCE that earned its place on the page | sentence case |
| `.eyebrow` | the editorial uppercase treatment, for a single word over a figure | upper |

`.micro` lost `text-transform: uppercase` in this change. It was written as an
eyebrow and became the house style for 790 helper sentences, and uppercase does
to a sentence what it does to an email: it destroys word shape, which is most of
how fluent reading works, and it reads as a heading, so every hint competed with
the real headings for the eye.

### 3.18 Copy rules — Title Case for chrome, and no dashes

**Chrome is Title Case. Messages are sentence case. French is always sentence
case**, and it is written with the English, in the same change: §10.8, and
[TRANSLATION_GUIDE.md](TRANSLATION_GUIDE.md) for how.

Chrome is what NAMES something: page and hub titles, nav and tab labels, section
and card titles, dialog titles that open a form ("New Service Type", "Edit
Expense Rate"), primary buttons, table column headers, **select options, radio
labels and status pills**.

Messages SPEAK to the user: toasts, empty states, validation, confirmations,
helper text. "Could not save it" is not improved by becoming "Could Not Save
It".

#### An option, a radio label and a status pill are chrome

This used to be unwritten, and two sweeps disagreed about it: the second decided
NOT to Title Case `Last 30 days` or `Most urgent first`, wrote the reasoning in a
commit message, and the third round was about to decide the other way. It is
settled here so a fourth round cannot reopen it.

They are chrome. An option names the thing you are choosing and a pill names the
state a record is in, which is the same job a tab label does: **Last 30 Days**,
**Most Urgent First**, **Needs a Location**, **Summary Sent**, **Did Not Send**.

#### A name is Title Cased. A complete statement is not.

The one case where an option is NOT Title Cased is when it is not a name at all
but a sentence the user is saying, with a subject and a finite verb:

| Label | Case | Why |
| --- | --- | --- |
| `Billing & Account` | Title | names a kind |
| `Does Not Repeat`, `Mark Read`, `At the Time` | Title | a bare predicate with no subject is still a name for an option |
| `What You Can Start` | Title | a noun clause naming a section, not an assertion |
| `Support: I need help` | sentence | a statement, with a subject |
| `A first reply is overdue` | sentence | asserts something about this record |

The test is whether it could end in a full stop. "This is blocking us now" could;
"Mark Read" could not. A statement stays sentence case and carries
`@prose:keep <reason>`, so the decision is recorded next to the string rather
than inferred from its shape by the next person.

#### What the gate reads, and what it still does not

Since the 2026-10-08 round it reads, besides JSX `title=`:

- **object-literal `label:` / `title:` / `tabLabel:`** — every tab bar, option
  set, column list, KPI config and wizard-step list in the app. 991 sites in
  `client/src`, so this bucket RATCHETS through `prose-baseline.json` rather
  than failing the tree at once; an area is swept to zero and can never regrow.
  `--fix-titles` only touches it behind `--only <path>`, because the same
  property name carries names AND messages ("SMTP login rejected").
- **a COMPUTED `title=`**, by checking every string literal in the expression
  against the chrome-prefix rule separately. `title={title || (draft ?
  tr("Continue this draft") : tr("New message"))}` was dropped silently before.
- **`<PageHeader title>` and `<ListPage title>`**, which render the page's
  `<h1>`. The opening tag is read as a brace-and-quote-tracked span, because a
  header's `eyebrow` prop is JSX containing a ">" and a blob match stopped
  inside it.

Since the 2026-10-08 Configure-hub round it also reads ten more shapes. Eight
were holes; two were the gate asking for a MESSAGE to be Title Cased, which is
the same defect pointing the other way. Each has a `prove-gates.mjs` case.

- **a chrome component's own `title` / `label`**, for `Modal`, `Dialog`,
  `KpiTile` and `Stat`. §3.18 used to name `<Dialog title>` as unread and
  understated it twice. The component is SPELLED `Modal`:
  `components/ui/modal.tsx` is one line of `export { Dialog as Modal }`, the
  tree says `Modal` 106 times to `Dialog`'s 17, and all six Configure hubs use
  `Modal` exclusively — a rule written against the name in the guide would have
  matched almost nothing. And a KPI caption is the same chrome written twice:
  the object bucket has read `label:` inside a KPI config since it was widened,
  so `{ label: "open flags" }` failed the build while
  `<KpiTile label="Open flags">` passed. RATCHETS; 239 sites.
- **`Record<…, string>` label maps**, by the const's NAME (`…_LABEL`,
  `…_TITLE`, `…_NAME`, `…_COLUMN`, `…_HEADER`, `…_KIND`) plus the
  `Record<…, string>` annotation. A regex cannot tell a label map from a route
  or icon map, so the name is what tells it. `…_WORDS` is deliberately NOT on
  the list: the vault had `STATUS_WORDS` (status pills, chrome) three lines from
  `ASSURANCE_WORDS` ("Confirmed with a fingerprint or face (passkey)", a
  sentence), so the suffix said nothing. The chrome one was renamed
  `STATUS_LABEL`, which is the name saying what it holds. RATCHETS; 208 sites.
- **the dotted-key `t()` catalogue values** in `i18n-dict.ts`, in the `en` half
  only, for keys whose own name ends `…Title`, `…Label`, `…Heading`, `…Col`,
  `…Column`, `…Section`, `…Tab`, `…Btn`, `…Button`, `…Action`, `…Header`. Two
  things keep it narrow. The file holds `fr` under the SAME key names 2,200
  lines down and French takes sentence case, so checking the whole file would
  demand exactly the retitling this section forbids. And the catalogue is mostly
  messages — `routeCheckDesc` is a paragraph, `roleKpiSaved` is a toast — with
  no way to tell a name from a message by looking at the string, so the key name
  is the author saying which it is. A chrome value the suffix does not reach is
  missed; a message is never wrecked.
- **a `hint` rendered FROM a map in the same file.** `literal()` returns null
  for a computed hint and the site is then not counted, which is right for
  `` hint={`${n} left`} `` and wrong for `hint={KIND_HINT[kind]}`, whose five
  strings are twelve lines up. Tax Jurisdictions printed one of 139 characters
  and both gates called the screen clean. The longest value is measured.
- **a `hint` written as an object property.** `empty={{ hint: "…" }}` renders
  what `<EmptyState hint="…">` renders and only the second was counted. 129
  sites, 13 over the cap.
- **`eyebrow=`**, which is the AREA'S NAME. `areas.ts` is checked and has said
  "Vault & Compliance" and "Security & Access" since round 1; the hub pages
  rendered `eyebrow="Vault & compliance"`, so the ribbon and the page carried
  two spellings of one area in the same build. `ribbon-model.ts` is the receipt:
  it holds an `EXTRA_AREA_ICON` entry written to paper over this exact mismatch.
  4 of 14 were sentence case, one of them MASTER DATA'S. A hard failure, like
  `areas.ts` itself.
- **`subtitle=`**, capped at `MAX_EYEBROW` like `.eyebrow`. It renders into
  `text-micro uppercase text-muted-foreground` and is documented as "Units /
  scope / as-of qualifier" — a caption. The `.eyebrow` rule read only the CLASS,
  so the same slot spelled as a prop went unmeasured, and costing's
  reconciliation panel put 167 characters there, UPPERCASED, above its table.
- **a title ENDING IN A FULL STOP is a message**, alongside `?` and `!`. The
  test for a name in this section is "whether it could end in a full stop", and
  `pwa/previews.tsx` has four Callout titles that DO end in one.
- **a `prompt({ … })`'s own `title` is NOT chrome.** The prompt rule reads a
  prompt's `label` and deliberately not its `title`, and says why: "a prompt's
  `title` is often a question (\"Confirm it's you\")". The generic object rule
  then matched that same `title:` and demanded "Confirm It's You" — the string
  this section holds up by name as the one that must stay.
- **a CALLOUT-SHAPED RECORD'S `title` is NOT chrome.** Chrome-versus-message is
  settled by the COMPONENT, and the gate already honours that for an
  `empty: {}` block. `pwa/validation.ts` builds ten warnings as
  `{ id, tone, title, detail }` and renders each as a `<Callout>`, so every one
  is a message by the rule already written down — and the gate produced "Your
  Brand Colour Barely Shows on the Splash Background". An object declaring
  `tone:` or `detail:` beside its `title:` is that shape.

`@prose:keep <reason>` is also **block-scoped**: a marker on the line that
OPENED a block covers the block, and only when that line ends in `[` or `{`.
`pwRules` is four `label:` lines of password rule text, which this section names
as the object rule's canonical false positive; marking each of four says one
thing four times and invites the next person to delete three.

It still does NOT read, and these are the places to look by hand:

- **a paragraph holding JSX interpolations.** `elementText()` returns null once
  a `<p>` contains `{" "}` or a nested `<span>`, because its rendered length is
  then not knowable from the source — and measuring it anyway is how a gate
  starts reporting things nobody can act on. The Permission Matrix printed a
  400-character paragraph at its foot naming
  `9021_seed_default_permissions.sql` to the tenant, and neither gate counted a
  word of it. This is a limit, not an oversight: read such paragraphs by hand.
- **the budget's UNIT, on a file holding several screens.** It counts per FILE,
  which is right for a page and wrong for a tab set. `audit.tsx` has three
  `empty: {}` hints, one per tab; `ai-control/pages.tsx` has five, one per
  route, in 1,357 lines. A reader sees at most one, and only when that screen
  has nothing else on it. Those carry `@prose:keep` naming the screen they
  belong to, so the judgement sits next to the string.
- **whether a `desc` carries a CONSEQUENCE.** `SettingsCard` renders `desc`
  behind the ⓘ and `notice` in the card body, and nothing can check that the
  right sentence went in the right one. That split is a review question.
- **`enumLabel()` versus a label map.** The maps are now measured, but
  `lib/format.ts`'s `enumLabel()` still sentence-cases an enum token
  mechanically, so a Title Cased map and a pill rendered through `enumLabel`
  disagree. Fixing that means Title Casing `enumLabel` plus an `ACRONYMS`-style
  exception list, which touches every enum pill in the product and is its own
  PR. 197 label-map values remain baselined outside the Configure hubs.

French takes sentence case ("Types de service", never "Types De Service"), which
is correct French typography. `title_fr`, `name_fr` and `fr.strings` are
therefore not checked, and must not be retitled.

Minor words stay lowercase unless they open or close the title: `a an the and
but or nor for so yet as at by in of off on per to up via with from into over
vs`.

**No em dashes, en dashes, or ` -- ` in anything a tenant reads.** Enforced by
`scripts/check-dashes.js` (`npm run check:dashes` from the repo ROOT), covering
the three frontends plus `services/documents/templates` and
`services/spreadsheet`. Code comments and `doc/` are deliberately out of scope.

Use a colon when the second half explains or enumerates the first, a full stop
when it is a second thought, a comma when it is an aside. If none of the three
fits, the sentence was carrying two ideas and wants to be two sentences, or one
of them belongs behind an ⓘ. A plain hyphen is fine, so a table column reads
`31-60`.

CSS custom properties, CLI flags, SQL comment syntax and decrement operators are
exempt mechanically. `scripts/dedash.py` works an area down; read its header
before running it, and read the diff after.

#### Chrome is not always a JSX prop

Two shapes carry chrome without looking like it, and both are checked:

- a FIELD SPEC, `{ key: "issued_on", label: "Issued On", type: "date" }`, which a
  generic form builder turns into a `<Field label>`; and
- a `usePrompt()` option, `prompt({ title, label: "Current Password" })`, which
  goes straight to `<Field label>` inside the dialog.

The second is the one that got away. "Current password" sat in a prompt option
twenty lines above three `<Field>`s the sweep had Title Cased in the same file,
because the rule read JSX and this is an object. `check:prose` now reads a
`label` inside a `prompt({ … })` block. A prompt's `title` is often a question
("Confirm it's you") and its `validate` returns a message, so neither is
touched.

A label with a parenthetical is usually two jobs in one string. "Reason for
cancelling count (allows recount)" became the label `Reason for Cancelling
Count` plus a `description`, which the dialog renders behind its ⓘ: §3.17's
ladder applies to a prompt exactly as it does to a page.

#### Renaming a label moves its dictionary key

`tr()` and `navT()` look a translation up **by its exact English text** and fall
back to English on a miss, silently. Change an English string without moving its
key in `lib/i18n-dict.ts` and the French build renders English on that label,
with nothing failing anywhere. `check:prose --fix-titles` does this for you:
the key moves on both the `en` and `fr` sides, and only the English VALUE is
retitled.

Watch for labels used as KEYS. `AREA_ICON` and `EXTRA_AREA_ICON` are keyed by
the area's display label, so retitling the navigation silently missed every key
and five areas fell back to one glyph in an icons-only rail. Nothing failed at
the type level, because the maps are `Record<string, …>`. The lookup now
normalises, but the lesson is the general one: if copy is a key somewhere, grep
for it before you change it.

### 3.19 Offer a destination only to someone who can open it

**A link, button, card or tab that leads into a module is drawn only for a role
that holds it.** Enforced by `npm run check:access` (from `client/`), in
`npm run ci` and CI.

The server is the security boundary and always was: every API route checks the
grant, and a refusal carries no data. This rule is about not OFFERING what will
be refused. The ribbon, the rail, the phone drawer, the ⌘K palette, the Settings
cards and the Control Tower launcher all ask before they draw. An audit on
17 Nov 2026 found the links inside screens did not: 67 of them, each ending for
the wrong role on "… is not part of your access". The tenant's instruction was
to hide what a person cannot use.

Three ways to ask, in order of preference:

| You have | Use |
| --- | --- |
| a link | `<AccessLink to="/master/clients">`: draws nothing when the reader cannot open it |
| a link whose words are DATA (a file reference, a client's name, a document number) | `<AccessLink whenDenied="text">`: the words stay, the link goes |
| a button, a `navigate()` call, or a list of cards | `const canOpen = useCanOpenRoute()` then `canOpen("/finance/invoices") && <Button…>`, or `cards.filter((c) => canOpen(c.to))` |

`<HubCrumb>` and `<TabbedHub>` ask for themselves: a breadcrumb names its area
for everyone and links it only where it can be opened, and a hub draws only the
tabs the role holds. That last one closes three holes at once. The strip used to
show every section; the bare hub address rendered the first tab whatever its
module; and an `inPlace` hub (Warehouse, Fleet) switched tabs without changing
the address, so the route gate never looked again.

**Hide or keep the words?** Hide an ACTION ("Open Appearance", "New invoice").
Keep DATA as plain text: removing a costing number from a quotation because the
reader cannot open Costing takes a fact off the screen, not a door.

**While access is unknown, offer everything.** `useCanOpenRoute` answers yes
until `/permissions/mine` has come back, and outside the app shell altogether.
Over-offering for one frame is recoverable; a screen whose links vanish and
return is not.

**A deliberate exception** takes `// @access:open <reason>` on the line or the
one above, and the reason is required.

**Inside an area too (08/12/2026).** An area is not one permission: Smart
Comms is five switches (Chat MOD-64T, Mail MOD-72, Client Inbox MOD-64C, Calls
MOD-64V, Email Setup MOD-64S), Costing is costings, cash requests and
reconciliation. So a link INSIDE its own area is held as well when it points at
a module the file never names: a file that writes `useCan("MOD-29")` is working
in MOD-29 and is trusted with its links there; any other asks. The gate also
reads a destination the formatter wrapped onto the next line (`navigate(` at a
line's end) and `window.location.href = "/x"`, `.assign("/x")`, `.replace("/x")`.

The rest of "hide everywhere" is held by tests rather than this gate: ⌘K's tab
rows carry the record tab's own `module_key` (screen-registry `tabs[]`), the
bell and its counts are cut on the server by the same route rule
(`src/modules/notification/notification.access.js`), a live pop-up about a
screen the reader cannot open is dropped (`use-notification-popups.ts`), and a
revoked grant takes the reader off the screen within a minute with no
sign-out (`shell-providers.tsx`, polled every 45 seconds).

**What the gate cannot see.** It reads literal paths, so a destination built
entirely at run time is invisible to it. And it checks that the file asks
about the right path, not that the answer is wired to the right element. It is
a floor. The page that says "not part of your access" is still there behind it,
for an address somebody typed or a link somebody sent them.

#### A write button asks for its grant too

Opening a screen and being allowed to change what is on it are two grants. The
same audit counted about seventy "New …" buttons drawn for a role that could
read the list and not add to it: the person filled the form in and was refused
on Save. Those are hidden the same way, by the action instead of the route.

```tsx
const can = useCan("MOD-51");            // from @/lib/route-access
…
<PageHeader action={can("create") && <Button onClick={…}>{tr("New Draft")}</Button>} />
```

`GET /permissions/mine` carries `actions`: for each module, what the role may do
beyond reading it, in `requirePermission`'s own words (`create`, `edit`,
`delete`, `approve`, `export`, `validate`, `disburse`, `test`). The action is
`edit`, never `update`.

**Read the module and the action off the route, not off the screen.** They are
whatever `requirePermission(…)` says in the module's routes file, and it is not
always what the button's label suggests: "Record an advance" posts to a route
guarded with `approve`, "Post entry" on Journals is `MOD-55` although the screen
is registered under another key, and a setting is `edit` on `MOD-70` however
much the button says "New". `can("edit", "MOD-10")` asks about a second module
for one button without a second hook.

**The same button in an empty state takes the same guard.** "No invoices yet"
with a "New invoice" under it is the header button again.

**When in doubt, it is offered.** The CEO, a shell that has not answered yet,
and an answer with no `actions` at all (an API or a cached record that predates
the field) all draw the button. Absent means unknown, not nothing.

**What the gate reads: the page header.** A `<Button>` in the `action` of a
`<PageHeader>` or a `<ListPage>` whose label opens with a write (New, Add,
Create, Post, Record, Log, Issue, Schedule, Upload, Report, Raise, Grant, Set,
Invite, Import) must sit behind a `can(…)`, or carry `// @access:open <reason>`
inside the action.

**Master Data was swept whole on
08/12/2026**, row actions and 360 buttons included: Clients and Suppliers
(MOD-03, MOD-04, with the Client 360's portal tab, account manager and sent
files on MOD-29, MOD-52 and MOD-64C), Corporate Entities (MOD-01), Treasury
(MOD-09), Currencies (MOD-08), Tax Jurisdictions (MOD-07), Service Types
(MOD-29, MOD-31), Expense Rates (MOD-10) and the Financial Dictionary (MOD-05).
Each has an `*.access.test.tsx` that proves a View-only role is offered no write
control and a role holding the grant still is.

**A control the reader cannot use leaves no gap.** When a write button is the
only thing in its wrapper, the wrapper goes with it: an empty `flex` row, a
lone separator or an "Actions" column with nothing under it is the same
defect with less to click. A figure that was a button (a rate cell) becomes
plain text.

**What the gate reads: everything else (08/12/2026).** The page header was not
where a View role met the rest: the Financial Dictionary drew Edit and
Deactivate on every row, and Smart Comms drew New Shared Mailbox. So the gate
now reads every screen's syntax tree (`client/scripts/access-writes.mjs`) for a
`<Button>`, `<DropdownItem>`, a raw `<button>`, or an action-list
entry `{ label, onClick | onSelect }` whose words open with a write verb (Edit,
Delete, Deactivate, New, Add, Approve, Reject, Send, Post, Publish, Import,
Archive, Restore, Revoke, Sign, Void, and the rest in `WRITE_VERB`), and for a
`<TransitionButtons>` or `<StatusActionBar>` whose items are not filtered. Row
actions, 360 buttons, tab buttons, menus and dialogs are all read.

It counts as asking when the control, or something it sits inside, is
conditional on a grant:

| Shape | Example |
| --- | --- |
| a `&&` or a `? :` | `{can("edit") && <Button>Edit</Button>}` |
| an early return | `if (!can("edit")) return null;` in a function the control is inside |
| a filtered action list | `items.filter((i) => mayMove(i.to))` |
| a condition on the entry | `{ label: "Delete", onClick, hidden: !can("delete") }` |
| a guarded component of the same file | `{can("edit") && <EditDialog/>}` everywhere it is drawn |
| a `canX` prop from the parent | `{canEdit && <Button>…}` |

`// @access:open <reason>` on the line above (in JSX, `{/* @access:open … */}`),
or above the component that draws it, is the exception: a write that is the
person's own (their own passkey, chat message or signature) or a word the gate
misreads. The reason is words; a bare marker does not count. The few
own-account controls on screens the Help Center pictures (My Security, My HR,
My Signature, the notifications list, an incoming call) are named instead in
the gate's `OWN_CONTROLS`, each with the route that makes it the person's own:
a comment in a pictured screen would make its pictures stale.

**It ratchets.** The controls that did not ask when it landed are listed per
area in `client/scripts/access-baseline/<area>.json`, as a count per file. A
file may not grow past its count and an unlisted file may have none. One file
per area so that two area sweeps never conflict. A count higher than what is
left is reported, not failed; take it down with
`node scripts/check-access-links.mjs --update-baseline`. `--writes` lists every
write control and whether it asks. Areas whose writes are all a person's own
(Your Workspace, the AI's history, the client portal) are not read.

**What it cannot see.** It reads words, so a write labelled "Done" is missed
and a read labelled "Send to printer" is held. It trusts any condition that
LOOKS like a grant: a `canEdit` computed from the record's status alone
passes. It does not read inside a `<form>`, a `footer=` or `<FormButtons>`: a
form's "Add line" changes the form, not the record, and the form is reached
through a control that IS read. It does not follow a component into another
file, so a parent's guard is seen only when it travels down as a `canX` prop.
It is a floor. Each swept area has an `*.access.test.tsx` that renders a real
screen for a View role and for a role holding the grant, which is the proof.

Swept by hand before the gate read them: invoices, journals, payroll runs,
purchase orders and requests, cash requests, costings, quotations, proposals,
enquiries, operations files, transit orders, delivery notes, employment
contracts, vacancies, training sessions, outbound orders, warehouse equipment,
and fleet work orders, dispatch and incidents.

**A status change asks for a different grant per target state.** `POST
/payroll/:id/status` is `edit` to submit a run and `approve` to approve it, so
one `can("approve")` over the whole button row would be wrong in both
directions. The map of target state to action lives in
`@praxis/shared` (`transitionActions`, `rules/transition-actions.js`): the
routes file mounts it and the screen reads it, so a button and the route that
accepts it cannot disagree.

```tsx
import { transitionActions } from "@praxis/shared";
const mayMove = useCanMove("MOD-45", transitionActions.incidentStatus); // @/lib/route-access
…
<TransitionButtons items={(TRANSITIONS[i.status] || []).filter(mayMove).map(…)} />
{r.status === "ISSUED_LOCKED" && mayMove("APPROVED_LOCKED") && <Button…>Approve</Button>}
```

Every lifecycle route's map is in that file, and a test fails a routes file
that grows a local `…_ACTION = {` literal again. Never copy a map into the
client. A button that remains can still be refused: a decision may also need
the APPROVER capability, and maker-checker forbids approving what you
submitted. Neither is in the client's access answer.

**Own-account pages** (`/security/my-security`, `/notifications`) need no grant:
they are about the signed-in person, and their APIs need a session and nothing
else. The list is `OWN_ACCOUNT` in `lib/route-access.ts`, and it is short on
purpose.

## 4. Accessibility — the floor, not the aspiration

WCAG 2.1 AA is the minimum. `eslint-plugin-jsx-a11y` runs on every build and the primitives
are axe-tested. What that leaves to you:

- **Every control needs a name.** Inside a `<Field>` you get it free. Outside one — an
  icon-only button, a bare `<Segmented>` — pass `aria-label` / `label`.
- **Anything clickable must be a `<button>` or `<a>`.** An `onClick` on a `<div>` is not
  keyboard operable. The audit found 23 of these.
- **Four states, always:** loading, empty, error, populated. `<ListPage>` and `<DataList>`
  enforce it; a hand-built block must do it by hand.
- **Announce async results.** `useToast()` for success/failure; `<ErrorState>` carries
  `role="alert"`.
- **Distinguish "offline" from "refused".** A dead connection and a 403 are not the same
  failure and must not read the same. `<ScreenError>` dispatches on the live connection
  state, so passing it the string you already had is the whole migration. Never send a
  user to fix their wifi over our 500 — a server that answered proves the network works.
- **Never offer a reload as the way out of an error.** In this app a reload discards every
  unsaved form on the screen, which is exactly the loss the user is trying to avoid. Offer
  a retry that re-runs the fetch instead.
- **One `<h1>` per screen** — `PageHeader` renders it. Cards/panels default to `<h2>`.
  Don't skip levels.
- **Test both themes.** If you only used tokens, dark mode already works. Check it anyway.

### 3.20 The top of a worksheet: `<WorksheetHeader>` and `<WorksheetActions>`

A worksheet is a record somebody works on until it is a paper: a costing, a quotation, a transit order, an
invoice, a payment request. They all open the same way (owner, 31/12/2026), so a person who knows one knows them
all. The transit order is the example: `features/operations/transit-order-actions.tsx` and `transit-order-360.tsx`.

| Place | What stands there | Prop |
| --- | --- | --- |
| 1 | **One main button**: the next step for THIS reader. None while it is somebody else's turn | `next` |
| 1, when it waits for the reader | **Approve** (or Validate) and **Reject**, answered on the page | `approval` |
| 1, when it waits for somebody else | A quiet **Withdraw**, for whoever may take it back | `withdraw` |
| 2 | **View**, the printed paper | `paper` |
| 3 | **One icon**: the pencil, or the open padlock once it is locked | `change` |
| 4 | `⋯`: everything else, then Print and History, then what cannot be taken back | `more`, `onHistory`, `destructive` |
| Under it | Its road, when it has one: three to five steps, the one it is at marked. None once it is cancelled, declined or replaced | `<StepBar>` |

```tsx
<WorksheetHeader
  variant={variant}                       // "modal" in a sheet, whose title bar has the name already
  title={costing.ref || tr("Draft Costing")}
  pills={<CostingPills costing={costing} />}
  meta={[costing.client_name, costing.dossier_ref]}
  actions={
    <WorksheetActions
      menuLabel={tr("Costing actions")}
      paper={{ docType: "COSTING", id, title: costing.ref || tr("Costing") }}
      approval={costing.approval}
      withdraw={can("create") ? { onSelect: withdraw } : null}
      next={draft && can("create") ? { label: tr("Send for Approval"), onSelect: submit } : null}
      change={mayEdit ? { kind: "edit", onSelect: edit } : mayUnlock ? { kind: "unlock", onSelect: askWhy } : null}
      more={[can("create") && { label: tr("Send Again"), onSelect: send }]}
      onHistory={() => setOpen("history")}
      destructive={[mayCancel && { label: tr("Cancel Costing"), onSelect: cancel }]}
      onChanged={reload}
    >
      {/* the record's own windows */}
    </WorksheetActions>
  }
/>
```

**Moving a record onto it, in five steps.**

1. **The server says whose turn it is.** In the controller's GET, one line:
   `res.json({ data: await withApproval(req, row, "costing:" + row.costing_id, waiting) })`, from
   `src/modules/workflow/pending-approval.js`. `waiting` is what the record knows of itself (sent for approval and
   not decided); false asks the database nothing. A list uses `withApprovals`, which reads all its rows at once.
   It replaces an `approval` the row already has: rename that one first.
2. **The type.** `approval?: PendingApproval | null`, from `lib/approval-state.ts`.
3. **Work out `next` as one `if` ladder**, in the order things happen, each step behind its grant (`useCan`,
   `useCanMove`). Leave the approval out of it: the component draws that, and does not draw `next` meanwhile. A
   step somebody else has to take is `quiet`. Something missing is a step too ("Complete the Order"), never a
   dead button.
4. **Everything else goes in `more`.** If a second button seems needed on the page, it is not the next step.
5. **The page says whose turn it is** while the record waits: `approvalTurn(approval)` from `lib/approval-state.ts`
   is the sentence, in the reader's language.

Four things it does for you. It answers through `useDecideApproval`, so the reason for a rejection, the CEO's own
item and the signature are asked as on the Approvals list. It says Validate on a step that validates, where the
server refuses Approve. It reads the record again after an answer, refused or not. And while anything runs, no
button can be pressed twice; pass `busy` for the record's own acts.

- **A form with unsaved typing** gives `paper.beforeOpen`: save, then answer true. View and Print both wait for it,
  because the paper is drawn from the saved record.
- **No approval chain, and a route of its own that decides**: pass `onDecide`. Without it, an approval marked
  `on_record` leaves the main place to `next`.
- **Beside the document itself** (`*-on-document.tsx`): `beside`, and View and Print are gone.
- **A paper made on demand**, with no document page to open (the report of an operations file): `onView` opens the
  record's own window, where View always is.
- **It checks no grant.** Hand it only what the reader may do, and null for the rest.

---

## 5. Human-readable data (never surface raw machine values)

Anything a person reads must be formatted for a person. Helpers live in `lib/format.ts`.

- **Dates** — never raw ISO, and never month-first. `dateFmt` → "21 Jul 2026", `dateTimeFmt`
  → "21 Jul 2026, 23:00", `dateDmy` → "21/07/2026" for a strict numeric date. Never call
  `toLocaleDateString()` without a locale: it renders month-first on a US workstation, and
  `check:dates` fails the build on it (§3.12).
- **Money** — `money(v, ccy)` (suffixed) · `amount(v)` (2dp, no suffix, header carries the
  currency) · `money0(v)` (0dp) · `num(v)`. Always with the `.num` tabular class.
- **Foreign-key IDs → names** — never a bare UUID in a column. Build an id→name map
  (`nameMap` in `features/operations/pages.tsx`) and render the label. With Query, the lookup
  list is cached and shared, so this is cheap now.
- **Enums** — `enumLabel`, or a `<StatusPill>`. Never `SCREAMING_SNAKE` on screen.
- **Event & entity refs** — `humanizeEvent`, `humanizeRef`.
- **Unknown / dynamic payloads** — `<DataView>`, which also humanises inferred column headers
  via `fieldLabel` ("total_ttc" → "Total TTC"). Raw JSON in the UI is a defect (A4); it was
  shipping on the **external client portal**.
- **`smartCell`** is the generic cell for dynamic tables; `cell()` delegates to it.

Rule of thumb: if a value is a UUID, an ISO timestamp, a dotted event key or a SCREAMING_ENUM,
it needs a formatter before it reaches the DOM.

### 5.1 Product vocabulary — the English UI does not say "dossier"

The column is `dossier`, the event is `dossier.created`, the id is `dossier_id`,
and none of that moves. But the thing a tenant reads about is an **operations
file**, and two tenants have now said the English word "dossier" reads wrong to
them. So:

| Where | English | French |
| --- | --- | --- |
| Naming the thing | Operations file / Operations files | Dossier d'opérations |
| Running prose, and any column narrow enough to need it | file / File | dossier / Dossier |
| Its reference | File reference | Référence du dossier |

French keeps "dossier" throughout, because it is the correct French word for
exactly this and it is what a Douala ops desk says out loud. The pairing lives in
`lib/i18n-dict.ts` (`"File": "Dossier"`, `"Operations file": "Dossier d'opérations"`),
so `tr()` resolves it and no screen has to know.

This is a rule about **strings a person reads** — labels, descriptions, hints,
empty states, `aria-label`s, toasts, AI action copy, and any message the API
sends back for display. It is not a rule about identifiers: renaming a variable,
a file, an endpoint or a database column buys nothing and breaks things.

The same applies to the other 360s: a lead's or a client's record is a **record**
in English (`"The record": "Le dossier"`), not a dossier.

---

## 6. Conventions checklist (before PR)

- [ ] Screen uses `<PageContainer>` (or `<ListPage>`) with a deliberate width — no `mx-auto max-w-*`.
- [ ] Desktop layout uses `lg:`/`xl:`/`2xl:`, not a frozen `sm:` grid.
- [ ] Only tokens for colour — no raw palette classes (`text-emerald-600`, `bg-sky-500`, …).
- [ ] Accent **text** uses `text-primary-ink`, never `text-primary`.
- [ ] Light **and** dark both check out.
- [ ] All four states present: loading, empty (**with an action**), error, populated.
- [ ] Forms use `<Field>`; validation comes from a `@shared` schema, not a local boolean.
- [ ] `error` from `useList`/`useResource` is rendered directly — **not** re-wrapped in `errMsg()`.
- [ ] `403` renders a permission message, not a blank screen.
- [ ] No raw UUIDs, ISO dates, dotted event keys or SCREAMING_ENUMs on screen (§5).
- [ ] Every new or changed text has its French, and the screen was opened in French at phone width ([TRANSLATION_GUIDE.md](TRANSLATION_GUIDE.md), §10.8).
- [ ] No raw `<table>` / `<input>` / `<select>` / `<textarea>` / `role="menu"` — use the primitives (§3.5).
- [ ] No `window.confirm` / `alert` / `prompt` — `useConfirm()`, `usePrompt()`, `<Callout>` or `useToast()` (§3.10).
- [ ] An on/off control is `<Switch>` (or `<Toggle>` for a labelled row), never a hand-drawn `role="switch"` or a restyled checkbox (§3.5).
- [ ] No `<Input type="date">` or `type="datetime-local"` — `<DateField>` / `<DateTimeField>`; no locale-less `toLocaleDateString()`; no ISO date on a document or export (§3.12).
- [ ] A form keeps what was typed when the page behind it refreshes: fields are filled with `useSeedOnOpen` (§3.5), with a case in `client/src/test/forms-keep-what-was-typed.test.tsx`.
- [ ] New shared component? Add a story, a usage example, a best-practices note and a test.
- [ ] Click the row, the record opens; no buttons on the row, or the one `rowAction` allowed (§3.2).
- [ ] A list with a 360 (`<SplitPane>`) passes `onClose`, so a phone opens the record in a sheet, and never opens its first row by itself on a phone — gate that effect on `isDesktopNow()` (§3.14).
- [ ] `npm run lint`, `npm test`, `npm run check:contrast`, `npm run check:motion`, `npm run check:palette`, `npm run check:docs`, `npm run check:schemas`, `npm run build`, `npm run check:bundle`, `npm run check:shared` and `npm run test:e2e` all pass in `client/`, and `npm run check:dates` and `npm run check:french` at the repo root.
- [ ] Screen registered in `app.tsx` via `lazyNamed(...)`; **no** new `manualChunks` bucket (§3.7).
- [ ] RBAC action is **`edit`**, not `update` (matches the backend).
- [ ] Route added in `app.tsx`; **`screen-registry.json` updated in the same commit** — the ribbon
      filters on `module_key`, so an unregistered route is visible to everyone (§3.1, §3.8).
- [ ] A new hub section is added to `areas.ts` and the hub builds its tabs with `hubTabs()` (§3.8).

---

## 7. Density and desktop interaction (Phase 5)

### 7.1 Row density is a user preference

Three levels, chosen by the user in the account menu, stored per browser:

| Level       | Cell padding | Row  |
| ----------- | ------------ | ---- |
| Compact     | 4px          | 28px |
| Default     | 6px          | 32px |
| Comfortable | 10px         | 40px |

It is plumbed as **one CSS variable set by an attribute on `<html>`** (`data-density` →
`--row-py`), which `tailwind.config.ts` maps to the `row` spacing step. So every `py-row` in
the app follows the preference with no code change and no re-render. `<Table density="…">`
pins a level for one table; use it only where the screen genuinely knows better than the user
(a trial balance, the permission matrix), because a screen that overrides the preference has
taken the choice away.

**The thing that actually sets a row's height is its tallest cell, not its padding.** This is
worth stating because it cost two phases: F17 diagnosed 46px rows as a padding problem, Phase 1
changed the padding, and a real list row stayed at 49px — because every list screen ends with
`<Button size="sm">` in the actions column and `size="sm"` is `h-9`, 36px. Two rules follow:

- **Put row actions in `<RowActions>`.** That is where the 20px `--row-control-h` bound is
  applied. A hand-rolled `<div className="flex justify-end">` wrapper skips it and the row
  goes back to 48px.
- **Nothing in a row may exceed 20px.** `.status` sets its own 16px line box for this reason.
  The browser gate asserts it (`e2e/desktop-layout.spec.ts`), because jsdom has no layout
  engine and no unit test can.

### 7.2 Wide tables

Opt-in on `<DataList>` / `<ListPage>`, because each costs something:

- **`sticky`** — headings stay while the body scrolls. Bounds the table's height, which
  removes it from the page's scroll flow. Wrong for a six-row summary.
- **`freezeFirstColumn`** — column 0 stays while you scroll right. Column 0 is the record's
  identity on every list screen here (it is also what `RowActivator` turns into the row's
  keyboard control), so this is what keeps a fifteen-column costing table readable.
- **`useColumnVisibility(key, columns)` + `<ColumnsMenu>`** — persists the **hidden** set, per
  screen. Storing the visible set instead would hide tomorrow's new column from everyone who
  ever opened the menu. Column 0 and the actions column cannot be hidden.
- **`useRowSelection(rows, rowKey)` + `<BulkBar>`** — shift-click ranges, and a selection whose
  scope is **pruned to the rows currently on screen**. Tick eight invoices, filter to three,
  and the bulk action affects three. Read `selectedRows`, never the raw keys; that is what
  makes the property hold.

`chart-of-accounts.tsx` uses all four and is the screen to copy.

### 7.3 Keyboard and pointer parity

- **Rows are keyboard-navigable.** `DataList` runs a roving tabindex when `onRowClick` is set:
  one tab stop for the table, arrow keys between rows, Home/End to the ends. It does **not**
  declare `role="grid"` — that would cost row/column position and header association in a
  screen reader's browse mode, which on a 200-row financial table _is_ the usability.
- **`<InlineEdit>` is for descriptive master data only.** Never a field on a posted document.
  This ledger's rule is reversal-not-edit: a validated journal entry, a locked FINAL invoice
  and a posted payroll run are immutable by design, and a pencil on any of them offers
  something the backend will refuse — or succeeds and breaks the audit chain.
- **`<SplitPane>` for master-detail.** A real `role="separator"` with arrow keys, Home/End and
  Enter-to-collapse. Two drag handles in this app had to be retro-fitted for the keyboard after
  shipping; do not build a third that needs it.
- **A master-detail screen must SAY what is open.** `<IndexRow>` on the rows and
  `activeKind` on the `<SplitPane>`, together — see §3.14. One without the other is half a
  signal: a marked row beside an anonymous pane, or a labelled pane beside a list where every
  row looks the same.
- **The FAB is touch-only.** `<FloatingActions>` is `md:hidden`; on desktop the same list
  renders in `<IconRail>`'s tail. A fixed bottom-right cluster covers the last rows and
  the pager of every list screen, and making it draggable was the workaround, not the fix.
  Both surfaces read `useQuickActions()` so they cannot drift. On a phone it opens on a
  TAP (no hover or focus opening: a tap fires both, and they toggled it shut again) into
  ONE plain list card: the clock first and highlighted, then the quick actions. No
  notifications (the top bar's bell), no Feedback or Reload (the account menu), and no
  `backdrop-blur` anywhere in it: a blurred ancestor makes the browser refuse every tap on
  its own `<geolocation>` button (`e2e/clock-in-phone.spec.ts` pins both).
- **A drag on a phone is a HOLD, and it may not take the scroll.** A touch screen has one
  thumb, and on a kanban board the board itself is what that thumb scrolls — so a card
  cannot claim the gesture at `touchstart`. `touch-action: none` on the card (the usual way
  to make a drag "reliable") hands the whole column's scrolling to whichever card the thumb
  lands on. The board instead runs THREE sensors side by side (`task-board.tsx`): the mouse
  drags the grip at 8px, the finger picks a card up by holding it for `LONG_PRESS_MS`
  anywhere on the card, the keyboard takes the grip with Space. The dwell is the grace
  period — a finger that moves past `tolerance` before it elapses was scrolling, and the
  pending drag is abandoned rather than fought for — and it is also what keeps a TAP a tap,
  so opening a card and dragging a card are never the same event. Two corollaries: a
  `MouseSensor` and NOT a `PointerSensor` (a finger fires `pointerdown` too, so a
  pointer-driven 8px constraint reads the first eight pixels of a flick as a drag), and the
  drag handle and the click target stay separate elements, because the pointerup that ends a
  mouse drag has to land somewhere whose only listener is dnd-kit's. Covered end to end by
  `features/workspace/tasks/task-board.test.tsx` — real `TouchEvent`s, real sensors, the
  request asserted — including the flick that must scroll and the two-finger touch that
  must do nothing.
- **Nothing quick-action-shaped goes in the title bar.** It held a burst-icon menu once; the
  glyph named nothing in a strip where every other control says what it is, and it put
  Messages in the header while the rail already carried Messages — one destination with two
  chrome homes and an unread count duplicated between them. The count lives on the rail's
  Messages cell now (`badge` on its rail button). The title bar is search, clock,
  environment, language, theme, **`<NotificationBell>`** and account — and the bell renders
  at **every** width, phone included, because below `sm` nothing else reaches notifications.

### 7.4 Motion budget

**250ms for anything in the app**, enforced by `npm run check:motion`. Entrances are 120ms.
The pre-auth `landing-*` / `login-*` surfaces, the Control Tower's lane dashes, a ringing
call (`.call-ring-*`, gone the moment it is answered) and the road of a question (`.road-*`, which shows what an
answer does and holds no button back) are exempt by selector, each with a written reason in the script — add an exemption there if a surface
genuinely is the exception; do not raise the budget.

`prefers-reduced-motion` is honoured globally in `index.css` and the gate asserts that rule is
still present and still covers `animation`, `transition` and pseudo-elements. SMIL is the one
thing that rule cannot reach: use `usePrefersReducedMotion()` for `<animateMotion>`.

### 7.5 Starting a screen

```sh
npm run new:screen -- --area finance --name "Bank charges"
```

Emits a screen on `<ListPage>` with all four states, both empty states, a form stub and the
per-screen checklist as comments, then prints the route and the axe-register entry to paste.
It deliberately does not edit `app.tsx` or `screens.axe.test.tsx` — the paste is where you
notice a fixture path is wrong, which `PHASE4_CHECKLIST.md` §5 records as the mistake that was
made seven times, three of them silently.

Its words come out wrapped in `tr()`, so what is left is their French
([TRANSLATION_GUIDE](TRANSLATION_GUIDE.md)): `npm run check:french -- --list client/src/features/<area>`
names them.

The scaffold is itself tested (`src/test/new-screen.test.ts`): it is generated, typechecked and
linted on every run, so a renamed prop breaks it in the same commit rather than in a new
engineer's first hour.

### 7.6 What a change to the page costs

A style rule is worked out again when something it asks about changes. Most ask about one small thing. Three
rules asked about the whole page (`:root:has([data-call-surface="screen"]) …`, to move the messages aside during a
call), so every word, row or button added anywhere restyled the whole app. A contract beside its editor was frozen
for seconds at each pause in the typing (APP-56, 01/01/2027).

- **Never `:has()` on `:root`, `html`, `body` or `*`.** What the page must know is said on `<html>` by the component
  that knows it: `usePageMark("data-call-screen")` (`lib/page-mark.ts`), and the rule reads the attribute.
  `:has()` on a small box of its own is fine. Gate: `src/test/page-wide-rules.test.ts`.
- **Many pieces are made aside and put on the page in one go**, a few at a time in the browser's spare moments, and
  never written and measured in turns. `lib/pdf-text.ts` does it for the words over a document.

---

## 8. The assistant surfaces (Praxis AI)

Two surfaces, one conversation. Both live under `src/components/ai/` (the shared parts) with the
page in `src/features/ai/`.

| Surface       | Where                                                                              | Entry point                                                                                         |
| ------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **Drawer**    | `components/praxis-drawer.tsx` — mounted once in the app shell, rides every screen | `window.dispatchEvent(new CustomEvent("praxis:open-copilot"))`, optionally `{ detail: { prompt } }` |
| **Workspace** | `features/ai/workspace.tsx` at `/ai` — three panes, outer two collapsible          | Overview in the ribbon, or the drawer's middle header button                                        |

**The rules that keep them one product, not two.**

- **Shared state.** `useAiThread(start)` (`components/ai/thread.ts`) owns send, retry, confirm and
  restore for both. Never re-implement a send in a surface.
- **Shared composer and turn.** `<AiComposer>` (`size="hero" | "compact"`) and `<AiTurnView>`. A
  control that belongs to a conversation goes in `components/ai/`, not in a surface.
- **The drawer starts fresh, the page restores.** `useAiThread("fresh")` vs `("restore", id)`. A
  panel flicked open over a screen and a page navigated to on purpose are different intentions —
  which is also why history browsing exists only on the page.
- **Scopes and Spaces are one list.** `useAiScopes()` derives from `buildRibbon`, so the composer's
  scope chip and the workspace's Spaces rail cannot disagree, and neither offers an area the user
  cannot see.
- **Grounding is derived, not awaited.** `components/ai/grounding.ts` turns the internal links a
  grounded answer already writes into source chips, lifts a markdown table into a real `<Table>`,
  and decides when an answer belongs on the canvas. `AskResult.sources` / `.trace` upgrade it in
  place when the backend sends them; nothing regresses while it does not.

### 8.1 A list row that carries actions — the overflow-menu pattern

The workspace's history rail (`features/ai/history-rail.tsx`) is the reference implementation, and
the pattern generalises to any scrolling list whose rows are openable **and** manageable: a
conversation, a saved view, a draft. Four rules, each of which was a real defect somewhere before
it was a rule.

**1. Two sibling buttons in a layout `<div>`, never a menu nested in the row's button.** A `<button>`
inside a `<button>` is invalid markup, and the browsers that tolerate it pick a click target
themselves. The row's open control and the `<DropdownMenu>` trigger are siblings; the wrapping div
carries layout and no handler, so — unlike `<RowActions>` in a clickable table row — it needs no
a11y suppression.

```tsx
<div className="group relative flex items-center rounded-md">
  <button type="button" onClick={() => onOpen(row.id)} className="min-w-0 flex-1 …">
    {row.title}
  </button>
  <DropdownMenu
    align="end"
    trigger={
      <button
        type="button"
        aria-label={`Actions for ${row.title}`}
        className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
      >
        <KebabIcon width={14} height={14} />
      </button>
    }
  >
    <DropdownItem onSelect={() => pin(row)}>Pin to top</DropdownItem>
    <DropdownItem onSelect={() => rename(row)}>Rename</DropdownItem>
    <DropdownSeparator />
    <DropdownItem destructive onSelect={() => remove(row)}>Delete</DropdownItem>
  </DropdownMenu>
</div>
```

**2. Quiet, not absent.** The trigger is transparent until the row is hovered, the trigger is
focused, or its menu is open — `group-hover` / `group-focus-within` / `data-[state=open]`. Rendering
it only on hover removes it for the keyboard and the screen reader; this keeps one piece of markup
that is calm for the pointer and reachable without one. Name it per row
(`aria-label={`Actions for ${title}`}`), or a screen-reader user hears thirty identical "Actions".

**3. The destructive item is last, after a `<DropdownSeparator>`, and it opens `useConfirm()`.** Never
`window.confirm` — §3.10. Where a delete has an irreversible tier, the tier is a `<Checkbox>` inside
the confirm's `body`, defaulting to off, and it must be its **own component with its own state**:
`useConfirm` captures `body` as a node when the dialog opens, so a checkbox controlled by the caller's
state never re-renders and reads as permanently unticked.

**4. A row mutation is not optimistic, and a failure says so.** Hold the row while the call is in
flight, patch it from the row the server answers with, and `toast.error()` on rejection. These are
the one class of action where silence looks exactly like success — the menu closes either way — and
the ones that matter (archive, delete) are the ones the user most needs to be true. Rejecting
silently also leaves an unhandled promise, since nothing above the menu awaits it.

**Adding to it.** A new starter set for an area is one entry in `AREA_STARTERS`
(`components/ai/context.tsx`), keyed on the screen registry's `area` — no component changes. A new
right-pane view is a tab in `features/ai/right-pane.tsx`; it must disable rather than hide when
empty, so the strip stays learnable.

**The AI gate still governs everything.** `useAiEnabled()` — with the tenant flag off, neither
surface renders and `/ai` redirects home. See `doc/AI_GATE_BE_HANDOFF.md`.

---

## 9. Related docs

`doc/DESKTOP_UI_AUDIT.md` is the frontend assessment and roadmap (Phases 0–5) and the reference
for every `F<n>` / `A<n>` finding cited here; its addenda are the record of what each phase found
by changing the code rather than by reading it. `doc/PHASE4_CHECKLIST.md` and
`doc/PHASE5_CHECKLIST.md` are the per-phase status.

Every other frontend doc is **superseded** — see the table at the top. Where one disagrees with
this file, this file wins.

---

## 10. The frontend rules, and why each is a gate

Moved here from the root `CLAUDE.md` on 16 Dec 2026, word for word, when that file became a one-screen checklist. The checklist keeps one line per rule and points here for the reasons.

### 10.0 Why the rules exist


Praxis LS is a **white-label, multi-tenant** logistics and OHADA-accounting ERP.
"White-label" is not a marketing word here — it is the property most of the
frontend rules exist to protect. Every colour, every font and every dialog a
tenant sees is supposed to be *theirs*.

### 10.1 The frontend rule that trips people up first

**Never use `window.confirm`, `window.alert` or `window.prompt`. Not anywhere,
not temporarily, not "just for now".**

This is enforced by the `praxis/no-native-dialogs` ESLint rule as an **error** in
all three frontend apps (`client/`, `platform-console/`, `public-web/`), so code
that uses one does not merge. The rule catches the aliases too — `window["confirm"]`,
`const { confirm } = window`, and `const ask = window.confirm` are all the same
violation.

Reach for these instead:

| Instead of       | Use                                                                    |
| ---------------- | ---------------------------------------------------------------------- |
| `window.confirm` | `useConfirm()` from `@/components/ui/use-confirm` (or `<ConfirmDialog>`) |
| `window.prompt`  | `usePrompt()` from `@/components/ui/use-prompt` (or a `<Dialog>` with a `<Field>`) |
| `window.alert`   | `<Callout>` for something they are reading, `useToast()` otherwise      |

`useConfirm()` returns an `await`-able call plus the element to render, so the
call site keeps the same top-to-bottom shape the `confirm()` had. Full example
and the copy rules — name the outcome in the title, name the action in the
button, `destructive` for anything irreversible — are in
**`doc/FRONTEND_GUIDE.md` §3.10**.

**Why it is a hard rule and not a preference.** A native dialog is the one piece
of UI a tenant sees that the *browser* draws rather than us. It renders in OS
chrome titled "app.praxis-ls.com says", which discards the tenant's white-label
branding at the exact moment the product is asking them to destroy something. It
has no token colours, so a destructive action cannot look destructive. Its
buttons say "OK" and "Cancel", which never name the action. It cannot be
translated by `tr()`. And `alert`/`confirm` **block the event loop**, which has
already caused a real defect here: a draft autosave landing after a discard.

If you believe you have found the exception, you almost certainly have not.
`eslint-disable-next-line praxis/no-native-dialogs` exists, requires a written
reason next to it, and nothing in the tree needs one today.

### 10.2 The second frontend rule: dates are day-first

**Never `<input type="date">` or `<input type="datetime-local">`. Use
`<DateField>` / `<DateTimeField>` from `@/components/ui/`.**

This is enforced by `scripts/check-date-format.js` (`npm run check:dates`),
which runs in CI and in `npm run ci`, so a native date input does not merge.

A native date input renders in the **operating system's** locale, and no HTML
attribute overrides it — `lang` is ignored for the value display. On a
US-configured workstation it shows and accepts mm/dd/yyyy. Praxis serves a
corridor that reads dates day-first, so the operator types 03/07 meaning the 3rd
of July and the control stores the 7th of March.

Nothing catches that, which is the entire reason it is a gate. Both readings are
real dates: the value validates, the API accepts it, the round-trip is clean and
every test stays green. It surfaces months later as a licence that expired in a
month nobody expected or a customs deadline missed by a quarter.

`DateField` reads and writes dd/mm/yyyy while storing the ISO `YYYY-MM-DD` the
API already wants, so nothing downstream changes. It takes `min`, `max`,
`required`, and a react-hook-form `{...field}` spread. `DateTimeField` is the
same thing with `HH:mm` on the end. (`type="month"` is fine — no day in it.)

The same rule covers **displaying** a date. `toLocaleDateString()` with no
locale means "whatever this machine is set to" — month-first on a US
workstation, and in a container with no `LANG`, which is how server-rendered
dates were month-first too. Use the formatters in `lib/format.ts` (`dateFmt`,
`dateDmy`, `dateTimeFmt`) or pin `en-GB`; never `undefined`, `[]`, `"en"` or
`"en-US"` for a format that renders a day number.

**ISO `YYYY-MM-DD` is not the bug** — it is the wire format the API contract,
the `@shared` validators and every `date` column are built on, and it stays.
What changes is where a PERSON reads a date: document and PDF templates
(`services/documents/templates` — an invoice prints `27/07/2026`), xlsx/CSV
exports (`services/spreadsheet`), and screens. The gate flags ISO in those two
backend paths and nowhere else.

Three escape hatches, each costing a written reason next to it:
`@date-format:foreign` for an incoming third-party format (a bank statement
genuinely arrives month-first, and refusing to parse it does not make it
day-first), `@date-format:parts` for an `Intl.DateTimeFormat` built only to call
`formatToParts()`, which renders nothing, and `@date-format:filename` for an ISO
day in a filename (`/` is not legal in one, and ISO is what makes downloads
sort). Full detail in
**`doc/FRONTEND_GUIDE.md` §3.12**.

### 10.3 The third frontend rule: uploads go through the engine

**Never `<input type="file">`. Use `<ImageUpload>` (upload on pick) or
`<FilePicker>` + `<UploadList>` + `useUpload({ autoStart: false })` (upload on
Save), from `@/components/ui/image-upload` and `@/lib/use-upload`.**

Enforced by the `praxis/no-raw-upload` ESLint rule as an **error** in all three
frontend apps, with **no baseline allow-list** — every upload site in the tree is
on the engine. It catches the rewrites too: `<input type={"file"} />` and
`el.type = "file"` after `createElement` are the same violation.

`public-web/` carries its own copy of the engine (`components/ui/file-input.tsx`,
`lib/image-compress.ts`) because that app installs only its own dependencies in
CI and cannot import from `client/`. Keep the two in step.

The engine gives every upload three things, none of them optional: a **preview**
from the moment the picker closes, a **0→100% percentage** ending in an explicit
*Upload complete* once the server has answered, and **compression** before the
bytes leave the device.

A `<FileDrop>` is also gated: `praxis/require-upload-progress` fails one that
passes neither `{...fileDropProps(upload.items[0])}` nor an explicit
`uploadProgress`. That rule exists because the first one did not cover it —
`no-raw-upload` passed the whole tree while fourteen `<FileDrop>`s still showed
a filename and then a tick with no percentage between them.

`profile` is required and is not cosmetic — it decides whether the image is
tonally corrected. `document` and `brand` never are: auto-levelling a customs
scan makes it stop matching the paper, and stretching a logo's histogram hands
the tenant back a different green. `photo` and `avatar` are. Full detail,
including the delivery side (`<ResponsiveImage>`, AVIF/WebP derivatives), is in
**`doc/FRONTEND_GUIDE.md` §3.13**.

**Why it is a hard rule.** `FileDrop` has accepted `uploadProgress` and
`uploadSuccess` props since it was written, and 2 of ~30 upload sites passed
them. Nobody decided those screens should have no progress bar — the raw input
was closer to hand than four pieces of state and a cleanup effect. A bare upload
costs the user a preview (picking the wrong scan is invisible for months), a
percentage (a slow upload is indistinguishable from a frozen screen, so people
double-upload) and compression (the original is served back at full size into a
96px cell, forever).

Backend side: `src/services/image-pipeline.service.js` is the one engine every
image write goes through, and callers must hash the master **it returns**, never
the bytes they received — `document_signature` records `artifact_hash` from the
vault row's `content_hash` and `document_verification` compares the two.

### 10.4 The fourth frontend rule: search finds everything

**Every page, every tab and every record is findable by ⌘K — in English and
French, and only by people who may open it. Register what you add.**

Enforced by `scripts/check-search-registry.js` (`npm run check:search` from the
repo ROOT; in `npm run ci` and CI). It fails on:

- a react-router `Route` in `client/src/app/app.tsx` with no entry in
  `client/src/app/screen-registry.json` (`screens[]`, `hubs[]` or `redirects[]`);
- a hub section in `areas.ts`, or a URL-addressable tab (any `useUrlTab` value),
  with no entry — tabs go in `tabs[]` with the record types they belong to;
- a module under `src/modules` with records (a controller and a repo) and
  neither a `<module>.search.js` provider nor a `// search:none <reason>` in its
  controller — the same shape as `// ai:none`, and the reason is required;
- an entry pointing at a route, file or tab that no longer exists, or a page
  without its `title_fr`.

`npm run new:screen --prefix client` prints the registry entry with the rest of
the scaffold. A provider is a few lines with `recordProvider` from
`src/services/search/provider.js`: name the module whose `view` grant gates it,
the folded columns it matches, and the URL a result opens (its 360, or the list
with `?focus=<id>`). Words people use for a thing ("devis", "cotation") go in the
ONE synonym list, `packages/shared/schemas/search.js`, never per page.

**Why it is a gate.** A screen nobody registered is invisible three times over:
⌘K cannot find it, the shell cannot permission-filter it (route-access treats an
unregistered route as ungated) and the AI cannot cite it. None of those fail a
test. The owner's words for what search must cover were "every single one".

### 10.5 The fifth frontend rule: a screen explains itself once

**Supporting text does not get printed on the page. It goes behind an ⓘ.**

Enforced by `scripts/check-prose.mjs` (`npm run check:prose` from `client/`), in
`npm run ci` and CI.

The tenant review of 8 Oct 2026 was blunt: "there is a lot of supporting text on
pages and they are useless at first glance". The measurement behind it was 805
`hint=`, 485 `description=` and 790 `.micro` paragraphs in `client/src`, 390 in
master data alone. Nobody decided a screen should carry nine paragraphs; each
was added by somebody being helpful about one field, and the whole cost landed
on a page none of them was looking at.

Work down this ladder and stop at the first rung that fits:

| Rung | When |
| --- | --- |
| **Delete it** | it restates the label, the heading or what the control plainly does |
| **Fold it into the control** | a format is a `placeholder`, a bound is `min`/`max`, a unit is an adornment |
| **Hide it behind `<Field about>` / `<InfoHint>`** | genuinely useful, more than a few words, wanted by one user in ten |
| **Leave it visible** | rare, and `@prose:keep <reason>` makes you say why |

**Hiding is not the answer for everything, and the frame matters.** Say it at
the moment it matters, not on the page. An irreversible choice becomes a
`Permanent` pill on the label or a disabled input, not a sentence nobody reads.
What a destructive action destroys goes in the `useConfirm()` body, at the point
of commit. Nobody should discover "this cannot be changed later" by hovering.

Two mechanical rules that the test suite will enforce for you the hard way:

- **The ⓘ is a SIBLING of what it explains, never a child.** Inside a `<label>`,
  an `<h2>` or a `RadixDialog.Title` its `aria-label` joins that element's
  accessible name, and "Shareholding" starts announcing as "Shareholding About
  Shareholding".
- **Hidden is not deleted.** `Field` keeps the text in a visually hidden node and
  points the CONTROL at it with `aria-describedby`. Never drop that.

`.micro` is a short caption ("Account Manager", Title Case). `.hint` is a helper
SENTENCE that earned its place. `.eyebrow` is the uppercase editorial treatment
for a single word over a figure, and so is a `subtitle` prop, which is the same
slot under a second name and capped the same way. The gate reads a paragraph
however the formatter wrapped it, and reads `text-xs/text-sm
text-muted-foreground` as prose too: the first version looked only at the rest
of the line the class was on, so 147 paragraphs were invisible and the longest
were the most likely to be missed.

**A `hint` is counted wherever it is DECLARED**, as a JSX prop, as an
`empty={{ hint }}` object property, or read from a map in the same file. All
three render identically and only the first was measured, which left 129 sites
uncounted and one hint of 139 characters on a screen the gate called clean.

**`description` and `desc` are NOT counted, because they render behind the ⓘ** —
`Dialog`, `PageHeader`, entity 360's `Section`, `Chart` and `SettingsCard` all
put theirs there. `SettingsCard` was the exception until the Configure round and
it was the expensive one: 50 printed `desc` values, 30 over the cap. If you add
a component that takes a description, render it behind an ⓘ or the gate will
under-report your screen. A CONSEQUENCE never goes in one — `SettingsCard` has
`notice` for that, printed in the card body.

Full detail, the gate's limits, and the `<PageHeader>`-versus-`<InfoHint>` split
are in **`doc/FRONTEND_GUIDE.md` §3.17**.

### 10.6 The sixth frontend rule: Title Case for chrome, and no dashes anywhere

**Chrome is Title Case. Messages are sentence case. French is always sentence
case. Nothing a tenant reads contains an em dash.**

Both are enforced: Title Case by `npm run check:prose` (from `client/`), dashes
by `npm run check:dashes` (from the repo ROOT, covering all three frontends plus
the document templates and spreadsheet exports).

Chrome NAMES something: page and hub titles, nav and tab labels, section and
card titles, dialog titles that open a form ("New Service Type"), primary
buttons, column headers. Messages SPEAK to the user: toasts, empty states,
validation, helper text. "Could not save it" must not become "Could Not Save
It".

**The gate decides which is which from the COMPONENT, not the wording.**
`<Panel title>`, `Section title`, `SectionCard title`, `Fieldset legend` (those three are
local components the gate knows by name, not exports),
`<HubCrumb area>`, `<Modal title>`, `<KpiTile label>` and `<Stat label>` are
chrome whatever words they carry; `<EmptyState>`, `<Callout>` and `toast` are
messages whatever words they carry. The first version of the rule guessed from
the string (did it start with "New"?) and so never looked at a single section
card, which is exactly where the tenant found them: "Overview & format", "Usage
across the system", "Hub › Master data".

**That holds in the OBJECT form too, in both directions.** A `label:` in a tab
bar, option set, column list or KPI config is chrome; a `Record<…, string>` map
whose name says what it holds (`…_LABEL`, `…_TITLE`, `…_KIND`) carries chrome in
its values; an `eyebrow` is an area's name. But a `{ tone, title, detail }`
warning record renders as a `<Callout>`, so its title is a message, and a
`prompt({ title })` is usually a question, so neither is touched. A title ending
in `.`, `?` or `!` is a sentence and is never chrome.

**Two shapes are messages the gate used to get wrong, and both are named in
§3.18** so a fifth round cannot reopen them: a password rule ("A number") and a
validation warning ("The source image isn't square"). `@prose:keep` is
block-scoped, so one marker on the line that opens an array covers it.

**A tab's LABEL is chrome; a tab's VALUE is a URL.** `?tab=Banking %26 treasury`
is a deep link with a test pinning it, so the rename happens at the point of
display (a `TAB_LABEL` map beside `SHORT_LABEL`) and the value is left alone.

**French is never title-cased.** "Types de service", not "Types De Service".
That is correct French typography, and this product serves a corridor where half
the users read French. `title_fr`, `name_fr` and `fr.strings` are not checked
and must not be retitled.

The tenant's words on dashes were "No emdashes or double dashes anywhere. It
screams AI." He is right, and there is a second reason: an em dash in product
copy is almost always a sentence doing two jobs, which is the same
over-explaining the fifth rule exists to remove. Use a colon when the second
half explains the first, a full stop when it is a second thought, a comma when
it is an aside. A plain hyphen is fine, so a column reads `31-60`. CSS custom
properties, CLI flags, SQL comments and decrement operators are exempt
mechanically; code comments and `doc/` are out of scope by decision.

**Renaming any English label moves its dictionary key.** `tr()` and `navT()`
look a translation up BY its exact English text and fall back to English
silently, so a renamed string with a stale key renders English in the French
build with nothing failing anywhere. `node scripts/check-prose.mjs --fix-titles`
moves the key on both the `en` and `fr` sides and retitles only the English
value. It moves a key ONLY when the old spelling has left the source entirely:
the same English can be rendered from two places for different reasons
("Yard noise filter" is a section title on one screen and a checkbox label on
another), and moving the key for one of them took the French away from the
other, silently. And watch for copy used as a KEY: `AREA_ICON` is keyed by an area's
display label, so retitling the navigation silently dropped five areas onto one
glyph in an icons-only rail, with nothing failing at the type level. Full detail
in **`doc/FRONTEND_GUIDE.md` §3.18**.

### 10.7 The seventh frontend rule: offer only what the reader can open

**A link, button, card or tab into a module is drawn only for a role that holds
it, and a write button only for a role that holds the action. Use `<AccessLink>`,
`useCanOpenRoute()` or `useCan()`.**

Enforced by `scripts/check-access-links.mjs` (`npm run check:access` from
`client/`), in `npm run ci` and CI. It fails a literal link from one area into
another that does not ask first (or into another MODULE of its own area: Smart
Comms alone is five switches), and a page-header write button that does not
ask for its grant.

The server is the security boundary: every API route checks the grant and a
refusal carries no data. This rule is about not offering what will be refused.
The navigation asked already. An audit on 17 Nov 2026 found the links INSIDE
screens did not: 67 of them, each ending for the wrong role on "… is not part of
your access", and the tenant's instruction was to hide what a person cannot use.

| You have | Use |
| --- | --- |
| a link | `<AccessLink to>` from `@/components/ui/access-link`: draws nothing when denied |
| a link whose words are data (a reference, a name, a number) | `<AccessLink whenDenied="text">`: the words stay, the link goes |
| a button, a `navigate()`, a list of cards | `useCanOpenRoute()` from `@/lib/route-access` |

**A write button asks too, by action.** `const can = useCan("MOD-51")` then
`action={can("create") && <Button…>}`. The module and the action are the ones the
ROUTE is guarded with (`requirePermission` in its routes file), which is not
always what the label suggests: "Record an advance" is `approve`. The gate reads
the `action` of every `<PageHeader>` and `<ListPage>`; row actions and 360
buttons are not read yet and are being swept by hand.

`<HubCrumb>` and `<TabbedHub>` ask for themselves. While access is unknown,
everything is offered: a link that vanishes and returns is worse than one frame
of over-offering. A deliberate exception takes `// @access:open <reason>`.
Full detail, and what the gate cannot see, in **`doc/FRONTEND_GUIDE.md` §3.19**.

### 10.8 The eighth frontend rule: French is written with the English

**Whoever adds a text adds its French, in the same change.** Wrap it where you
write it (`tr()`, `tv()` with a value in it, `tn()` for a count), then add the
pair to the dictionary with `npm run check:french -- --add pairs.json`.

`tr()` looks a sentence up by its exact English and draws the English when it
finds nothing, so a missing line fails nowhere and looks finished to whoever
reads English. In December 2026 the Configure screens alone had 2,400 of them,
and a French-speaking tenant said so.

Enforced by `scripts/check-french.js` (`npm run check:french` from the ROOT), in
`npm run ci`, the push hook and CI. It reads every screen, every sentence the
API can say and the dictionary itself. Texts that had no French when it arrived
are in `scripts/french-baseline.json`: they block nobody, and the list only gets
shorter.

What it cannot see is whether the French is right. Somebody who did not write it
reads it on the screen before the pull request.

**How to write it, with examples: [TRANSLATION_GUIDE.md](TRANSLATION_GUIDE.md).
Which words: [BRAND_GLOSSARY_FR_EN.md](BRAND_GLOSSARY_FR_EN.md).**

### 10.9 Before you write frontend code

`doc/FRONTEND_GUIDE.md` is **the** frontend document — CI fails if it names a
component that does not exist, so it can be trusted. §3.5 lists the primitives
you must not hand-roll; §6 is the pre-PR checklist.

Other gates that fail the build, all run from `client/` — `npm run ci` runs the
lot, so this list is for when you want one of them on its own:

```
npm run lint            # includes the dialog ban and the a11y rules
npm run check:palette   # no raw palette colours — they break white-labelling
npm run check:contrast  # every text-on-surface token pair clears WCAG AA
npm run check:docs      # the frontend guide is not lying
npm run check:motion    # motion budget
npm run check:access    # a link into another area asks before it is offered
npm run check:prose     # supporting text is behind the ⓘ, and chrome is Title Case
                        # --fix-titles retitles and moves the dictionary keys
                        # --update-baseline after a sweep, so the ratchet holds
npm run check:shared    # the bundler can consume @praxis/shared, on one Zod
npm run check:schemas   # a shared schema is used by BOTH sides, and migrated
                        # validators have not grown their own rules back
npm run check:bundle    # chunk graph is acyclic — needs `npm run build` first
npm test
```

Four more run from the repo ROOT rather than `client/`, because they cover the
backend and the frontends at once:

```
npm run check:dates     # no month-first dates anywhere — see the rule above
npm run check:search    # every route, hub section, tab and record module is findable
npm run check:dashes    # no em dashes in copy a tenant reads, templates included
npm run check:french    # every text has its French (--list <path> shows what is left)
```

`platform-console/` and `public-web/` each have their own `npm run lint`. All
three share the local rules in `client/eslint-local-rules/` — that directory is
the single copy, re-exported by the other two apps, because a second copy of a
gate is a gate that drifts.

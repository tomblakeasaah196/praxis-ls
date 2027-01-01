/**
 * The extra charges of one or more containers, on one card: until when it is
 * free, what it costs today, what each day adds, and what it comes to if the
 * containers leave on the day being tried.
 *
 * Drawn by the simulator in Sales & CRM and by the operations file, so the same
 * facts read the same in both. It shows the server's answer and adds up nothing.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn } from "@/lib/cn";
import { boxProblem, chargeLabel, triesWrong, type Charge, type ChargeRow, type Doubt, type Estimate, type TryDraft } from "@/lib/extra-charges";
import { dateFmt, money, num, percentFmt } from "@/lib/format";
import { localName, tn, tr, tv } from "@/lib/i18n";

const ABOUT: Record<Charge, string> = {
  DEMURRAGE: "Billed by the shipping line for each day the container stays in the port after its free days.",
  STORAGE: "Billed by the port for each day after its own free days.",
  YARD: "Billed once per container by the port when it stays too long.",
  PLUGGING: "Billed by the port for each day a refrigerated container is plugged in.",
  DETENTION: "Billed by the shipping line for each day the empty container is late.",
};

const WHY: Record<Doubt, string> = {
  LINE_RATES: "The shipping line's own rates are not entered.",
  PORT_RATES: "The port's own rates are not confirmed.",
  ARRIVAL_DATE: "Some containers have no unloading date, so the ship's arrival is used.",
  EXIT_DATE: "Some empty containers came back with no day out of the port, so the day they came back is used.",
  STAGE_EXIT_DATE: "No container has its own day out of the port, so the day given on the empty container's stage is used for all of them.",
  DESTINATION: "The destination was not recognised.",
  NO_DESTINATION: "No place of delivery was given, so the port's own area is used.",
  CONTAINER_SIZE: "A container type does not say its size, so 40' is used.",
};

/** The flag. The word alone; why is behind the ⓘ. */
export function EstimateFlag({ why }: { why?: Doubt[] }) {
  return (
    <span className="inline-flex items-center gap-1">
      <Pill tone="bad">{tr("Estimate")}</Pill>
      {why && why.length > 0 && (
        <InfoHint label={tr("Why this is an estimate")}>{why.map((w) => tr(WHY[w])).join(" ")}</InfoHint>
      )}
    </span>
  );
}

/* ── The card ─────────────────────────────────────────────────────────────── */

function Headline({ label, value, note, bad, className }: { label: string; value: string; note?: string; bad?: boolean; className?: string }) {
  return (
    <div className={cn("rounded-lg border bg-card px-3.5 py-2.5", className)}>
      <div className="text-micro text-muted-foreground">{label}</div>
      <div className={cn("num text-lg font-semibold leading-tight", bad ? "text-bad" : "text-foreground")}>{value}</div>
      {note && <div className="text-micro text-muted-foreground">{note}</div>}
    </div>
  );
}

const dayMs = 86_400_000;
const daysFrom = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / dayMs);

/** "3 days left", "Ends today", "15 days ago". */
function freeNote(freeUntil: string, today: string): string {
  const left = daysFrom(today, freeUntil);
  if (left === 0) return tr("Ends today");
  return left > 0
    ? tn(left, "{{n}} day left", "{{n}} days left")
    : tn(-left, "{{n}} day ago", "{{n}} days ago");
}

export function ExtraChargeEstimate({
  result,
  tries,
  onTries,
  leaveLabel = tr("If They Leave the Port On"),
  busy,
}: {
  result: Estimate;
  tries: TryDraft;
  onTries: (next: TryDraft) => void;
  /** On a file it is a date the file keeps, with a name of its own. */
  leaveLabel?: string;
  /** The figures shown are the ones before what is being typed: a new answer is on its way, or a box is wrong. */
  busy?: boolean;
}) {
  const [open, setOpen] = React.useState<"storage" | "boxes" | null>(null);
  const cur = result.currency;
  const set = (k: keyof TryDraft) => (value: string) => onTries({ ...tries, [k]: value });
  const over = Boolean(result.free_until && result.free_until < result.today.on);
  const many = result.boxes.length > 1;
  // What is left to pay, as the PDF says it: with the discount where there is one.
  const paid = result.discount ?? result;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Headline
          className="col-span-2 sm:col-span-1"
          label={tr("Free Until")}
          value={dateFmt(result.free_until)}
          note={result.free_until && result.boxes_in_port ? freeNote(result.free_until, result.today.on) : tr("All out of the port")}
          bad={over && result.boxes_in_port > 0}
        />
        <Headline label={tr("Cost Today")} value={money(result.today.total, cur)} note={tr("Before VAT")} />
        <Headline label={tr("Each Extra Day")} value={money(result.today.per_day, cur)} note={tr("Before VAT")} />
      </div>

      <div className={cn("grid grid-cols-2 gap-3 sm:grid-cols-3", triesWrong(tries) ? "items-start" : "items-end")}>
        <div className="col-span-2 sm:col-span-1">
          <Field label={leaveLabel}>
            <DateField value={tries.leave_on} onChange={set("leave_on")} />
          </Field>
        </div>
        <Field
          label={tr("Empty Back After (Days)")}
          about={tr("How many days after leaving the port the empty container is returned. Detention is counted from it.")}
          aboutLabel={tr("About the empty container")}
          error={boxProblem(tries.return_days, "days")}
        >
          <Input inputMode="numeric" className="num" value={tries.return_days} onChange={(e) => set("return_days")(e.target.value)} />
        </Field>
        <Field
          label={tr("Estimated Discount (%)")}
          about={tr("On what the shipping line bills: demurrage and detention. Once saved, it prints on the PDF, subject to the agreement of the shipping line. The costing and the quotation keep the full amounts.")}
          aboutLabel={tr("About the discount")}
          error={boxProblem(tries.discount_percent, "percent")}
        >
          <Input inputMode="decimal" className="num" value={tries.discount_percent} onChange={(e) => set("discount_percent")(e.target.value)} />
        </Field>
      </div>

      <div className={cn("transition-opacity", busy && "opacity-60")} aria-busy={busy || undefined}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{tv("Charges on {{date}}", { date: dateFmt(result.leave_on) })}</h3>
          {result.is_estimate && <EstimateFlag why={result.estimate} />}
        </div>
        <Table density="compact">
          <THead>
            <TR>
              <TH>{tr("Charge")}</TH>
              <TH className="text-right whitespace-normal">{tr("Days Billed")}</TH>
              <TH className="hidden text-right sm:table-cell">{tr("Starts On")}</TH>
              <TH className="text-right">{tr("Amount")}</TH>
            </TR>
          </THead>
          <TBody>
            {result.charges.map((c) => (
              <React.Fragment key={c.code}>
                <TR>
                  <TD>
                    <span className="inline-flex items-center gap-1.5">
                      {c.code === "STORAGE" && c.amount > 0 && (c.shares?.length ?? 0) > 1 ? (
                        <button
                          type="button"
                          className="rounded font-medium underline decoration-dotted underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          aria-expanded={open === "storage"}
                          onClick={() => setOpen(open === "storage" ? null : "storage")}
                        >
                          {chargeLabel(c.code)}
                        </button>
                      ) : (
                        <span className="font-medium">{chargeLabel(c.code)}</span>
                      )}
                      <InfoHint label={tv("About {{charge}}", { charge: chargeLabel(c.code) })}>{tr(ABOUT[c.code])}</InfoHint>
                    </span>
                  </TD>
                  <TD className="num whitespace-nowrap text-right">{daysBilled(c)}</TD>
                  <TD className="num hidden text-right text-muted-foreground sm:table-cell">
                    {c.starts_on ? dateFmt(c.starts_on) : c.code === "DETENTION" ? tr("After it leaves") : ""}
                  </TD>
                  <TD className={cn("num whitespace-nowrap text-right", c.amount === 0 && "text-muted-foreground")}>{money(c.amount, cur)}</TD>
                </TR>
                {c.code === "STORAGE" && open === "storage" && (c.shares ?? []).map((s) => (
                  <TR key={s.name}>
                    <TD className="pl-8 text-muted-foreground">{tv("{{name}} share", { name: s.name })}</TD>
                    <TD />
                    <TD className="hidden sm:table-cell" />
                    <TD className="num whitespace-nowrap text-right text-muted-foreground">{money(s.amount, cur)}</TD>
                  </TR>
                ))}
              </React.Fragment>
            ))}
          </TBody>
        </Table>

        <dl className="mt-3 ml-auto w-full space-y-1 text-sm sm:max-w-xs">
          <Sum label={tr("Total Before VAT")} value={money(result.total, cur)} strong />
          {result.discount && (
            <Sum label={tv("Estimated Discount ({{percent}})", { percent: percentFmt(result.discount.percent) })} value={money(-result.discount.amount, cur)} />
          )}
          <Sum label={tv("VAT {{rate}}", { rate: percentFmt(result.vat_rate * 100) })} value={money(paid.vat, cur)} />
          <Sum label={tr("Total with VAT")} value={money(paid.total_with_vat, cur)} strong={Boolean(result.discount)} />
        </dl>
        {result.discount && (
          <p className="ml-auto mt-1 w-full text-micro text-muted-foreground sm:max-w-xs">{tr("Subject to the agreement of the shipping line")}</p>
        )}
      </div>

      {many && (
        <div>
          <Button variant="outline" size="sm" aria-expanded={open === "boxes"} onClick={() => setOpen(open === "boxes" ? null : "boxes")}>
            {open === "boxes" ? tr("Hide the Containers") : tr("See Each Container")}
          </Button>
          {open === "boxes" && (
            <div className="mt-2">
              <Table density="compact">
                <THead>
                  <TR>
                    <TH>{tr("Container")}</TH>
                    <TH className="hidden text-right sm:table-cell">{tr("Unloaded On")}</TH>
                    <TH className="text-right">{tr("Free Until")}</TH>
                    <TH className="hidden text-right sm:table-cell">{tr("Left the Port")}</TH>
                    <TH className="text-right">{tr("Amount")}</TH>
                  </TR>
                </THead>
                <TBody>
                  {result.boxes.map((b) => (
                    <TR key={b.key}>
                      <TD>
                        <span className="num">{b.label || tv("{{n}} without a number", { n: b.qty })}</span>
                        <span className="block text-micro text-muted-foreground">{localName(b.type_label?.en, b.type_label?.fr)}</span>
                      </TD>
                      <TD className="num hidden text-right sm:table-cell">{dateFmt(b.arrived_on)}</TD>
                      <TD className="num text-right">{dateFmt(b.free_until)}</TD>
                      <TD className="num hidden text-right sm:table-cell">{b.left_on ? dateFmt(b.left_on) : tr("Still in port")}</TD>
                      <TD className="num whitespace-nowrap text-right">{money(b.total, cur)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function daysBilled({ days, least_days: least, amount }: ChargeRow) {
  if (days === null) return amount > 0 ? tr("Once") : num(0);
  return least === undefined ? num(days) : tv("{{start}} to {{end}}", { start: num(least), end: num(days) });
}

function Sum({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className={strong ? "font-medium" : "text-muted-foreground"}>{label}</dt>
      <dd className={cn("num", strong && "font-semibold")}>{value}</dd>
    </div>
  );
}

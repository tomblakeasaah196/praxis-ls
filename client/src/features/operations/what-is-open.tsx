/**
 * What is still open on a file: the milestones, documents, papers and money it
 * would leave behind, and the work that closes with it.
 *
 * Read twice. By the window that closes a file, where each line leads to what it
 * names, and on the file afterwards, where it is the record of that day.
 */
import * as React from "react";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { docTypeLabel } from "@/features/vault/signature-vocab";
import { money as amountText, num } from "@/lib/format";
import { localName, tr, tv } from "@/lib/i18n";
import type * as api from "@/lib/operations-api";
import { stageLabel } from "@/lib/stage-name";
import { DELIVERY_NOTES_PATH } from "./delivery-note-360";
import { filePath } from "./shared";
import { TRANSIT_ORDERS_PATH } from "./transit-order-360";

type Found = Pick<api.ClosingCheck, "documents" | "papers" | "money" | "money_hidden" | "tasks" | "events" | "queries"> & {
  /** Not on a record kept before papers left the approver's list with their file. */
  approvals?: number;
  milestones: { total: number; open: api.OpenDocument["stage"][] };
};

/** The record kept on a closed file, in the shape the window reads. */
export const foundOnRecord = (w: NonNullable<api.FileClosing["with"]>): Found => ({
  ...w,
  milestones: { total: w.milestones_total, open: w.milestones },
  money: [],
  money_hidden: w.money > 0,
});

export const isAnythingOpen = (f: Found) =>
  f.milestones.open.length + f.documents.length + f.papers.length + f.money.length + f.tasks + f.events + f.queries > 0 ||
  f.money_hidden ||
  !f.milestones.total;

const LINK = "text-primary-ink underline underline-offset-2";
/** Lines shown before the rest are asked for: the reason stays in reach. */
const SHOWN = 5;

const stageOf = (s: api.OpenDocument["stage"]) => stageLabel(s.label_fr, s.label_en) || s.code || "";

function paperLine(p: api.OpenPaper): string {
  const ref = p.ref || "";
  switch (p.kind) {
    case "TRANSIT_ORDER_NOT_ISSUED":
      return tr("A transit order still in draft");
    case "TRANSIT_ORDER_NOT_SIGNED":
      return tv("Transit order {{ref}}: not signed by the client", { ref });
    case "NO_DECLARATION":
      return tv("Transit order {{ref}}: no customs declaration recorded", { ref });
    case "DELIVERY_NOTE_NOT_ISSUED":
      return tr("A delivery note still in draft");
    case "DELIVERY_NOTE_NOT_SIGNED":
      return tv("Delivery note {{ref}}: not signed by the client", { ref });
    case "GOODS_LEFT":
      return tv("{{delivered}} of {{total}} containers delivered", { delivered: num(p.delivered), total: num(p.total) });
    default:
      return ref;
  }
}
const paperPath = (p: api.OpenPaper) =>
  p.id ? `${p.kind.startsWith("DELIVERY") ? DELIVERY_NOTES_PATH : TRANSIT_ORDERS_PATH}/${p.id}` : null;

/** Each kind of money, what it is called, and where one of its records opens.
 *  A record with no number is a draft, unless its money is already out. */
const MONEY: Record<api.OpenMoney["kind"], { words: string; at?: (id: string) => string; unnumbered?: string }> = {
  NO_FINAL_INVOICE: { words: "No final invoice on this file" },
  INVOICE_NOT_ISSUED: { words: "Invoices not issued", at: (id) => `/billing/invoices?focus=${id}` },
  INVOICE_UNPAID: { words: "Invoices the client has not fully paid", at: (id) => `/billing/invoices?focus=${id}` },
  ADVANCE_LEFT: { words: "Cash advances not cleared", at: (id) => `/payments/advances?focus=${id}`, unnumbered: "No number yet" },
  CASH_WAITING: { words: "Payment requests not paid out", at: (id) => `/payments/requests/${id}` },
  CASH_NOT_JUSTIFIED: { words: "Payments with no receipts yet", at: (id) => `/payments/requests/${id}`, unnumbered: "No number yet" },
  SUPPLIER_UNPAID: { words: "Supplier invoices not paid", at: (id) => `/payments/payables?focus=${id}` },
  PURCHASE_ORDER_OPEN: { words: "Purchase orders not finished", at: (id) => `/procurement/purchase-orders?focus=${id}` },
  COSTS_NOT_RECONCILED: { words: "Costs not checked against the budget" },
};

/** A heading, its count, the way to it, and its lines: the first few, then all. */
function Part({
  title,
  count,
  to,
  open,
  onLeave,
  lines,
}: {
  title: string;
  count?: string;
  to?: string;
  /** What the link to it says. */
  open?: string;
  onLeave?: () => void;
  lines: React.ReactNode[];
}) {
  const [all, setAll] = React.useState(false);
  const shown = all ? lines : lines.slice(0, SHOWN);
  return (
    <section className="px-3.5 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-sm font-semibold text-foreground">
          {title}
          {count && <span className="num ml-1.5 font-normal text-muted-foreground">{count}</span>}
        </h3>
        {to && open && (
          <AccessLink to={to} onClick={onLeave} className={`text-xs font-medium ${LINK}`}>
            {open}
          </AccessLink>
        )}
      </div>
      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-sm text-foreground marker:text-muted-foreground">
        {shown.map((line, i) => (
          <li key={i} className="break-words">
            {line}
          </li>
        ))}
      </ul>
      {lines.length > SHOWN && (
        <Button size="sm" variant="ghost" className="-ml-3 mt-1" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? tr("Show Fewer") : tv("Show All {{n}}", { n: num(lines.length) })}
        </Button>
      )}
    </section>
  );
}

/** What a line is about, with the colon its language writes. */
const named = (words: string) => tv("{{words}}:", { words });
const oneOrMany = (n: number, one: string, many: string) => (n === 1 ? tr(one) : tv(many, { n: num(n) }));

export function WhatIsOpen({
  fileId,
  found,
  past = false,
  onLeave,
}: {
  fileId: string;
  found: Found;
  /** The file is closed: this is what was open that day. */
  past?: boolean;
  /** A link was followed: the window over the page closes. */
  onLeave?: () => void;
}) {
  const { milestones, documents, papers, money, tasks, events, queries, approvals = 0 } = found;
  const link = past ? {} : { onLeave };
  const work = past
    ? [
        tasks > 0 && oneOrMany(tasks, "1 task was closed", "{{n}} tasks were closed"),
        events > 0 && oneOrMany(events, "1 event was closed", "{{n}} events were closed"),
        approvals > 0 && oneOrMany(approvals, "1 approval request was withdrawn", "{{n}} approval requests were withdrawn"),
      ]
    : [
        tasks > 0 && oneOrMany(tasks, "1 open task will be closed", "{{n}} open tasks will be closed"),
        events > 0 && oneOrMany(events, "1 coming event will be closed", "{{n}} coming events will be closed"),
        tasks + events > 0 && tr("Everybody on them is told"),
        approvals > 0 && oneOrMany(approvals, "1 approval request will be withdrawn", "{{n}} approval requests will be withdrawn"),
      ];

  const cash: React.ReactNode[] = money.map(({ kind, records }) => {
    const { words, at, unnumbered = "Draft" } = MONEY[kind];
    if (!records.length) return tr(words);
    return (
      <>
        {named(tr(words))}{" "}
        {records.slice(0, SHOWN).map((r, i) => (
          <React.Fragment key={r.id}>
            {i > 0 && ", "}
            {at && !past ? (
              <AccessLink whenDenied="text" to={at(r.id)} onClick={onLeave} className={`num ${LINK}`}>
                {r.ref || tr(unnumbered)}
              </AccessLink>
            ) : (
              <span className="num">{r.ref || tr(unnumbered)}</span>
            )}{" "}
            <span className="num whitespace-nowrap text-muted-foreground">({amountText(r.amount, r.currency || undefined)})</span>
          </React.Fragment>
        ))}
        {records.length > SHOWN && ` ${tv("and {{n}} more", { n: num(records.length - SHOWN) })}`}
      </>
    );
  });
  if (found.money_hidden)
    cash.push(past ? tr("Some of its money was not settled") : tr("Some of its money is not settled, in a part of the app your role does not open"));

  return (
    <div className="divide-y divide-border rounded-lg border border-border">
      {(milestones.open.length > 0 || !milestones.total) && (
        <Part
          title={tr("Milestones Not Done")}
          count={milestones.total ? tv("{{open}} of {{total}}", { open: num(milestones.open.length), total: num(milestones.total) }) : undefined}
          to={past ? undefined : filePath(fileId, "milestones")}
          open={tr("Go to Milestones")}
          {...link}
          lines={milestones.total ? milestones.open.map(stageOf) : [tr("This file has no milestones, so nothing on it says what was done")]}
        />
      )}
      {documents.length > 0 && (
        <Part
          title={tr("Documents Missing")}
          count={num(documents.length)}
          to={past ? undefined : filePath(fileId, "milestones")}
          open={tr("Add Them")}
          {...link}
          lines={documents.map((d) => (
            <>
              {named(localName(d.name_en, d.name_fr) || tr(docTypeLabel(d.code)))}{" "}
              <span className="text-muted-foreground">
                {d.reason ? tv("{{stage}}, done without it: {{reason}}", { stage: stageOf(d.stage), reason: d.reason }) : stageOf(d.stage)}
              </span>
            </>
          ))}
        />
      )}
      {papers.length > 0 && (
        <Part
          title={tr("Transit Orders and Delivery Notes")}
          to={past ? undefined : filePath(fileId, "documents")}
          open={tr("Go to Documents")}
          {...link}
          lines={papers.map((p) => {
            const at = past ? null : paperPath(p);
            return at ? (
              <AccessLink whenDenied="text" to={at} onClick={onLeave} className={LINK}>
                {paperLine(p)}
              </AccessLink>
            ) : (
              paperLine(p)
            );
          })}
        />
      )}
      {cash.length > 0 && <Part title={tr("Money Not Settled")} lines={cash} />}
      {queries > 0 && (
        <Part
          title={tr("Client Questions")}
          to={past ? undefined : filePath(fileId, "queries")}
          open={tr("Answer Them")}
          {...link}
          lines={[oneOrMany(queries, "1 question with no answer yet", "{{n}} questions with no answer yet")]}
        />
      )}
      {tasks + events + approvals > 0 && (
        <Part
          title={tr("Closed With the File")}
          to={past || !(tasks + events) ? undefined : filePath(fileId, "tasks")}
          open={tr("Go to Tasks")}
          {...link}
          lines={work.filter(Boolean) as string[]}
        />
      )}
    </div>
  );
}

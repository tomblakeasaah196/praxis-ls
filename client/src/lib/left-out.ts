/** The charges a costing counted and no client is billed, in words (`<LeftOut>` shows them in a box). */
import { lineName } from "./dict-label";
import { money } from "./format";
import { screenLang, tr } from "./i18n";
import type { OwnCost } from "./quotation-api";

/** "Staff Transport Fees, 25,000 XAF; Facility Payment, 10,000 XAF". French sets its semicolon off with a no-break space. */
export const leftOutList = (own: OwnCost[], currency: string) =>
  own.map((l) => `${lineName(l)}, ${money(l.amount, currency)}`).join(screenLang() === "fr" ? "\u00a0; " : "; ");

/** "Left out, not billed to clients: Staff Transport Fees, 25,000 XAF." */
export const leftOutText = (own: OwnCost[], currency: string) => `${tr("Left out, not billed to clients:")} ${leftOutList(own, currency)}.`;

/** The two facts about an arrangement that both the list and its control need. */
import type { MailArrange } from "@/lib/preferences";

export const NEWEST_FIRST: MailArrange = { sort: "date", dir: "desc" };

/** Whether a list in this order can start at a letter. */
export const hasLetters = (sort?: MailArrange["sort"]) => sort === "from" || sort === "to" || sort === "subject";

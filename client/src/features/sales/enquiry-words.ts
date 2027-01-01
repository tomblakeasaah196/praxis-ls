/** How a message from the website is named and sorted, on its list and its own page. */
import type { Enquiry } from "@/lib/enquiry-api";
import { labelOf } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";

export const ENQUIRIES_PATH = "/sales/enquiries";

export const ENQUIRY_TYPES = ["GENERAL_ENQUIRY", "PARTNERSHIP", "CAREERS", "MEDIA"];
const TYPE_LABEL: Record<string, string> = {
  GENERAL_ENQUIRY: "General Enquiry",
  PARTNERSHIP: "Partnership",
  CAREERS: "Careers",
  MEDIA: "Media",
};
export const enquiryType = (type?: string | null) => labelOf(TYPE_LABEL, String(type || ""));

/** Its subject; one sent without any is named by who wrote it. */
export const enquiryTitle = (e: Pick<Enquiry, "subject" | "name" | "company_name">): string => {
  const who = e.name || e.company_name;
  return e.subject || (who ? tv("Message from {{name}}", { name: who }) : tr("Message with No Subject"));
};

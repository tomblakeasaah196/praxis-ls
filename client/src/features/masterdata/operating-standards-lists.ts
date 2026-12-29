/**
 * The lists every form picks from, as Operating Standards shows them (MOD-84).
 *
 * One entry per list: its address on the page (`?tab=`), the group it stands
 * under, what it is called, and what it is for. All but one are kinds of
 * `dictionary_ref`; the carriers and authorities are a register of their own
 * (`rate_provider`), because rates are filed against them.
 *
 * The addresses are in `operating-standards.tsx`, where the search gate reads
 * them, and each is an entry of `screen-registry.json`: Ctrl+K and Praxis AI open
 * a list by its name.
 */
import type { DictRefKind, RateProviderKind } from "@/lib/masterdata-api";

export type StandardTab =
  | "customs-regimes" | "incoterms" | "container-types" | "load-modes" | "weight-units"
  | "carriers" | "provider-kinds"
  | "document-types"
  | "sub-categories" | "units" | "proof-sources" | "client-headings";

export type StandardList = {
  tab: StandardTab;
  /** Null for the carriers and authorities. */
  kind: DictRefKind | null;
  label: string;
  /** One value of it: the button that adds one, and the windows' titles. */
  add: string;
  edit: string;
  about: string;
};

export const STANDARD_GROUPS: { label: string; lists: StandardList[] }[] = [
  {
    label: "Customs & Shipping",
    lists: [
      {
        tab: "customs-regimes", kind: "CUSTOMS_REGIME", label: "Customs Regimes",
        add: "New Customs Regime", edit: "Edit Customs Regime",
        about: "Offered on every operations file, costing request and transit order. The CAMCIS code comes first, with the old one beside it.",
      },
      {
        tab: "incoterms", kind: "INCOTERM", label: "Incoterms",
        add: "New Incoterm", edit: "Edit Incoterm",
        about: "Offered on every operations file and costing request. Quote requests keep to the eleven of the ICC, which say who pays for each leg; one you deactivate is not quoted either.",
      },
      {
        tab: "container-types", kind: "CONTAINER_TYPE", label: "Container Types",
        add: "New Container Type", edit: "Edit Container Type",
        about: "The boxes a file, a rate and a quotation can name. TEU counts capacity, and the size is what the rate card is looked up by.",
      },
      {
        tab: "load-modes", kind: "LOAD_MODE", label: "Load Modes",
        add: "New Load Mode", edit: "Edit Load Mode",
        about: "How the goods travel: a full container, part of one, loose cargo.",
      },
      {
        tab: "weight-units", kind: "WEIGHT_UNIT", label: "Weight Units",
        add: "New Weight Unit", edit: "Edit Weight Unit",
        about: "What the weight of the goods is given in, on every operations file and costing request. Costings and delivery notes turn it into kilograms.",
      },
    ],
  },
  {
    label: "Carriers",
    lists: [
      {
        tab: "carriers", kind: null, label: "Carriers & Authorities",
        add: "New Carrier or Authority", edit: "Edit Carrier or Authority",
        about: "Who moves the goods, and who sets port and customs charges. Their rates are in Expense Rates.",
      },
      {
        tab: "provider-kinds", kind: "PROVIDER_KIND", label: "Provider Kinds",
        add: "New Provider Kind", edit: "Edit Provider Kind",
        about: "Who a line of the Financial Dictionary is paid to: a shipping line, customs, the port.",
      },
    ],
  },
  {
    label: "Documents",
    lists: [
      {
        tab: "document-types", kind: "DOCUMENT_TYPE", label: "Document Types",
        add: "New Document Type", edit: "Edit Document Type",
        about: "What a file attached to an operation, a client or a supplier can be.",
      },
    ],
  },
  {
    label: "Charges",
    lists: [
      {
        tab: "sub-categories", kind: "SUBCATEGORY", label: "Sub-Categories",
        add: "New Sub-Category", edit: "Edit Sub-Category",
        about: "A finer group for the lines of the Financial Dictionary.",
      },
      {
        tab: "units", kind: "UNIT", label: "Units",
        add: "New Unit", edit: "Edit Unit",
        about: "What a charge is counted in: a container, a bill of lading, a tonne.",
      },
      {
        tab: "proof-sources", kind: "PROOF_SOURCE", label: "Proof Sources",
        add: "New Proof Source", edit: "Edit Proof Source",
        about: "Who gives the receipt a charge is backed by.",
      },
      {
        tab: "client-headings", kind: "CLIENT_HEADING", label: "Client Headings",
        add: "New Client Heading", edit: "Edit Client Heading",
        about: "The families a quotation and an invoice print their lines under, in this order unless a document sets its own.",
      },
    ],
  },
];

export const STANDARD_LISTS: StandardList[] = STANDARD_GROUPS.flatMap((g) => g.lists);

export const OPERATING_STANDARDS_PATH = "/master/operating-standards";
/** The address of one list. */
export const standardListPath = (tab: StandardTab) => `${OPERATING_STANDARDS_PATH}?tab=${tab}`;

/** The kinds of carrier and authority, in the order they are chosen from. */
export const PROVIDER_KINDS: { value: RateProviderKind; label: string }[] = [
  { value: "SHIPPING_LINE", label: "Shipping Line" },
  { value: "AIRLINE", label: "Airline" },
  { value: "TRUCKING", label: "Haulier" },
  { value: "RAIL", label: "Rail Operator" },
  { value: "BARGE", label: "Barge Operator" },
  { value: "COURIER", label: "Courier" },
  { value: "PORT_AUTHORITY", label: "Port Authority" },
  { value: "CUSTOMS_AUTHORITY", label: "Customs Authority" },
  { value: "OTHER", label: "Other" },
];
export const providerKindLabel = (kind: string): string => PROVIDER_KINDS.find((k) => k.value === kind)?.label ?? kind;

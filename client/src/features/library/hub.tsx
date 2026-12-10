/**
 * Library: the document library, its own Configure item right after Master
 * Data (Configure review Q2, CFG-07, 10/12/2026). It was the Documents tab of
 * Vault & Compliance; /vault/documents redirects here with its query string,
 * so a `?focus=` from a bell or the assistant still opens the document.
 *
 * A search by reference (FCT-2026-0001) is the one search box on Documents
 * (Q4): an exact reference match is put first and opened.
 */
import { TabbedHub } from "@/components/tabbed-hub";
import { hubTabs } from "@/app/layout/areas";
import { DocumentsPage } from "@/features/vault/documents";
import { TrashPage } from "./trash";

// Trash (DOC-15) is offered only to whoever may remove a document
// (areas.ts SECTION_NEEDS); TabbedHub and the ribbon both ask.
const TABS = hubTabs("/library", {
  documents: DocumentsPage,
  trash: TrashPage,
});

export function LibraryHub() {
  return <TabbedHub eyebrow="Library" basePath="/library" tabs={TABS} />;
}

export default LibraryHub;

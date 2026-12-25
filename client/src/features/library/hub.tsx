/**
 * Library: the document library, its own Configure item right after Master
 * Data (Configure review Q2, CFG-07, 10/12/2026). It was the Documents tab of
 * Vault & Compliance; /vault/documents redirects here with its query string,
 * so a `?focus=` from a bell or the assistant still opens the document.
 *
 * A search by reference (FCT-2026-0001) is the one search box on Documents
 * (Q4): an exact reference match is put first and opened.
 */
import { useParams } from "react-router-dom";
import { TabbedHub } from "@/components/tabbed-hub";
import { KeepQueryRedirect } from "@/app/keep-query-redirect";
import { hubTabs } from "@/app/layout/areas";
import { menuName } from "@/lib/i18n";
import { DocumentsPage } from "@/features/vault/documents";
import { TrashPage } from "./trash";

// Trash (DOC-15) is offered only to whoever may remove a document
// (areas.ts SECTION_NEEDS); TabbedHub and the ribbon both ask.
const TABS = hubTabs("/library", {
  documents: DocumentsPage,
  trash: TrashPage,
});

export function LibraryHub() {
  // Library has no overview of its own: /library opens Documents, its tab
  // marked, query string kept so a `?focus=` still opens its document
  // (Library audit X-05, owner decision D5).
  const { section } = useParams();
  if (!section) return <KeepQueryRedirect to="/library/documents" />;
  return <TabbedHub eyebrow={menuName("Library")} basePath="/library" tabs={TABS} />;
}

export default LibraryHub;

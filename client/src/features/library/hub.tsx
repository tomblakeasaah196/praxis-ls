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
import { useShell } from "@/app/layout/shell-context";
import { useCanOpenRoute } from "@/lib/route-access";
import { ReferencePage } from "./reference/page";
import { TrashPage } from "./trash";

// Trash (DOC-15) is offered only to whoever may remove a document
// (areas.ts SECTION_NEEDS); TabbedHub and the ribbon both ask.
const TABS = hubTabs("/library", {
  documents: DocumentsPage,
  reference: ReferencePage,
  trash: TrashPage,
});

export function LibraryHub() {
  // Library has no overview of its own: /library opens Documents, its tab
  // marked, query string kept so a `?focus=` still opens its document
  // (Library audit X-05, owner decision D5). Somebody with no Library module
  // has Reference alone, which everyone reads, so it opens for them; until the
  // answer about their access is here, neither is guessed.
  const { section } = useParams();
  const { resolved } = useShell();
  const canOpen = useCanOpenRoute();
  if (!section) {
    if (!resolved) return null;
    return <KeepQueryRedirect to={canOpen("/library/documents") ? "/library/documents" : "/library/reference"} />;
  }
  return <TabbedHub eyebrow={menuName("Library")} basePath="/library" tabs={TABS} />;
}

export default LibraryHub;

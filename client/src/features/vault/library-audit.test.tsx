/**
 * The Library audit of 15/12/2026 (doc/LIBRARY_AUDIT_2026-12-15.md), the
 * screen half. The server half is tests/unit/library-audit.test.js.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});
vi.mock("@/app/auth/auth-context", async () => {
  const { authContextMock } = await import("@/test/screen-harness");
  return authContextMock();
});

const { granted, compact } = vi.hoisted(() => ({ granted: new Set<string>(), compact: { on: false } }));
vi.mock("@/lib/route-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/route-access")>();
  return {
    ...actual,
    useCan: (moduleKey: string) => (action: string, other?: string) => granted.has(`${other || moduleKey}:${action}`),
    useCanOpenRoute: () => () => true,
  };
});
vi.mock("@/lib/use-media-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/use-media-query")>();
  return { ...actual, useIsCompact: () => compact.on };
});

import { showsActivity } from "./document-panel";
import { DocumentsPage } from "./documents";
import { removableRow, REMOVE_MODULES } from "@/lib/document-library-api";
import { removeConfirm, recordSentence } from "@/features/library/remove";
import { landingLabel } from "@/app/layout/ribbon";
import { AREAS, SECTION_NEEDS, areaRoute } from "@/app/layout/areas";
import { DataList } from "@/components/data-list";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";

beforeEach(() => {
  granted.clear();
  compact.on = false;
});

describe("X-01: a file's activity is offered only to whoever the server shows it to", () => {
  it("shows it to a vault administrator (Library approve; the CEO holds it by bypass)", () => {
    expect(showsActivity(true, "u-2", { uploaded_by: "u-1" })).toBe(true);
  });
  it("shows it to the uploader", () => {
    expect(showsActivity(false, "u-1", { uploaded_by: "u-1" })).toBe(true);
  });
  it("does not draw it, and so no error, for Library edit alone", () => {
    expect(showsActivity(false, "u-2", { uploaded_by: "u-1" })).toBe(false);
    expect(showsActivity(false, null, { uploaded_by: null })).toBe(false);
  });
});

describe("X-03 / X-04: Remove only where it will work", () => {
  it("follows the server's answer for the row, and falls back to any delete grant", () => {
    expect(removableRow({ removable: false }, true)).toBe(false);
    expect(removableRow({ removable: true }, false)).toBe(true);
    expect(removableRow({}, true)).toBe(true);
  });

  it("counts Corporate Entities and HR delete, as the Trash tab does", () => {
    expect([...REMOVE_MODULES]).toEqual(["MOD-03", "MOD-04", "MOD-01", "MOD-12", "MOD-64"]);
    expect(SECTION_NEEDS["/library/trash"].anyOf).toEqual(["MOD-03", "MOD-04", "MOD-01", "MOD-12", "MOD-64"]);
  });

  const row = (id: string, name: string, removable: boolean) => ({
    doc_id: id, name, type_label: "Document", category: "business", created_at: "2026-12-01", removable,
  });

  it("draws a tick box on the rows this reader may remove, and on no other", async () => {
    granted.add("MOD-04:delete");
    renderScreen(<DocumentsPage />, {
      path: "/library/documents",
      routes: {
        "/documents": [row("v-1", "Taxpayer Card · Douala Haulage", true), row("v-2", "Final Invoice FAC-1 · Brasseries", false)],
        "/documents/tiles": { all: 2 },
        "/documents/types": [],
      },
    });
    await screen.findByText("Taxpayer Card · Douala Haulage");
    const boxes = screen.getAllByRole("checkbox");
    // Select All, and the one row Suppliers delete may remove.
    expect(boxes).toHaveLength(2);
    expect(screen.getByRole("checkbox", { name: /Select All/ })).toBeInTheDocument();
  });

  it("draws no tick box at all when nothing on the page may be removed", async () => {
    renderScreen(<DocumentsPage />, {
      path: "/library/documents",
      routes: { "/documents": [row("v-2", "Final Invoice FAC-1 · Brasseries", false)], "/documents/tiles": { all: 1 }, "/documents/types": [] },
    });
    await screen.findByText("Final Invoice FAC-1 · Brasseries");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});

describe("D-04: Remove says a record's paper leaves the record", () => {
  const base = {
    doc_id: "v-1", name: "Business Licence RC-1 · Harbour Freight", original_name: null, file_name: null,
    category: "business", legal_record: null,
  } as const;

  it("names the record in the confirmation, before the commit", () => {
    const words = removeConfirm([{ ...base, remove_kind: "client" }]);
    expect(words.paragraphs).toContain(recordSentence("client"));
    expect(recordSentence("client")).toMatch(/client's Documents tab/);
    expect(recordSentence("employee")).toMatch(/employee's Documents tab/);
  });

  it("says nothing more for a file of the Library alone", () => {
    expect(recordSentence("library")).toBeNull();
    expect(removeConfirm([{ ...base, remove_kind: "library" }]).paragraphs).toHaveLength(2);
  });

  it("counts them when several are removed", () => {
    const words = removeConfirm([
      { ...base, remove_kind: "supplier" },
      { ...base, doc_id: "v-2", remove_kind: "entity" },
      { ...base, doc_id: "v-3", remove_kind: "library" },
    ]);
    expect(words.paragraphs.join(" ")).toMatch(/2 of them belong to a record/);
  });
});

describe("D-06: on a phone the tiles are one row", () => {
  it("scrolls sideways instead of a two-up grid", () => {
    compact.on = true;
    const { container } = render(
      <KpiRow phone="scroll">
        <KpiTile label="All" value={9} />
        <KpiTile label="Signed" value={0} />
      </KpiRow>,
    );
    const strip = container.firstElementChild as HTMLElement;
    expect(strip.className).toContain("overflow-x-auto");
    expect(strip.className).not.toContain("grid-cols-2");
  });

  it("leaves every other strip as it was", () => {
    compact.on = true;
    const { container } = render(
      <KpiRow>
        <KpiTile label="All" value={9} />
      </KpiRow>,
    );
    expect((container.firstElementChild as HTMLElement).className).toContain("grid-cols-2");
  });
});

describe("X-05 / D5: the Library opens on Documents", () => {
  const library = AREAS.find((a) => a.key === "library")!;

  it("lands on its Documents tab, so the tab is marked", () => {
    expect(areaRoute(library)).toBe("/library/documents");
  });

  it("names the way back 'All Documents', not an Overview it does not have", () => {
    expect(landingLabel(library)).toBe("All Documents");
    const billing = AREAS.find((a) => a.key === "billing")!;
    expect(landingLabel(billing)).toBe(`${billing.label} Overview`);
  });
});

describe("T-03: an empty list says it once", () => {
  it("prints no developer hint under a screen's own empty title", () => {
    render(<DataList columns={[]} rows={[]} error={null} loading={false} rowKey={() => "x"} empty={{ title: "The Trash is empty" }} />);
    expect(screen.getByText("The Trash is empty")).toBeInTheDocument();
    expect(screen.queryByText("No records returned.")).not.toBeInTheDocument();
  });
});

describe("D-05: a search that empties the list closes the open document", () => {
  it("shows 'No document open' beside 'No documents match'", async () => {
    renderScreen(<DocumentsPage />, {
      path: "/library/documents?q=nothing",
      routes: { "/documents": [], "/documents/tiles": { all: 0 }, "/documents/types": [] },
    });
    const empty = await screen.findByText(/No documents match|No documents yet/);
    expect(empty).toBeInTheDocument();
    expect(within(document.body).getByText("No document open")).toBeInTheDocument();
  });
});

describe("the Trash counts its days from the Removed date beside them", () => {
  it("reads 26 days four days after a removal, and Today on the last one", async () => {
    const { daysLeft } = await import("@/features/library/trash");
    const removed = "2026-11-27T16:40:00+01:00";
    expect(daysLeft({ trashed_at: removed, trash_days_left: 12 }, Date.parse("2026-12-01T17:00:00+01:00"))).toBe(26);
    expect(daysLeft({ trashed_at: removed, trash_days_left: 0 }, Date.parse("2026-12-27T17:00:00+01:00"))).toBe(0);
    expect(daysLeft({ trashed_at: null, trash_days_left: 5 })).toBe(5);
  });
});

describe("found while writing the chapter: the upload's Files read « Dossiers » in French", () => {
  it("has its own key, so the Operations tab keeps « Dossiers » and the upload says « Fichiers »", async () => {
    const { en, fr } = await import("@/lib/i18n-dict");
    const strings = (d: unknown) => (d as { strings: Record<string, string> }).strings;
    expect(strings(en)["Files_upload"]).toBe("Files");
    expect(strings(fr)["Files_upload"]).toBe("Fichiers");
    const src = await import("./document-upload.tsx?raw");
    expect(src.default).toContain('trc("Files", "upload")');
  });
});

describe("Upload Documents says what arrived (found filming the Library video, 15/12/2026)", () => {
  // The window closed the moment the server answered, so nobody ever read the list's "Upload complete"
  // and the only sign was a new row somewhere in the list.
  it("names one titled file, counts several, and says a new version is in", async () => {
    const { arrivedMessage } = await import("./document-upload-message");
    expect(arrivedMessage({ newVersion: false, count: 1, title: "Customs Brokerage Agreement 2027" }))
      .toBe("Customs Brokerage Agreement 2027 is in the Library.");
    expect(arrivedMessage({ newVersion: false, count: 3, title: "" })).toBe("3 documents are in the Library.");
    expect(arrivedMessage({ newVersion: false, count: 1, title: "" })).toBe("The document is in the Library.");
    expect(arrivedMessage({ newVersion: true, count: 1, title: "" })).toBe("The new version is in the Library.");
  });

  it("is said once the upload has answered, before the window closes, in both languages", async () => {
    const src = (await import("./document-upload.tsx?raw")).default;
    const submit = src.slice(src.indexOf("async function submit()"));
    expect(submit.indexOf("toast.success(arrivedMessage(")).toBeGreaterThan(submit.indexOf("await upload.start()"));
    expect(submit.indexOf("toast.success(arrivedMessage(")).toBeLessThan(submit.indexOf("onClose();"));
    const { fr } = await import("@/lib/i18n-dict");
    const strings = (d: unknown) => (d as { strings: Record<string, string> }).strings;
    expect(strings(fr)["{{name}} is in the Library."]).toBe("{{name}} est dans la bibliothèque.");
    expect(strings(fr)["The new version is in the Library."]).toBe("La nouvelle version est dans la bibliothèque.");
  });
});

describe("a link to one document (`?focus=`)", () => {
  it("opens it, on a phone too, where nothing else opens by itself", async () => {
    compact.on = true;
    renderScreen(<DocumentsPage />, {
      path: "/library/documents?focus=doc-9",
      pattern: "/library/documents",
      routes: {
        "/documents/doc-9": { doc_id: "doc-9", name: "Delivery Terms", title: "Delivery Terms", status: "VERIFIED", doc_type: null, created_at: "2026-12-22T10:00:00Z" },
        "/documents": [],
        "/documents/tiles": { all: 0 },
        "/documents/types": [],
      },
    });
    expect((await screen.findAllByText("Delivery Terms")).length).toBeGreaterThan(0);
  });
});

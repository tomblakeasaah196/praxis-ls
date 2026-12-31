/** Which texts of Learning a voice that sends the words away may read: public laws, never what the company added. */
import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import type { ReferenceDocument } from "@/lib/reference-api";
import { ReadText } from "./reader";

const reader = vi.hoisted(() => vi.fn((_props: { publicWords?: boolean }) => null));
vi.mock("@/components/reader/reader", () => ({ Reader: reader }));

const file = { file_id: "f-1", language: "fr", live: true, words_state: "ready", bytes: 10, scan: null };
const doc = (scope: "included" | "own") =>
  ({ document_id: "d-1", scope, title_en: "Labour Code", title_fr: null, earlier: [], draft: null, edition: { edition_id: "e-1", state: "published", label: "2024", files: [file] } }) as unknown as ReferenceDocument;

it.each([["included", true], ["own", false]] as const)("%s: %s", (scope, publicWords) => {
  render(<ToastProvider><ReadText doc={doc(scope)} fileId="f-1" page={null} onFile={vi.fn()} onClose={vi.fn()} /></ToastProvider>);
  expect(reader.mock.lastCall?.[0]).toMatchObject({ publicWords });
});

/** A question in a note: the button under it, the page that answers, and nothing of it in the note. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as React from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { MemoryRouter } from "react-router-dom";
import "@/lib/i18n";
import { ToastProvider } from "@/components/ui/toast";
import { ApiError } from "@/lib/api-client";
import type { FoundPage } from "@/lib/reading-api";

const ask = vi.hoisted(() => vi.fn());
vi.mock("@/lib/reading-api", () => ({ readingApi: { ask } }));
vi.mock("@/lib/route-access", async (real) => ({ ...(await real<object>()), useCanOpenRoute: () => () => true }));

import { AskLine, type Question } from "./ask-line";
import { AskUnder } from "./ask-praxis";
import { turnsPages } from "./notes-store";
import { QuoteLine } from "./quote-line";

const Q = "Who can sign the declaration?";
const page = (n: number, more: Partial<FoundPage> = {}): FoundPage => ({
  document_id: "d", file_id: "f", page: n, scope: "included", title_en: "Customs Code", title_fr: null, edition: "2019", language: "en",
  chapter: "Chapter 2", sentence: "The declaration shall be made by the owner of the goods.", link: `/l?page=${n}`, shown: `/l?page=${n}&find=The`, ...more,
});
const p = (text: string, attrs = {}) => ({ type: "paragraph", attrs, content: text ? [{ type: "text", text }] : [] });
let editor: Editor;
let stop = () => {};

function Note({ lines }: { lines: object[] }) {
  const [questions, setQuestions] = React.useState<readonly Question[]>([]);
  const at = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    editor = new Editor({ element: at.current!, extensions: [StarterKit, QuoteLine, AskLine.configure({ onQuestions: setQuestions })], content: { type: "doc", content: lines } });
    return () => editor.destroy();
  }, [lines]);
  return <><div ref={at} /><AskUnder questions={questions} /></>;
}
const write = async (...lines: object[]) => {
  render(<ToastProvider><MemoryRouter><Note lines={lines} /></MemoryRouter></ToastProvider>);
  await act(async () => {});
};
const press = async () => userEvent.click(await screen.findByRole("button", { name: "Ask Praxis AI" }));

beforeEach(() => ask.mockReset());
afterEach(() => stop());

it("stands under a line that asks, and under no other", async () => {
  await write(p("Check the manifest."), p(Q), p("Why?"), p("Who signs it?", { from: { name: "Customs Code", page: 4 } }));
  expect(screen.getAllByRole("button", { name: "Ask Praxis AI" })).toHaveLength(1);
  await act(async () => void editor.commands.insertContentAt(editor.state.doc.content.size, p("Et le délai de dépôt ?")));
  expect(screen.getAllByRole("button", { name: "Ask Praxis AI" })).toHaveLength(2);
});

it("shows the page and its sentence, opens it, and leaves the note as it was", async () => {
  const turn = vi.fn(() => true);
  stop = turnsPages(turn, () => "f");
  ask.mockResolvedValue([page(52), page(9, { file_id: "g", title_en: "Port Code" })]);
  await write(p(Q));
  const before = JSON.stringify(editor.getJSON());
  await press();
  expect(ask).toHaveBeenCalledWith(Q, "f");
  expect(await screen.findByText("Found on page 52, Chapter 2")).toBeInTheDocument();
  expect(screen.getByText("“The declaration shall be made by the owner of the goods.”")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Open Page 52" }));
  expect(turn).toHaveBeenCalledWith("/l?page=52&find=The");
  await userEvent.click(screen.getByRole("button", { name: "Port Code, page 9" }));
  expect(turn).toHaveBeenLastCalledWith("/l?page=9&find=The");
  expect(JSON.stringify(editor.getJSON())).toBe(before);
  expect(editor.getHTML()).not.toContain("Praxis");
});

it("keeps its answer while other lines are written, and has none for another question", async () => {
  ask.mockResolvedValue([page(52)]);
  await write(p("One"), p(Q));
  await press();
  await screen.findByText("Found on Customs Code, page 52, Chapter 2");
  await act(async () => void editor.commands.insertContentAt(1, "Number "));
  expect(screen.getByText("Found on Customs Code, page 52, Chapter 2")).toBeInTheDocument();
  await act(async () => void editor.commands.insertContentAt(editor.state.doc.content.size - 2, " today"));
  await waitFor(() => expect(screen.queryByText(/Found on/)).toBeNull());
});

it("opens a page it cannot quote, and says when nothing answers or it may not ask", async () => {
  ask.mockResolvedValueOnce([page(7, { sentence: null, chapter: null })]);
  await write(p(Q));
  await press();
  expect(await screen.findByText(/hard to read, so it is not quoted/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Open Page 7" })).toBeInTheDocument();
  ask.mockResolvedValueOnce([page(8, { sentence: null, check_figures: true })]);
  await press();
  expect(await screen.findByText(/a scan, so its figures are not repeated here/)).toBeInTheDocument();
  ask.mockResolvedValueOnce([]);
  await press();
  expect(await screen.findByText(/No text in Learning answers this/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Open Page/ })).toBeNull();
  ask.mockRejectedValueOnce(new ApiError("AI_BUDGET_USED_UP", "This month's AI budget is used up. You can still search the text yourself.", 403));
  await press();
  expect(await screen.findByText(/budget is used up/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByText(/budget is used up/)).toBeNull();
});

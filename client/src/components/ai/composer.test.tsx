/** The question box, opened with words already in it (Ask Praxis AI About My Notes). */
import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ToastProvider } from "@/components/ui/toast";
import "@/lib/i18n";
import { AiComposer } from "./composer";

it("puts the cursor after the words it opens with, so the person finishes the question", async () => {
  // Found filming My Notes (25/12/2026): it stood before them, and "what did he say?" was asked as "what did he say?In my notes:".
  const media = vi.spyOn(window, "matchMedia").mockImplementation((q) => ({ matches: true, media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false }) as MediaQueryList);
  render(
    <MemoryRouter>
      <ToastProvider>
        <TooltipProvider>
          <AiComposer value={{ scope: "all", mode: "ask" }} onValueChange={() => {}} onSend={() => {}} focusOnMount startWith="In my notes: " />
        </TooltipProvider>
      </ToastProvider>
    </MemoryRouter>,
  );
  const box = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Ask Praxis" });
  expect(box).toHaveFocus();
  expect([box.selectionStart, box.selectionEnd]).toEqual([13, 13]);
  await userEvent.keyboard("what did he say?");
  expect(box).toHaveValue("In my notes: what did he say?");
  media.mockRestore();
});

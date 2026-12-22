/**
 * The one automatic email an applicant gets is written in the language of the
 * page they applied from (HIR-43), so the form has to say which one that was.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/lib/i18n";
import { CandidateForm } from "./candidate-form";

vi.mock("@/components/site/human-check", () => ({
  HumanCheck: ({ onState }: { onState: (s: string) => void }) => (
    <button type="button" onClick={() => onState("off")}>no bot check here</button>
  ),
}));

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("the application form", () => {
  it.each(["fr", "en"] as const)("tells the server the page was read in %s", async (lang) => {
    await i18n.changeLanguage(lang);
    const send = vi.fn().mockResolvedValue({ received: true, reference: "R-1" });
    const { container } = render(
      <CandidateForm send={send} coverLabel="Cover note" coverHint="" submitLabel="Send" renderSent={() => <p>sent</p>} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "no bot check here" }));
    await userEvent.type(container.querySelector('input[autocomplete="name"]') as HTMLInputElement, "Ada M.");
    await userEvent.type(container.querySelector('input[type="email"]') as HTMLInputElement, "ada@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ email: "ada@example.com", language: lang })));
  });
});

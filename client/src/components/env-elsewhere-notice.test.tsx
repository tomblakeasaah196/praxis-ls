/**
 * Live QA-7 (08/12/2026): the installed app switched to LIVE while a Chrome
 * tab sat on TEST. The tab now keeps TEST (token-store); this notice is what
 * tells the person in that tab that the other window moved.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { ToastProvider } from "@/components/ui/toast";
import { EnvElsewhereNotice } from "./env-elsewhere-notice";
import { tokenStore } from "@/lib/token-store";

function otherWindowSwitches(from: string, to: string) {
  localStorage.setItem("praxis.env", to);
  act(() => {
    window.dispatchEvent(
      new StorageEvent("storage", { key: "praxis.env", oldValue: from, newValue: to, storageArea: localStorage }),
    );
  });
}

describe("EnvElsewhereNotice", () => {
  beforeEach(() => {
    localStorage.clear();
    tokenStore.setEnv("sandbox");
  });
  afterEach(() => {
    tokenStore.setEnv("live");
    localStorage.clear();
  });

  it("draws nothing until another window switches", () => {
    const { container } = render(
      <ToastProvider>
        <EnvElsewhereNotice />
      </ToastProvider>,
    );
    expect(container.textContent).toBe("");
  });

  it("tells a TEST window that another window went LIVE, and that this one stayed", async () => {
    render(
      <ToastProvider>
        <EnvElsewhereNotice />
      </ToastProvider>,
    );
    otherWindowSwitches("sandbox", "live");
    expect(
      await screen.findByText("Another Praxis window switched to LIVE. This window stays in TEST: reload it to follow."),
    ).toBeInTheDocument();
    expect(tokenStore.getEnv()).toBe("sandbox");
  });

  it("says nothing more when the other window comes back to this one's environment", async () => {
    render(
      <ToastProvider>
        <EnvElsewhereNotice />
      </ToastProvider>,
    );
    otherWindowSwitches("sandbox", "live");
    otherWindowSwitches("live", "sandbox");
    expect(await screen.findAllByText(/switched to LIVE/)).toHaveLength(1);
    expect(screen.queryByText(/switched to TEST/)).not.toBeInTheDocument();
  });
});

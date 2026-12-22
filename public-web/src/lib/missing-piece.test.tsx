import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { en } from "@/lib/i18n-dict";
import "@/lib/i18n";
import { withChunkReload, type Missing } from "./report";
import { __resetClientErrorReporting } from "./error-reporting";

/**
 * Fault 34babcc4 (22/12/2026). On a phone, one small file of the homepage's
 * header did not arrive, twice in five seconds, and "This page stopped working"
 * took the place of the homepage. What is held here: after the one reload the
 * page is shown, and only a missing PAGE ends in the crash screen.
 */
const GONE = new TypeError("Importing a module script failed."); // Safari's words: no file named
const reload = vi.fn();
const beacon = vi.fn((_url: string, _body?: BodyInit | null) => true);

class Crash extends React.Component<{ children: React.ReactNode }, { down: boolean }> {
  state = { down: false };
  static getDerivedStateFromError = () => ({ down: true });
  render = () => (this.state.down ? <p>crash screen</p> : this.props.children);
}

function showPage(missing?: Missing) {
  const Piece = React.lazy(withChunkReload<{ default: React.ComponentType }>(() => Promise.reject(GONE), missing));
  return render(
    <Crash>
      <h1>the page</h1>
      <React.Suspense fallback={<p>waiting</p>}>
        <Piece />
      </React.Suspense>
    </Crash>,
  );
}

beforeEach(() => {
  __resetClientErrorReporting();
  reload.mockClear();
  beacon.mockClear();
  // The reload was tried a moment ago, and did not help.
  sessionStorage.setItem("praxis.public.chunk-reloaded", String(Date.now() - 5_000));
  Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
  Object.defineProperty(window, "location", { value: { ...window.location, reload }, writable: true });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("a piece of a page that will not load, even after a reload", () => {
  it("says so in its place, with a button, and leaves the page standing", async () => {
    showPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(en.errors.network);
    expect(screen.getByRole("heading", { name: "the page" })).toBeInTheDocument();
    expect(screen.queryByText("crash screen")).toBeNull();
    screen.getByRole("button", { name: en.site.crash.reload }).click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("is simply left out when it is an extra", async () => {
    const { container } = showPage(2);
    await vi.waitFor(() => expect(screen.queryByText("waiting")).toBeNull());
    expect(container.textContent).toBe("the page");
    expect(reload).not.toHaveBeenCalled();
  });

  it("is still reported, as a warning", async () => {
    showPage(2);
    await vi.waitFor(() => expect(beacon).toHaveBeenCalledTimes(1));
    const body = await new Promise<string>((done) => {
      const r = new FileReader();
      r.onload = () => done(String(r.result));
      r.readAsText(beacon.mock.calls[0][1] as Blob);
    });
    expect(JSON.parse(body)).toMatchObject({ name: "ChunkLoadFailed", severity: "warning", fatal: false });
  });

  it("is the crash screen when it is the page itself", async () => {
    showPage(1);
    expect(await screen.findByText("crash screen")).toBeInTheDocument();
  });

  it("reloads first when that was not tried yet", async () => {
    sessionStorage.clear();
    showPage(2);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.getByText("waiting")).toBeInTheDocument();
  });
});

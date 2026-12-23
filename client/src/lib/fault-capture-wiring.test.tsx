/**
 * The places the audit of 08/12/2026 named, wired to fault capture. Each test
 * fails without its change: a write lost to a gateway page, a list that
 * silently showed "No X yet", a call failure sent with no reason, a paused paid
 * service drawn as a red error, a pdf.js import that stayed broken.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";

const reportMock = vi.fn();
vi.mock("./error-reporting", async (orig) => ({
  ...(await orig<typeof import("./error-reporting")>()),
  reportClientError: (r: unknown) => reportMock(r),
}));

import { getOutbox, submitQueued } from "./outbox";
import { tenant } from "./api-client";
import { useList, useResource } from "./use-resource";
import { makeQueryClient } from "./query-client";
import { reportCallFailure } from "./smartcomm-api";
import { SERVICE_PAUSED_MESSAGE, __resetFaultCapture } from "./fault-capture";
import { ErrorState } from "@/components/ui/states";
import { ScreenError } from "@/components/connection/screen-error";
import { __resetConnectionForTests, probeNow } from "./connection";

const fetchMock = vi.fn();

function response(status: number, body: string, contentType = "application/json"): Response {
  const headers = new Headers({ "content-type": contentType });
  const make = (): Response =>
    ({
      status,
      ok: status >= 200 && status < 300,
      statusText: "",
      headers,
      text: () => Promise.resolve(body),
      json: () => Promise.resolve(JSON.parse(body)),
      clone: () => make(),
    }) as unknown as Response;
  return make();
}

beforeEach(() => {
  reportMock.mockClear();
  fetchMock.mockReset();
  __resetFaultCapture();
  __resetConnectionForTests();
  localStorage.clear();
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
});
afterEach(() => {
  __resetConnectionForTests();
  vi.unstubAllGlobals();
});

describe("the outbox", () => {
  it("QUEUES a write that met a gateway's HTML page, instead of losing it", async () => {
    // Before: JSON.parse threw a SyntaxError, isNetworkError said no, the write
    // was rethrown and the person's work was gone.
    fetchMock.mockResolvedValue(response(502, "<html><title>502 Bad Gateway</title></html>", "text/html"));
    const r = await submitQueued({ path: "/clock/punch", method: "POST", body: { at: "now" }, label: "Clock in" });
    expect(r.status).toBe("queued");
  });
});

/** Fault e48e2849: the body of the answer was cut off on the way. */
describe("an answer cut off halfway", () => {
  const cutOff = () =>
    ({
      status: 200,
      ok: true,
      statusText: "OK",
      headers: new Headers(),
      text: () => Promise.reject(new TypeError("Failed to fetch")),
    }) as unknown as Response;

  it("shows the connection screen, files nothing, and loads by itself once the server answers", async () => {
    fetchMock.mockResolvedValue(cutOff());
    const qc = makeQueryClient();
    qc.setDefaultOptions({ queries: { ...qc.getDefaultOptions().queries, retry: false } });
    function Sheet() {
      const res = useResource(() => tenant<{ doc_number: string }>("/costings/c-1"), []);
      if (res.error) return <ScreenError message={res.error} what="Costing sheet" onRetry={res.reload} />;
      return <p>{res.data?.doc_number ?? "loading"}</p>;
    }
    render(
      <QueryClientProvider client={qc}>
        <Sheet />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByText("Can't reach the server")).toBeInTheDocument());
    expect(screen.queryByText("Something went wrong.")).toBeNull();
    expect(reportMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(response(200, JSON.stringify({ data: { doc_number: "CST-0042" } })));
    await act(async () => void (await probeNow()));
    await waitFor(() => expect(screen.getByText("CST-0042")).toBeInTheDocument());
  });

  it("queues a write whose answer was lost, under the key it was sent with", async () => {
    fetchMock.mockResolvedValue(cutOff());
    const r = await submitQueued({ path: "/clock/punch", method: "POST", body: { at: "now" }, label: "Clock in" });
    expect(r.status).toBe("queued");
    const sent = new Headers((fetchMock.mock.calls[0][1] as RequestInit).headers).get("Idempotency-Key");
    expect(sent).toBeTruthy();
    expect(getOutbox().map((e) => e.id)).toContain(sent);
  });
});

describe("a list endpoint that answers with the wrong shape", () => {
  it("still shows an empty list, and is reported once", async () => {
    fetchMock.mockResolvedValue(response(200, JSON.stringify({ data: { rows: [], total: 0 } })));
    const qc = makeQueryClient();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );
    const { result, rerender } = renderHook(() => useList("/clients"), { wrapper });
    await waitFor(() => expect(result.current.rows).toEqual([]));
    rerender();
    rerender();
    const shape = reportMock.mock.calls.map((c) => c[0]).filter((r) => r.kind === "shape");
    expect(shape).toHaveLength(1);
    expect(shape[0].message).toBe("GET /tenant/clients answered object, expected a list");
  });
});

describe("a call that failed on the device", () => {
  it("tells the server WHY instead of sending no body", async () => {
    fetchMock.mockResolvedValue(response(200, JSON.stringify({ data: { call_id: "c1" } })));
    await reportCallFailure("c1", { reason: "NotReadableError: Could not start audio source", stage: "start" });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      reason: "NotReadableError: Could not start audio source",
      stage: "start",
    });
  });
});

describe("a paid service the server paused", () => {
  it("is drawn calm, as a status, not a red alert, and offers no retry", () => {
    render(<ErrorState message={SERVICE_PAUSED_MESSAGE} action={<button type="button">Retry</button>} />);
    expect(screen.getByRole("status")).toHaveTextContent(SERVICE_PAUSED_MESSAGE);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});

describe("pdf.js", () => {
  it("does not remember a failed import, so preview works once the network is back", async () => {
    const { loadPdfjs, __setPdfjsImporter } = await import("./pdfjs");
    let attempt = 0;
    __setPdfjsImporter(async () => {
      attempt += 1;
      if (attempt === 1) throw new TypeError("Failed to fetch dynamically imported module: pdf.mjs");
      return { GlobalWorkerOptions: {} } as never;
    });
    await expect(loadPdfjs()).rejects.toThrow(/Failed to fetch/);
    await expect(loadPdfjs()).resolves.toBeTruthy();
    expect(attempt).toBe(2);
    __setPdfjsImporter(null);
  });
});

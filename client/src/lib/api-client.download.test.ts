/**
 * B-08 (CEO demo, 3 Dec 2026): a download that took several clicks.
 *
 *   · `download` did not refresh an expired access token the way `api()` does,
 *     so the first click after fifteen quiet minutes failed and a later one
 *     (after some other call had refreshed it) worked;
 *   · it revoked the file's URL in the same tick as the click that starts the
 *     download, which Firefox and Safari can turn into no file at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { download, resetSessionEnded, tenantBlobPost } from "./api-client";
import { tokenStore } from "./token-store";
import { __resetConnectionForTests } from "./connection";

const fetchMock = vi.fn();
const res = (status: number, body: unknown) =>
  ({
    status,
    ok: status >= 200 && status < 300,
    statusText: String(status),
    headers: new Headers(),
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
    blob: () => Promise.resolve(new Blob(["%PDF"], { type: "application/pdf" })),
  }) as unknown as Response;

beforeEach(() => {
  localStorage.clear();
  __resetConnectionForTests();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  tokenStore.clear();
  tokenStore.setLocked(false);
  resetSessionEnded();
  URL.createObjectURL = vi.fn(() => "blob:agreement");
  URL.revokeObjectURL = vi.fn();
  // jsdom cannot navigate to a blob; the click itself is not what is tested.
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("download", () => {
  it("refreshes an expired token and asks again, instead of failing the first click", async () => {
    tokenStore.setAccess("expired");
    tokenStore.setRefresh("r1");
    fetchMock
      .mockResolvedValueOnce(res(401, { error: { message: "jwt expired" } }))
      .mockResolvedValueOnce(res(200, { data: { access_token: "fresh", refresh_token: "r2" } }))
      .mockResolvedValueOnce(res(200, {}));

    await download("/tenant/payroll/advance-requests/mine/req-1/agreement?lang=en", "agreement.pdf");

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const retried = fetchMock.mock.calls[2][1].headers as Headers;
    expect(retried.get("Authorization")).toBe("Bearer fresh");
  });

  it("keeps the file's URL alive after the click that starts the download", async () => {
    vi.useFakeTimers();
    tokenStore.setAccess("a1");
    fetchMock.mockResolvedValueOnce(res(200, {}));
    await download("/tenant/payroll/advance-requests/mine/req-1/agreement", "agreement.pdf");
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:agreement");
  });
});

/** A preview of unsaved work (QUO-06): asked for after a long spell of typing, and refused as the save would be. */
describe("a page made from what is on the screen", () => {
  it("refreshes an expired token and sends the same work again", async () => {
    tokenStore.setAccess("expired");
    tokenStore.setRefresh("r1");
    fetchMock
      .mockResolvedValueOnce(res(401, { error: { message: "jwt expired" } }))
      .mockResolvedValueOnce(res(200, { data: { access_token: "fresh", refresh_token: "r2" } }))
      .mockResolvedValueOnce(res(200, {}));

    await tenantBlobPost("/quotations/q1/preview", { lines: [1] });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [, again] = fetchMock.mock.calls[2];
    expect((again.headers as Headers).get("Authorization")).toBe("Bearer fresh");
    expect(again.body).toBe(JSON.stringify({ lines: [1] }));
  });

  it("carries the server's reason and what it concerns", async () => {
    tokenStore.setAccess("fresh");
    fetchMock.mockResolvedValueOnce(res(422, { error: { code: "PRICE_NOT_AT_COST", message: "Not at cost", fields: { lines: [{ label: "Port dues" }] } } }));
    await expect(tenantBlobPost("/quotations/q1/preview", {})).rejects.toMatchObject({
      code: "PRICE_NOT_AT_COST", message: "Not at cost", status: 422, fields: { lines: [{ label: "Port dues" }] },
    });
  });
});

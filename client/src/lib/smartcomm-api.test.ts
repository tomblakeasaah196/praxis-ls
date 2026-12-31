/**
 * What this app asks about a call goes to a route the server has (calls audit
 * A10: a hand-written URL that did not exist left every closed tab's call open
 * for thirty minutes). By the call's id, and by its key on a locked page.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  CALL_APP,
  acceptCall, getCallState, hangupCall, holdCall, rejoinCall, reportCallAlive, reportCallFailure, reportCallView,
  resumeCall, setCallRecording, dialCall, switchCall,
} from "./smartcomm-api";

const routes = fs.readFileSync(path.resolve(__dirname, "../../../src/modules/smartcomm/smartcomm.routes.js"), "utf8");
/** The routes the key opens are a router of their own, under /held-call. */
const served = (method: string, url: string) => {
  const asked = url.replace("/api/tenant/smartcomm", "").replace(/\?.*$/, "").replace("/c1", "/:id");
  const [router, route] = asked.startsWith("/held-call") ? ["heldCall", asked.slice("/held-call".length) || "/"] : ["router", asked];
  return routes.includes(`${router}.${method.toLowerCase()}("${route}"`);
};

afterEach(() => vi.unstubAllGlobals());

async function askedFor(ask: () => Promise<unknown>) {
  const sent: Array<{ url: string; init: RequestInit }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), init });
    return new Response(JSON.stringify({ data: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  await ask();
  expect(sent).toHaveLength(1);
  return sent[0];
}

const BOTH: Array<[string, (key: string | null) => Promise<unknown>]> = [
  ["hang up", (key) => hangupCall("c1", key)],
  ["state", (key) => getCallState("c1", key)],
  ["beat", (key) => reportCallAlive("c1", key)],
  ["failure", (key) => reportCallFailure("c1", { reason: "network" }, key)],
  ["take up again", (key) => rejoinCall("c1", "a-page-of-mine", key)],
  ["hold", (key) => holdCall("c1", "me", key)],
  ["back from a hold", (key) => resumeCall("c1", key)],
  ["out of view", (key) => reportCallView("c1", { out: true }, key)],
];

describe("a call's requests reach a route the server has", () => {
  it.each(BOTH)("%s, by id and by the call's key", async (_what, ask) => {
    for (const key of [null, "key-1"]) {
      const { url, init } = await askedFor(() => ask(key));
      expect(served(init.method ?? "GET", url), `${init.method ?? "GET"} ${url}`).toBe(true);
      expect(url.includes("/c1")).toBe(key === null);
      expect(new Headers(init.headers).get("Authorization") === "Bearer key-1").toBe(key !== null);
    }
  });

  it("Hold and Answer, and the switch between two calls", async () => {
    const answer = await askedFor(() => acceptCall("c1", { hold: true }));
    expect(served("POST", answer.url)).toBe(true);
    expect(JSON.parse(String(answer.init.body))).toEqual({ hold: true, app: CALL_APP });
    expect(served("POST", (await askedFor(() => switchCall("c1"))).url)).toBe(true);
  });

  it("the caller's recording choice, both ways", async () => {
    for (const on of [true, false]) {
      const { url, init } = await askedFor(() => setCallRecording("c1", on));
      expect(served("POST", url)).toBe(true);
      expect(JSON.parse(String(init.body))).toEqual({ on });
    }
  });

  it("every way into a call says how new the page is", async () => {
    for (const ask of [() => dialCall("g1"), () => acceptCall("c1"), () => rejoinCall("c1", "d1")]) {
      const { url, init } = await askedFor(ask);
      expect(JSON.parse(String(init.body)), url).toMatchObject({ app: CALL_APP });
    }
  });

  it("what a page says when it may be frozen a moment later outlives it", async () => {
    expect((await askedFor(() => reportCallView("c1", { out: true }))).init.keepalive).toBe(true);
    expect((await askedFor(() => holdCall("c1", "me"))).init.keepalive).toBe(true);
  });
});

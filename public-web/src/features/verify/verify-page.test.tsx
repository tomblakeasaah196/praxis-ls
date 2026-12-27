import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { VerifyPage } from "./verify-page";
import { en, fr } from "./verify-copy";
import { setLang } from "@/lib/i18n";

/**
 * SIG-01: a signed paper that was corrected. Its code still opens, says it was
 * genuinely signed, and names the version that took its place: never the green
 * answer, and never "withdrawn".
 */

const REPLACED = {
  status: "REPLACED",
  replaced: { at: "2026-12-26T09:30:00Z", by_version: 2 },
  language: "en",
  verdicts: [],
  signature: {
    verify_code: "ABCD-EFGH-JKMN", doc_type: "TRANSIT_ORDER", content_hash_short: "a1b2c3d4", revoked_at: null, revoke_reason: null, card: null,
    signed: {
      name: "Awa Ndongo", role: "Director", party: "INTERNAL", identity_source: "SESSION", identity_words: "Confirmed by an account.",
      method: "Electronic signature", reason: null, signed_at: "2026-12-20T09:00:00Z", ip: "10.0.x.x", device: "Chrome",
    },
  },
  as_signed: { doc_type: "TRANSIT_ORDER", title: "Transit Order TRO-1", fields: [], detail: null },
  changes: [],
  issuer: null,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setLang("en");
});

describe("the check page of a corrected paper", () => {
  it.each([
    ["en", en, /26 December 2026/],
    ["fr", fr, /26 décembre 2026/],
  ] as const)("says it was replaced, by which version and when (%s)", async (lang, words, date) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: REPLACED }), { status: 200, headers: { "Content-Type": "application/json" } })));
    render(
      <MemoryRouter initialEntries={[`/v/ABCDEFGHJKMN?lang=${lang}`]}>
        <Routes>
          <Route path="/v/:code" element={<VerifyPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText(words.replacedTitle)).toBeTruthy();
    expect(screen.getByText(date)).toBeTruthy();
    expect(screen.getByText(words.replacedBy).parentElement?.textContent).toContain(`${words.replacedVersion} 2`);
    expect(screen.queryByText(words.validTitle)).toBeNull();
    expect(screen.queryByText(words.revokedTitle)).toBeNull();
  });
});

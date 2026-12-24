/**
 * One language per person, on every device and in every email
 * (lib/language-sync.ts, owner 23/12/2026). What is pinned is who wins on
 * sign-in, and that a choice made offline is saved later rather than lost.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./preferences", () => ({ fetchLanguagePref: vi.fn(), saveLanguagePref: vi.fn() }));

import i18n, { LANG_KEY, bindLanguageOwner, chosenLang, setLang } from "./i18n";
import { chooseLanguage, syncLanguage } from "./language-sync";
import { fetchLanguagePref, saveLanguagePref } from "./preferences";
import { queryClient, TENANT_KEY } from "./query-client";

const USER = "u-1";
const fetchPref = vi.mocked(fetchLanguagePref);
const savePref = vi.mocked(saveLanguagePref);
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
  fetchPref.mockResolvedValue(null);
  savePref.mockResolvedValue(undefined as never);
  bindLanguageOwner(USER);
});

describe("the top-bar switch", () => {
  it("changes the app at once and saves the choice to the account", async () => {
    chooseLanguage(USER, "fr");
    expect(i18n.language).toBe("fr");
    await settle();
    expect(savePref).toHaveBeenCalledWith("fr");
    expect(window.localStorage.getItem(`${LANG_KEY}.${USER}.unsaved`)).toBeNull();
  });

  it("reads what is on screen again once the account has the choice, and not before", async () => {
    const again = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue(undefined);
    let saved: () => void = () => undefined;
    savePref.mockReturnValueOnce(new Promise<never>((r) => { saved = r as () => void; }));
    chooseLanguage(USER, "fr");
    await settle();
    expect(again).not.toHaveBeenCalled();
    saved();
    await settle();
    expect(again).toHaveBeenCalledWith({ queryKey: [TENANT_KEY] });
    again.mockRestore();
  });

  it("keeps a choice made offline and saves it at the next sign-in, over the account's older one", async () => {
    savePref.mockRejectedValueOnce(new Error("offline"));
    chooseLanguage(USER, "fr");
    await settle();
    expect(chosenLang(USER)).toBe("fr");
    fetchPref.mockResolvedValue("en");
    await syncLanguage(USER);
    expect(i18n.language).toBe("fr");
    expect(savePref).toHaveBeenLastCalledWith("fr");
  });
});

describe("on sign-in", () => {
  it("follows the account on a new device", async () => {
    fetchPref.mockResolvedValue("fr");
    await syncLanguage(USER);
    expect(i18n.language).toBe("fr");
    expect(savePref).not.toHaveBeenCalled();
  });

  it("carries over a choice this browser made before choices were saved", async () => {
    setLang("fr");
    await syncLanguage(USER);
    expect(savePref).toHaveBeenCalledWith("fr");
  });

  it("does nothing for somebody who never chose", async () => {
    await syncLanguage(USER);
    expect(savePref).not.toHaveBeenCalled();
  });

  it("never undoes a switch made while the account was being asked", async () => {
    let answer: (v: "en" | "fr" | null) => void = () => undefined;
    fetchPref.mockReturnValue(new Promise((r) => { answer = r; }));
    const syncing = syncLanguage(USER);
    chooseLanguage(USER, "fr");
    answer("en");
    await syncing;
    expect(i18n.language).toBe("fr");
  });
});

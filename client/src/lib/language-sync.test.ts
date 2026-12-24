/**
 * One language per person, on every device and in every email
 * (lib/language-sync.ts, owner 23/12/2026), and the company's language before
 * anybody picks one (owner, 24/12/2026). What is pinned is who wins on sign-in,
 * and that a choice made offline is saved later rather than lost.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./preferences", () => ({ fetchLanguagePref: vi.fn(), saveLanguagePref: vi.fn() }));

import i18n, { LANG_KEY, bindLanguageOwner, chosenLang, detectLang, pickSignInLang, setCompanyLang, setLang, type Lang } from "./i18n";
import { chooseLanguage, syncLanguage } from "./language-sync";
import { fetchLanguagePref, saveLanguagePref } from "./preferences";

const USER = "u-1";
const fetchPref = vi.mocked(fetchLanguagePref);
const savePref = vi.mocked(saveLanguagePref);
const settle = () => new Promise((r) => setTimeout(r, 0));
/** What the server answers: what they picked, and where they start. */
const account = (language: Lang | null, start: Lang = "en") => ({ language, start });

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.clearAllMocks();
  fetchPref.mockResolvedValue(account(null));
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

  it("keeps a choice made offline and saves it at the next sign-in, over the account's older one", async () => {
    savePref.mockRejectedValueOnce(new Error("offline"));
    chooseLanguage(USER, "fr");
    await settle();
    expect(chosenLang(USER)).toBe("fr");
    fetchPref.mockResolvedValue(account("en"));
    await syncLanguage(USER);
    expect(i18n.language).toBe("fr");
    expect(savePref).toHaveBeenLastCalledWith("fr");
  });
});

describe("on sign-in", () => {
  it("follows the account on a new device", async () => {
    fetchPref.mockResolvedValue(account("fr"));
    await syncLanguage(USER);
    expect(i18n.language).toBe("fr");
    expect(savePref).not.toHaveBeenCalled();
  });

  it("carries over a choice this browser made before choices were saved", async () => {
    setLang("fr");
    await syncLanguage(USER);
    expect(savePref).toHaveBeenCalledWith("fr");
  });

  it("puts somebody who never chose in the company's language, without calling it their choice", async () => {
    fetchPref.mockResolvedValue(account(null, "fr"));
    await syncLanguage(USER);
    expect(i18n.language).toBe("fr");
    expect(chosenLang(USER)).toBeNull();
    expect(savePref).not.toHaveBeenCalled();
    // And the next page opens in it at once, before the server is asked.
    bindLanguageOwner(null);
    bindLanguageOwner(USER);
    expect(i18n.language).toBe("fr");
  });

  it("leaves in English whoever was already using Praxis in a French company", async () => {
    setCompanyLang("fr");
    fetchPref.mockResolvedValue(account(null, "en"));
    await syncLanguage(USER);
    expect(i18n.language).toBe("en");
    expect(savePref).not.toHaveBeenCalled();
  });

  it("never undoes a switch made while the account was being asked", async () => {
    let answer: (v: ReturnType<typeof account>) => void = () => undefined;
    fetchPref.mockReturnValue(new Promise((r) => { answer = r; }));
    const syncing = syncLanguage(USER);
    chooseLanguage(USER, "fr");
    answer(account("en"));
    await syncing;
    expect(i18n.language).toBe("fr");
  });
});

describe("the sign-in page", () => {
  beforeEach(() => bindLanguageOwner(null));

  it("is in the company's language as soon as it is known, and opens in it after that", () => {
    expect(i18n.language).toBe("en");
    setCompanyLang("fr");
    expect(i18n.language).toBe("fr");
    expect(detectLang()).toBe("fr");
    setCompanyLang(undefined);
    expect(detectLang()).toBe("fr");
  });

  it("hands EN or FR pressed on it to whoever signs in, once, over the account's older choice", async () => {
    setCompanyLang("en");
    pickSignInLang("fr");
    expect(i18n.language).toBe("fr");
    fetchPref.mockResolvedValue(account("en"));
    // The app asks the account before the session is bound to it (child effects run first).
    const syncing = syncLanguage(USER);
    bindLanguageOwner(USER);
    await syncing;
    expect(i18n.language).toBe("fr");
    expect(savePref).toHaveBeenCalledWith("fr");
    // The next person on this device starts from the company's language again.
    bindLanguageOwner(null);
    expect(i18n.language).toBe("en");
  });

  it("does not inherit the language of the person before", () => {
    setCompanyLang("en");
    bindLanguageOwner(USER);
    setLang("fr");
    bindLanguageOwner(null);
    expect(i18n.language).toBe("en");
    bindLanguageOwner("u-2");
    expect(i18n.language).toBe("en");
  });

  it("does not change under somebody who is signed in", () => {
    bindLanguageOwner(USER);
    setLang("en");
    setCompanyLang("fr");
    expect(i18n.language).toBe("en");
    // The loading screen of their next page is in their language too.
    expect(detectLang()).toBe("en");
  });
});

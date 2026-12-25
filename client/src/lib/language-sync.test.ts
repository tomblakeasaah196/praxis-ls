/**
 * One language per person, on every device and in every email
 * (lib/language-sync.ts, owner 23/12/2026), and the company's language before
 * anybody picks one (owner, 24/12/2026). What is pinned is who wins on sign-in,
 * and that a choice made offline is saved later rather than lost.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./preferences", () => ({ saveLanguagePref: vi.fn() }));

import i18n, { LANG_KEY, bindLanguageOwner, chosenLang, detectLang, holdLang, pickSignInLang, setCompanyLang, setLang, type Lang } from "./i18n";
import { chooseLanguage, followAccount, followOtherWindows, languagePresses } from "./language-sync";
import { saveLanguagePref } from "./preferences";
import { queryClient, TENANT_KEY } from "./query-client";

const USER = "u-1";
const savePref = vi.mocked(saveLanguagePref);
const settle = () => new Promise((r) => setTimeout(r, 0));
/** What the server answers with a sign-in and with /auth/me: what they picked, and where they start. */
const account = (language: Lang | null, language_start: Lang = "en", user_id = USER) => ({ user_id, language, language_start });

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.clearAllMocks();
  savePref.mockResolvedValue(undefined as never);
  bindLanguageOwner(USER);
  setCompanyLang("en");
});

describe("the top-bar switch", () => {
  it("changes the app at once and saves the choice to the account", async () => {
    const before = languagePresses();
    chooseLanguage(USER, "fr");
    expect(i18n.language).toBe("fr");
    // An answer about the account asked for before this press is out of date.
    expect(languagePresses()).toBe(before + 1);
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
    followAccount(account("en"));
    expect(i18n.language).toBe("fr");
    expect(savePref).toHaveBeenLastCalledWith("fr");
  });

  it("saves two quick presses one after the other, so the account ends on the last", async () => {
    let first: () => void = () => undefined;
    savePref.mockReturnValueOnce(new Promise((done) => { first = () => done(undefined as never); }) as never);
    chooseLanguage(USER, "en");
    chooseLanguage(USER, "fr");
    await settle();
    expect(savePref.mock.calls).toEqual([["en"]]);
    first();
    await settle();
    expect(savePref.mock.calls).toEqual([["en"], ["fr"]]);
    expect(window.localStorage.getItem(`${LANG_KEY}.${USER}.unsaved`)).toBeNull();
  });

  it("saves what was pressed when the browser has no room to keep it", async () => {
    window.localStorage.setItem(`${LANG_KEY}.${USER}`, "en");
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("QuotaExceededError"); });
    try {
      chooseLanguage(USER, "fr");
      await settle();
      expect(i18n.language).toBe("fr");
      expect(savePref.mock.calls).toEqual([["fr"]]);
    } finally {
      full.mockRestore();
    }
  });

  it("never saves one person's choice under the next person's name", async () => {
    let first: () => void = () => undefined;
    savePref.mockReturnValueOnce(new Promise((done) => { first = () => done(undefined as never); }) as never);
    chooseLanguage(USER, "en");
    chooseLanguage(USER, "fr");
    bindLanguageOwner("u-2");
    first();
    await settle();
    expect(savePref).toHaveBeenCalledTimes(1);
  });
});

describe("the same person's other windows", () => {
  /** What the browser tells this window when another one writes. */
  const elsewhere = (key: string, newValue: string | null) =>
    window.dispatchEvent(new StorageEvent("storage", { key, newValue }));

  it("take the language chosen in one of them, and save nothing themselves", () => {
    const stop = followOtherWindows(USER);
    elsewhere(`${LANG_KEY}.${USER}`, "fr");
    expect(i18n.language).toBe("fr");
    expect(savePref).not.toHaveBeenCalled();
    stop();
  });

  it("read their lists again once the account has the choice, and not before", () => {
    const again = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue(undefined);
    const stop = followOtherWindows(USER);
    elsewhere(`${LANG_KEY}.${USER}.unsaved`, "1");
    elsewhere(`${LANG_KEY}.${USER}`, "fr");
    expect(again).not.toHaveBeenCalled();
    elsewhere(`${LANG_KEY}.${USER}.unsaved`, null);
    expect(again).toHaveBeenCalledWith({ queryKey: [TENANT_KEY] });
    stop();
    again.mockRestore();
  });

  it("leave somebody else's choice alone, and stop listening on sign-out", () => {
    const stop = followOtherWindows(USER);
    elsewhere(`${LANG_KEY}.u-2`, "fr");
    expect(i18n.language).toBe("en");
    stop();
    elsewhere(`${LANG_KEY}.${USER}`, "fr");
    expect(i18n.language).toBe("en");
  });
});

describe("on sign-in", () => {
  beforeEach(() => bindLanguageOwner(null));

  it("follows the account on a new device", () => {
    followAccount(account("fr"));
    expect(i18n.language).toBe("fr");
    expect(savePref).not.toHaveBeenCalled();
  });

  it("carries over a choice this browser made before choices were saved", () => {
    bindLanguageOwner(USER);
    setLang("fr");
    followAccount(account(null));
    expect(i18n.language).toBe("fr");
    expect(savePref).toHaveBeenCalledWith("fr");
  });

  it("puts somebody who never chose in the company's language, without calling it their choice", () => {
    followAccount(account(null, "fr"));
    expect(i18n.language).toBe("fr");
    expect(chosenLang(USER)).toBeNull();
    expect(savePref).not.toHaveBeenCalled();
    // And the next page opens in it at once, before the server is asked.
    bindLanguageOwner(null);
    bindLanguageOwner(USER);
    expect(i18n.language).toBe("fr");
  });

  it("leaves in English whoever was already using Praxis in a French company", () => {
    setCompanyLang("fr");
    followAccount(account(null, "en"));
    expect(i18n.language).toBe("en");
    expect(savePref).not.toHaveBeenCalled();
  });

  it("keeps them in English while the account has not answered yet, and when it never does", () => {
    setCompanyLang("fr");
    bindLanguageOwner(USER);
    expect(i18n.language).toBe("en");
  });

  it("does not guess when the server is from before it said the language", () => {
    pickSignInLang("fr");
    followAccount({ user_id: USER });
    expect(i18n.language).toBe("fr");
    expect(savePref).not.toHaveBeenCalled();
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

  it("makes EN or FR pressed on it the choice of whoever signs in and never made one", () => {
    pickSignInLang("fr");
    expect(i18n.language).toBe("fr");
    followAccount(account(null, "en"));
    expect(i18n.language).toBe("fr");
    expect(savePref).toHaveBeenCalledWith("fr");
    // The next person on this device starts from the company's language again.
    bindLanguageOwner(null);
    expect(i18n.language).toBe("en");
  });

  it("never changes the language an account already has, and does not wait there for the next person", () => {
    pickSignInLang("fr");
    followAccount(account("en"));
    expect(i18n.language).toBe("en");
    expect(chosenLang(USER)).toBe("en");
    expect(savePref).not.toHaveBeenCalled();
    bindLanguageOwner(null);
    followAccount(account(null, "en", "u-2"));
    expect(i18n.language).toBe("en");
  });

  it("forgets a press nobody signed in after: whoever comes next made no choice", () => {
    const now = vi.spyOn(Date, "now");
    pickSignInLang("fr");
    now.mockReturnValue(Date.now() + 11 * 60_000);
    try {
      followAccount(account(null, "en"));
      expect(i18n.language).toBe("en");
      expect(chosenLang(USER)).toBeNull();
      expect(savePref).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
    }
  });

  it("never wins over what they had picked in this browser themselves", () => {
    bindLanguageOwner(USER);
    setLang("en");
    bindLanguageOwner(null);
    pickSignInLang("fr");
    followAccount(account(null, "en"));
    expect(i18n.language).toBe("en");
    expect(savePref).toHaveBeenCalledWith("en");
  });

  it("does not inherit the language of the person before", () => {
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

/** The public signing page: its signer reads English, the company that sent it works in French. */
describe("a page in a language of its own", () => {
  it("keeps it when the company's look arrives late, and gives the app back its own", () => {
    bindLanguageOwner(null);
    const leave = holdLang("en");
    setCompanyLang("fr");
    expect(i18n.language).toBe("en");
    leave();
    expect(i18n.language).toBe("fr");
  });

  it("keeps it when an account answers while it is open", () => {
    const leave = holdLang("fr");
    followAccount(account("en"));
    expect(i18n.language).toBe("fr");
    leave();
    expect(i18n.language).toBe("en");
  });
});

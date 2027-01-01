import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV_ELSEWHERE_EVENT, tokenStore } from "./token-store";

/**
 * The refresh token is the one value every tab of the workspace listens to.
 * A `storage` event for it with no value tells every other tab "the session
 * ended" and makes it lock (auth-context). So rotating the token must never
 * pass through "no value": a refresh in one tab used to remove the key and
 * then set it, every other tab locked on the removal, and two open tabs
 * knocked each other between the lock screen and the app without end.
 */
describe("the shared refresh token", () => {
  const KEY = tokenStore.REFRESH_KEY;
  let removed: string[];
  let written: Array<[string, string]>;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    removed = [];
    written = [];
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, k: string) {
      if (this === localStorage) removed.push(k);
      delete (this as unknown as Record<string, string>)[k];
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
      if (this === localStorage) written.push([k, v]);
      (this as unknown as Record<string, string>)[k] = String(v);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is written over when it rotates, never removed first", () => {
    tokenStore.setRefresh("first");
    removed.length = 0;
    written.length = 0;

    tokenStore.setRefresh("rotated");

    expect(removed).not.toContain(KEY);
    expect(written).toEqual([[KEY, "rotated"]]);
  });

  it("is removed only when the session really ends", () => {
    tokenStore.setRefresh("first");
    removed.length = 0;
    tokenStore.setRefresh(null);
    expect(removed).toContain(KEY);
  });

  it("still clears the token an older build left in this tab's own storage", () => {
    tokenStore.setRefresh("rotated");
    expect(sessionStorage.removeItem).toHaveBeenCalledWith(KEY);
  });
});

/**
 * Live QA-7, 08/12/2026: TEST or LIVE is one key shared by every window of the
 * origin, the installed app included. The owner switched the app to LIVE while
 * a Chrome tab sat on TEST; the tab kept its TEST banner and sent everything to
 * LIVE. A window must keep sending the environment its banner shows.
 */
describe("TEST or LIVE switched in another window", () => {
  function otherWindowSwitches(from: string | null, to: string) {
    localStorage.setItem("praxis.env", to);
    window.dispatchEvent(
      new StorageEvent("storage", { key: "praxis.env", oldValue: from, newValue: to, storageArea: localStorage }),
    );
  }

  beforeEach(() => {
    localStorage.clear();
    tokenStore.setEnv("sandbox");
  });
  afterEach(() => {
    tokenStore.setEnv("live");
    localStorage.clear();
  });

  it("keeps sending this window's environment, not the other window's", () => {
    expect(tokenStore.getEnv()).toBe("sandbox");
    otherWindowSwitches("sandbox", "live");
    expect(localStorage.getItem("praxis.env")).toBe("live");
    expect(tokenStore.getEnv()).toBe("sandbox");
  });

  it("says so, naming both environments", () => {
    const heard: Array<{ ours: string; theirs: string }> = [];
    const on = (e: Event) => heard.push((e as CustomEvent).detail);
    window.addEventListener(ENV_ELSEWHERE_EVENT, on);
    otherWindowSwitches("sandbox", "live");
    window.removeEventListener(ENV_ELSEWHERE_EVENT, on);
    expect(heard).toEqual([{ ours: "sandbox", theirs: "live" }]);
  });

  it("stays pinned through a second switch elsewhere", () => {
    otherWindowSwitches("sandbox", "live");
    otherWindowSwitches("live", "sandbox");
    otherWindowSwitches("sandbox", "live");
    expect(tokenStore.getEnv()).toBe("sandbox");
  });

  it("follows this window's own switch", () => {
    otherWindowSwitches("sandbox", "live");
    tokenStore.setEnv("live");
    expect(tokenStore.getEnv()).toBe("live");
  });

  it("ignores other keys", () => {
    window.dispatchEvent(
      new StorageEvent("storage", { key: "praxis.refresh", oldValue: "a", newValue: "b", storageArea: localStorage }),
    );
    expect(tokenStore.getEnv()).toBe("sandbox");
  });
});

/**
 * APP-23: a reload, which is also what an app update ends in, read the key every
 * window shares. A window showing TEST came back on LIVE without a word once
 * another window had switched, and test data could be typed into the real books.
 *
 * A reload is a new copy of this module over the same storage. A NEW window is
 * the same with a sessionStorage of its own, which starts empty.
 */
describe("TEST or LIVE after a reload or an update", () => {
  async function reloaded() {
    vi.resetModules();
    return (await import("./token-store")).tokenStore;
  }
  async function newWindow() {
    sessionStorage.clear();
    return reloaded();
  }
  /** Another window wrote the shared key, whether or not this one heard of it. */
  const elsewhere = (to: string) => localStorage.setItem("praxis.env", to);

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("a window on TEST is still on TEST after another window switched to LIVE", async () => {
    (await newWindow()).setEnv("sandbox");
    elsewhere("live");
    expect((await reloaded()).getEnv()).toBe("sandbox");
    // And however many updates follow.
    expect((await reloaded()).getEnv()).toBe("sandbox");
  });

  it("so is one that only ever OPENED on TEST, and never pressed the switch", async () => {
    elsewhere("sandbox");
    expect((await newWindow()).getEnv()).toBe("sandbox");
    elsewhere("live");
    expect((await reloaded()).getEnv()).toBe("sandbox");
  });

  it("a window on LIVE stays on LIVE the same way", async () => {
    expect((await newWindow()).getEnv()).toBe("live");
    elsewhere("sandbox");
    expect((await reloaded()).getEnv()).toBe("live");
  });

  it("this window sends what it shows even before it hears of the other's switch", async () => {
    const store = await newWindow();
    store.setEnv("sandbox");
    elsewhere("live");
    expect(store.getEnv()).toBe("sandbox");
  });

  it("this window's own switch is what the next page opens in", async () => {
    (await newWindow()).setEnv("sandbox");
    (await reloaded()).setEnv("live");
    expect((await reloaded()).getEnv()).toBe("live");
  });

  it("a new window opens in the last one chosen anywhere, and in LIVE when there is none", async () => {
    expect((await newWindow()).getEnv()).toBe("live");
    (await newWindow()).setEnv("sandbox");
    expect((await newWindow()).getEnv()).toBe("sandbox");
    elsewhere("live");
    expect((await newWindow()).getEnv()).toBe("live");
  });

  it("the end of the session forgets it: the next sign-in here starts like a new window", async () => {
    const store = await newWindow();
    store.setEnv("sandbox");
    localStorage.removeItem("praxis.env"); // clearSessionKeepDevice, at sign-out
    store.forgetEnv();
    expect(store.getEnv()).toBe("live");
    expect((await reloaded()).getEnv()).toBe("live");
  });

  it("locking the screen does not: tokens go, TEST stays", async () => {
    const store = await newWindow();
    store.setEnv("sandbox");
    elsewhere("live");
    store.clear();
    expect(store.getEnv()).toBe("sandbox");
    expect((await reloaded()).getEnv()).toBe("sandbox");
  });

  it("a browser that refuses storage still keeps the choice while the page is open", async () => {
    const store = await newWindow();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    store.setEnv("sandbox");
    expect(store.getEnv()).toBe("sandbox");
  });
});

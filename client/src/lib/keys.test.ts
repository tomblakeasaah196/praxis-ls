import { afterEach, describe, expect, it, vi } from "vitest";
import { isApple, searchKeys } from "./keys";

const on = (platform: string) => vi.spyOn(window.navigator, "platform", "get").mockReturnValue(platform);

describe("the keys as this computer writes them", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(["Win32", "Linux x86_64"])("says Ctrl+K on %s", (platform) => {
    on(platform);
    expect(isApple()).toBe(false);
    expect(searchKeys()).toBe("Ctrl+K");
  });

  it.each(["MacIntel", "iPhone", "iPad"])("says ⌘K on %s", (platform) => {
    on(platform);
    expect(isApple()).toBe(true);
    expect(searchKeys()).toBe("⌘K");
  });
});

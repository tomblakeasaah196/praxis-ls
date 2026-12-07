import { describe, expect, it } from "vitest";
import { KINDS, LIMIT, STATE_LABEL, clock, kindOf } from "./help-videos";

const names = { video: "p1-first-steps.mp4", captions_en: "p1-first-steps.en.vtt", captions_fr: "p1-first-steps.fr.vtt", poster: "p1-first-steps.jpg" };
const f = (name: string) => new File(["x"], name);

describe("the Help Videos screen's helpers", () => {
  it("names every state as the Help Center does, in Title Case", () => {
    expect(Object.values(STATE_LABEL).map((s) => s.label)).toEqual(["No File", "Draft", "Published", "Needs New File", "Not In This Release"]);
  });

  it("knows each of the four files by the manifest's name first, then by its extension", () => {
    expect(kindOf(f("p1-first-steps.mp4"), names)).toBe("video");
    expect(kindOf(f("P1-First-Steps.FR.vtt"), names)).toBe("captions_fr");
    expect(kindOf(f("p1-first-steps.jpg"), names)).toBe("poster");
    expect(kindOf(f("other.en.vtt"), null)).toBe("captions_en");
    expect(kindOf(f("cover.png"), null)).toBe("poster");
    expect(kindOf(f("notes.txt"), names)).toBeNull();
    // A .vtt with no language cannot be guessed: it is refused, not filed as English.
    expect(kindOf(f("captions.vtt"), null)).toBeNull();
  });

  it("holds the same limits as the server: 100 MB for the video", () => {
    expect(KINDS).toHaveLength(4);
    expect(LIMIT.video).toBe(100 * 1024 * 1024);
    expect(LIMIT.captions_en).toBe(2 * 1024 * 1024);
  });

  it("prints a length as minutes and seconds", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(134.9)).toBe("2:14"); // floored, as the player prints a moment
    expect(clock(null)).toBe("");
  });
});

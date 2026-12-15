/**
 * The reconciliation statement's name follows the reader's language: the English
 * build printed the French "État de rapprochement" as a section title, and its
 * button was in sentence case (Master Data money chapter, 15/12/2026).
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import i18n, { tr } from "@/lib/i18n";

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("reconciliation statement words", () => {
  const src = fs.readFileSync(path.join(__dirname, "reconciliation-tab.tsx"), "utf8");

  it("names it in English in the source, Title Case on the button", () => {
    expect(src).not.toMatch(/tr\("État de rapprochement"\)/);
    expect(src).toMatch(/tr\("Reconciliation Statement"\)/);
    expect(src).toMatch(/tr\("Build Reconciliation"\)/);
  });

  it("keeps the French name in the French build", async () => {
    await i18n.changeLanguage("fr");
    expect(tr("Reconciliation Statement")).toBe("État de rapprochement");
    expect(tr("Build Reconciliation")).toBe("Établir le rapprochement");
  });
});

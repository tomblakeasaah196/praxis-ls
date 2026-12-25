/** Three pages are headed with the menu's name for them, and the same words keep their other meaning elsewhere. */
import { readFileSync } from "node:fs";
import { afterEach, expect, it } from "vitest";
import { AREAS } from "@/app/layout/areas";
import registry from "@/app/screen-registry.json";
import i18n, { menuName, tr } from "./i18n";

afterEach(() => void i18n.changeLanguage("en"));

it.each([
  ["Statements", "États financiers", "/accounting/statements", "finance/statements.tsx"],
  ["Transfers", "Virements", "/treasury/transfers", "finance/treasury-transfers.tsx"],
  ["Website Pages", "Pages du site", "/settings/website", "settings/website-pages.tsx"],
])("%s is headed « %s », as in the menu and in ⌘K", async (label, french, route, file) => {
  expect(menuName(label)).toBe(label);
  await i18n.changeLanguage("fr");
  expect(menuName(label)).toBe(french);
  expect(JSON.stringify(registry)).toContain(`"title":"${label}","route":"${route}"`);
  const [entry] = JSON.stringify(registry).split(`"title":"${label}","route":"${route}"`).slice(1);
  expect(entry.match(/"title_fr":"([^"]+)"/)?.[1]).toBe(french);
  expect(readFileSync(`src/features/${file}`, "utf8")).toContain(`title={menuName("${label}")}`);
});

it("⌘K says every page and area as the menu does", async () => {
  await i18n.changeLanguage("fr");
  const inMenu = new Set(AREAS.flatMap((a) => [a.label, ...a.sections.map((s) => s.label)]));
  const found = JSON.stringify(registry).matchAll(/"title":"([^"]+)","route":"[^"]+"[^{}]*?"title_fr":"([^"]+)"/g);
  const named = [...found].filter(([, title]) => inMenu.has(title));
  expect(named.length).toBeGreaterThan(50);
  expect(named.filter(([, title, french]) => french !== menuName(title)).map(([, title, french]) => `${title}: ${french}`)).toEqual([]);
  expect(tr("Sales & CRM")).toBe(menuName("Sales & CRM"));
});

it("a bank account's statements stay « Relevés »", async () => {
  await i18n.changeLanguage("fr");
  expect(tr("Statements")).toBe("Relevés");
});

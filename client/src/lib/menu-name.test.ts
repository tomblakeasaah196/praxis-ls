/** Three pages are headed with the menu's name for them, and the same words keep their other meaning elsewhere. */
import { readFileSync } from "node:fs";
import { afterEach, expect, it } from "vitest";
import { AREAS, sectionRoute } from "@/app/layout/areas";
import registry from "@/app/screen-registry.json";
import { friendlyModule } from "./format";
import i18n, { menuName, sectionT, tr, trc } from "./i18n";

afterEach(() => void i18n.changeLanguage("en"));

it.each([
  ["Statements", "États financiers", "/accounting/statements", "finance/statements.tsx"],
  ["Transfers", "Virements internes", "/treasury/transfers", "finance/treasury-transfers.tsx"],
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
  // A section's page reads as its own tab does, which may not be its area's name: "Costing" is both.
  const tabs = new Set(AREAS.flatMap((a) => a.sections.map((s) => `${sectionRoute(a, s)} ${s.label}`)));
  const menuSays = (route: string, title: string) =>
    tabs.has(`${route} ${title}`) ? sectionT((k, o) => String(i18n.t(k, o)), title) : menuName(title);
  const found = JSON.stringify(registry).matchAll(/"title":"([^"]+)","route":"([^"]+)"[^{}]*?"title_fr":"([^"]+)"/g);
  const named = [...found].filter(([, title]) => inMenu.has(title));
  expect(named.length).toBeGreaterThan(50);
  expect(named.filter(([, title, route, french]) => french !== menuSays(route, title)).map(([, title, , french]) => `${title}: ${french}`)).toEqual([]);
  expect(tr("Sales & CRM")).toBe(menuName("Sales & CRM"));
});

it("the Costing area is « Coûts » and its first tab, the list, is « Chiffrages »", async () => {
  const t = (k: string, o?: { defaultValue?: string }) => String(i18n.t(k, o));
  expect(sectionT(t, "Costing")).toBe("Costing");
  await i18n.changeLanguage("fr");
  expect(menuName("Costing")).toBe("Coûts");
  expect(sectionT(t, "Costing")).toBe("Chiffrages");
  expect(sectionT(t, "Cost Tracking")).toBe(menuName("Cost Tracking"));
});

it("the fleet's Dispatch has one French name, the menu's", async () => {
  await i18n.changeLanguage("fr");
  expect(menuName("Dispatch")).toBe("Affectation des véhicules");
  for (const said of [tr("Dispatch"), trc("Dispatch", "fleet"), friendlyModule("MOD-42")]) expect(said).toBe(menuName("Dispatch"));
});

it("a bank account's statements stay « Relevés »", async () => {
  await i18n.changeLanguage("fr");
  expect(tr("Statements")).toBe("Relevés");
});

/**
 * `/costing/tracking` opened the costing list without a word (01/01/2027): the
 * hub shows its first tab for a section it does not have. The tab is Cost
 * Tracking, at `/costing/cost-tracking`.
 *
 * Read out of app.tsx, like the addresses of Empower that moved
 * (features/hr/empower-lean-redirects.test.tsx).
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { AREAS } from "@/app/layout/areas";
import registry from "@/app/screen-registry.json";

const here = path.dirname(fileURLToPath(import.meta.url));
const appSource = fs.readFileSync(path.join(here, "../../app/app.tsx"), "utf8").replace(/\s+/g, " ");

it("/costing/tracking opens Cost Tracking, never the costing list", () => {
  expect(appSource).toContain('path="costing/tracking" element={<KeepQueryRedirect to="/costing/cost-tracking" />}');
  expect(registry.redirects).toContainEqual(expect.objectContaining({ route: "/costing/tracking", to: "/costing/cost-tracking" }));
  expect(AREAS.find((a) => a.key === "costing")!.sections.map((s) => s.key)).toContain("cost-tracking");
});

import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * The console's first test suite (My Security and the Quick PIN sign-in,
 * 3 Dec 2026). CI runs it through `npm run test --if-present`, which this app
 * skipped until now for want of a `test` script.
 *
 * Separate from vite.config.ts on purpose, as in the client: that file carries
 * the PWA plugin, which should not run for tests.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(dirname, "src"),
      // Written by the PWA plugin at build time, so it needs a stand-in here.
      "virtual:pwa-register": path.resolve(dirname, "src/test/stubs/pwa-register.ts"),
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
    // Day-first dates read the same on every machine.
    env: { TZ: "UTC" },
  },
});

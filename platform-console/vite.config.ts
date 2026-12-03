import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import path from "node:path";

// The console is served at the ROOT of the admin host in production, so base "/".
// Dev: `npm run dev` runs Vite on :5174 and proxies /api to the Node API. Platform
// routes ignore the Host header (they're not tenant-scoped), so — unlike the tenant
// client — no Host rewrite is needed here.
const API_TARGET = process.env.VITE_API_TARGET || "http://localhost:8080";

export default defineConfig({
  base: "/",
  plugins: [
    react(),
    // The console is an installable app (owner, 3 Dec 2026), chiefly so it can
    // show alerts on a phone. One origin (the admin host), so the manifest is
    // static, unlike the tenant app's per-tenant manifest.
    VitePWA({
      // "prompt": a console must not reload itself under someone mid-restore.
      // src/lib/pwa.ts registers the worker and offers Reload when a deploy lands.
      registerType: "prompt",
      injectRegister: false,
      includeAssets: [
        "favicon.svg",
        "favicon.ico",
        "icons/praxis-ls-apple-touch-180.png",
        "icons/praxis-ls-badge-96.png",
      ],
      manifest: {
        // One name everywhere, under the phone icon too (owner, 3 Dec 2026).
        name: "Praxis LS Admin",
        short_name: "Praxis LS Admin",
        description: "Run and monitor Praxis LS.",
        id: "/",
        start_url: "/#/overview",
        scope: "/",
        display: "standalone",
        orientation: "any",
        background_color: "#f3f4f6",
        theme_color: "#ffffff",
        // The Praxis LS cube, rendered from icons-src/praxis-ls-mark.svg by
        // scripts/generate-console-icons.js (which says what each file is for).
        // "any" on a white rounded square for Windows and desktop; "maskable"
        // full-bleed for Android, which cuts its own shape; "monochrome" for
        // Android's themed icons. The sizes match ANY_SIZES in that script.
        icons: [
          ...[48, 72, 96, 128, 144, 192, 256, 384, 512].map((n) => ({
            src: `/icons/praxis-ls-${n}.png`,
            sizes: `${n}x${n}`,
            type: "image/png",
            purpose: "any",
          })),
          { src: "/icons/praxis-ls-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
          { src: "/icons/praxis-ls-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
          { src: "/icons/praxis-ls-monochrome-512.png", sizes: "512x512", type: "image/png", purpose: "monochrome" },
        ],
      },
      workbox: {
        // The push and notification-click handlers (public/push-handler.js).
        importScripts: ["/push-handler.js"],
        globPatterns: ["**/*.{js,css,html,woff2,webp,png,svg,ico}"],
        // Only the latin font subsets: the others are never needed for English
        // and French, and precaching them would download every script up front.
        // public/email/ is the alert emails' logo, fetched by mail apps, never by
        // the console: no reason for every installed console to download it.
        globIgnores: ["**/*-{cyrillic,cyrillic-ext,greek,greek-ext,vietnamese}-*.woff2", "email/**"],
        // Hash routing: every screen is index.html, and the API is never cached.
        navigateFallback: "/index.html",
        // /watch/ is the ops server's watch service (doc/OPS_ADMIN_CONSOLE.md).
        navigateFallbackDenylist: [/^\/api\//, /^\/socket\.io\//, /^\/watch\//],
        clientsClaim: true,
        cleanupOutdatedCaches: true,
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  server: {
    port: 5174,
    proxy: {
      "/api": { target: API_TARGET, changeOrigin: true },
      // Socket.IO — Error Command Center live feed (spec §2.1).
      //
      // WITHOUT THIS ENTRY THE FEED IS PERMANENTLY DEGRADED IN DEV, and it
      // fails in a way that looks like working software: the console dials
      // ws://localhost:5174/socket.io, Vite has no socket.io server, the
      // handshake is refused, and useErrorStream does exactly what it was
      // designed to do — falls back to polling and shows "📡 Polling". Nothing
      // is red. Acceptance criteria #1 and #8 are both quietly unmet, and the
      // one thing anyone would have tested to prove realtime works (open the
      // page, fire an error, watch it appear) still passes, ten seconds late.
      //
      // `ws: true` is the whole point: socket.io's first request is HTTP
      // polling but it upgrades, and a proxy that forwards the GET without
      // handling the Upgrade header connects once and then drops.
      "/socket.io": { target: API_TARGET, changeOrigin: true, ws: true },
    },
  },
  build: { outDir: "dist", emptyOutDir: true },
});

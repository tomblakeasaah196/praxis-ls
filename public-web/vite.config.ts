import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { sharedDeep } from "./config/shared-deep";

/**
 * Dev proxy: the app calls `/api/*` and `/media/*`, Vite forwards to the Node
 * API. `changeOrigin` + the Host header rewrite make TENANT resolution work
 * locally without editing your hosts file — the backend picks the tenant from
 * `Host` (doc/SETUP.md), and every route in this app is tenant-scoped
 * (`/api/tenant/public/…`, `/api/tenant/portal/…`).
 *
 * Identical mechanism to `client/vite.config.ts`, deliberately: the same
 * `VITE_TENANT_HOST` you already provisioned works for both apps, so a dev
 * running the ERP and this site side by side sees the same tenant.
 */
const API_TARGET = process.env.VITE_API_TARGET || "http://localhost:8080";

/**
 * Extra hostnames `vite dev`/`vite preview` may answer to, comma-separated.
 *
 * Vite rejects a request whose `Host` is not localhost or an IP, and a check-out
 * reached through a proxy or a tunnel — a review environment, an agent sandbox —
 * presents some other hostname, so the dev server answers 403 and the app looks
 * broken when nothing is wrong with the app. Default is unchanged (nothing
 * extra), because that check exists to stop DNS rebinding against a dev server
 * that can read the tenant database through its proxy.
 */
const ALLOWED_HOSTS = (process.env.VITE_ALLOWED_HOSTS || "")
  .split(",")
  .map((h) => h.trim())
  .filter(Boolean);
const TENANT_HOST = process.env.VITE_TENANT_HOST || "smartls.praxisls.com";
/** `@praxis/shared/<module>` by deep path — see config/shared-deep.ts. */
const shared = sharedDeep(__dirname);

/**
 * Chrome 80 to 90 breaks on `f?.(...a, b)`: an optional call where something
 * follows a spread. It is the only reason not to send `?.` to them (see
 * `esbuild` below), so a build that holds one stops and says where.
 */
function spreadInOptionalCall(): Plugin {
  type Node = { type?: string; optional?: boolean; callee?: Node; object?: Node; arguments?: Node[] };
  const optional = (n?: Node): boolean => !!n && (n.optional === true || optional(n.callee || n.object));
  const look = (n: Node): boolean =>
    (n.type === "CallExpression" && !!n.arguments?.slice(0, -1).some((a) => a.type === "SpreadElement") && optional(n)) ||
    Object.values(n).some((v) => !!v && typeof v === "object" && look(v as Node));
  return {
    name: "spread-in-optional-call",
    apply: "build",
    renderChunk(code, chunk) {
      if (look(this.parse(code) as Node)) {
        this.error(`${chunk.name}: an optional call passes something after a spread, f?.(...a, b). Chrome 80 to 90 breaks on it: test for f first.`);
      }
      return null;
    },
  };
}

export default defineConfig({
  // Mounted at the ROOT of the tenant host and served for /public/* and
  // /portal/* only (see the note on the mount in src/server.js), so asset URLs
  // stay absolute-from-root. A build copied to a subpath would need base set.
  base: "/",
  plugins: [react(), spreadInOptionalCall()],
  resolve: { alias: { "@": path.resolve(__dirname, "src"), ...shared.alias } },
  optimizeDeps: { include: shared.optimizeInclude },
  server: {
    // 5173 is client, 5174 is platform-console.
    port: 5175,
    host: "0.0.0.0",
    ...(ALLOWED_HOSTS.length ? { allowedHosts: ALLOWED_HOSTS } : {}),
    proxy: {
      "/api": {
        target: API_TARGET,
        changeOrigin: true,
        headers: { Host: TENANT_HOST },
      },
      // Tenant brand media — the logo, the marketing cover images.
      "/media": {
        target: API_TARGET,
        changeOrigin: true,
        headers: { Host: TENANT_HOST },
      },
    },
  },
  preview: {
    port: 4173,
    host: "0.0.0.0",
    ...(ALLOWED_HOSTS.length ? { allowedHosts: ALLOWED_HOSTS } : {}),
  },
  /**
   * `a?.b` is sent as it is written. Vite's own target names Chrome 87, which
   * reads it (Chrome 80 does), yet esbuild rewrites every one of them for any
   * Chrome before 91, because of one rare call those browsers get wrong. That
   * cost every visitor 0.6 kB of the first load and 2 kB in all. The rare call
   * is refused below instead (`spreadInOptionalCall`).
   */
  esbuild: { supported: { "optional-chain": true } },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    /**
     * NOT the default "assets", and this is load-bearing.
     *
     * On the tenant host this app is mounted under path prefixes (see the note on
     * the mount in src/server.js) and the ERP's own build already answers
     * /assets/*. Under the default, this app's index.html asks for
     * /assets/index-<hash>.js; that path matches no prefix the mount claims, so
     * the request falls through to client/dist (a miss — different hashes) and
     * then to the ERP's `app.get("*")`, which returns index.html with
     * 200 text/html. The browser refuses to execute HTML as a module and paints
     * nothing: the page loads and the app never starts.
     *
     * Neither `vite dev` nor `vite preview` goes through that mount, which is why
     * this is invisible in development and only appears once SERVE_PUBLIC_WEB is
     * on in a container.
     *
     * A directory name of this app's own, claimed by PUBLIC_WEB_PATH, is what
     * makes the static handler resolve it. The two must stay in step;
     * tests/unit/public-web-mount.test.js reads both files and pins them together.
     */
    assetsDir: "public-assets",
    commonjsOptions: { include: shared.commonjsInclude },
    rollupOptions: {
      onwarn(warning, warn) {
        // The one warning that must never be a warning. A circular chunk graph
        // reads another chunk's exports before they are assigned and paints a
        // blank page — it took production down once in client/ (see the
        // CHUNKING note there). This app has ONE manual bucket (below), which is
        // acyclic by construction; this guard keeps it that way.
        if (warning.code === "CIRCULAR_CHUNK") {
          throw new Error(
            `${warning.message}\n\nA circular chunk graph ships a blank page. ` +
              "Keep the single `vendor` bucket — do not add a second manual bucket.",
          );
        }
        warn(warning);
      },
      output: {
        manualChunks(id) {
          // ONE bucket for node_modules, for the reason above: a single bucket
          // cannot import itself. App code is NOT partitioned by hand — the
          // route-level React.lazy in src/app/router.tsx makes every screen a
          // dynamic import and Rollup derives those chunks from the real graph.
          //
          // i18next and react-i18next are excluded: they are the heaviest thing
          // here that a first-time visitor on a slow connection could do without,
          // and leaving them out lets Rollup attach them to the chunk that
          // imports them instead of putting them in the always-loaded payload.
          if (!id.includes("/node_modules/")) return undefined;
          const p = id.replace(/\\/g, "/");
          if (p.includes("/node_modules/@fontsource")) return undefined;
          if (
            p.includes("/node_modules/i18next") ||
            p.includes("/node_modules/react-i18next")
          ) {
            return undefined;
          }
          return "vendor";
        },
      },
    },
  },
});

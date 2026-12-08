"use strict";

/**
 * The two gates a tenant's OWN domain has to pass, pinned.
 *
 * `staging.smartls.cm` was registered in the platform console, resolved, and
 * served its shell — and then every asset failed. Two separate refusals, one
 * cause each, and neither is reachable from `vite dev`:
 *
 *   · CORS. The allowlist read APP_BASE_DOMAIN and CORS_ORIGINS only. A custom
 *     domain is neither, so the module script and the stylesheet — both tagged
 *     `crossorigin` by Vite's build, both therefore sending an Origin — came
 *     back 403 ORIGIN_NOT_ALLOWED. The stylesheet arrived as `application/json`
 *     because what it actually received was the error body.
 *   · CSP. `script-src` is `'self'` with no `'unsafe-inline'` (SEC-M8), and the
 *     shell's no-flash theme block is inline by necessity. The browser refused
 *     it, so the page rendered before `data-theme` was ever written.
 *
 * Both are the same mistake in different clothes: a per-tenant fact — "this host
 * serves the public site" — read from configuration instead of from
 * `platform.subdomain`, which is where registering a domain actually writes it.
 */

const fs = require("fs");
const path = require("path");

const repo = path.resolve(__dirname, "../..");
const hashes = require("../../src/shared/http/inline-script-hashes");

describe("inline script hashes", () => {
  it("hashes an inline block, and matches what a browser asks for", () => {
    // The digest a browser reports in its refusal is over the exact text
    // BETWEEN the tags — no tag, no attributes, whitespace included.
    const out = hashes.hashesForHtml('<script>\n  var a = 1;\n</script>');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/^'sha256-[A-Za-z0-9+/]+=*'$/);

    const crypto = require("crypto");
    const expected = crypto
      .createHash("sha256")
      .update("\n  var a = 1;\n", "utf8")
      .digest("base64");
    expect(out[0]).toBe(`'sha256-${expected}'`);
  });

  it("ignores external scripts — 'self' already covers those", () => {
    expect(hashes.hashesForHtml('<script src="/public-assets/index.js"></script>')).toEqual([]);
    expect(
      hashes.hashesForHtml('<script type="module" src="/public-assets/x.js"></script>'),
    ).toEqual([]);
  });

  it("ignores an empty block rather than emitting the hash of nothing", () => {
    // The sha256 of "" would match every other empty block on the site.
    expect(hashes.hashesForHtml("<script></script>")).toEqual([]);
  });

  it("deduplicates identical blocks", () => {
    const out = hashes.hashesForHtml("<script>x()</script><script>x()</script>");
    expect(out).toHaveLength(1);
  });

  it("returns nothing for a missing file instead of throwing", () => {
    // The app boots without public-web/dist; a CSP helper must not stop it.
    expect(hashes.hashesForFile(path.join(repo, "does/not/exist.html"))).toEqual([]);
  });

  it("covers the shell public-web actually ships", () => {
    // If the theme block is ever removed this goes green for the wrong reason,
    // so assert the block is THERE as well as that it hashes.
    const shell = path.join(repo, "public-web/index.html");
    const html = fs.readFileSync(shell, "utf8");
    expect(html).toMatch(/<script>[\s\S]*data-theme[\s\S]*<\/script>/);
    expect(hashes.hashesForFile(shell)).toHaveLength(1);
  });

  /**
   * The gap that shipped: only public-web was listed, and `client/` has an
   * inline block of its own. Its hash was absent from the policy, so the
   * browser refused the no-flash theme script on every page of the tenant ERP
   * and a dark-mode operator got a light frame on every load.
   *
   * Asserted per app, from the SOURCE shells, so a new app or a newly-added
   * inline block fails here rather than in a console nobody is reading.
   */
  it("every app shell that ships an inline script is named in the CSP", () => {
    const serverSrc = fs.readFileSync(path.join(repo, "src/server.js"), "utf8");
    for (const app of ["client", "public-web", "platform-console"]) {
      const shell = path.join(repo, app, "index.html");
      if (!fs.existsSync(shell)) continue;
      if (hashes.hashesForFile(shell).length === 0) continue;
      expect(serverSrc).toContain(`${app}/dist/index.html`);
    }
  });

  it("the client shell's no-flash theme block is one of them", () => {
    // Named explicitly: this is the one that was missing, and a loop can go
    // green by finding nothing to check.
    const shell = path.join(repo, "client/index.html");
    const html = fs.readFileSync(shell, "utf8");
    expect(html).toMatch(/classList\.add\("dark"\)/);
    // Two inline blocks since 08/12/2026: the boot beacon (first in <head>, so
    // a page that never starts still reports) and the no-flash theme block.
    // Each must be hashed, or the CSP refuses it and the beacon goes deaf.
    expect(html).toMatch(/__praxisBootBeacon/);
    expect(hashes.hashesForFile(shell)).toHaveLength(2);
    expect(
      fs.readFileSync(path.join(repo, "src/server.js"), "utf8"),
    ).toContain("client/dist/index.html");
  });
});

describe("CSP wiring in server.js", () => {
  const serverSrc = fs.readFileSync(path.join(repo, "src/server.js"), "utf8");

  it("names the shell's inline script by hash, not by 'unsafe-inline'", () => {
    // The directive is built by one exported function (PR-4 added the call
    // noise filter's 'wasm-unsafe-eval' there), so it is asserted by calling
    // it, and the wiring by reading server.js.
    expect(serverSrc).toContain("const scriptSrc = buildScriptSrc(cspDefaults, shellHashes);");
    expect(serverSrc).toContain('"script-src": scriptSrc,');
    const { buildScriptSrc } = require("../../src/server");
    const helmet = require("helmet");
    const scriptSrc = buildScriptSrc(helmet.contentSecurityPolicy.getDefaultDirectives(), ["'sha256-shellhash='"]);
    expect(scriptSrc).toContain("'sha256-shellhash='");
    // SEC-M8: reopening this platform-wide would switch the primary XSS
    // mitigation off for every page, login included. Asserted against the
    // DIRECTIVE, not the file — the token appears in the comment above the
    // helmet config that explains why it was removed.
    expect(scriptSrc.some((v) => /unsafe-inline/.test(v))).toBe(false);
  });

  it("allows Cloudflare Web Analytics on the public website, and nowhere else", () => {
    // Owner decision, 26 Nov 2026: visitor numbers with no cookie. Cloudflare
    // injects a script from one origin that beacons to another; with neither
    // allowed the browser refuses both and the dashboard reads zero.
    const helmet = require("helmet");
    const { buildCspDirectives, buildPublicCspDirectives } = require("../../src/server");
    const defaults = helmet.contentSecurityPolicy.getDefaultDirectives();
    const scriptSrc = ["'self'", "'sha256-shellhash='"];
    const pub = buildPublicCspDirectives(defaults, scriptSrc);
    expect(pub["script-src"]).toEqual(expect.arrayContaining(["'self'", "'sha256-shellhash='", "https://static.cloudflareinsights.com"]));
    expect(pub["connect-src"]).toEqual(["'self'", "https://cloudflareinsights.com"]);
    // Everything else is the app-wide policy, unchanged.
    expect(pub["frame-src"]).toEqual(buildCspDirectives(defaults, scriptSrc)["frame-src"]);
    // The staff app and the console are not measured.
    const app = buildCspDirectives(defaults, scriptSrc);
    expect(JSON.stringify(app)).not.toContain("cloudflareinsights");
    // And it is the public mount that wears it.
    expect(serverSrc).toContain("buildPublicCspDirectives(cspDefaults, scriptSrc)");
    expect(serverSrc).toMatch(/const serveApp = \(req, res\) =>\s*publicCsp\(req, res,/);
  });

  it("computes the hash from the BUILT file, never a pasted literal", () => {
    expect(serverSrc).toContain("public-web/dist/index.html");
    // A hardcoded digest goes stale the first time the theme block is edited,
    // and fails silently in production when it does.
    expect(serverSrc).not.toMatch(/'sha256-[A-Za-z0-9+/]{40,}=*'/);
  });
});

describe("CORS allowlist", () => {
  const REGISTRY = "../../src/services/tenant/registry.service";

  /** Build the real options with the registry stubbed, fresh each time. */
  function optionsWith(resolveByHost) {
    let opts;
    jest.isolateModules(() => {
      jest.doMock(REGISTRY, () => ({ resolveByHost }));
      // The real builder, not a copy — a copy is how this drifts.
      opts = require("../../src/server").buildCorsOptions();
    });
    return opts;
  }

  /** Promisified `origin(origin, cb)` → resolves allowed, rejects with the error. */
  const check = (opts, origin) =>
    new Promise((resolve, reject) => {
      opts.origin(origin, (err, allowed) => (err ? reject(err) : resolve(allowed)));
    });

  const never = () => {
    throw new Error("registry must not be consulted for a first-party origin");
  };

  it("allows a request with no Origin at all", async () => {
    // A top-level navigation sends none — which is why the SHELL loaded on the
    // custom domain even while every asset was being refused.
    await expect(check(optionsWith(never), undefined)).resolves.toBe(true);
  });

  it("allows the base domain and its subdomains without a lookup", async () => {
    const opts = optionsWith(never);
    await expect(check(opts, "https://praxisls.com")).resolves.toBe(true);
    await expect(check(opts, "https://smartls.praxisls.com")).resolves.toBe(true);
  });

  it("allows a custom domain registered with surface='public'", async () => {
    const opts = optionsWith(async (host) =>
      host === "staging.smartls.cm" ? { surface: "public" } : null,
    );
    await expect(check(opts, "https://staging.smartls.cm")).resolves.toBe(true);
  });

  it("refuses a custom domain still on surface='erp'", async () => {
    // Registered, but not yet flipped — it has no business making cross-origin
    // calls, and saying so here is what keeps the flip meaningful.
    const opts = optionsWith(async () => ({ surface: "erp" }));
    await expect(check(opts, "https://staging.smartls.cm")).rejects.toMatchObject({
      status: 403,
      code: "ORIGIN_NOT_ALLOWED",
    });
  });

  it("refuses a host the registry has never heard of", async () => {
    const opts = optionsWith(async () => null);
    await expect(check(opts, "https://evil.example")).rejects.toMatchObject({
      status: 403,
      code: "ORIGIN_NOT_ALLOWED",
    });
  });

  it("refuses rather than throwing when the lookup fails", async () => {
    // A database hiccup must not turn into a 500 on every asset request.
    const opts = optionsWith(async () => {
      throw new Error("db down");
    });
    await expect(check(opts, "https://staging.smartls.cm")).rejects.toMatchObject({
      status: 403,
    });
  });

  it("refuses a malformed Origin", async () => {
    await expect(check(optionsWith(never), "not-a-url")).rejects.toMatchObject({
      status: 403,
    });
  });
});

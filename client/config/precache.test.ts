import { describe, it, expect } from "vitest";
import { splitPrecache, startupAssets } from "./precache";

const HTML = `<!doctype html><html><head>
<script type="module" crossorigin src="/assets/index-AbC123.js"></script>
<link rel="modulepreload" crossorigin href="/assets/vendor-react-9f8e7d.js">
<link rel="stylesheet" crossorigin href="/assets/index-77aa.css">
<link rel="icon" href="/favicon.ico">
</head><body><div id="root"></div></body></html>`;

const entry = (url: string) => ({ url, revision: null, size: 1 });

describe("only the start-up files are precached (APP-01)", () => {
  it("reads the entry, its preloads and its stylesheet from index.html", () => {
    expect(Array.from(startupAssets(HTML)).sort()).toEqual([
      "assets/index-77aa.css",
      "assets/index-AbC123.js",
      "assets/vendor-react-9f8e7d.js",
    ]);
  });

  it("precaches the shell and the start-up assets, and leaves every screen for later", () => {
    const { precache, later } = splitPrecache(
      [
        entry("index.html"),
        entry("favicon.svg"),
        entry("workbox-4e9e9954.js"),
        entry("assets/index-AbC123.js"),
        entry("assets/vendor-react-9f8e7d.js"),
        entry("assets/index-77aa.css"),
        entry("assets/finance-hub-Zz11.js"),
        entry("assets/finance-hub-Zz11.css"),
        entry("assets/hr-page-Yy22.js"),
      ],
      HTML,
    );
    expect(precache.map((e) => e.url)).toEqual([
      "index.html",
      "favicon.svg",
      "workbox-4e9e9954.js",
      "assets/index-AbC123.js",
      "assets/vendor-react-9f8e7d.js",
      "assets/index-77aa.css",
    ]);
    expect(later).toEqual([
      "/assets/finance-hub-Zz11.js",
      "/assets/finance-hub-Zz11.css",
      "/assets/hr-page-Yy22.js",
    ]);
  });
});

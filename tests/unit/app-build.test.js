/**
 * APP-01: the server names the build it serves by the entry script in
 * client/dist/index.html, the same name the running page reads from its own
 * <script> tag. If this reads the wrong tag, every open app is told it is out
 * of date (or never is).
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { entryOf, currentBuild } = require("../../src/shared/http/app-build");

describe("app build (APP-01)", () => {
  it("names the build by its hashed entry script", () => {
    const html =
      '<head><script src="/push-handler.js"></script>' +
      '<script type="module" crossorigin src="/assets/index-AbC123.js"></script>' +
      '<link rel="modulepreload" href="/assets/vendor-x.js"></head>';
    expect(entryOf(html)).toBe("/assets/index-AbC123.js");
  });

  it("is null for a development index, or none at all", () => {
    expect(entryOf('<script type="module" src="/src/main.tsx"></script>')).toBeNull();
    expect(entryOf("")).toBeNull();
    expect(entryOf(null)).toBeNull();
  });

  it("reads a built index from disk, and is null when it is missing", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "app-build-"));
    const file = path.join(dir, "index.html");
    fs.writeFileSync(file, '<script type="module" src="/assets/index-Zz9.js"></script>');
    expect(currentBuild(file)).toBe("/assets/index-Zz9.js");
    expect(currentBuild(path.join(dir, "absent.html"))).toBeNull();
  });

  it("is announced to each app as it connects, and to every app once after a deploy", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../src/realtime/index.js"), "utf8");
    const onConnect = src.slice(src.indexOf('io.on("connection"'));
    expect(onConnect).toMatch(/socket\.emit\("app:build", \{ build \}\)/);
    const beforeConnect = src.slice(0, src.indexOf('io.on("connection"'));
    expect(beforeConnect).toMatch(/io\.emit\("app:build", \{ build: announced \}\)/);
    expect(beforeConnect).toMatch(/\.unref\(\)/);
  });
});

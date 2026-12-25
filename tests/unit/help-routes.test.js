"use strict";
/**
 * The Help Center's API as three readers (doc/HELP_CENTER.md §5.3, §9):
 *
 *   patrick   the CEO, who opens everything, as rbac.js lets him
 *   serge     Finance: Journals and Invoices, may post an entry but not validate it
 *   brice     Operations: Files only
 *
 * Each request goes through the real routes, validator, controller and service,
 * over a fixture manual cut with the REAL screen registry and areas.ts (so a
 * section about /accounting/journals is gated by MOD-55, as the ribbon is). Only
 * the session and the grants are stand-ins: the reader's grants are what
 * navAccess() would return for each of them.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");
const request = require("supertest");

jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, res, next) => {
    const id = req.headers["x-test-user"];
    if (!id) return res.status(401).json({ error: { code: "UNAUTHENTICATED" } });
    req.user = { user_id: id };
    return next();
  },
}));

const mockAccess = {
  patrick: { modules: [], actions: {}, isCeo: true },
  serge: { modules: ["MOD-51", "MOD-55"], actions: { "MOD-55": ["create"] }, isCeo: false },
  brice: { modules: ["MOD-29"], actions: { "MOD-29": ["create", "edit"] }, isCeo: false },
};
// Field Visibility: nobody here has a hidden figure unless a test says so.
const mockHidden = {};
jest.mock("../../src/shared/cache/identity-cache", () => ({
  getMaskedFieldKeys: async (_client, userId) => mockHidden[userId] || [],
}));

jest.mock("../../src/modules/security/permission/permission.service", () => ({
  navAccess: async (_client, user) => mockAccess[user.user_id],
}));

const { help: shared } = require("@praxis/shared");
const service = require("../../src/modules/help/help.service");
const { router, basePath } = require("../../src/modules/help/help.routes");
const { errorHandler } = require("../../src/middleware/error-handler");

const GETTING_STARTED = `---
title: Getting Started
order: 0
summary: Signing in, finding your way, and getting help.
---

## Signing In {#getting-started-sign-in}

Open the address your company gave you.

1. Type your email.
2. Press **Sign in**.

## The Help Center {#getting-started-help screen=/help}

Press **Help** on the rail.
`;

const FINANCE = `---
title: Finance
area: finance
summary: Journals and invoices.
---

## Journals {#finance-journals screen=/accounting/journals}

Every entry of the ledger.

![The journals list](shot:finance-journals)

### Post an Entry {#finance-post-entry needs="MOD-55 create"}

1. Open [Finance · Journals](/accounting/journals).
2. Press **Post entry**. ![The Post entry form](shot:finance-journals-post)
3. {needs="MOD-55 validate"} To validate it at once, press **Validate**.
4. Press **Save**.

Then raise the bill: see [Operations · Files](/operations/files) and [Invoices](#finance-invoices).

## Invoices {#finance-invoices screen=/billing/invoices}

Bills to clients.

\`\`\`shot finance-journals
open: /accounting/journals
as: serge
\`\`\`

\`\`\`shot finance-journals-post
open: /accounting/journals
as: serge
device: desktop
\`\`\`
`;

const OPERATIONS = `---
title: Operations
area: operations
summary: Files from opening to delivery.
---

## Files {#operations-files screen=/operations/files}

Every operations file, newest first.

### Open a File {#operations-open-file needs="MOD-29 create"}

1. Press **New file**.
2. Press **Save**.
`;

let dir;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "help-manual-"));
  fs.writeFileSync(path.join(dir, "getting-started.md"), GETTING_STARTED);
  fs.writeFileSync(path.join(dir, "finance.md"), FINANCE);
  fs.writeFileSync(path.join(dir, "operations.md"), OPERATIONS);
  fs.writeFileSync(path.join(dir, "README.md"), "# How to write a chapter\n");
  fs.mkdirSync(path.join(dir, "img", "finance"), { recursive: true });
  for (const f of ["finance-journals.desktop.webp", "finance-journals.phone.webp", "finance-journals-post.desktop.webp"]) {
    fs.writeFileSync(path.join(dir, "img", "finance", f), Buffer.from("RIFF0000WEBP"));
  }
  service.reset({ dir });
});
afterAll(() => {
  service.reset();
  fs.rmSync(dir, { recursive: true, force: true });
});

function app() {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => {
    req.identityDb = (fn) => fn({});
    next();
  });
  a.use(`/api/tenant${basePath}`, router);
  a.use(errorHandler);
  return a;
}
const as = (who) => ({
  get: (url) => request(app()).get(url).set("x-test-user", who),
  post: (url, body) => request(app()).post(url).set("x-test-user", who).send(body),
});
const API = "/api/tenant/help";

const plainOf = (nodes) => nodes.map((n) => (n.text ? plainOf(n.text) : n.v || "")).join("");
const stepsOf = (chapter, taskId) => {
  for (const s of chapter.sections) {
    const t = s.blocks.find((b) => b.kind === "task" && b.id === taskId);
    if (t) return t.blocks.find((b) => b.kind === "steps").items;
  }
  return null;
};

describe("the door", () => {
  it("is signed in, and not module-gated", async () => {
    expect((await request(app()).get(API)).status).toBe(401);
    expect((await as("brice").get(API)).status).toBe(200);
  });
});

describe("GET /help: the contents, cut to the reader", () => {
  it("gives each reader only the chapters and sections they may read, Getting Started first", async () => {
    const titles = async (who) => {
      const { body } = await as(who).get(API);
      expect(shared.contents.safeParse(body.data).success).toBe(true);
      return body.data.chapters.map((c) => [c.slug, c.sections.map((s) => s.id)]);
    };
    expect(await titles("patrick")).toEqual([
      ["getting-started", ["getting-started-sign-in", "getting-started-help"]],
      ["operations", ["operations-files"]],
      ["finance", ["finance-journals", "finance-invoices"]],
    ]);
    expect(await titles("serge")).toEqual([
      ["getting-started", ["getting-started-sign-in", "getting-started-help"]],
      ["finance", ["finance-journals", "finance-invoices"]],
    ]);
    expect(await titles("brice")).toEqual([
      ["getting-started", ["getting-started-sign-in", "getting-started-help"]],
      ["operations", ["operations-files"]],
    ]);
  });

  it("never lists README.md, which is how to write a chapter", async () => {
    const { body } = await as("patrick").get(API);
    expect(body.data.chapters.map((c) => c.slug)).not.toContain("README");
  });

  it("reports no videos, no Ask and no meaning search until PRs 2 and 3", async () => {
    const { body } = await as("patrick").get(API);
    expect(body.data).toMatchObject({ videos: [], ask: false, meaning: false });
  });
});

describe("the guide is ready before anyone asks (service.warm)", () => {
  const { logger } = require("../../src/config/logger");
  afterEach(() => {
    jest.restoreAllMocks();
    service.reset({ dir });
  });

  it("is read and indexed by server.js before it listens, not by the first reader after a release", () => {
    const boot = fs.readFileSync(path.join(__dirname, "../../src/server.js"), "utf8");
    const warmed = boot.indexOf('require("./modules/help/help.service").warm()');
    expect(warmed).toBeGreaterThan(0);
    expect(warmed).toBeLessThan(boot.indexOf("app.listen("));
  });

  it("reads the manual once: the first request finds it done", async () => {
    service.reset({ dir });
    const reads = jest.spyOn(fs, "readdirSync");
    service.warm();
    const during = reads.mock.calls.filter(([d]) => d === dir).length;
    expect(during).toBe(1);
    expect((await as("patrick").get(API)).status).toBe(200);
    expect(reads.mock.calls.filter(([d]) => d === dir)).toHaveLength(during);
  });

  it("never stops the API starting: a guide that cannot be read is said, and Help says it when opened", () => {
    const said = jest.spyOn(logger, "error").mockImplementation(() => {});
    service.reset({ dir });
    const engine = require("@praxis/shared/guide");
    jest.spyOn(engine, "buildGuide").mockImplementation(() => {
      throw new Error("unreadable");
    });
    expect(() => service.warm()).not.toThrow();
    expect(said).toHaveBeenCalledWith(expect.objectContaining({ err: expect.any(Error) }), expect.stringContaining("[help]"));
  });
});

describe("GET /help/chapters/:slug", () => {
  it("renumbers the steps to the reader's own", async () => {
    const ceo = (await as("patrick").get(`${API}/chapters/finance`)).body.data;
    expect(stepsOf(ceo, "finance-post-entry").map((s) => [s.n, plainOf(s.inlines)])).toEqual([
      [1, "Open Finance · Journals."],
      [2, "Press Post entry."],
      [3, "To validate it at once, press Validate."],
      [4, "Press Save."],
    ]);
    const serge = (await as("serge").get(`${API}/chapters/finance`)).body.data;
    expect(shared.chapter.safeParse(serge).success).toBe(true);
    expect(stepsOf(serge, "finance-post-entry").map((s) => [s.n, plainOf(s.inlines)])).toEqual([
      [1, "Open Finance · Journals."],
      [2, "Press Post entry."],
      [3, "Press Save."],
    ]);
  });

  it("turns a link the reader cannot open into words", async () => {
    const serge = (await as("serge").get(`${API}/chapters/finance`)).body.data;
    const task = serge.sections[0].blocks.find((b) => b.kind === "task");
    const para = task.blocks.find((b) => b.kind === "para");
    // Serge cannot open Operations · Files; he can open Invoices.
    expect(para.inlines.filter((n) => n.t !== "text").map((n) => n.t)).toEqual(["ref"]);
    expect(plainOf(para.inlines)).toBe("Then raise the bill: see Operations · Files and Invoices.");
    const ceo = (await as("patrick").get(`${API}/chapters/finance`)).body.data;
    const ceoPara = ceo.sections[0].blocks.find((b) => b.kind === "task").blocks.find((b) => b.kind === "para");
    expect(ceoPara.inlines.filter((n) => n.t !== "text").map((n) => n.t)).toEqual(["link", "ref"]);
  });

  it("is a 404 for a reader with nothing in it, the same as for a chapter that does not exist", async () => {
    const hidden = await as("brice").get(`${API}/chapters/finance`);
    const missing = await as("brice").get(`${API}/chapters/no-such-chapter`);
    expect(hidden.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(hidden.body).toEqual(missing.body);
  });

  it("refuses an address that is not a slug", async () => {
    expect((await as("patrick").get(`${API}/chapters/Finance_Chapter`)).status).toBe(422);
  });
});

describe("GET /help/for-screen", () => {
  it("answers with the section for the screen in view, cut to the reader", async () => {
    const { body } = await as("serge").get(`${API}/for-screen?route=${encodeURIComponent("/accounting/journals")}`);
    expect(shared.forScreen.safeParse(body.data).success).toBe(true);
    expect(body.data.sections.map((s) => s.id)).toEqual(["finance-journals"]);
    expect(body.data.sections[0].steps.items.map((s) => s.n)).toEqual([1, 2, 3]);
  });

  it("finds a record's own page through its list", async () => {
    const { body } = await as("brice").get(`${API}/for-screen?route=${encodeURIComponent("/operations/files/8f2c")}`);
    expect(body.data.sections.map((s) => s.id)).toEqual(["operations-files"]);
  });

  it("is empty for a screen the reader cannot open, and for one with no section", async () => {
    expect((await as("brice").get(`${API}/for-screen?route=/accounting/journals`)).body.data.sections).toEqual([]);
    expect((await as("patrick").get(`${API}/for-screen?route=/fleet`)).body.data.sections).toEqual([]);
  });

  it("refuses a route that is not one", async () => {
    expect((await as("patrick").get(`${API}/for-screen?route=finance`)).status).toBe(422);
  });
});

describe("POST /help/search", () => {
  it("finds the reader's own step, and nothing they may not receive", async () => {
    const save = async (who) => (await as(who).post(`${API}/search`, { q: "save" })).body.data;
    const serge = await save("serge");
    expect(shared.searchResults.safeParse(serge).success).toBe(true);
    expect(serge.results.map((r) => [r.id, r.step])).toEqual([["finance-post-entry", 3]]);
    expect((await save("patrick")).results.map((r) => [r.id, r.step])).toEqual(
      expect.arrayContaining([["finance-post-entry", 4], ["operations-open-file", 2]]),
    );
    expect((await save("brice")).results.map((r) => [r.id, r.step])).toEqual([["operations-open-file", 2]]);
    expect((await as("serge").post(`${API}/search`, { q: "validate" })).body.data.results).toEqual([]);
  });

  it("takes the words in the body only, and refuses fewer than two letters", async () => {
    expect((await as("serge").post(`${API}/search`, { q: "a" })).status).toBe(422);
    expect((await as("serge").post(`${API}/search?q=save`, {})).status).toBe(422);
    expect((await as("serge").get(`${API}/search?q=save`)).status).toBe(404);
  });

  it("pages", async () => {
    const one = (await as("patrick").post(`${API}/search`, { q: "press", limit: 1 })).body.data;
    expect(one.results).toHaveLength(1);
    expect(one.total).toBeGreaterThan(1);
  });
});

describe("GET /help/images/:chapter/:file", () => {
  it("serves a picture only when a part the reader keeps shows it, on that device", async () => {
    const ok = await as("serge").get(`${API}/images/finance/finance-journals-post.desktop.webp`);
    expect(ok.status).toBe(200);
    expect(ok.headers["content-type"]).toBe("image/webp");
    expect(ok.headers["cache-control"]).toBe("private, max-age=3600");
    // A desktop-only picture has no phone file to give.
    expect((await as("serge").get(`${API}/images/finance/finance-journals-post.phone.webp`)).status).toBe(404);
    // Brice keeps no part of Finance.
    expect((await as("brice").get(`${API}/images/finance/finance-journals.desktop.webp`)).status).toBe(404);
  });

  it("refuses a name that is not a picture's", async () => {
    expect((await as("patrick").get(`${API}/images/finance/..%2F..%2Ffinance.md`)).status).toBe(422);
    expect((await as("patrick").get(`${API}/images/finance/finance.md`)).status).toBe(422);
  });
});

describe("a page that is one hidden figure (Field Visibility)", () => {
  const { accessOf, canOpen } = require("../../src/modules/help/help-access");

  it("is not offered to a role the figure is hidden from, and is to the others", async () => {
    mockAccess.arlette = { modules: ["MOD-27"], actions: {}, isCeo: false };
    mockHidden.arlette = ["dossier.margin"];
    const arlette = await accessOf({}, { user_id: "arlette" });
    expect(canOpen(arlette, "/sales/margins")).toBe(false);
    expect(canOpen(arlette, "/sales/quotations")).toBe(true);
    mockHidden.arlette = [];
    expect(canOpen(await accessOf({}, { user_id: "arlette" }), "/sales/margins")).toBe(true);
  });
});

describe("⌘K's Help group (help.search.js)", () => {
  const provider = require("../../src/modules/help/help.search");

  it("is self-gated: its gate builds the person's reader, and the words answer for that reader only", async () => {
    expect(provider.module).toBeNull();
    const serge = await provider.gate({}, { user_id: "serge" });
    const items = await provider.search(null, { term: "save", limit: 5, context: serge });
    expect(items).toEqual([
      expect.objectContaining({ type: "help", title: "Post an Entry", url: "/help?id=finance-post-entry&step=3", sub: "Finance · Step 3 · Press Save." }),
    ]);
    const brice = await provider.gate({}, { user_id: "brice" });
    expect((await provider.search(null, { term: "save", limit: 5, context: brice })).map((i) => i.url)).toEqual(["/help?id=operations-open-file&step=2"]);
  });

  it("gives a reader in French the chapter's French name in the second line too", async () => {
    const twin = path.join(dir, "finance.fr.md");
    // A French file gives its title and summary, and leaves the area and the pictures to the English one.
    const french = FINANCE.replace(/^title: .*\narea: .*$/m, "title: Finances").replace("4. Press **Save**.", "4. Appuyez sur **Save**.").replace(/\n```shot[\s\S]*?```\n/g, "");
    fs.writeFileSync(twin, french);
    service.reset({ dir });
    try {
      const serge = await provider.gate({}, { user_id: "serge" });
      const [hit] = await provider.search(null, { term: "save", limit: 5, context: serge });
      expect(hit.sub).toBe("Finance · Step 3 · Press Save.");
      expect(hit.sub_fr).toBe("Finances · Étape 3 · Appuyez sur Save.");
    } finally {
      fs.rmSync(twin);
      service.reset({ dir });
    }
  });

  it("answers nothing without a reader", async () => {
    expect(await provider.search(null, { term: "save", limit: 5, context: null })).toEqual([]);
  });
});

describe("the words a person types are not kept (§8.5)", () => {
  const { loggableUrl } = require("../../src/middleware/access-log");

  it("an access-log line keeps a search's path and loses its words", () => {
    expect(loggableUrl("/api/tenant/search?q=facture%200042&limit=5")).toBe("/api/tenant/search?[words not kept]");
    expect(loggableUrl("/api/tenant/search/?q=how%20to")).toBe("/api/tenant/search/?[words not kept]");
    expect(loggableUrl("/api/tenant/my-notes?q=salary")).toBe("/api/tenant/my-notes?[words not kept]");
  });

  it("leaves every other address as it was", () => {
    expect(loggableUrl("/api/tenant/billing/invoices?status=draft")).toBe("/api/tenant/billing/invoices?status=draft");
    expect(loggableUrl("/api/tenant/search")).toBe("/api/tenant/search");
    expect(loggableUrl("/api/tenant/help/search")).toBe("/api/tenant/help/search");
  });
});

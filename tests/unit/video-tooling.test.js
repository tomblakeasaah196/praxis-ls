"use strict";
/**
 * The training-video tooling (scripts/video/, doc/TRAINING_VIDEOS.md). It films a browser and runs a
 * voice model, neither of which a unit test can do, so this pins what can go wrong on paper: how a
 * line is spoken, how a long subtitle is split, who is in the cast, and that a scene is whole.
 */
const fs = require("node:fs");
const path = require("node:path");

const { speechOf, planOf } = require("../../scripts/video/make");
const { captionParts, stamp } = require("../../scripts/video/assemble");
const { CAST, emailOf } = require("../../scripts/video/cast");

const SCENES = path.join(__dirname, "..", "..", "scripts", "video", "scenes");

describe("how a line is spoken", () => {
  it("spells initials, reads a capitalised word as a word, and gives LIVE its own sound", () => {
    expect(speechOf({ fr: "Chez «Smart LS», appuyez sur «TEST»." })).toBe("Chez «Smart L S», appuyez sur «Test».");
    expect(speechOf({ fr: "Le bouton «LIVE» est vert." })).toContain("«[Live](/lˈIv/)»");
    expect(speechOf({ fr: "Ouvrez «My HR» puis «Praxis AI»." })).toBe("Ouvrez «My H R» puis «Praxis A I».");
  });

  it("leaves French words in capitals alone and drops the subtitle split mark", () => {
    expect(speechOf({ fr: "Une première.|Puis le reste." })).toBe("Une première. Puis le reste.");
    expect(speechOf({ fr: "À voir", speech: "Dit autrement" })).toBe("Dit autrement");
  });
});

describe("the plan of a scene", () => {
  const scene = {
    id: "t",
    chapters: [{ name: "Un", en: "One", shots: [{ kind: "card", card: "opening", lines: [{ fr: "Bonjour.", en: "Hello." }] }] }],
  };

  it("numbers every shot and line, and carries both chapter names", () => {
    const plan = planOf(scene);
    expect(plan.shots[0].id).toBe("c01s01");
    expect(plan.shots[0].lines[0].id).toBe("c01s01l01");
    expect(plan.shots[0].chapterEn).toBe("One");
    expect(plan.chapters).toBe(1);
  });

  it("refuses a line without both languages, so nothing is spoken without its subtitle", () => {
    const bad = { ...scene, chapters: [{ ...scene.chapters[0], shots: [{ kind: "card", card: "opening", lines: [{ fr: "Bonjour." }] }] }] };
    expect(() => planOf(bad)).toThrow(/both fr/);
  });

  it("refuses a phone shot without the label its ground carries, before anything is filmed", () => {
    const line = { fr: "Bonjour.", en: "Hello." };
    const bad = { ...scene, chapters: [{ ...scene.chapters[0], shots: [{ kind: "phone", start: "/", lines: [line] }] }] };
    expect(() => planOf(bad)).toThrow(/c01s01 is a phone shot/);
    const good = { ...scene, chapters: [{ ...scene.chapters[0], shots: [{ kind: "phone", start: "/", label: { eyebrow: "Sur téléphone", title: "Serge" }, lines: [line] }] }] };
    expect(planOf(good).shots[0].kind).toBe("phone");
  });
});

describe("the title on a card", () => {
  const { titleSize } = require("../../scripts/video/style");

  it("keeps full size when it fits and shrinks a long one so it stays inside the picture", () => {
    expect(titleSize("Premiers pas")).toBe(128);
    expect(titleSize("Merci")).toBe(128);
    // "Se connecter en toute sécurité" ran off the right edge of the picture at a fixed 128 px.
    const long = titleSize("Se connecter en toute sécurité");
    expect(long).toBeLessThan(128);
    expect(long).toBeGreaterThanOrEqual(80);
    // The same letters at the same size never take more than the 1520 px between the margins.
    expect(long * 0.55 * "Se connecter en toute sécurité".length).toBeLessThanOrEqual(1520);
  });
});

describe("subtitles", () => {
  it("keeps a short caption whole, splits at the mark, and splits a long one at the comma nearest its middle", () => {
    expect(captionParts("Press Sign In.")).toEqual(["Press Sign In."]);
    expect(captionParts("One half.|The other half.")).toEqual(["One half.", "The other half."]);
    const long = "Type your work address in the email field, then press the button that signs you in to the workspace";
    const parts = captionParts(long);
    expect(parts).toHaveLength(2);
    expect(parts.join(" ")).toBe(long);
  });

  it("breaks where the sentence rests, never in the middle of one", () => {
    expect(captionParts("The “FR” button switches the interface to French. For this training we stay in English.")).toEqual([
      "The “FR” button switches the interface to French.",
      "For this training we stay in English.",
    ]);
  });

  it("writes SubRip times", () => {
    expect(stamp(0)).toBe("00:00:00,000");
    expect(stamp(62.5)).toBe("00:01:02,500");
    expect(stamp(3723.0049)).toBe("01:02:03,005");
  });
});

describe("the cast", () => {
  const roles = ["SUPER_ADMIN", "CEO", "MANAGEMENT", "FINANCE", "ACCOUNTANT", "SALES", "OPERATIONS", "WAREHOUSE", "FLEET", "PROCUREMENT", "HR"];

  it("is invented: every address is on the reserved .test domain and is unique", () => {
    const emails = Object.keys(CAST).map(emailOf);
    for (const e of emails) expect(e).toMatch(/^[a-z]+\.[a-z]+@smartls\.test$/);
    expect(new Set(emails).size).toBe(emails.length);
    expect(emailOf("nadege")).toBe("nadege.tchouameni@smartls.test");
  });

  it("gives each person real roles and a manager who is in the cast", () => {
    for (const [key, p] of Object.entries(CAST)) {
      expect(p.roles.length).toBeGreaterThan(0);
      for (const r of p.roles) expect(roles).toContain(r);
      if (p.reports_to) expect(CAST[p.reports_to]).toBeDefined();
      expect(p.reports_to).not.toBe(key);
    }
  });
});

describe("a two-step code typed on camera", () => {
  const { authenticator } = require("otplib");
  const { freshCode, codeFor } = require("../../scripts/video/ground");

  afterEach(() => jest.restoreAllMocks());

  it("is the six digits an authenticator app shows for the key", () => {
    const secret = authenticator.generateSecret();
    expect(codeFor(secret)).toMatch(/^\d{6}$/);
    expect(codeFor(secret)).toBe(authenticator.generate(secret));
  });

  it("is taken at once when the step has time left, and waits out a step that is nearly over", async () => {
    const secret = authenticator.generateSecret();
    const left = jest.spyOn(authenticator, "timeRemaining");
    left.mockReturnValue(25);
    const started = Date.now();
    expect(await freshCode(secret, 14)).toBe(codeFor(secret));
    expect(Date.now() - started).toBeLessThan(500);

    // Two seconds left: it waits for the next step, so a code typed over several seconds is not refused.
    jest.useFakeTimers();
    left.mockReturnValue(2);
    const waiting = freshCode(secret, 14);
    await jest.advanceTimersByTimeAsync(2600);
    await expect(waiting).resolves.toMatch(/^\d{6}$/);
    jest.useRealTimers();
  });
});

describe("the filming copy's client and supplier grants (§6.33)", () => {
  const { newCompanyGrantStatement } = require("../../scripts/video/ground");

  it("runs seed 909993's own statement, without its guard for a tenant nobody has used", () => {
    const sql = newCompanyGrantStatement();
    expect(sql).toMatch(/^UPDATE permission p/);
    expect(sql).toMatch(/AND p\.module_key = v\.module_key$/);
    // The copy is older than the seed and people sign in to it: the guard would skip it.
    expect(sql).not.toMatch(/app_user/);
    // Sales adds clients and Finance adds suppliers, as a new company starts.
    expect(sql).toMatch(/SALES/);
    expect(sql).toMatch(/FINANCE/);
  });
});

describe("the workspace week, built around the filming day", () => {
  // ensureWorkspaceData was written for 01/12/2026, and its task dates went stale a week later: "Overdue"
  // everywhere and an empty Day. It now moves every date to the day it is told is today.
  const { WORKSPACE_DAY, shiftDay, byDay, monthBefore } = require("../../scripts/video/ground");

  it("moves a date, and a date with a time, by the days between two todays", () => {
    expect(shiftDay("2026-12-05T17:00", WORKSPACE_DAY, "2026-12-08")).toBe("2026-12-12T17:00");
    expect(shiftDay("2026-12-03", WORKSPACE_DAY, "2026-12-08")).toBe("2026-12-10");
    expect(shiftDay("2026-12-05T17:00", WORKSPACE_DAY, WORKSPACE_DAY)).toBe("2026-12-05T17:00");
  });

  it("crosses a month and a year", () => {
    expect(shiftDay("2026-12-30", WORKSPACE_DAY, "2026-12-08")).toBe("2027-01-06");
    expect(shiftDay("2026-12-01T09:00", WORKSPACE_DAY, "2026-11-20")).toBe("2026-11-20T09:00");
  });

  it("names a weekly repeat's day as RRULE does", () => {
    expect(byDay("2026-12-07")).toBe("MO");
    expect(byDay("2026-12-11T16:00")).toBe("FR");
  });

  it("counts payroll months back from the filming day", () => {
    expect(monthBefore("2026-12-08", 1)).toBe("2026-11");
    expect(monthBefore("2026-01-15", 2)).toBe("2025-11");
  });
});

describe("every scene", () => {
  const files = fs.readdirSync(SCENES).filter((f) => f.endsWith(".js"));

  it("has at least one", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)("%s says what the Help Center calls it", (file) => {
    const scene = require(path.join(SCENES, file));
    expect(scene.help && scene.help.title && scene.help.title.fr && scene.help.title.en).toBeTruthy();
    expect(scene.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });

  it.each(files)("%s is whole: both languages on every line, English marked in pairs, and no em dash", (file) => {
    const scene = require(path.join(SCENES, file));
    const plan = planOf(scene);
    expect(plan.shots.length).toBeGreaterThan(0);
    const cast = new Set(Object.keys(CAST));
    for (const shot of plan.shots) {
      if (shot.as) expect(cast.has(shot.as)).toBe(true);
      for (const line of shot.lines) {
        // A voice reads « » as English: an unpaired mark would read the rest of the sentence in it.
        expect((line.fr.match(/«/g) || []).length).toBe((line.fr.match(/»/g) || []).length);
        for (const text of [line.fr, line.en]) expect(text).not.toMatch(/[–—]|--/);
        // The words become the Help Center's cues, which never name the tenant (doc/HELP_CENTER.md §6.3).
        for (const text of [line.fr, line.en]) expect(text).not.toMatch(/smart\s?ls/i);
        expect(line.fr.split(/\s+/).length).toBeLessThanOrEqual(30);
      }
    }
  });
});

describe("a scene filmed on a day of its own", () => {
  const vm = require("node:vm");
  const { clockFrom } = require("../../scripts/video/film");
  const DAY = "2026-12-01T10:00:00+01:00";
  /** A page of the shot: its own Date, with the clock the camera opened on it. */
  const page = (at) => { const context = vm.createContext({}); vm.runInContext(clockFrom(DAY, at), context); return (code) => vm.runInContext(code, context); };

  it("moves the browser's day, and lets the clock run from there", () => {
    const opened = Date.now() - 5000; // the shot opened five seconds ago
    const run = page(opened);
    const at = run("Date.now()") - new Date(DAY).getTime();
    expect(at).toBeGreaterThanOrEqual(5000);
    expect(at).toBeLessThan(65000);
    expect(run("new Date().toISOString().slice(0, 10)")).toBe("2026-12-01");
  });

  it("leaves a date that is given alone, and stays a Date to everything that asks", () => {
    const run = page(Date.now());
    expect(run("new Date(2027, 0, 4).getFullYear()")).toBe(2027);
    expect(run("new Date('2026-10-05T00:00:00Z').toISOString()")).toBe("2026-10-05T00:00:00.000Z");
    expect(run("new Date() instanceof Date && new Date().constructor === Date")).toBe(true);
    expect(run("Date.UTC(2026, 11, 1)")).toBe(Date.UTC(2026, 11, 1));
  });

  it("is every shot's clock, unless a shot names another", () => {
    const line = { fr: "Bonjour.", en: "Hello." };
    const scene = { id: "x", clock: DAY, chapters: [{ name: "Un", en: "One", shots: [{ kind: "desktop", lines: [line] }, { kind: "desktop", clock: "2026-12-23T09:30:00+01:00", lines: [line] }] }] };
    expect(planOf(scene).shots.map((s) => s.clock)).toEqual([DAY, "2026-12-23T09:30:00+01:00"]);
    expect(planOf({ ...scene, clock: undefined }).shots[0]).not.toHaveProperty("clock");
  });
});

describe("the People & HR videos", () => {
  const files = fs.readdirSync(SCENES).filter((f) => /^emp\d-.*\.js$/.test(f));

  it("are four parts of one series, on the pictures' own day, each naming the next part and the last none", () => {
    const scenes = files.sort().map((f) => require(path.join(SCENES, f)));
    expect(scenes.map((s) => [s.help.series, s.help.part, s.help.parts])).toEqual([1, 2, 3, 4].map((n) => ["Empower", n, 4]));
    for (const scene of scenes) expect(scene.clock).toBe("2026-12-01T10:00:00+01:00");
  });

  it("put the records back before every shot that opens the product, so any shot can be filmed alone", () => {
    for (const f of files) {
      const { chapters } = require(path.join(SCENES, f));
      for (const shot of chapters.flatMap((c) => c.shots).filter((s) => s.kind !== "card")) expect(typeof shot.ground).toBe("function");
    }
  });

  it("keep who has not come yet on the list, as the morning itself does, whatever day the server is on", async () => {
    const { morningGoesOn } = require("../../scripts/video/empower");
    const answers = [{ ok: false, body: "busy" }, { ok: true, body: "one not in yet" }, { ok: true, body: "nobody was absent" }];
    let handler;
    const shown = [];
    const page = {
      route: async (url, fn) => { expect(url.test("http://x/api/tenant/attendance/absence?date=2026-12-01")).toBe(true); handler = fn; },
      reload: async () => {},
      getByRole: () => ({ waitFor: async () => {} }),
    };
    await morningGoesOn({ page, clearOffers: async () => {} });
    const route = {
      request: () => ({ url: () => "http://tenant.example/api/tenant/attendance/absence?date=2026-12-01", headers: () => ({}) }),
      fetch: async ({ url }) => {
        expect(url).toMatch(/^http:\/\/127\.0\.0\.1:/);
        const a = answers.shift();
        return { ok: () => a.ok, status: () => (a.ok ? 200 : 503), text: async () => a.body };
      },
      fulfill: async (r) => { shown.push(r.body); },
    };
    for (let i = 0; i < 3; i++) await handler(route);
    expect(shown).toEqual(["busy", "one not in yet", "one not in yet"]);
  });

  it("never write in what may only be added to, and touch LIVE for attendance and its settings alone", () => {
    const { NEVER, LIVE } = require("../../scripts/video/takes");
    expect(NEVER).toEqual(["immutable_ledger", "event_log"]);
    expect([...LIVE].sort()).toEqual(["attendance_day", "attendance_log", "hr_device", "setting", "work_site"]);
  });
});

describe("the Help Center's manifest (doc/HELP_CENTER.md §7.2)", () => {
  const { routeFor, dominantRoute, buildManifest, vtt, vttStamp } = require("../../scripts/video/manifest");
  const { checkManifest } = require("../../packages/shared/guide/manifest");
  const ROUTES = ["/operations/files", "/billing/invoices", "/login", "/"].sort((a, b) => b.length - a.length);

  it("names a path as the screen registry does: a record's page is its list's screen", () => {
    expect(routeFor("/operations/files/8f2c-11", ROUTES)).toBe("/operations/files");
    expect(routeFor("/operations/files", ROUTES)).toBe("/operations/files");
    expect(routeFor("/", ROUTES)).toBe("/");
    expect(routeFor("/login", ROUTES)).toBe("/login");
    // A hub landing page is not registered: kept as it is.
    expect(routeFor("/billing", ROUTES)).toBe("/billing");
    expect(routeFor("/reset-password", ROUTES)).toBeNull();
    // The invitation email is drawn on about:blank, whose pathname is "blank": no screen, not a route.
    expect(routeFor("blank", ROUTES)).toBeNull();
    expect(routeFor(null, ROUTES)).toBeNull();
  });

  it("keeps the tab of a screen, not the rest of its query nor a record's own tab", () => {
    expect(routeFor("/operations/files?tab=closed&view=late&id=5", ROUTES)).toBe("/operations/files?tab=closed&view=late");
    expect(routeFor("/operations/files?id=5", ROUTES)).toBe("/operations/files");
    expect(routeFor("/operations/files/8f2c-11?tab=costs", ROUTES)).toBe("/operations/files");
    // Two tabs of one screen are two places: the one on camera longest is the line's.
    const samples = [{ t: 0, path: "/operations/files" }, { t: 1, path: "/operations/files?tab=closed" }];
    expect(dominantRoute(samples, 0, 5, ROUTES)).toBe("/operations/files?tab=closed");
  });

  it("ties a line to the screen on camera for most of it, not the one it ends on", () => {
    const samples = [{ t: 10, path: "/login" }, { t: 13.5, path: "/" }];
    // Spoken 11 to 14: three and a half seconds on the sign-in page, half a second on the Control Tower.
    expect(dominantRoute(samples, 11, 14, ROUTES)).toBe("/login");
    expect(dominantRoute(samples, 13, 20, ROUTES)).toBe("/");
    // Before the first sample, the first screen.
    expect(dominantRoute(samples, 2, 4, ROUTES)).toBe("/login");
    expect(dominantRoute([], 2, 4, ROUTES)).toBeNull();
  });

  const plan = {
    id: "t-video", file: "Praxis-LS-99-Test-FR-EN",
    opening: { title: "Essai", english: "Trial" },
    help: { title: { fr: "Essai", en: "Trial" }, series: "Introduction", part: 1, parts: 1, audience: "all" },
  };
  const take = {
    length: 20.004,
    chapters: [{ name: "Un", en: "One", start: 0 }, { name: "Deux", en: "Two", start: 8.2 }],
    cues: [
      { start: 0.35, end: 3.1, chapter: 1, route: null, fr: "Bonjour.", en: "Hello." },
      { start: 8.55, end: 12.004, chapter: 2, route: "/operations/files", fr: "Ouvrez «Files».|Puis le reste.", en: "Open “Files”.|Then the rest." },
    ],
  };

  it("is built on the video's clock, with every cue's screen in its routes, and passes the shared checks", () => {
    const m = buildManifest(plan, take);
    expect(m).toMatchObject({ schema: 1, slug: "t-video", voice: "fr", duration: 20, audience: "all", part: 1, parts: 1 });
    expect(m.file).toBe("Praxis-LS-99-Test-FR-EN.mp4");
    expect(m.captions).toEqual({ en: "Praxis-LS-99-Test-FR-EN.en.vtt", fr: "Praxis-LS-99-Test-FR-EN.fr.vtt" });
    expect(m.poster).toBe("Praxis-LS-99-Test-FR-EN.jpg");
    expect(m.chapters).toEqual([
      { n: 1, title: { fr: "Un", en: "One" }, start: 0, end: 8.2 },
      { n: 2, title: { fr: "Deux", en: "Two" }, start: 8.2, end: 20 },
    ]);
    expect(m.routes).toEqual(["/operations/files"]);
    // The subtitle's split mark is a display hint, not words.
    expect(m.cues[1].fr).toBe("Ouvrez «Files». Puis le reste.");
    expect(checkManifest(m)).toEqual([]);
    const onTab = buildManifest(plan, { ...take, cues: [take.cues[0], { ...take.cues[1], route: "/operations/files?tab=closed" }] });
    expect(onTab.cues[1].route).toBe("/operations/files?tab=closed");
    expect(onTab.routes).toEqual(["/operations/files"]);
    // A page a line asks for is kept on the line, and opens the video to nobody.
    const asked = buildManifest(plan, { ...take, cues: [take.cues[0], { ...take.cues[1], offer: ["/workspace/tasks"] }] });
    expect(asked.cues[1].offer).toEqual(["/workspace/tasks"]);
    expect(asked.cues[0]).not.toHaveProperty("offer");
    expect(asked.routes).toEqual(["/operations/files"]);
  });

  it("refuses to write a manifest the gate would refuse", () => {
    const bad = { ...take, cues: [{ ...take.cues[0], en: "Hello \u2014 there." }] };
    expect(() => buildManifest(plan, bad)).toThrow(/em dash/);
  });

  it("writes WebVTT the player can load", () => {
    expect(vttStamp(62.5)).toBe("00:01:02.500");
    const text = vtt([{ from: 0.35, to: 3.1, text: "Hello." }, { from: 4, to: 5, text: "a --> b" }]);
    expect(text.startsWith("WEBVTT\n\n1\n00:00:00.350 --> 00:00:03.100\nHello.\n")).toBe(true);
    expect(text).not.toMatch(/a --> b/);
  });
});

describe("the ground on a copy grounded before", () => {
  // ensureMyHrData stops early once Brice has HR records. A row added to the seed after that stop
  // never reaches a copy grounded by an earlier version: "27.5 earned, 0 taken" beside a 5-day leave.
  it("books August's taken leave before it stops early", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/video/ground.js"), "utf8");
    const body = src.slice(src.indexOf("async function ensureMyHrData"));
    const taken = body.indexOf("INSERT INTO leave_ledger");
    const stop = body.indexOf("if (seeded.rows[0]) return");
    expect(taken).toBeGreaterThan(0);
    expect(stop).toBeGreaterThan(0);
    expect(taken).toBeLessThan(stop);
    expect(body.slice(taken, stop)).toMatch(/WHERE NOT EXISTS/);
  });
});

describe("attendance is grounded in LIVE", () => {
  // One clock (15 Dec 2026): every attendance screen reads LIVE whatever the chip says, so a month of
  // attendance written to TEST is a month no picture or video can show.
  it("writes every attendance row through a LIVE client", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/video/ground.js"), "utf8");
    const writes = [...src.matchAll(/await (\w+)\.query\(\s*`(?:INSERT INTO|UPDATE) (attendance_day|attendance_log|work_site)\b/g)];
    expect(writes.length).toBeGreaterThanOrEqual(5);
    for (const [, who, table] of writes) expect(`${table} via ${who}`).toBe(`${table} via live`);
  });
});

describe("the Help Center pictures' crop", () => {
  const { cropOf } = require("../../scripts/guide/shoot");

  // A dialog's box lands on fractions of a pixel; the crop has to be whole ones, and inside the screen.
  it("is in whole pixels of the picture", () => {
    expect(cropOf({ x: 364.5, y: 100.25, width: 640.5, height: 300.3 }, 2)).toEqual({ left: 729, top: 200, width: 1281, height: 601 });
  });

  it("stops at the edge of the screen", () => {
    const c = cropOf({ x: 0, y: 12.7, width: 390, height: 844 - 12.7 }, 2);
    expect({ right: c.left + c.width, bottom: c.top + c.height }).toEqual({ right: 780, bottom: 1688 });
  });
});

describe("the Help Center pictures' ground", () => {
  // The My HR pictures read Brice's HR record. Only the ws2 video's prepare made it, so a copy that had
  // never filmed that video could not take ws-my-hr-leave ("27.5 earned, 5 taken, 2026" not on screen).
  it("grounds Brice's HR record before any picture is taken", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/guide/shoot.js"), "utf8");
    const prepare = src.slice(src.indexOf("if (opts.prepare) {"));
    expect(prepare.slice(0, prepare.indexOf("\n  }\n"))).toMatch(/ground\.ensureMyHrData\(/);
  });

  // My HR › Documents reads Brice's staff papers: a filed CV, a diploma he sent, a request for his ID card.
  it("grounds Brice's staff papers before any picture is taken", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/guide/shoot.js"), "utf8");
    const prepare = src.slice(src.indexOf("if (opts.prepare) {"));
    expect(prepare.slice(0, prepare.indexOf("\n  }\n"))).toMatch(/ground\.ensureMyPapers\(/);
    expect(typeof require("../../scripts/video/ground").ensureMyPapers).toBe("function");
  });

  // The People & HR chapters read departments with their heads and four invented people of TEST only: a hire who
  // has not started, a driver with papers to check, a fixed term that ends soon and one past its end.
  it("grounds the People & HR records before any picture is taken", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/guide/shoot.js"), "utf8");
    const prepare = src.slice(src.indexOf("if (opts.prepare) {"));
    expect(prepare.slice(0, prepare.indexOf("\n  }\n"))).toMatch(/people-ground"\)\.ensurePeopleData\(/);
    const people = require("../../scripts/video/people-ground");
    const seats = new Set(people.DEPARTMENTS.map(([code]) => code));
    for (const [code, , under, head] of people.DEPARTMENTS) {
      expect({ code, under: under === null || seats.has(under), head: head === null || Boolean(CAST[head]) }).toEqual({ code, under: true, head: true });
    }
    for (const p of people.staff()) expect({ who: p.key, seat: seats.has(p.seat), manager: Boolean(CAST[p.manager]) }).toEqual({ who: p.key, seat: true, manager: true });
  });

  // The Hiring and Training chapter opens a candidate and a session by their own fixed id, so the ids a picture
  // names must be the ones the ground writes, or it photographs "not found".
  it("grounds the hiring and training records before any picture is taken", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/guide/shoot.js"), "utf8");
    const prepare = src.slice(src.indexOf("if (opts.prepare) {"));
    expect(prepare.slice(0, prepare.indexOf("\n  }\n"))).toMatch(/hiring-ground"\)\.ensureHiringData\(/);
    const hiring = require("../../scripts/video/hiring-ground");
    const known = new Set([...Object.values(hiring.CANDIDATES), ...Object.values(hiring.SESSIONS)]);
    const chapter = fs.readFileSync(path.join(__dirname, "../../doc/manual/hr-hiring.md"), "utf8");
    const named = [...chapter.matchAll(/^open: \/hr\/(?:candidates|training\/sessions)\/([0-9a-f-]{36})/gm)].map((m) => m[1]);
    expect(named.length).toBeGreaterThan(0);
    for (const id of named) expect({ id, grounded: known.has(id) }).toEqual({ id, grounded: true });
  });

  // The attendance pictures are of a clock with people on it, and the discipline ones of a warning Praxis prepared:
  // three late weeks of at least three late days each. Fewer, and there is no warning to photograph.
  it("grounds the clock, the leave and the discipline cases before any picture is taken", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/guide/shoot.js"), "utf8");
    const prepare = src.slice(src.indexOf("if (opts.prepare) {"));
    expect(prepare.slice(0, prepare.indexOf("\n  }\n"))).toMatch(/time-ground"\)\.ensureTimeData\(/);
    const time = require("../../scripts/video/time-ground");
    expect(time.LATE_WEEKS).toHaveLength(3);
    for (const w of time.LATE_WEEKS) expect(w.minutes.length).toBeGreaterThanOrEqual(3);
    expect(Object.keys(time.NOVEMBER).filter((k) => !CAST[k])).toEqual([]);
  });

  // The payroll pictures read three companies at three different steps, and the review ones a round being
  // scored and a disagreement to answer: none of it is in the sandbox seed.
  it("grounds the payrolls, the deductions and the review rounds before any picture is taken", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/guide/shoot.js"), "utf8");
    const prepare = src.slice(src.indexOf("if (opts.prepare) {"));
    expect(prepare.slice(0, prepare.indexOf("\n  }\n"))).toMatch(/pay-ground"\)\.ensurePayData\(/);
    const pay = require("../../scripts/video/pay-ground");
    expect(Object.keys(pay.SALARIES).filter((k) => !CAST[k])).toEqual([]);
    expect(pay.REQUESTS.some((r) => r.signed)).toBe(true);
    expect(pay.REQUESTS.some((r) => !r.signed)).toBe(true);
    expect(pay.DEDUCTIONS.length).toBeGreaterThan(3);
    expect(Object.keys(pay.ROUNDS)).toEqual(["scoring", "released"]);
  });

  // The Master Data parties pictures read a complete client and supplier with verified scans, a draft,
  // the company's VAT registration and filing calendar, and a LIVE change waiting for the CEO. None of
  // it is in the sandbox seed, so a copy that skipped this ground shows empty tabs and no approval card.
  it("grounds the Master Data parties before any picture is taken", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/guide/shoot.js"), "utf8");
    const prepare = src.slice(src.indexOf("if (opts.prepare) {"));
    expect(prepare.slice(0, prepare.indexOf("\n  }\n"))).toMatch(/ground\.ensureMasterDataParties\(/);
  });

  // The money pictures read treasury accounts in their categories, on ledger accounts entries can post to,
  // with signatories, papers and a statement. The sandbox seed of a copy made before audit G-01 has none of
  // it: every chip reads (0), Readiness asks for a category nobody can set, and the statement is empty.
  it("grounds the Master Data money screens before any picture is taken", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/guide/shoot.js"), "utf8");
    const prepare = src.slice(src.indexOf("if (opts.prepare) {"));
    expect(prepare.slice(0, prepare.indexOf("\n  }\n"))).toMatch(/ground\.ensureMasterDataMoney\(/);
    expect(typeof require("../../scripts/video/ground").ensureMasterDataMoney).toBe("function");
    // Currencies reads a week of the feed and a night's sync that worked: a filming copy has no provider
    // key, and its failed run must not be the company's last sync in a picture.
    const ground = fs.readFileSync(path.join(__dirname, "../../scripts/video/ground.js"), "utf8");
    const body = ground.slice(ground.indexOf("async function ensureMasterDataMoney("));
    const money = body.slice(0, body.indexOf("\n}\n"));
    expect(money).toMatch(/INSERT INTO fx_rate_daily/);
    expect(money).toMatch(/DELETE FROM fx_sync_run WHERE status = 'error'/);
    expect(money).toMatch(/INSERT INTO fx_sync_run/);
    // The Verify waiting in LIVE is dated before the pictures' clock, not on the day of filming.
    expect(money).toMatch(/UPDATE party_change_request SET requested_at = '2026-11-30/);
    // The video brings the feed up to its own day; the pictures' feed stops on their clock, the 1st.
    expect(money).toMatch(/DELETE FROM fx_rate_daily WHERE base_code = 'XAF' AND source = 'exchangerate-api' AND as_of_date > '2026-12-01'/);
    expect(money).toMatch(/DELETE FROM fx_rate_daily WHERE source = 'manual'/);
    // A verified account names who verified it (chk_treasury_verified_stamped, migration 0520): without
    // verified_by the ground stopped every picture of Master Data on a copy that has the constraint.
    expect(money).toMatch(/is_verified = true[\s\S]*verified_by = \(SELECT user_id FROM app_user/);
  });

  // The money video verifies the wallet, sets and releases a dollar rate, and has the CEO approve the LIVE
  // Verify, so every shot puts those back first (§6.32). It is filmed on its own day, not the pictures' 1st,
  // so the feed must reach today or Currencies says the rates may be out of date (§6.25).
  it("puts the Master Data money takes back before each shot", () => {
    const scene = require("../../scripts/video/scenes/mdm1-treasury-currencies-tax");
    const shots = scene.chapters.flatMap((c) => c.shots).filter((s) => s.kind !== "card");
    expect(shots.length).toBeGreaterThan(0);
    for (const shot of shots) expect(typeof shot.ground).toBe("function");
    expect(scene.help).toMatchObject({ series: "Master Data", part: 3, parts: 4 });
    const ground = fs.readFileSync(path.join(__dirname, "../../scripts/video/ground.js"), "utf8");
    const body = ground.slice(ground.indexOf("async function resetMasterDataMoneyTakes("));
    const reset = body.slice(0, body.indexOf("\n}\n"));
    expect(reset).toMatch(/UPDATE treasury_account SET is_verified = false/);
    expect(reset).toMatch(/DELETE FROM fx_rate_daily WHERE source = 'manual'/);
    expect(reset).toMatch(/generate_series\('2026-12-02'::date, \$1::date/);
    expect(reset).toMatch(/\.verify\(live, /);
    // The rest of the series counts this part.
    for (const id of ["mdp1-clients-and-suppliers", "mdp2-your-companies"]) {
      expect(require(`../../scripts/video/scenes/${id}`).help.parts).toBe(4);
      expect(JSON.parse(fs.readFileSync(path.join(__dirname, `../../doc/manual/videos/${id}.json`), "utf8")).parts).toBe(4);
    }
  });

  // The services chapter's rate grid reads a superseded rate (Rate History), a scheduled one ("From …") and a
  // second priced line. The sandbox seed leaves three rates, all starting the day it ran (services audit G-01).
  it("grounds the Master Data services rates before any picture is taken", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/guide/shoot.js"), "utf8");
    const prepare = src.slice(src.indexOf("if (opts.prepare) {"));
    expect(prepare.slice(0, prepare.indexOf("\n  }\n"))).toMatch(/ground\.ensureMasterDataServices\(/);
    expect(typeof require("../../scripts/video/ground").ensureMasterDataServices).toBe("function");
  });

  // The services video sets CMA CGM's 20' rate for later in one take and withdraws it in the next. Every take
  // starts from the grid the chapter shows, so the reset withdraws what a take left, and the withdrawing take
  // is given its rate to withdraw rather than relying on the take before it having run.
  it("starts every take of the services video from the same rate grid", () => {
    const scene = require("../../scripts/video/scenes/mds1-services-costs-rates");
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/video/scenes/mds1-services-costs-rates.js"), "utf8");
    expect(src).toMatch(/ground\.ensureMasterDataServices\(/);
    expect(src).toMatch(/ground\.resetMasterDataServicesTakes\(/);
    const desktop = scene.chapters.flatMap((c) => c.shots).filter((s) => s.kind !== "card");
    for (const shot of desktop) expect(typeof shot.ground).toBe("function");
    const ground = fs.readFileSync(path.join(__dirname, "../../scripts/video/ground.js"), "utf8");
    const body = ground.slice(ground.indexOf("async function resetMasterDataServicesTakes("));
    const reset = body.slice(0, body.indexOf("\n}\n"));
    expect(reset).toMatch(/effective_from > CURRENT_DATE/);
    expect(reset).toMatch(/rates\.withdrawCore\(/);
    expect(reset).toMatch(/if \(setLater\)/);
    expect(typeof require("../../scripts/video/ground").resetMasterDataServicesTakes).toBe("function");
  });

  // The Library pictures read files filed on the Library itself, a second version, an expiring certificate, an
  // operations file's document and two documents in the Trash. None is in the sandbox seed, and the party papers
  // the ground files must carry the product's own reference, or the Library shows them with no number.
  it("grounds the Library before any picture is taken", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/guide/shoot.js"), "utf8");
    const prepare = src.slice(src.indexOf("if (opts.prepare) {"));
    expect(prepare.slice(0, prepare.indexOf("\n  }\n"))).toMatch(/ground\.ensureLibraryData\(/);
    const ground = fs.readFileSync(path.join(__dirname, "../../scripts/video/ground.js"), "utf8");
    const body = ground.slice(ground.indexOf("async function ensureLibraryData("));
    expect(body).toMatch(/SET entity_ref = '\$\{table\}:' \|\| x\.document_id/);
    // The activity log is written on the real clock: lines after the pictures' day go, and the
    // Activity picture shows dated downloads by the cast instead of the filming copy's own glances.
    expect(body).toMatch(/DELETE FROM document_activity WHERE created_at > \$1::date \+ 1/);
    expect(body).toMatch(/'DOWNLOADED'/);
    expect(typeof require("../../scripts/video/ground").ensureLibraryData).toBe("function");
  });

  // Settings & Admin (G-01): with the Website package off, Website Pages shows only "The public site is
  // off", so the cards, Proof and Wording could not be pictured on a fresh copy.
  it("switches the Website package on before any picture is taken", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/guide/shoot.js"), "utf8");
    const prepare = src.slice(src.indexOf("if (opts.prepare) {"));
    expect(prepare.slice(0, prepare.indexOf("\n  }\n"))).toMatch(/ground\.ensureSettingsData\(/);
    expect(typeof require("../../scripts/video/ground").ensureSettingsData).toBe("function");
  });
});

describe("the ground switches Praxis AI on", () => {
  // A fresh copy has the assistant switch off, and the shell then withdraws Praxis AI from the
  // Monitor row: the ribbon picture lost it on a retake with nothing failing.
  it("turns both assistant switches on through the platform's override, every time it brands", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/video/ground.js"), "utf8");
    const brand = src.slice(src.indexOf("async function applyBranding"), src.indexOf("async function switchOnAssistant"));
    expect(brand).toMatch(/await switchOnAssistant\(log\)/);
    const body = src.slice(src.indexOf("async function switchOnAssistant"));
    expect(body).toMatch(/tenants\.setFeature\(SLUG, key, "on"/);
    expect(body).toMatch(/"ai\.assistant", "ai\.assistant\.backend"/);
  });
});

describe("filming drops the clock reminder window (10/12/2026)", () => {
  // The reminder follows the REAL time of day on the server, so after the start
  // time "Time to Clock In" covered every picture and every scene. Both filming
  // browsers drop it through ONE helper; the app and real people keep it.
  const { CLOCK_STATE_ROUTE, withoutReminder, dropClockReminder } = require("../../scripts/video/quiet-reminder");
  const due = () => ({ kind: "CLOCK_IN", due_at: "2026-12-10T07:00:00.000Z", snooze_minutes: [], snoozed_until: null });

  it("matches the clock's own read and nothing next to it", () => {
    expect(CLOCK_STATE_ROUTE.test("http://smartls.praxisls.com/api/tenant/attendance/me")).toBe(true);
    expect(CLOCK_STATE_ROUTE.test("http://smartls.praxisls.com/api/tenant/attendance/me?device=abc")).toBe(true);
    expect(CLOCK_STATE_ROUTE.test("http://smartls.praxisls.com/api/tenant/attendance/mentions")).toBe(false);
    expect(CLOCK_STATE_ROUTE.test("http://smartls.praxisls.com/api/tenant/attendance/reminder/snooze")).toBe(false);
  });

  it("empties the reminder, bare or wrapped in data, and keeps the rest of the answer", () => {
    expect(withoutReminder({ data: { linked: true, open: null, reminder: due() } })).toEqual({ data: { linked: true, open: null, reminder: null } });
    expect(withoutReminder({ linked: true, reminder: due() })).toEqual({ linked: true, reminder: null });
    expect(withoutReminder({ data: { linked: false } })).toEqual({ data: { linked: false } });
    expect(withoutReminder(null)).toBeNull();
  });

  it("answers the filming browser's read with no reminder, and passes a non-JSON answer through", async () => {
    let handler = null;
    const context = { route: async (pattern, fn) => { expect(pattern).toBe(CLOCK_STATE_ROUTE); handler = fn; } };
    await dropClockReminder(context, { port: 8080 });
    expect(typeof handler).toBe("function");

    const request = () => ({ url: () => "http://smartls.praxisls.com/api/tenant/attendance/me?device=abc", headers: () => ({ authorization: "Bearer t" }) });
    const sent = [];
    const fetched = [];
    const res = { json: async () => ({ data: { linked: true, reminder: due() } }) };
    await handler({ request, fetch: async (o) => { fetched.push(o); return res; }, fulfill: async (o) => sent.push(o) });
    expect(sent[0]).toEqual({ response: res, json: { data: { linked: true, reminder: null } } });

    const html = { json: async () => { throw new SyntaxError("not json"); } };
    await handler({ request, fetch: async () => html, fulfill: async (o) => sent.push(o) });
    expect(sent[1]).toEqual({ response: html });
  });

  it("fetches the read from this machine's API, never the deployed host (G-02, 15/12/2026)", async () => {
    // route.fetch() does not see the browser's --host-resolver-rules: without
    // this it sent the cast's token to the real site, whose 401 signed the
    // person out after one page.
    let handler = null;
    await dropClockReminder({ route: async (_p, fn) => { handler = fn; } }, { port: 8080 });
    const fetched = [];
    await handler({
      request: () => ({ url: () => "http://smartls.praxisls.com/api/tenant/attendance/me?device=abc", headers: () => ({ authorization: "Bearer t" }) }),
      fetch: async (o) => { fetched.push(o); return { json: async () => ({}) }; },
      fulfill: async () => {},
    });
    expect(fetched[0].url).toBe("http://127.0.0.1:8080/api/tenant/attendance/me?device=abc");
    expect(fetched[0].headers).toEqual({ authorization: "Bearer t", host: "smartls.praxisls.com" });
  });

  it("is installed by both the Help pictures and the training videos, before their first page", () => {
    const root = path.join(__dirname, "..", "..", "scripts");
    for (const [file, before] of [["guide/shoot.js", "context.newPage()"], ["video/film.js", "context.newPage()"]]) {
      const src = fs.readFileSync(path.join(root, file), "utf8");
      expect(src).toMatch(/require\("(\.\.\/video|\.)\/quiet-reminder"\)/);
      const call = src.indexOf("await dropClockReminder(context)");
      expect(call).toBeGreaterThan(-1);
      // The route must be on the context before the page that would read /attendance/me opens.
      expect(src.indexOf(before, call)).toBeGreaterThan(call);
      // No second, hand-written copy of the filter left behind.
      expect(src).not.toMatch(/o\.reminder = null/);
    }
  });

  it("and so does the English sign-in page, under the app's own key", async () => {
    // The sign-in page opens in the company's language (24/12/2026): a French company's would have
    // stopped every picture and every scene at the first button.
    const { inEnglish, SIGN_IN_LANGUAGE_KEY } = require("../../scripts/video/browser");
    const root = path.join(__dirname, "..", "..");
    const i18n = fs.readFileSync(path.join(root, "client/src/lib/i18n.ts"), "utf8");
    const base = /LANG_KEY = "([^"]+)"/.exec(i18n)[1];
    const tail = /SIGN_IN_KEY = `\$\{LANG_KEY\}([^`]+)`/.exec(i18n)[1];
    expect(SIGN_IN_LANGUAGE_KEY).toBe(base + tail);

    const scripts = [];
    await inEnglish({ addInitScript: async (fn, key) => scripts.push([fn, key]) });
    const kept = {};
    global.window = { sessionStorage: { setItem: (k, v) => { kept[k] = v; } } };
    try {
      scripts[0][0](scripts[0][1]);
    } finally {
      delete global.window;
    }
    // With the time of the press: one with none is taken for somebody else's, and the company's language came back.
    const at = SIGN_IN_LANGUAGE_KEY + /SIGN_IN_AT_KEY = `\$\{SIGN_IN_KEY\}([^`]+)`/.exec(i18n)[1];
    expect(kept).toEqual({ [SIGN_IN_LANGUAGE_KEY]: "en", [at]: expect.stringMatching(/^\d{13}$/) });

    for (const file of ["scripts/guide/shoot.js", "scripts/video/film.js"]) {
      const src = fs.readFileSync(path.join(root, file), "utf8");
      const call = src.indexOf("await inEnglish(context)");
      expect(call).toBeGreaterThan(-1);
      expect(src.indexOf("context.newPage()", call)).toBeGreaterThan(call);
    }
  });

  it("lives in the filming tooling only, never in the app or the server", () => {
    const { spawnSync } = require("node:child_process");
    const r = spawnSync("git", ["grep", "-l", "quiet-reminder", "--", "src", "client/src"], { cwd: path.join(__dirname, "..", ".."), encoding: "utf8" });
    // git grep exits 1 when nothing matches, which is the answer wanted here.
    expect(r.status).toBe(1);
    expect(r.stdout.trim()).toBe("");
  });
});

describe("the Control chapter's ground (Control audit G-01)", () => {
  // Portal Access was empty in both environments and Access Reviews had none: the Control pictures
  // would have shown empty states. The prepare grounds an auditor and a review.
  it("grounds Control's portal logins and an access review before any picture is taken", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/guide/shoot.js"), "utf8");
    const prepare = src.slice(src.indexOf("if (opts.prepare) {"));
    expect(prepare.slice(0, prepare.indexOf("\n  }\n"))).toMatch(/ground\.ensureControlData\(/);
    expect(typeof require("../../scripts/video/ground").ensureControlData).toBe("function");
  });
});

describe("the Library video starts every take from the same Library (15/12/2026)", () => {
  // Its takes upload a file, remove a supplier's paper, Restore one row of the Trash and Delete the other for good.
  // A take that ran before the next must leave nothing behind, or the next shows an extra row, an empty Trash,
  // or a Delete for Good that finds nothing.
  it("deletes the uploads, puts back what was removed and makes the Trash again", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/video/ground.js"), "utf8");
    const body = src.slice(src.indexOf("async function resetLibraryTakes("));
    const end = body.indexOf("\n}\n");
    const reset = body.slice(0, end);
    expect(reset).toMatch(/DELETE FROM document_vault WHERE title = ANY\(\$1\)", \[LIBRARY_TAKE_TITLES\]/);
    expect(reset).toMatch(/DELETE FROM entity_document WHERE document_number = 'PAT\/DLA\/2023\/0877'/);
    expect(reset).toMatch(/trash\.restore\(c, \{ id, actor: \{\}, mayRemove: async \(\) => true \}\)/);
    expect(reset).toMatch(/await ensureLibraryData\(log, \{ day \}\)/);
    const g = require("../../scripts/video/ground");
    expect(typeof g.resetLibraryTakes).toBe("function");
    expect(g.LIBRARY_TAKE_TITLES).toContain("Customs Brokerage Agreement 2027");
  });

  it("is the ground of every filmed shot of the scene, and uploads a file the reset deletes", () => {
    const scene = require("../../scripts/video/scenes/lib1-library");
    const shots = scene.chapters.flatMap((c) => c.shots).filter((s) => s.kind !== "card");
    expect(shots.length).toBeGreaterThan(0);
    for (const shot of shots) {
      expect(shot.env).toBe("sandbox");
      expect(typeof shot.ground).toBe("function");
    }
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/video/scenes/lib1-library.js"), "utf8");
    for (const title of require("../../scripts/video/ground").LIBRARY_TAKE_TITLES) expect(src).toContain(title);
  });
});

describe("a filming browser never reaches the deployed tenant (15/12/2026)", () => {
  // The origin is treated as secure, so Chromium upgrades the app's live socket to wss://, port 443. Only port
  // 80 was mapped to this machine, so the socket went to the DEPLOYED tenant (through the proxy, on a cloud
  // session), was refused, and the app refreshed its session on every retry until a refresh cut short by a page
  // load ended it: the Library video lost Josiane's session on its third and fourth shots.
  const { localArgs } = require("../../scripts/video/browser");

  it("sends every port of the tenant's host to this machine", () => {
    const args = localArgs("http://smartls.praxisls.com", 8080, {});
    expect(args).toContain("--host-resolver-rules=MAP smartls.praxisls.com 127.0.0.1:8080");
    expect(args.join(" ")).not.toMatch(/MAP smartls\.praxisls\.com:\d/);
    expect(args.some((a) => a.startsWith("--proxy"))).toBe(false);
  });

  it("refuses to open a browser without the port, which would find the deployed site", () => {
    expect(() => localArgs("http://smartls.praxisls.com", undefined, {})).toThrow(/port/);
  });

  it("keeps the tenant's host off a machine's outbound proxy", () => {
    const args = localArgs("http://smartls.praxisls.com", 8080, { HTTPS_PROXY: "http://127.0.0.1:3128" });
    expect(args).toContain("--proxy-server=http://127.0.0.1:3128");
    expect(args).toContain("--proxy-bypass-list=smartls.praxisls.com");
  });

  it("is the one rule for the videos and the Help Center's pictures", () => {
    for (const file of ["../../scripts/video/film.js", "../../scripts/guide/shoot.js"]) {
      const src = fs.readFileSync(path.join(__dirname, file), "utf8");
      expect(src).toMatch(/localArgs\(/);
      expect(src).not.toMatch(/host-resolver-rules/);
    }
  });
});

describe("the Library's sample downloads are made once, on the newest version (15/12/2026)", () => {
  // Checked before the version was chosen, a second run found Brice's download on version 2 and put it on
  // version 1, so the Activity view filmed it twice.
  it("chooses the newest version first, then checks it", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/video/ground.js"), "utf8");
    const from = src.indexOf("async function ensureLibraryData(");
    const body = src.slice(from, src.indexOf("\nasync function ", from + 1));
    expect(body).toMatch(/WITH d AS \(SELECT dv\.doc_id FROM document_vault dv WHERE \$\{match\} AND dv\.trashed_at IS NULL ORDER BY dv\.version_no DESC LIMIT 1\)/);
    expect(body).toMatch(/WHERE NOT EXISTS \(SELECT 1 FROM document_activity a WHERE a\.doc_id = d\.doc_id/);
  });
});

describe("a shot opens its page only once the sign-in's calls are over (15/12/2026)", () => {
  // The sign-in's first page refreshed the session a second later; the shot's own page load cut that call off,
  // so the server had rotated the token and the browser had not, and the next refresh ended the session.
  it("waits for the API to fall quiet at the end of the sign-in", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/video/film.js"), "utf8");
    const signIn = src.slice(src.indexOf("async function signIn("), src.indexOf("async function quietApi("));
    expect(signIn).toMatch(/await quietApi\(page\);\n\}/);
    const quiet = src.slice(src.indexOf("async function quietApi("));
    expect(quiet).toMatch(/page\.on\("request", on\)/);
    expect(quiet).toMatch(/page\.on\("requestfailed", off\)/);
  });
});

describe("the Settings & Admin video's ground", () => {
  const ground = fs.readFileSync(path.join(__dirname, "../../scripts/video/ground.js"), "utf8");
  const scene = fs.readFileSync(path.join(__dirname, "../../scripts/video/scenes/set1-settings-admin.js"), "utf8");

  // The numbering chapter sets SLS's Final Invoice series to start at 312 in TEST. A starting number
  // can be set only while the series has issued nothing, so a second take would find the button gone
  // unless the take is undone first.
  it("undoes the starting number a take set, and only one nothing was issued from", () => {
    expect(typeof require("../../scripts/video/ground").resetSettingsTakes).toBe("function");
    const body = ground.slice(ground.indexOf("async function resetSettingsTakes("));
    const fn = body.slice(0, body.indexOf("\n}\n"));
    expect(fn).toMatch(/tenantClient\(SLUG, "sandbox"\)/);
    expect(fn).toMatch(/d\.seq = d\.start_seq - 1/);
    expect(fn).toMatch(/module_key = 'MOD-51'/);
    expect(scene).toMatch(/ground\.resetSettingsTakes\(/);
  });
});

describe("the My Notes video", () => {
  const notes = require("../../scripts/video/notes-ai");
  const { planOf: plan } = require("../../scripts/video/make");
  const { microphoneArgs } = require("../../scripts/video/film");
  const scene = plan(require("../../scripts/video/scenes/nt1-my-notes"));

  it("hands back, from the microphone, exactly the words the viewer heard", () => {
    const said = scene.shots.flatMap((s) => s.lines.filter((l) => l.voice).map((l) => l.speech));
    expect(said).toEqual([notes.SPOKEN.meeting, notes.SPOKEN.visit]);
    for (const s of scene.shots.filter((x) => x.microphone)) expect(s.lines.filter((l) => l.voice)).toHaveLength(1);
  });

  it("gives a shot with a microphone a browser that hears its own spoken line", () => {
    const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "voice-"));
    const shot = { id: "c01s01", lines: [{ id: "c01s01l01" }, { id: "c01s01l02", voice: { lang: "en", name: "x" } }] };
    expect(() => microphoneArgs(shot, dir)).toThrow(/run the narrate step/);
    fs.writeFileSync(path.join(dir, "c01s01l02.wav"), "");
    expect(microphoneArgs(shot, dir).join(" ")).toContain("c01s01l02.wav%noloop");
    expect(() => microphoneArgs({ id: "c01s02", lines: [{ id: "a" }] }, dir)).toThrow(/exactly one of its lines/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("tidies the note typed on camera within the product's own rules: nothing left out, nothing added", () => {
    const rules = require("../../src/modules/dashboard/notes/notes.tidy.rules");
    const { myNote } = require("../../packages/shared");
    const doc = myNote.cleanDoc({ type: "doc", content: notes.HURRIED.map((t) => ({ type: "paragraph", content: [{ type: "text", text: t }] })) });
    const lines = rules.linesOf(doc);
    const messages = [{ role: "system", content: rules.systemPrompt("en") }, { role: "user", content: rules.userPrompt({ title: "", lines }) }];
    expect(notes.isTidy(messages)).toBe(true);
    const out = JSON.stringify(rules.apply({ title: "", doc }, notes.tidy(messages)));
    for (const s of notes.TIDIED.sections) for (const l of s.lines) expect(out).toContain(l.text);
    for (const typed of notes.HURRIED) expect(out).not.toContain(typed);
  });

  it("lays its own point of the story before every shot that opens the product", () => {
    for (const s of scene.shots.filter((x) => x.kind !== "card")) expect([s.id, typeof s.ground]).toEqual([s.id, "function"]);
  });
});

describe("the video about getting help", () => {
  const help = require("../../scripts/video/help-ai");
  const { planOf: plan } = require("../../scripts/video/make");
  const { filesUnder, filesOf } = require("../../scripts/video/help-video-ground");
  const answers = require("../../src/modules/help/help-answer");
  const scene = plan(require("../../scripts/video/scenes/hc1-getting-help"));
  const ask = (q, sources) => [{ role: "system", content: answers.INSTRUCTION }, { role: "user", content: answers.promptOf(q, sources) }];
  const SOURCES = [
    { n: 1, kind: "section", title: "Leave", detail: "My Workspace", body: "Leave has two views." },
    { n: 2, kind: "task", title: "Request Leave", detail: "My Workspace · Leave", body: "4. Press Send Request." },
    { n: 3, kind: "moment", title: "My Workspace, Part 2", detail: "On your phone · 08:25", body: "He taps." },
  ];

  it("answers the question typed on camera within the product's own rules, every sentence on a result that says it", () => {
    const messages = ask(help.HOW.question, SOURCES);
    expect(help.isHelp(messages)).toBe(true);
    const said = answers.parseReply(help.reply(messages), SOURCES.length);
    expect(said.map((s) => s.cites)).toEqual([[2], [2], [3]]);
    for (const s of said) expect(s.text).not.toMatch(/[–—]|--|\[/);
  });

  it("has no answer to any other question, and stops the take when the guide no longer says it", () => {
    expect(help.reply(ask("Où est mon camion ?", SOURCES))).toBe("NONE");
    expect(() => help.reply(ask(help.HOW.question, SOURCES.slice(0, 1)))).toThrow(/no longer finds Request Leave/);
  });

  it("names the late tasks that were read, oldest first, and never makes one up", () => {
    const { call, say } = require("../../scripts/video/ai-ground");
    const rows = [{ title: "B", due_at: "2026-12-20T09:00:00Z" }, { title: "A", due_at: "2026-12-18T09:00:00Z" }];
    const { text } = help.LATE.brain(2, [{ sample: rows }], { call, say });
    expect(text.replace(/\*/g, "")).toMatch(help.LATE.opens);
    expect(text.indexOf("**A**, prévue le 18/12/2026")).toBeLessThan(text.indexOf("**B**, prévue le 20/12/2026"));
    expect(() => help.LATE.brain(2, [{ sample: [] }], { call, say })).toThrow(/No late task/);
  });

  it("finds a video's four files under the library's folders, and says what is missing", () => {
    const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "library-"));
    fs.mkdirSync(path.join(dir, "Part-1"));
    for (const f of ["a.mp4", "a.en.vtt", "a.fr.vtt"]) fs.writeFileSync(path.join(dir, "Part-1", `Praxis-LS-${f}`), "");
    const m = { file: "Praxis-LS-a.mp4", captions: { en: "Praxis-LS-a.en.vtt", fr: "Praxis-LS-a.fr.vtt" }, poster: "Praxis-LS-a.jpg" };
    expect(filesOf(m, filesUnder([dir, path.join(dir, "not-there")]))).toEqual({ missing: ["Praxis-LS-a.jpg"] });
    fs.writeFileSync(path.join(dir, "Praxis-LS-a.jpg"), "");
    expect(Object.keys(filesOf(m, filesUnder([dir])).files)).toEqual(["video", "captions_en", "captions_fr", "poster"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("writes the five choices on the closing card, in the order the voice says them, by the names the screens show", () => {
    // The rows alone: the whole card inlines the client's fonts, which the backend job does not install.
    const { choiceRows } = require("../../scripts/video/style");
    const { closing } = require("../../scripts/video/scenes/hc1-getting-help");
    const dict = fs.readFileSync(path.join(__dirname, "../../client/src/lib/i18n-dict.ts"), "utf8");
    const said = scene.shots[scene.shots.length - 1].lines.map((l) => l.fr).join(" ");
    const at = closing.choices.map((c) => said.indexOf(c.keys === "Ctrl + K" ? "Contrôle et K" : c.name === "ⓘ" ? "“i”" : c.name));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at).not.toContain(-1);
    for (const c of closing.choices.slice(1)) expect(dict).toContain(`"${c.name}": "${c.other}"`);
    const rows = choiceRows(closing.choices).split("</li>").filter(Boolean);
    expect(rows).toHaveLength(5);
    closing.choices.forEach((c, i) => { for (const t of [c.need, c.name, c.other, c.keys || ""]) expect(rows[i]).toContain(t); });
  });

  it("lays its own ground before every shot that opens the product, and shows nobody else's viewing", () => {
    for (const s of scene.shots.filter((x) => x.kind !== "card")) expect([s.id, typeof s.ground]).toEqual([s.id, "function"]);
    expect(JSON.stringify(scene.shots.map((s) => s.lines.map((l) => [l.fr, l.en])))).not.toMatch(/Viewers|Not Watched/);
  });
});

describe("one chapter filmed again in a finished film", () => {
  const { splice, readVtt } = require("../../scripts/video/replace-chapter");
  const old = require("../../doc/manual/videos/p1-first-steps.json");
  const chapter = old.chapters[8];
  const part = { length: 70, cues: [{ start: 0.4, end: 5, route: "/help", fr: "Une | question", en: "A question" }, { start: 60, end: 69, route: null, fr: "Fin", en: "End" }] };
  const { manifest, delta } = splice(old, 9, part);

  it("keeps what comes before to the hundredth and moves what comes after by one amount", () => {
    expect(delta).toBeCloseTo(70 - (chapter.end - chapter.start), 2);
    expect(manifest.duration).toBeCloseTo(old.duration + delta, 2);
    expect(manifest.cues.filter((c) => c.chapter < 9)).toEqual(old.cues.filter((c) => c.chapter < 9));
    const after = old.cues.filter((c) => c.chapter > 9);
    manifest.cues.filter((c) => c.chapter > 9).forEach((c, i) => {
      expect(c.start).toBeCloseTo(after[i].start + delta, 2);
      expect([c.fr, c.en, c.route]).toEqual([after[i].fr, after[i].en, after[i].route]);
    });
    expect(manifest.cues.find((c) => c.chapter === 9)).toMatchObject({ start: Math.round((chapter.start + 0.4) * 100) / 100, fr: "Une question" });
    expect([manifest.slug, manifest.file]).toEqual([old.slug, old.file]);
  });

  it("reads a caption file as it was written", () => {
    const { vtt } = require("../../scripts/video/manifest");
    const rows = [{ from: 1.5, to: 3.25, text: "One" }, { from: 61, to: 62.75, text: "Two" }];
    expect(readVtt(vtt(rows))).toEqual(rows);
  });
});

"use strict";
/**
 * Audit B5 — ask() and askStream() build their system prompt from ONE shared
 * builder, so the ~2–3 KB rules block can no longer drift between the two paths
 * (it did — PR 4 touched one copy for the per-user blocks), and the static
 * prefix is a single constant the provider can cache.
 */
const fs = require("fs");
const path = require("path");
const orch = require("../../src/services/ai/orchestrator.service");

const SRC = fs.readFileSync(
  path.resolve(__dirname, "../../src/services/ai/orchestrator.service.js"),
  "utf8",
);

test("the static prefix is one constant, independent of the dynamic inputs", () => {
  const a = orch.buildSystemPrompt({ user: { display_name: "Ada" }, mode: "draft", hits: [] });
  const b = orch.buildSystemPrompt({
    user: { display_name: "Bo", email: "bo@example.io" },
    mode: "analyse",
    patternBlock: "\n\nPATTERN-MARKER",
    feedbackBlock: "\n\nFEEDBACK-MARKER",
    prefsBlock: "\n\nPREFS-MARKER",
    hits: [{ ref: "doc:kb", content: "ctx" }],
  });

  // The two paths (ask/askStream) call this same builder, so the static prefix
  // they send is necessarily identical — and equal to the single source constant.
  expect(a.staticPrefix).toBe(b.staticPrefix);
  expect(a.staticPrefix).toBe(orch.SYSTEM_RULES);
  expect(a.staticPrefix).toContain("You are Praxis LS, an OHADA-aware logistics ERP assistant");
});

test("full = static prefix + the per-turn dynamic tail", () => {
  const p = orch.buildSystemPrompt({
    user: { display_name: "Ada" },
    mode: "draft",
    patternBlock: "\n\nPATTERN-MARKER",
    hits: [],
  });
  expect(p.full.startsWith(p.staticPrefix)).toBe(true);
  expect(p.dynamic).toContain("Ada"); // who-is-asking
  expect(p.dynamic).toContain("MODE — DRAFT"); // the mode directive
  expect(p.dynamic).toContain("PATTERN-MARKER"); // the learned-pattern block
  expect(p.dynamic).toContain("CONTEXT:"); // the retrieved context header
  // The static prefix carries none of the per-turn material.
  expect(p.staticPrefix).not.toContain("Ada");
  expect(p.staticPrefix).not.toContain("MODE — DRAFT");
});

test("the rules block exists in exactly ONE place (no duplicated string)", () => {
  const phrase = "You are Praxis LS, an OHADA-aware logistics ERP assistant";
  const occurrences = SRC.split(phrase).length - 1;
  expect(occurrences).toBe(1);
});

test("both ask() and askStream() build from the shared builder", () => {
  const callSites = SRC.split("buildSystemPrompt({ user, patternBlock, feedbackBlock, prefsBlock, accessBlock, mode, screen, hits, timezone, lang: await appLanguage(client, user.user_id) })").length - 1;
  expect(callSites).toBe(2);
});

// AI-06 (10/12/2026): "today" was computed in UTC, so just after midnight in
// Douala the assistant dated a report the day before.
test("today is the company's day, not UTC's", () => {
  const justAfterMidnight = new Date("2026-12-09T23:30:00Z"); // 00:30 on 10/12 in Douala
  const douala = orch.buildSystemPrompt({ user: { display_name: "Ada" }, mode: "ask", hits: [], now: justAfterMidnight, timezone: "Africa/Douala" });
  expect(douala.full).toContain("Today is 10 December 2026.");
  const unknown = orch.buildSystemPrompt({ user: { display_name: "Ada" }, mode: "ask", hits: [], now: justAfterMidnight, timezone: "Not/AZone" });
  expect(unknown.full).toContain("Today is 9 December 2026.");
});

test("the company's zone is read from its first entity", async () => {
  const entityRepo = require("../../src/modules/master/corporate_entity/corporate_entity.repo");
  const spy = jest.spyOn(entityRepo, "first").mockResolvedValue({ timezone: "Africa/Lagos" });
  await expect(orch.companyTimezone({})).resolves.toBe("Africa/Lagos");
  spy.mockResolvedValue(null);
  await expect(orch.companyTimezone({})).resolves.toBe("Africa/Douala");
  spy.mockRestore();
});

// Owner, 31/12/2026: "Ask me which one". A look-up is refused without its record
// (read-facts.js), and these are what the assistant does about it.
test("a question that does not say which one is asked about, never guessed at", () => {
  const { staticPrefix } = orch.buildSystemPrompt({ user: { display_name: "Ada" }, mode: "ask", hits: [] });
  expect(staticPrefix).toMatch(/WHICH ONE/);
  expect(staticPrefix).toMatch(/Only one fits: use it, answer at\s+once, and name it in the answer/);
  expect(staticPrefix).toMatch(/Several fit: do NOT choose one, and do NOT answer for all of them/);
  // The books are the other way round, as on their pages: nobody named is everybody, and it is said.
  expect(staticPrefix).toMatch(/with no company named, leave entity_id out and the figure is all companies together/);
  expect(staticPrefix).toMatch(/`covers` says whose figures they are and for which days: say both/);
});

// Help Center audit A2 (09/12/2026): the drawer showed "Viewing: Finance" and
// sent nothing of it, so "what is overdue here?" was answered without knowing
// where "here" was. The screen now travels with the question.
describe("the screen the person is looking at", () => {
  const screen = { route: "/billing/invoices?view=ageing", title: "Ageing" };

  test("goes into the per-turn tail, never the cached prefix", () => {
    const p = orch.buildSystemPrompt({ user: { display_name: "Ada" }, mode: "ask", screen, hits: [] });
    expect(p.staticPrefix).not.toContain("Ageing");
    expect(p.full).toContain(orch.screenDirective(screen).trim());
    expect(orch.screenDirective(screen)).toMatch(/"Ageing" screen \(\/billing\/invoices\?view=ageing\)/);
  });

  test("adds nothing when no screen was sent", () => {
    expect(orch.screenDirective(null)).toBe("");
    const p = orch.buildSystemPrompt({ user: { display_name: "Ada" }, mode: "ask", hits: [] });
    expect(p.full).not.toContain("LOOKING AT");
  });

  test("is accepted by the ask schema only as a route and a title", () => {
    const { schemas } = require("../../src/modules/ai/assistant/assistant.validator");
    expect(schemas.ask.safeParse({ message: "What is overdue?", screen }).success).toBe(true);
    expect(schemas.ask.safeParse({ message: "x", screen: { route: "https://evil.example", title: "x" } }).success).toBe(false);
    expect(schemas.ask.safeParse({ message: "x", screen: { ...screen, extra: 1 } }).success).toBe(false);
  });
});

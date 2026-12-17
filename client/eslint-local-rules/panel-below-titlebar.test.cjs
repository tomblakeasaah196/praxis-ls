/**
 * Tests for the panel-below-titlebar rule.
 *
 * The invalid cases are the panels that actually shipped under the installed
 * app's window controls: the Dialog drawer variant, the phone record sheet and
 * the first Chat and Mail drawer. The valid cases are what must stay quiet:
 * the panels written the right way, backdrops, centred popups, a bottom bar,
 * and a surface that is full screen only on a phone.
 *
 * Run with:  node --test eslint-local-rules/
 */
"use strict";

const test = require("node:test");
const { RuleTester } = require("eslint");
const parser = require("@typescript-eslint/parser");
const rule = require("./panel-below-titlebar.cjs");

const ruleTester = new RuleTester({
  languageOptions: {
    parser,
    ecmaVersion: 2022,
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

test("panel-below-titlebar", () => {
  ruleTester.run("panel-below-titlebar", rule, {
    valid: [
      // The Praxis AI drawer, the model the others follow.
      { code: 'const a = <div className="fixed bottom-0 right-0 top-[var(--titlebar-h)] z-50 flex flex-col" />;' },
      // The Dialog drawer, written the right way inside cn() with a conditional.
      {
        code: 'const a = <div className={cn("fixed z-50 flex flex-col", right ? cn("right-0 top-[var(--titlebar-h)] h-[calc(100dvh-var(--titlebar-h))]", w) : "left-1/2 bottom-0")} />;',
      },
      // The record sheet, written the right way.
      { code: 'const a = <div className="fixed inset-x-0 bottom-0 top-[var(--titlebar-h)] z-50 flex flex-col" />;' },
      // A backdrop: full screen, but not a column with a header.
      { code: 'const a = <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm" />;' },
      // A centred popup and a palette.
      { code: 'const a = <div className="fixed left-1/2 top-1/2 z-[61] -translate-x-1/2 -translate-y-1/2" />;' },
      { code: 'const a = <div className="fixed inset-0 z-[70] flex items-start justify-center p-4 pt-[12vh]" />;' },
      // A bar along the bottom.
      { code: 'const a = <div className="fixed inset-x-0 bottom-0 z-30 flex" />;' },
      // Full screen only on a phone (no window controls there).
      { code: 'const a = <div className="fixed inset-0 z-[70] flex flex-col md:inset-auto md:bottom-4 md:right-4" />;' },
      { code: 'const a = <div className="fixed inset-0 z-40 flex flex-col md:hidden" />;' },
      // Not fixed at all.
      { code: 'const a = <div className="absolute right-0 top-0 h-full" />;' },
    ],
    invalid: [
      // The Dialog drawer variant before the fix.
      {
        code: 'const a = <div className={cn("fixed z-50 flex w-full flex-col", right ? cn("right-0 top-0 h-dvh", w) : "left-1/2 bottom-0")} />;',
        errors: [{ messageId: "side" }],
      },
      // A hand-made side panel.
      { code: 'const a = <aside className="fixed inset-y-0 right-0 w-[440px] bg-background" />;', errors: [{ messageId: "side" }] },
      { code: 'const a = <aside className="fixed left-0 top-0 h-screen w-72" />;', errors: [{ messageId: "side" }] },
      // The record sheet and the first Chat and Mail drawer.
      {
        code: 'const a = <div className="fixed inset-0 z-50 flex flex-col bg-background pt-[env(safe-area-inset-top)]" />;',
        errors: [{ messageId: "full" }],
      },
      {
        code: 'const a = <aside className="fixed inset-0 z-[45] flex flex-col md:inset-y-0 md:left-auto md:right-0 md:w-[440px]" />;',
        errors: [{ messageId: "full" }],
      },
      // Built in a class helper outside JSX.
      { code: 'const PANEL = cn("fixed right-0 top-0 h-dvh", wide && "w-96");', errors: [{ messageId: "side" }] },
    ],
  });
});

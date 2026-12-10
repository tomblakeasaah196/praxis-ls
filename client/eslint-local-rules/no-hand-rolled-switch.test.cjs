/**
 * Tests for the no-hand-rolled-switch rule.
 *
 * A lint rule's FALSE NEGATIVES are invisible: it reports nothing, the build is
 * green, and a switch with its knob outside its track ships anyway. So the
 * invalid cases are the shapes that have to keep being caught, written from the
 * three switches that actually existed in the tree.
 *
 * The valid cases matter as much. `-translate-x-1/2` is how half the app
 * centres a floating element, a hover arrow nudges with `translate-x-0.5`, and
 * `role="radio"` / `role="checkbox"` buttons are everywhere; a rule that
 * reddened those would be turned off within a week.
 *
 * Run with:  node --test eslint-local-rules/
 */
"use strict";

const test = require("node:test");
const { RuleTester } = require("eslint");
const parser = require("@typescript-eslint/parser");
const rule = require("./no-hand-rolled-switch.cjs");

const ruleTester = new RuleTester({
  languageOptions: {
    parser,
    ecmaVersion: 2022,
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
    globals: { document: "readonly", window: "readonly" },
  },
});

test("no-hand-rolled-switch", () => {
  ruleTester.run("no-hand-rolled-switch", rule, {
    valid: [
      // The sanctioned call sites.
      {
        code: 'const a = <Switch checked={on} onChange={setOn} label="Alerts" />;',
        filename: "src/features/settings/x.tsx",
      },
      {
        code: 'const a = <Toggle checked={on} onChange={setOn} label="Alerts" />;',
        filename: "src/features/settings/x.tsx",
      },

      // Other roles are none of this rule's business.
      { code: 'const a = <button role="radio" aria-checked={on} />;', filename: "src/x.tsx" },
      { code: 'const a = <button role="checkbox" />;', filename: "src/x.tsx" },
      { code: "const a = <button role={kind} />;", filename: "src/x.tsx" },
      { code: 'const p = { role: "dialog" };', filename: "src/x.tsx" },
      { code: 'el.setAttribute("role", "dialog");', filename: "src/x.tsx" },

      // Centring and arrows: a translate without the track-and-knob company.
      {
        code: 'const a = <div className="fixed left-1/2 -translate-x-1/2 rounded-full transition-transform" />;',
        filename: "src/x.tsx",
      },
      {
        code: 'const a = <span className="transition-transform group-hover:translate-x-0.5">go</span>;',
        filename: "src/x.tsx",
      },
      // A pill with no transform: nothing slides.
      {
        code: 'const a = <span className="rounded-full bg-card px-2 text-xs" />;',
        filename: "src/x.tsx",
      },
      // Sliding but not round (a drawer).
      {
        code: 'const a = <aside className={cn("transition-transform", open ? "translate-x-0" : "-translate-x-full")} />;',
        filename: "src/x.tsx",
      },
      // peer-checked without a pill: a styled radio card, not a switch.
      {
        code: 'const a = <div className="peer-checked:border-primary rounded-lg border" />;',
        filename: "src/x.tsx",
      },

      // The primitives hold the one real role="switch" each, in all three apps.
      {
        code: 'const a = <button role="switch" aria-checked={on} className="rounded-full"><span className="rounded-full transition-transform translate-x-6" /></button>;',
        filename: "client/src/components/ui/switch.tsx",
      },
      {
        code: 'const a = <button role="switch" />;',
        filename: "public-web/src/components/ui/switch.tsx",
      },
      {
        code: 'const a = <button role="switch" />;',
        filename: "C:\\repo\\platform-console\\src\\components\\ui\\switch.tsx",
      },
    ],

    invalid: [
      // 1 — the literal attribute, and its expression-container rewrite.
      {
        code: 'const a = <button role="switch" aria-checked={on} />;',
        filename: "src/features/governance/workflows.tsx",
        errors: [{ messageId: "banned" }],
      },
      {
        code: 'const a = <button role={"switch"} />;',
        filename: "src/features/governance/workflows.tsx",
        errors: [{ messageId: "banned" }],
      },

      // 2 — createElement and spread-props objects, and the imperative form.
      {
        code: 'const el = React.createElement("button", { role: "switch", "aria-checked": on });',
        filename: "src/x.tsx",
        errors: [{ messageId: "banned" }],
      },
      {
        code: 'const props = { "role": "switch" };',
        filename: "src/x.tsx",
        errors: [{ messageId: "banned" }],
      },
      {
        code: 'el.setAttribute("role", "switch");',
        filename: "src/x.tsx",
        errors: [{ messageId: "banned" }],
      },

      // 3 — the knob-in-track class shapes, as they were actually written.
      //     settings/controls.tsx: static part and on/off translate in cn().
      {
        code: `const a = <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform", checked ? "translate-x-[22px]" : "translate-x-0.5")} />;`,
        filename: "src/components/settings/controls.tsx",
        errors: [{ messageId: "banned" }],
      },
      //     governance/workflows.tsx: a template literal with a conditional.
      {
        code: "const a = <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${on ? \"translate-x-6\" : \"translate-x-1\"}`} />;",
        filename: "src/features/governance/workflows.tsx",
        errors: [{ messageId: "banned" }],
      },
      //     a plain string, with a variant prefix on the translate.
      {
        code: 'const a = <span className="h-4 w-4 rounded-full bg-white motion-safe:transition-transform peer-checked:translate-x-6" />;',
        filename: "src/x.tsx",
        errors: [{ messageId: "banned" }],
      },
      //     the class string built outside JSX.
      {
        code: 'const knob = cn("rounded-full bg-white transition-transform", on && "translate-x-5");',
        filename: "src/x.tsx",
        errors: [{ messageId: "banned" }],
      },

      // 4 — the checkbox-restyled-as-a-switch recipe.
      {
        code: 'const a = <div className="peer h-6 w-11 rounded-full bg-muted peer-checked:bg-primary after:absolute after:h-5 after:w-5 after:rounded-full peer-checked:after:translate-x-full" />;',
        filename: "src/x.tsx",
        errors: [{ messageId: "banned" }],
      },

      // One offender reports once, even when it nests a call inside a template.
      {
        code: "const a = <span className={`${cn(\"rounded-full transition-transform\", on ? \"translate-x-6\" : \"translate-x-1\")} x`} />;",
        filename: "src/x.tsx",
        errors: [{ messageId: "banned" }],
      },
    ],
  });
});

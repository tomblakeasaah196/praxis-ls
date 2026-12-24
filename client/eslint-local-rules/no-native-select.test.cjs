/**
 * Tests for the no-native-select rule.
 *
 * The valid cases are the ones to keep: `<option>` children are how four
 * hundred call sites write their choices, so a rule that caught them too would
 * be turned off the day it landed.
 *
 * Run with:  node --test eslint-local-rules/
 */
"use strict";

const test = require("node:test");
const { RuleTester } = require("eslint");
const parser = require("@typescript-eslint/parser");
const rule = require("./no-native-select.cjs");

const ruleTester = new RuleTester({
  languageOptions: {
    parser,
    ecmaVersion: 2022,
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
    globals: { document: "readonly" },
  },
});

const errors = [{ messageId: "banned" }];

test("no-native-select", () => {
  ruleTester.run("no-native-select", rule, {
    valid: [
      '<Select value={v} onChange={(e) => set(e.target.value)}><option value="a">A</option></Select>',
      '<Select value={v} onValueChange={set}><optgroup label="G"><option value="a">A</option></optgroup></Select>',
      "<Select value={v} onValueChange={set} options={options} />",
      "<SearchSelect path={path} />",
      "<Form.select />",
      'document.createElement("button");',
      'React.createElement(Select, { value });',
      'input.select();',
      'const select = "select";',
    ],
    invalid: [
      { code: '<select value={v} onChange={go}><option value="a">A</option></select>', errors },
      { code: "<select {...props} />", errors },
      { code: "<label>Type <select multiple>{rows}</select></label>", errors },
      { code: 'React.createElement("select", { value });', errors },
      { code: 'createElement("select");', errors },
      { code: 'const el = document.createElement("select");', errors },
    ],
  });
});

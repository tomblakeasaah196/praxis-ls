/**
 * no-native-select: choosing one option from a list is `<Select>`, never the
 * browser's `<select>`.
 *
 * WHY THIS IS A GATE AND NOT A CONVENTION. The open list of a native select is
 * not ours to style. On a phone it is Android's or iOS's own picker: a tenant's
 * form opened a black system panel in another typeface, with a blue radio
 * button, over their own colours (24/12/2026). On a computer the closed box took
 * our tokens and the open list was still the browser's. No class fixes either.
 *
 * There were about 430 of them, and the guide told people to use one. Each was
 * the shortest thing to type, and will be again, which is what a rule is for.
 *
 * WHAT TO USE INSTEAD:
 *   a list the screen has   ->  <Select value onChange> with the same <option>
 *                               children, or an `options` array when a choice
 *                               shows more than words (components/ui/select.tsx)
 *   records, searched       ->  <SearchSelect>, <EntityPicker>, <EmployeePicker>
 *   a month                 ->  <MonthSelect>
 *   two to four choices     ->  <Segmented>
 *
 * `<option>` and `<optgroup>` are not banned: inside `<Select>` they are how the
 * choices are written, and nothing native is drawn from them.
 *
 * ESCAPE HATCH, deliberately narrow: `eslint-disable-next-line
 * praxis/no-native-select` with a written reason beside it. No file is exempt:
 * `<Select>` itself holds no native select.
 *
 * DETECTION. Two shapes: the JSX element, and any `createElement("select")`
 * (React's or the document's), which is the first rewrite of a banned tag.
 */
"use strict";

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A native <select> opens the browser's or the phone's own list, in none of the tenant's colours: use <Select> from components/ui/select.",
    },
    schema: [],
    messages: {
      banned:
        "A native <select> opens the browser's own list, and on a phone the system's, in none of the tenant's colours or type. Use <Select> from components/ui/select: it takes the same value, onChange and <option> children. See doc/FRONTEND_GUIDE.md §3.5. If this is genuinely the exception, add `eslint-disable-next-line praxis/no-native-select` with a written reason.",
    },
  },

  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type === "JSXIdentifier" && node.name.name === "select") {
          context.report({ node, messageId: "banned" });
        }
      },

      CallExpression(node) {
        const { callee } = node;
        const name =
          callee.type === "Identifier"
            ? callee.name
            : callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier"
              ? callee.property.name
              : null;
        const [tag] = node.arguments;
        if (name === "createElement" && tag && tag.type === "Literal" && tag.value === "select") {
          context.report({ node, messageId: "banned" });
        }
      },
    };
  },
};

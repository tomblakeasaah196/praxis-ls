/**
 * no-hand-rolled-switch: an on/off switch must come from `<Switch>`, not from a
 * `role="switch"` button somebody drew again.
 *
 * WHY THIS IS A GATE AND NOT A CONVENTION. A switch looks like ten lines of
 * Tailwind, so it gets rewritten from memory, and its geometry is exactly the
 * kind of thing memory gets wrong. Three of them existed, and they disagreed.
 * The settings one (used by about twenty pages) put its knob at
 * `translate-x-[22px]` inside a track that was not a flex container, so on
 * AI Control the knob rendered outside the track and the control looked like an
 * empty pill. The page worked, every test was green and nobody was told: the
 * only symptom was a control that could not be seen. A convention that says
 * "use the shared one" loses to the copy that is closer to hand; a gate does
 * not.
 *
 * WHAT YOU GET FROM THE PRIMITIVE and not from a copy: the knob is a child of
 * the track, so it cannot be drawn outside it; `aria-checked`, Space and Enter,
 * a focus ring from the project's ring token, a `busy` state that blocks a
 * second press while a request is in flight, token colours so a tenant's accent
 * is the "on" colour, and `motion-safe:` transitions so reduced motion gets an
 * instant flip.
 *
 * WHAT TO USE INSTEAD:
 *   a bare switch      ->  <Switch checked onChange label="..." />
 *                          (components/ui/switch.tsx; public-web and
 *                          platform-console hold their own copy of it, because
 *                          neither can import from client/)
 *   a labelled row     ->  <Toggle label hint checked onChange />
 *                          (components/settings/controls.tsx)
 *
 * ESCAPE HATCH, deliberately narrow: `eslint-disable-next-line
 * praxis/no-hand-rolled-switch` with a written reason beside it.
 *
 * DETECTION. Four shapes, because a ban one rewrite defeats teaches the
 * rewrite:
 *   1. a JSX attribute            role="switch"   /   role={"switch"}
 *   2. an object property         { role: "switch" }   (createElement, spread
 *      props) and `el.setAttribute("role", "switch")`
 *   3. the knob-in-track shape in class names: one className whose text carries
 *      `rounded-full`, `transition-transform` and a POSITIVE `translate-x-<n>`
 *      (or `translate-x-[...]`, `translate-x-full`). The text is gathered across
 *      the whole className expression, because the real offenders write the
 *      static part in one string and the on/off translate in a conditional
 *      beside it. `-translate-x-1/2` (centring) never matches, and neither does
 *      a hover arrow without `rounded-full` and `transition-transform`.
 *   4. the checkbox-restyled-as-a-switch recipe: `peer-checked:` plus an
 *      `after:`/`before:` knob on a `rounded-full` track.
 *
 * The primitives themselves are exempt by PATH, in each app: they are the
 * implementation everyone is pointed at, and must contain exactly one real
 * `role="switch"`.
 */
"use strict";

/** Files allowed to draw a switch: the primitive, in each of the three apps. */
const ALLOWED = ["components/ui/switch.tsx"];

function isAllowedFile(filename) {
  const normalised = String(filename || "").replace(/\\/g, "/");
  return ALLOWED.some((suffix) => normalised.endsWith(suffix));
}

/** A static string from a Literal, or from a template with no expressions. */
function staticString(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (
    node.type === "TemplateLiteral" &&
    node.expressions.length === 0 &&
    node.quasis.length === 1
  ) {
    return node.quasis[0].value.cooked;
  }
  return null;
}

/** Every string fragment anywhere under `node` (literals and template quasis). */
function collectText(node, out) {
  if (!node || typeof node.type !== "string") return out;
  if (node.type === "Literal") {
    if (typeof node.value === "string") out.push(node.value);
    return out;
  }
  if (node.type === "TemplateElement") {
    out.push(node.value.cooked || "");
    return out;
  }
  for (const key of Object.keys(node)) {
    if (key === "parent" || key === "loc" || key === "range") continue;
    const child = node[key];
    if (Array.isArray(child)) child.forEach((c) => collectText(c, out));
    else if (child && typeof child.type === "string") collectText(child, out);
  }
  return out;
}

// `-translate-x-1/2` must not match: the lookbehind refuses a leading `-` or a
// word character, but allows a variant prefix like `motion-safe:`.
const POSITIVE_TRANSLATE_X = /(?<![-\w])translate-x-(?:\d|\[|full\b|px\b)/;

function looksLikeKnobInTrack(text) {
  if (!text.includes("rounded-full")) return false;
  if (text.includes("transition-transform") && POSITIVE_TRANSLATE_X.test(text)) {
    return true;
  }
  // The peer recipe: a hidden checkbox plus a pseudo-element knob.
  return text.includes("peer-checked:") && /(?:^|[\s:])(?:after|before):/.test(text);
}

const CLASS_HELPERS = new Set(["cn", "clsx", "classNames", "twMerge", "cva"]);

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A hand-rolled on/off switch draws its own geometry and gets it wrong: use <Switch> from components/ui/switch.",
    },
    schema: [],
    messages: {
      banned:
        'A hand-rolled switch has already shipped with its knob outside its track. Use <Switch checked onChange label="..." /> from "@/components/ui/switch" (public-web and platform-console have their own copy at components/ui/switch.tsx), or <Toggle> from "@/components/settings/controls" for a labelled row. See doc/FRONTEND_GUIDE.md §3.5. If this is genuinely the exception, add `eslint-disable-next-line praxis/no-hand-rolled-switch` with a written reason.',
    },
  },

  create(context) {
    const filename = (context.filename || context.getFilename?.() || "").toString();
    if (isAllowedFile(filename)) return {};

    /** Nodes already reported, so a className inside a `cn()` inside a template reports once. */
    const reported = new Set();

    function insideReported(node) {
      for (let p = node.parent; p; p = p.parent) if (reported.has(p)) return true;
      return false;
    }

    function checkClassText(node) {
      if (reported.has(node) || insideReported(node)) return;
      if (looksLikeKnobInTrack(collectText(node, []).join(" "))) {
        reported.add(node);
        context.report({ node, messageId: "banned" });
      }
    }

    return {
      /** 1, and the className side of 3 and 4. */
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier") return;
        if (node.name.name === "role") {
          const v = node.value;
          const str =
            v && v.type === "JSXExpressionContainer"
              ? staticString(v.expression)
              : staticString(v);
          if (str === "switch") context.report({ node, messageId: "banned" });
          return;
        }
        if (node.name.name === "className" && node.value) checkClassText(node.value);
      },

      /** 2: `{ role: "switch" }`. */
      Property(node) {
        const key =
          node.key.type === "Identifier" && !node.computed
            ? node.key.name
            : staticString(node.key);
        if (key === "role" && staticString(node.value) === "switch") {
          context.report({ node, messageId: "banned" });
        }
      },

      /** 2: `el.setAttribute("role", "switch")`, and a class helper call for 3 and 4. */
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.property.type === "Identifier" &&
          callee.property.name === "setAttribute" &&
          node.arguments.length >= 2 &&
          staticString(node.arguments[0]) === "role" &&
          staticString(node.arguments[1]) === "switch"
        ) {
          context.report({ node, messageId: "banned" });
          return;
        }
        if (callee.type === "Identifier" && CLASS_HELPERS.has(callee.name)) {
          checkClassText(node);
        }
      },

      /** 3 and 4 for a class string built in a template literal outside JSX. */
      TemplateLiteral(node) {
        checkClassText(node);
      },

      /** 3 and 4 for a plain string constant (`const KNOB = "rounded-full ..."`). */
      Literal(node) {
        if (typeof node.value === "string" && node.value.includes("rounded-full")) {
          checkClassText(node);
        }
      },
    };
  },
};

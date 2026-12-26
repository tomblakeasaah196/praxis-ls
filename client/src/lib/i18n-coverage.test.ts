/**
 * Every phrase these screens hand to tr/tv/trc/tn has its French line.
 *
 * Without one, `tr("Page Size")` draws "Page Size" on a French screen and
 * nothing fails: that is how half of the Control Tower's home page stayed in
 * English (24/12/2026). Phrases are keyed by their English, so a reworded one
 * loses its French in the same silent way. This reads the source, so a phrase
 * only a rare state draws is held too.
 *
 * SCREENS lists what is finished. Add a screen here when its French is done.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { en, fr } from "./i18n-dict";

const SRC = path.resolve(__dirname, "..");
const SCREENS = [
  "features/dashboard",
  "features/comms/certificate",
  "features/comms/chat/message-history.tsx",
  "features/notes",
  "features/operations",
  "features/workspace",
  "features/governance/notifications.tsx",
  "features/settings/my-appearance.tsx",
  "features/settings/rail-card.tsx",
  "features/settings/tower-card.tsx",
  "features/masterdata/service-type-dossier.tsx",
  "features/masterdata/service-types.tsx",
  "features/masterdata/milestone-policy-form.tsx",
  "components/audit",
  "components/catalogue-select.tsx",
  "components/command-palette.tsx",
  "components/notification-bell.tsx",
  "features/security/passkey-nudge.tsx",
  "features/security/my-security.tsx",
  "features/security/sessions.tsx",
  "features/security/session-history.tsx",
  "features/security/device-words.ts",
  "app/layout",
  "components/floating-actions.tsx",
  "components/pwa/push-opt-in.tsx",
  "components/quick-actions.tsx",
  "components/settings",
  "components/tabbed-hub.tsx",
  "components/theme-toggle.tsx",
  "lib/push-sync.ts",
  "components/vault-preview-dialog.tsx",
];

const EN = en.strings as Record<string, string>;
const FR = fr.strings as Record<string, string>;

function sources(at: string): string[] {
  if (!fs.statSync(at).isDirectory()) return [at];
  return fs.readdirSync(at).flatMap((name) => {
    // `__scaffold_check__` is the trial screen new-screen.test.ts writes and deletes while this may run.
    if (name.startsWith("__")) return [];
    const p = path.join(at, name);
    if (fs.statSync(p).isDirectory()) return sources(p);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [p] : [];
  });
}

/** The text an argument can be: a literal, or either side of a choice. */
function literals(e: ts.Expression | undefined): string[] {
  if (!e) return [];
  if (ts.isStringLiteralLike(e)) return [e.text];
  if (ts.isParenthesizedExpression(e)) return literals(e.expression);
  if (ts.isConditionalExpression(e)) return [...literals(e.whenTrue), ...literals(e.whenFalse)];
  return [];
}

/** Each phrase of one call, as the dictionary lines that would answer it. */
function asked(call: ts.CallExpression): string[][] {
  if (!ts.isIdentifier(call.expression)) return [];
  const [a, b, c, d] = call.arguments;
  const withContext = (text: string, contexts: string[]) =>
    contexts.length ? contexts.map((x) => [`${text}_${x}`, text]) : [[text]];
  switch (call.expression.text) {
    case "tr":
    case "tv":
      return literals(a).map((t) => [t]);
    case "trc":
      return literals(a).flatMap((t) => withContext(t, literals(b)));
    case "tn":
      return [...literals(b), ...literals(c)].flatMap((t) => withContext(t, literals(d)));
    default:
      return [];
  }
}

function untranslated(file: string): string[] {
  const text = fs.readFileSync(file, "utf8");
  const kind = file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const missing: string[] = [];
  const walk = (node: ts.Node) => {
    if (ts.isCallExpression(node))
      for (const keys of asked(node))
        if (!keys.some((k) => k in FR) || !keys.some((k) => k in EN)) missing.push(keys[0]);
    ts.forEachChild(node, walk);
  };
  walk(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind));
  return missing;
}

describe("the finished screens have their French", () => {
  it.each(SCREENS)("%s", (screen) => {
    const gaps = sources(path.join(SRC, screen)).flatMap((f) =>
      untranslated(f).map((phrase) => `${path.relative(SRC, f)}: ${phrase}`),
    );
    expect(gaps).toEqual([]);
  });
});

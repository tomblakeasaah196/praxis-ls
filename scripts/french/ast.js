/** What screens.js and server.js both need to read a parsed file. */
"use strict";

const SKIPPED = new Set(["loc", "extra", "leadingComments", "trailingComments", "innerComments"]);

/** The child nodes of a node, in order, each with the name it hangs under. */
function children(node) {
  const out = [];
  for (const key of Object.keys(node)) {
    if (SKIPPED.has(key)) continue;
    const value = node[key];
    if (Array.isArray(value)) for (const v of value) { if (v && typeof v.type === "string") out.push([v, key]); }
    else if (value && typeof value.type === "string") out.push([value, key]);
  }
  return out;
}

/** The expression without the brackets and types around it. */
const unwrap = (n) => {
  let node = n;
  while (node && (node.type === "ParenthesizedExpression" || (/^TS/.test(node.type) && node.expression))) node = node.expression;
  return node;
};

/** `toast.error`, `aria-label`, `TABS`: a name as it is written, "" when it is not a plain one. */
const nameOf = (n) => {
  const node = unwrap(n);
  if (!node) return "";
  if (node.type === "Identifier" || node.type === "JSXIdentifier") return node.name;
  if (node.type === "MemberExpression" || node.type === "OptionalMemberExpression" || node.type === "JSXMemberExpression") {
    const prop = node.computed ? "" : node.property.name || "";
    return `${nameOf(node.object)}.${prop}`;
  }
  if (node.type === "JSXNamespacedName") return `${node.namespace.name}:${node.name.name}`;
  return "";
};

/** What `parse` answers; when the file cannot be read, the error says which file it is. */
function parsed(file, parse) {
  try {
    return parse();
  } catch (e) {
    e.message = `${file}: ${e.message}`;
    throw e;
  }
}

const clean = (text) => text.replace(/\s+/g, " ").trim();

/**
 * `// @french:keep <why>` on the line, or on the line above it. Above a whole
 * constant or function of the file, it covers all of it.
 */
function keptLines(ast) {
  const kept = new Set();
  const ends = new Map(ast.program.body.map((statement) => [statement.loc.start.line, statement.loc.end.line]));
  for (const comment of ast.comments || []) {
    if (!/@french:keep\s+\S/.test(comment.value)) continue;
    const next = comment.loc.end.line + 1;
    for (let line = comment.loc.start.line; line <= (ends.get(next) ?? next); line += 1) kept.add(line);
  }
  return kept;
}

module.exports = { children, unwrap, nameOf, clean, keptLines, parsed };

/**
 * Every line the server can write to the Audit Log, read from its own source:
 * the action, and the kind of record the line is about.
 *
 * Only a test imports this. The Audit Log builds a title from both halves
 * ("employee.documents_link_created" on `employee:<id>`), so checking the
 * action alone lets a title through that names the wrong thing.
 *
 * It follows the ways the server writes them: a literal, `events.CREATED` from
 * a `*.events.js`, a template, a constant, a choice (`a ? b : c`), a small
 * function that returns one, and a helper that is handed the action. What it
 * cannot follow comes back as "*", and the test lists those by name.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import ts from "typescript";

export type AuditLine = { action: string; ref: string | null; file: string };

const UNKNOWN = "*";
type Env = { file: string; sf: ts.SourceFile; decls: Map<string, ts.Node[]>; params: Map<string, ts.Node> };

function walk(node: ts.Node, visit: (n: ts.Node) => void) {
  visit(node);
  ts.forEachChild(node, (c) => walk(c, visit));
}

export function auditLines(src: string): AuditLine[] {
  const files: string[] = [];
  const list = (dir: string) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) {
        if (f.name !== "node_modules") list(p);
      } else if (p.endsWith(".js")) files.push(p);
    }
  };
  list(src);

  const envs = new Map<string, Env>();
  function envOf(file: string): Env | null {
    const known = envs.get(file);
    if (known) return known;
    if (!fs.existsSync(file)) return null;
    const sf = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const env: Env = { file, sf, decls: new Map(), params: new Map() };
    const add = (name: string, node: ts.Node) => env.decls.set(name, [...(env.decls.get(name) ?? []), node]);
    walk(sf, (n) => {
      if (ts.isVariableDeclaration(n) && n.initializer) {
        if (ts.isIdentifier(n.name)) add(n.name.text, n.initializer);
        else if (ts.isObjectBindingPattern(n.name))
          for (const el of n.name.elements)
            if (ts.isIdentifier(el.name))
              add(
                el.name.text,
                ts.factory.createPropertyAccessExpression(n.initializer, ((el.propertyName ?? el.name) as ts.Identifier).text),
              );
      } else if (ts.isFunctionDeclaration(n) && n.name) add(n.name.text, n);
      else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        if (ts.isIdentifier(n.left)) add(n.left.text, n.right);
        else if (n.left.getText(sf) === "module.exports") add("module.exports", n.right);
        else if (/^(module\.)?exports\.\w+$/.test(n.left.getText(sf))) add(n.left.getText(sf).split(".").pop()!, n.right);
      }
    });
    envs.set(file, env);
    return env;
  }

  function required(env: Env, node: ts.Node): Env | null {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(env.sf) === "require" &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      const base = path.resolve(path.dirname(env.file), node.arguments[0].text);
      for (const p of [base, `${base}.js`, path.join(base, "index.js")])
        if (fs.existsSync(p) && fs.statSync(p).isFile()) return envOf(p);
    }
    return null;
  }

  /** The objects a node can stand for, each with the file it was written in. */
  function objects(env: Env, node: ts.Node, depth: number): Array<[Env, ts.ObjectLiteralExpression]> {
    if (depth > 8) return [];
    if (ts.isParenthesizedExpression(node)) return objects(env, node.expression, depth + 1);
    if (ts.isObjectLiteralExpression(node)) return [[env, node]];
    if (ts.isCallExpression(node)) {
      const r = required(env, node);
      if (r) return (r.decls.get("module.exports") ?? []).flatMap((d) => objects(r, d, depth + 1));
      if (node.expression.getText(env.sf) === "Object.freeze") return objects(env, node.arguments[0], depth + 1);
      return [];
    }
    if (ts.isIdentifier(node)) return (env.decls.get(node.text) ?? []).flatMap((d) => objects(env, d, depth + 1));
    if (ts.isPropertyAccessExpression(node))
      return objects(env, node.expression, depth + 1).flatMap(([e, o]) => {
        const p = prop(e, o, node.name.text);
        return p ? objects(e, p, depth + 1) : [];
      });
    if (ts.isElementAccessExpression(node))
      return objects(env, node.expression, depth + 1).flatMap(([e, o]) =>
        o.properties.flatMap((p) => (ts.isPropertyAssignment(p) ? objects(e, p.initializer, depth + 1) : [])),
      );
    if (ts.isConditionalExpression(node))
      return [...objects(env, node.whenTrue, depth + 1), ...objects(env, node.whenFalse, depth + 1)];
    return [];
  }

  function prop(env: Env, o: ts.ObjectLiteralExpression, name: string): ts.Node | null {
    for (const p of o.properties) {
      if (ts.isPropertyAssignment(p) && p.name.getText(env.sf).replace(/["']/g, "") === name) return p.initializer;
      if (ts.isShorthandPropertyAssignment(p) && p.name.text === name) return p.name;
    }
    return null;
  }

  function values(env: Env, node: ts.Node | null | undefined, depth = 0): string[] {
    if (!node || depth > 12) return [UNKNOWN];
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isParenthesizedExpression(node) || ts.isAwaitExpression(node)) return values(env, node.expression, depth + 1);
    if (ts.isConditionalExpression(node))
      return [...values(env, node.whenTrue, depth + 1), ...values(env, node.whenFalse, depth + 1)];
    if (node.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(node) && node.text === "undefined")) return [""];
    if (ts.isTemplateExpression(node)) {
      let out = [node.head.text];
      for (const s of node.templateSpans) {
        const v = values(env, s.expression, depth + 1);
        out = out.flatMap((a) => v.map((b) => a + b + s.literal.text));
      }
      return out;
    }
    if (ts.isBinaryExpression(node)) {
      const l = values(env, node.left, depth + 1);
      const r = values(env, node.right, depth + 1);
      if (node.operatorToken.kind === ts.SyntaxKind.PlusToken) return l.flatMap((a) => r.map((b) => a + b));
      return [...l, ...r].filter(Boolean);
    }
    if (ts.isIdentifier(node)) {
      if (env.params.has(node.text)) return values({ ...env, params: new Map() }, env.params.get(node.text), depth + 1);
      const d = env.decls.get(node.text);
      if (!d) return [UNKNOWN];
      return d.flatMap((x) => values(env, x, depth + 1));
    }
    if (ts.isPropertyAccessExpression(node)) {
      const found = objects(env, node.expression, 0).flatMap(([e, o]) => {
        const p = prop(e, o, node.name.text);
        return p ? values(e, p, depth + 1) : [];
      });
      return found.length ? found : [UNKNOWN];
    }
    if (ts.isElementAccessExpression(node)) {
      const found = objects(env, node.expression, 0).flatMap(([e, o]) =>
        o.properties.flatMap((p) => (ts.isPropertyAssignment(p) ? values(e, p.initializer, depth + 1) : [])),
      );
      return found.length ? found : [UNKNOWN];
    }
    if (ts.isCallExpression(node)) {
      let e: Env | null = env;
      let fn: ts.Node[] = [];
      if (ts.isIdentifier(node.expression)) fn = env.decls.get(node.expression.text) ?? [];
      else if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression)) {
        const d = env.decls.get(node.expression.expression.text)?.[0];
        e = d ? required(env, d) : null;
        fn = e?.decls.get(node.expression.name.text) ?? [];
      }
      if (!e) return [UNKNOWN];
      const out: string[] = [];
      for (const f of fn) {
        if (!(ts.isFunctionDeclaration(f) || ts.isArrowFunction(f) || ts.isFunctionExpression(f))) continue;
        const inner: Env = { ...e, params: new Map(e.params) };
        f.parameters.forEach((p, i) => {
          if (ts.isIdentifier(p.name) && node.arguments[i] && e === env) inner.params.set(p.name.text, node.arguments[i]);
        });
        if (f.body && !ts.isBlock(f.body)) out.push(...values(inner, f.body, depth + 1));
        else if (f.body)
          walk(f.body, (n) => {
            if (ts.isReturnStatement(n) && n.expression) out.push(...values(inner, n.expression, depth + 1));
          });
      }
      return out.length ? out : [UNKNOWN];
    }
    return [UNKNOWN];
  }

  const lines: AuditLine[] = [];
  const put = (actions: string[], refs: string[], file: string) => {
    for (const action of new Set(actions))
      for (const ref of new Set(refs.map((r) => (r.includes(":") ? r.slice(0, r.indexOf(":")) : r === "" ? "" : UNKNOWN))))
        lines.push({ action, ref: ref || null, file: path.relative(src, file).replace(/\\/g, "/") });
  };
  const enclosing = (n: ts.Node): (ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression) | null => {
    let p = n.parent;
    while (p) {
      if (ts.isFunctionDeclaration(p) || ts.isArrowFunction(p) || ts.isFunctionExpression(p)) return p;
      p = p.parent;
    }
    return null;
  };

  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    if (!/\b(audit|makeService)\(/.test(text)) continue;
    const env = envOf(file)!;
    walk(env.sf, (n) => {
      if (!ts.isCallExpression(n)) return;
      // The shared kit writes the three lines of a plain record for the module that asks for it.
      if (n.expression.getText(env.sf) === "makeService" && ts.isObjectLiteralExpression(n.arguments[0])) {
        const [events, entity] = [prop(env, n.arguments[0], "events"), prop(env, n.arguments[0], "entity")];
        if (events && entity)
          for (const [e, o] of objects(env, events, 0))
            for (const key of ["CREATED", "UPDATED", "ARCHIVED"]) {
              const v = prop(e, o, key);
              if (v) put(values(e, v), values(env, entity).map((x) => `${x}:`), file);
            }
        return;
      }
      if (!/(^|\.)audit$/.test(n.expression.getText(env.sf))) return;
      const arg = n.arguments[1];
      if (!arg || !ts.isObjectLiteralExpression(arg)) return;
      const a = prop(env, arg, "action");
      const r = prop(env, arg, "entityRef");
      if (!a) return;
      // A helper handed the action (`auditIt(client, actor, "x.created", ref)`): read it at every place that calls it.
      const f = enclosing(n);
      const fname =
        f && ts.isFunctionDeclaration(f)
          ? f.name?.text
          : f && ts.isVariableDeclaration(f.parent) && ts.isIdentifier(f.parent.name)
            ? f.parent.name.text
            : null;
      const ps = f ? f.parameters.flatMap((p) => (ts.isIdentifier(p.name) ? [p.name.text] : ts.isObjectBindingPattern(p.name) ? p.name.elements.map((x) => x.name.getText(env.sf)) : [])) : [];
      const direct = values(env, a);
      if (fname && ps.length && (direct.some((x) => x.includes(UNKNOWN)) || (r && values(env, r).some((x) => x.startsWith(UNKNOWN))))) {
        let called = false;
        walk(env.sf, (c) => {
          if (!ts.isCallExpression(c) || c.expression.getText(env.sf) !== fname) return;
          called = true;
          const inner: Env = { ...env, params: new Map() };
          f!.parameters.forEach((p, i) => {
            const given = c.arguments[i];
            if (!given) return;
            if (ts.isIdentifier(p.name)) inner.params.set(p.name.text, given);
            else if (ts.isObjectBindingPattern(p.name) && ts.isObjectLiteralExpression(given))
              for (const el of p.name.elements) {
                const v = prop(env, given, (el.propertyName ?? el.name).getText(env.sf));
                if (v) inner.params.set(el.name.getText(env.sf), v);
              }
          });
          put(values(inner, a), r ? values(inner, r) : [""], file);
        });
        if (called) return;
      }
      put(direct, r ? values(env, r) : [""], file);
    });
  }
  return lines;
}

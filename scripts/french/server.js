/**
 * Finds the English sentences the API and the shared rules say to a person, and
 * which of them have no French. Called by scripts/check-french.js; what a writer
 * needs to know is in doc/TRANSLATION_GUIDE.md, "What the server says".
 *
 * The server writes English and the screen translates it as it arrives
 * (client/src/lib/server-words.ts), so a sentence needs French in the client's
 * dictionary, under its own words. One with a value in it is found with a gap
 * where the value goes: `Client ${row.code} is on hold` needs a line for
 * "Client {{code}} is on hold". A choice inside a sentence is two sentences:
 * `${n} file${n === 1 ? "" : "s"} left` needs "{{n}} file left" and "{{n}} files left".
 *
 * What counts as said to a person: the message of an AppError and the notes on
 * its fields, the message of a plain Error given a 4xx status, the message of a
 * form rule (Zod), a `message` in an answer, a `reason` or `hint` that is a whole
 * sentence, what is put in a list of warnings, errors, reasons, notes or missing
 * things, and the title and the line of an alert, which the bell shows
 * (client/src/lib/server-words.ts, alertWords), with the name an alert gives a
 * record or a decision ("Invoice" is looked for as "Invoice_record"). A helper that passes its own
 * parameter on is followed to its calls, and a table of sentences to its cells
 * (`const [status, code, message] = PG[err.code]`). A title, a label or a note in
 * any other answer is not read: nothing tells the app's words from the record's
 * there.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { parse } = require("@babel/parser");
const { children, unwrap, nameOf, clean, keptLines, parsed } = require("./ast");

/** Nobody reads these in French: the platform console is English, and the others never reach a screen. */
const SKIP =
  /^src\/(modules\/platform|services\/platform\/(?!entitlement|service-health|ai-vendor|support\.)|services\/documents\/templates|config)|\.test\.js$|^packages\/shared\/(guide|index)/;

/** The checks of a Zod schema that take a message. */
const CHECKS = new Set(
  `min max length nonempty regex refine superRefine email url uuid int positive nonnegative negative nonpositive gt gte lt lte multipleOf
   datetime date startsWith endsWith includes string number boolean enum literal object array coerce custom`.split(/\s+/),
);
const MESSAGE_PROPS = new Set(["message", "error", "required_error", "invalid_type_error", "user_message"]);
/** In an answer these say why, or in a log: only a whole sentence is for a person ("The requester has no line manager."). */
const WHY_PROPS = new Set(["reason", "hint"]);
const isSentence = (text) => /^\p{Lu}/u.test(text) && /\s\S+\s/.test(text);
/** `warnings.push("Row 4 has no name")`: a list a screen shows line by line. */
const SAID_LISTS = /(^|\.)(warnings|errors|reasons|notes|missing)\.(push|unshift)$/;
/**
 * `{ eventTypeKey, title, body }`, however the producer calls the event; what is handed to a function that sends it
 * (`notify({ userId, title, body })`, `{ title, body, about, url }`); the two words a helper answers with (`{ title, body }`);
 * and an entry of the catalogue in shared/notifications/notify-events.js.
 */
const ALERT = ["title", "body"];
const SENT = ["eventTypeKey", "event", "conversation", "userId", "dedupe", "dedupeKey", "about"];
const isAlert = (keys) => keys.has("title") && !keys.has("title_fr") && (SENT.some((k) => keys.has(k)) || (keys.has("body") && keys.size === 2));
const inCatalogue = (file) => /shared[/\\]notifications[/\\]notify-events\.js$/.test(file);
/**
 * What an alert calls a record (record-label.js), what is decided about it (`decisions.open({ entityRef, moduleKey, label })`)
 * and whose change it is (change-request.service.js): `[the property, the ending of its key in the dictionary]`.
 */
const NAMES = [
  ["noun", "record", (keys) => keys.has("from") && keys.has("pk")],
  ["noun", "change", (keys) => keys.has("table") && keys.has("pk")],
  ["label", "record", (keys) => keys.has("moduleKey") && !keys.has("pk") && !keys.has("module")],
];
/** `fr: { title, body }` beside them is the French the alert is kept with (migration 15795): there is nothing to look up. */
const inFrench = (n) => {
  const node = unwrap(n);
  if (node?.type === "LogicalExpression") return [node.left, node.right].flatMap(inFrench);
  if (node?.type === "ConditionalExpression") return [node.consequent, node.alternate].flatMap(inFrench);
  return node?.type === "ObjectExpression" ? [node] : [];
};
/** The bell says each side of a " · " by itself. */
const PARTS = " · ";
const LOGS = /(^|\.)(logger|log|console|report)(\.|$)|^(report|reportFailure|log)$/;

/** A 4xx: the screen shows what comes with it (middleware/error-handler.js). */
const isRefusal = (n) => unwrap(n).value >= 400 && unwrap(n).value < 500;
/** `{ status: 413 }`, beside the error it is given to. */
const refused = (n) =>
  unwrap(n)?.type === "ObjectExpression" && unwrap(n).properties.some((p) => p.type === "ObjectProperty" && /^status(Code)?$/.test(p.key.name) && isRefusal(p.value));

/** At most this many ways to say one sentence; past it, the choices are left as gaps. */
const MOST_WAYS = 16;

/**
 * A sentence, or a word somebody chose, and not a code or a path. One that names
 * a column or a setting ("survivor_id is required") is for whoever writes the
 * call: a person on a screen only meets it when the screen itself is broken.
 */
const reads = (text) => {
  const words = text.replace(/\{\{\w+\}\}/g, " ").trim();
  return /\p{L}{2}/u.test(words) && !/^[A-Z][A-Z0-9_]*$/.test(words) && !/^[a-z0-9]+([._/:-][a-z0-9]+)+$/.test(words) &&
    !/\b[a-z]\w*_\w+\b|\b[a-z]\w*[a-z][A-Z]\w*\b|\b[a-z]{3,}\.[a-z]{3,}\b|\buuids?\b/.test(words);
};
/** A part with no word in it, a date put together or a number with its sign, is one gap. */
const isGap = (way) => !/\p{L}/u.test(way.replace(/\{\{\w+\}\}/g, ""));
/** `${why ? `: ${why}` : "."}`: a sentence that ends there, or goes on with what somebody typed. */
const endsOrGoesOn = (ways) => ways.includes(".") && ways.some((way) => /^: /.test(way));

/** What to call the gap an expression leaves: `row.client.code` → "code", `rows.length` → "n". */
function gapName(n) {
  const node = unwrap(n);
  if (!node) return "value";
  if (/CallExpression$/.test(node.type)) {
    const called = nameOf(node.callee);
    if (/\.(join|toFixed|toLocaleString|toString|trim|toLowerCase|toUpperCase)$/.test(called)) return gapName(node.callee.object);
    return node.arguments.length ? gapName(node.arguments[0]) : gapName(node.callee);
  }
  const last = nameOf(node).split(".").pop();
  if (last === "length") return "n";
  if (/^[a-zA-Z]\w*$/.test(last)) return last;
  for (const [child] of children(node)) {
    const name = gapName(child);
    if (name !== "value") return name;
  }
  return "value";
}

const gapsOf = (text) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
/** A gap the screens fill with a number is never filled with a name: the same list as COUNTED in client/src/lib/server-words.ts. */
const COUNTED = /^(n|count|total|days|hours|minutes|pct|percent)\d*$/;
const NAMED = /(name|label|code|title|type|status|reason)\d*$/i;
/** Nor is an amount, as AMOUNT in client/src/lib/server-words.ts. */
const AMOUNT = /^amount\d*$/;

/** Names a sentence's gaps so that no two are alike. */
function numbered(text) {
  const used = new Map();
  return text.replace(/\{\{(\w+)\}\}/g, (_, name) => {
    const n = (used.get(name) || 0) + 1;
    used.set(name, n);
    return `{{${n === 1 ? name : name + n}}}`;
  });
}

/** What a function answers with: every `return` of its own, or the expression it is. */
function answersOf(fn) {
  if (fn.body.type !== "BlockStatement") return [fn.body];
  const said = [];
  const look = (inner) => {
    if (inner.type === "ReturnStatement" && inner.argument) said.push(inner.argument);
    if (/Function/.test(inner.type)) return;
    for (const [child] of children(inner)) look(child);
  };
  look(fn.body);
  return said;
}

/** `list[index]`, for a name that was taken out of a list. */
const cell = (list, index) => ({ type: "MemberExpression", object: list, computed: true, property: { type: "NumericLiteral", value: index }, loc: list.loc });

/** One file, with what its names stand for. */
function readFile(file, source) {
  const ast = parsed(file, () => parse(source, { sourceType: "unambiguous", errorRecovery: true }));
  const functions = new Map();
  const values = new Map();
  const required = new Map();
  const own = new Map(); // function → what its own names stand for
  const add = (map, name, node) => (map.has(name) ? map.get(name).push(node) : map.set(name, [node]));
  const walk = (node, names) => {
    let inner = names;
    if (/Function|ObjectMethod|ClassMethod/.test(node.type)) own.set(node, (inner = new Map()));
    if (node.type === "FunctionDeclaration" && node.id) functions.set(node.id.name, node);
    if (node.type === "VariableDeclarator" && node.init) {
      const init = unwrap(node.init);
      const call = init.type === "CallExpression" && nameOf(init.callee) === "require" && init.arguments[0]?.value;
      if (call && node.id.type === "Identifier") required.set(node.id.name, [call, null]);
      else if (call && node.id.type === "ObjectPattern")
        for (const p of node.id.properties) { if (p.type === "ObjectProperty" && p.value.type === "Identifier") required.set(p.value.name, [call, p.key.name]); }
      else if (node.id.type === "ArrayPattern")
        node.id.elements.forEach((e, i) => { if (e?.type === "Identifier") add(inner, e.name, cell(init, i)); });
      else if (node.id.type === "Identifier") {
        if (/Function/.test(init.type)) functions.set(node.id.name, init);
        add(inner, node.id.name, init);
      }
    }
    if (node.type === "AssignmentExpression" && node.operator === "=" && node.left.type === "Identifier") add(inner, node.left.name, node.right);
    for (const [child] of children(node)) walk(child, inner);
  };
  walk(ast.program, values);
  return { file, ast, functions, values, required, own, kept: keptLines(ast) };
}

/** Every server file and shared rule the check reads. */
function serverFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".js")) out.push(full);
    }
  };
  walk(path.join(root, "src"));
  walk(path.join(root, "packages", "shared"));
  return out.filter((f) => !SKIP.test(path.relative(root, f).split(path.sep).join("/"))).sort();
}

/** Every sentence said to a person, as `[{ file, line, text }]`, with its gaps. `sources` replaces the files on disk (tests). */
function serverSentences({ root, sources = null }) {
  const files = new Map();
  for (const file of sources ? Object.keys(sources) : serverFiles(root)) files.set(file, readFile(file, sources ? sources[file] : fs.readFileSync(file, "utf8")));

  const home = (from, spec) => {
    if (!spec.startsWith(".")) return null;
    const base = path.resolve(path.dirname(from), spec);
    return files.get([base, `${base}.js`, path.join(base, "index.js")].find((f) => files.has(f)));
  };
  /** The function a call runs: `[its file, its node]`. */
  const calledFunction = (at, callee) => {
    const name = nameOf(callee);
    if (at.functions.has(name)) return [at, at.functions.get(name)];
    const [first, second] = name.split(".");
    const known = at.required.get(first);
    const from = known && home(at.file, known[0]);
    const fn = from && from.functions.get(known[1] || second);
    return fn ? [from, fn] : null;
  };

  /** What a cell of a table written in this file can hold: `MESSAGES[err.constraint]`, `hit[0]`, `WORDS.late`. */
  const cellsOf = (n, at, names, depth = 0) => {
    const node = unwrap(n);
    if (!node || depth > 6) return [];
    const inside = (inner) => cellsOf(inner, at, names, depth + 1);
    if (node.type === "ObjectExpression" || node.type === "ArrayExpression") return [node];
    if (node.type === "Identifier") return ([...names, at.values].find((map) => map.has(node.name))?.get(node.name) ?? []).filter((v) => v !== node).flatMap(inside);
    if (node.type === "ConditionalExpression") return [node.consequent, node.alternate].flatMap(inside);
    if (node.type === "LogicalExpression") return (node.operator === "&&" ? [node.right] : [node.left, node.right]).flatMap(inside);
    if (!/MemberExpression$/.test(node.type)) return depth ? [node] : [];
    const literal = /^(Numeric|String)Literal$/.test(node.property.type) ? node.property.value : null;
    return inside(node.object).flatMap((table) => {
      if (table.type === "ArrayExpression") return literal === null ? table.elements : [table.elements[literal]];
      if (table.type !== "ObjectExpression") return [];
      const wanted = node.computed ? literal : node.property.name;
      return table.properties.filter((p) => p.type === "ObjectProperty" && (wanted === null || (p.key.name ?? p.key.value) === wanted)).map((p) => p.value);
    }).filter(Boolean).flatMap((v) => (depth ? inside(v) : [v]));
  };

  /**
   * Every way an expression can read, or null when nothing in it is written
   * here. `names` is what the names around it stand for, nearest first.
   */
  const waysOf = (n, at, names, depth = 0) => {
    const node = unwrap(n);
    if (!node || depth > 6) return null;
    const again = (inner) => waysOf(inner, at, names, depth + 1);
    const either = (...parts) => {
      const found = parts.map(again).filter(Boolean).flat();
      return found.length ? [...new Set(found)] : null;
    };
    /** `status || "(nothing)"`: besides the words written here, it can be something only the running server knows. */
    const open = (inner, deep = 0) => {
      const v = unwrap(inner);
      const parts =
        v.type === "ConditionalExpression" ? [v.consequent, v.alternate]
        : v.type === "LogicalExpression" && v.operator !== "&&" ? [v.left, v.right]
        : v.type === "Identifier" && deep < 3 ? ([...names, at.values].find((map) => map.has(v.name))?.get(v.name) ?? []).filter((x) => x !== v)
        : [];
      // A helper of the server: one of its answers is a day, a name, a count.
      if (/CallExpression$/.test(v.type) && deep < 3) {
        const fn = calledFunction(at, v.callee);
        return !!fn && answersOf(fn[1]).some((a) => !waysOf(a, fn[0], [fn[0].own.get(fn[1])], depth + 1));
      }
      return parts.some((x) => !again(x) || open(x, deep + 1));
    };
    const joined = (parts) => {
      let ways = [""];
      for (const part of parts) {
        const found = typeof part === "string" ? [part] : again(part);
        const gap = `{{${gapName(part)}}}`;
        // `${dmy(day)}` is one gap, though the helper answers "" for no day; `${why ? `: ${why}` : ""}` makes two sentences.
        const helper = typeof part !== "string" && /CallExpression$/.test(unwrap(part).type);
        const more =
          !found || (typeof part !== "string" && !endsOrGoesOn(found) && (found.every((way) => !way) || found.every((way) => (way || helper) && isGap(way)))) ? [gap]
          : typeof part !== "string" && open(part) ? [...new Set([...found, gap])]
          : found;
        const kept = ways.length * more.length > MOST_WAYS ? [gap] : more;
        ways = ways.flatMap((way) => kept.map((m) => way + m));
      }
      return ways;
    };
    /** `["A file to review", who && `From ${who}`].filter(Boolean).join(" · ")`: its parts, or null when it is not a list written here. */
    const listedIn = (call) => {
      if (!/\.join$/.test(nameOf(call.callee))) return null;
      const from = unwrap(call.callee.object);
      const array = /CallExpression$/.test(from?.type) && /\.filter$/.test(nameOf(from.callee)) ? unwrap(from.callee.object) : from;
      // `CATEGORIES.join(", ")`: a list of the file's own, written once at its top.
      const own = array?.type === "Identifier" ? unwrap(at.values.get(array.name)?.[0]) : array;
      return own?.type === "ArrayExpression" ? own.elements.filter(Boolean) : null;
    };
    /** Every way a joined list can read: a part that is only there sometimes is left out in some of them. */
    const joinedList = (parts, by) => {
      let ways = [[]];
      for (const part of parts) {
        const v = unwrap(part);
        const sometimes = (v.type === "LogicalExpression" && v.operator === "&&") || (v.type === "ConditionalExpression" && [v.consequent, v.alternate].some((x) => /NullLiteral/.test(unwrap(x).type)));
        const found = again(part)?.filter(Boolean) ?? [`{{${gapName(part)}}}`];
        const more = found.length ? found : [`{{${gapName(part)}}}`];
        ways = ways.flatMap((way) => [...more.map((m) => [...way, m]), ...(sometimes ? [way] : [])]).slice(0, MOST_WAYS);
      }
      return [...new Set(ways.map((way) => way.join(by)).filter(Boolean))];
    };
    switch (node.type) {
      case "StringLiteral":
        return [node.value];
      case "TemplateLiteral":
        return joined(node.quasis.flatMap((q, i) => (i < node.expressions.length ? [q.value.cooked, node.expressions[i]] : [q.value.cooked])));
      case "BinaryExpression":
        return node.operator === "+" && (again(node.left) || again(node.right)) ? joined([node.left, node.right]) : null;
      case "ConditionalExpression":
        return either(node.consequent, node.alternate);
      case "LogicalExpression":
        return node.operator === "&&" ? again(node.right) : either(node.left, node.right);
      case "AwaitExpression":
        return again(node.argument);
      case "Identifier": {
        for (const map of [...names, at.values]) if (map.has(node.name)) return either(...map.get(node.name).filter((v) => v !== node));
        return null;
      }
      case "MemberExpression":
      case "OptionalMemberExpression": {
        const found = cellsOf(node, at, names);
        return found.length ? either(...found) : null;
      }
      case "CallExpression":
      case "OptionalCallExpression": {
        const list = listedIn(node);
        if (list) return list.length ? joinedList(list, node.arguments[0]?.value ?? ",") : null;
        if (/\.trim$/.test(nameOf(node.callee))) return again(node.callee.object);
        const fn = calledFunction(at, node.callee);
        if (!fn) return null;
        const [there, body] = fn;
        const found = answersOf(body).map((s) => waysOf(s, there, [there.own.get(body)], depth + 1)).filter(Boolean).flat();
        return found.length ? [...new Set(found)] : null;
      }
      default:
        return null;
    }
  };

  /** A helper's parameters that end up said: fn → Map(index → is it the whole sentence?). */
  const passesOn = new Map();
  const out = [];
  const visited = new Set();
  const french = new Set();

  /** `n` is said to a person. `by` is what cuts it into parts said one by one, `as` what its key ends with. */
  const say = (n, at, names, fn, { like = reads, by = null, as = null } = {}) => {
    const node = unwrap(n);
    if (!node || visited.has(node)) return false;
    visited.add(node);
    let grew = false;
    const pass = (name, whole) => {
      const index = fn ? fn.params.findIndex((p) => (p.type === "AssignmentPattern" ? p.left : p).name === name) : -1;
      if (index < 0) return;
      const known = passesOn.get(fn) || new Map();
      if (known.has(index)) return;
      passesOn.set(fn, known.set(index, whole));
      grew = true;
    };
    const given = (inner, whole) => {
      const v = unwrap(inner);
      if (!v) return;
      if (v.type === "Identifier") pass(v.name, whole);
      else if (v.type === "TemplateLiteral") v.expressions.forEach((e) => given(e, false));
      else if (v.type === "ConditionalExpression") { given(v.consequent, whole); given(v.alternate, whole); }
      else if (v.type === "LogicalExpression") { given(v.left, whole); given(v.right, whole); }
      else if (v.type === "BinaryExpression") { given(v.left, false); given(v.right, false); }
    };
    given(node, true);
    const texts = (waysOf(node, at, names) || []).flatMap((text) => (by ? text.split(by) : [text]));
    for (const text of new Set(texts)) {
      if (reads(text) && like(text) && !at.kept.has(node.loc.start.line)) out.push({ file: at.file, line: node.loc.start.line, text: numbered(clean(text)) + (as ? `_${as}` : "") });
    }
    return grew;
  };

  /** One pass over a file. Returns whether it found a helper nobody knew of. */
  const scan = (at) => {
    let grew = false;
    const shared = /packages[/\\]shared|validator\.js$|schema\.js$/.test(at.file);
    const visit = (node, names, fn, quiet) => {
      let [around, inside, silent] = [names, fn, quiet];
      if (at.own.has(node)) [around, inside] = [[at.own.get(node), ...names], node];
      if (node.type === "NewExpression" || /CallExpression$/.test(node.type)) {
        const name = nameOf(node.callee);
        if (LOGS.test(name)) silent = true;
        if (node.type === "NewExpression" && name === "AppError") {
          grew = say(node.arguments[1], at, around, inside) || grew;
          const details = unwrap(node.arguments[3]);
          if (details && details.type === "ObjectExpression") for (const p of details.properties) {
            const v = p.type === "ObjectProperty" ? unwrap(p.value) : null;
            if (v && v.type === "ArrayExpression") for (const e of v.elements) grew = say(e, at, around, inside) || grew;
          }
        } else if (SAID_LISTS.test(name) && !silent) {
          for (const arg of node.arguments) grew = say(arg, at, around, inside) || grew;
        } else if (name === "Object.assign" && refused(node.arguments[1])) {
          const made = unwrap(node.arguments[0]);
          if (made.type === "NewExpression" && nameOf(made.callee) === "Error") grew = say(made.arguments[0], at, around, inside) || grew;
        } else if (shared && name.includes(".") && CHECKS.has(name.split(".").pop())) {
          // z.string({ error }), .min(1, "…"), .refine(fn, "…"); `{ message }` is found below.
          const last = unwrap(node.arguments[node.arguments.length - 1]);
          if (last && node.arguments.length > (/\.(email|url|uuid|int|positive|nonnegative|nonempty|datetime|string|number)$/.test(name) ? 0 : 1) && /StringLiteral|TemplateLiteral|Identifier/.test(last.type))
            grew = say(last, at, around, inside) || grew;
        }
        const called = calledFunction(at, node.callee);
        for (const [index, whole] of (called && passesOn.get(called[1])) || []) {
          const arg = node.arguments[index];
          if (!arg || visited.has(unwrap(arg))) continue;
          // A word a helper puts inside its own sentence: `notFound("Client")`.
          if (whole || /StringLiteral|ConditionalExpression/.test(unwrap(arg).type)) grew = say(arg, at, around, inside) || grew;
        }
      }
      // const e = new Error("…"); e.status = 413: an error the screen shows as it is (middleware/error-handler.js).
      if (node.type === "AssignmentExpression" && /\.status(Code)?$/.test(nameOf(node.left)) && isRefusal(node.right)) {
        const made = [...around, at.values].find((map) => map.has(node.left.object.name))?.get(node.left.object.name) ?? [];
        for (const e of made) if (e.type === "NewExpression" && nameOf(e.callee) === "Error") grew = say(e.arguments[0], at, around, inside) || grew;
      }
      if (node.type === "ObjectExpression") for (const p of node.properties) if (p.key?.name === "fr") inFrench(p.value).forEach((n) => french.add(n));
      if (node.type === "ObjectExpression" && !silent && !french.has(node) && !/\.ai\.js$/.test(at.file)) {
        const keys = new Set(node.properties.map((p) => p.key && (p.key.name || p.key.value)));
        const alert = isAlert(keys) || (inCatalogue(at.file) && keys.has("title"));
        for (const p of alert ? node.properties : []) {
          if (p.type !== "ObjectProperty" || !ALERT.includes(p.key.name)) continue;
          const v = unwrap(p.value);
          const known = /Function/.test(v.type) ? [at.own.get(v), ...around] : around;
          for (const said of /Function/.test(v.type) ? answersOf(v) : [v]) grew = say(said, at, known, inside, { by: PARTS }) || grew;
        }
        for (const [name, as, holds] of NAMES) {
          const p = keys.has(name) && holds(keys) && node.properties.find((x) => x.type === "ObjectProperty" && x.key.name === name);
          // One a helper is given is named where the helper is called.
          if (p && unwrap(p.value).type !== "Identifier") grew = say(p.value, at, around, inside, { like: (text) => !text.includes("{{"), as }) || grew;
        }
        for (const p of node.properties) {
          const key = p.type === "ObjectProperty" && (p.key.name || p.key.value);
          const why = WHY_PROPS.has(key);
          if (!key || !(why || MESSAGE_PROPS.has(key)) || keys.has(`${key}_fr`) || keys.has("message_fr")) continue;
          // `{ error: "…" }`: what a rule answers for one cell of a file a person uploads. Elsewhere it is a log's word.
          if (key === "error" && !shared && !/\.rules\.js$/.test(at.file)) continue;
          grew = say(p.value, at, around, inside, { like: why ? isSentence : reads }) || grew;
        }
      }
      for (const [child] of children(node)) visit(child, around, inside, silent);
    };
    visit(at.ast.program, [], null, false);
    return grew;
  };

  // A helper is known only once its body has been read, and its caller may be itself a helper.
  let again = true;
  for (let round = 0; again && round < 4; round += 1) {
    again = false;
    for (const at of files.values()) again = scan(at) || again;
  }
  return out.map((s) => ({ ...s, file: path.relative(root, s.file).split(path.sep).join("/") }));
}

/** The keys server-words.ts looks for a sentence with: enough letters around the gaps, or one of its short ones. The same as there. */
const letters = (key) => key.replace(/\{\{\w+\}\}/g, "").replace(/[^\p{L}]/gu, "").length;
const SHORT = /^From \{\{who\}\}$|^[^{:]+: |^“\{\{(typed|task)\}\}” |\{\{(record|event|field2)\}\}/;
const LOOKED_FOR = (key) => letters(key) >= 7 || SHORT.test(key);
/** Below this, only a name written with a capital goes in the gap there: "Missing Taxpayer Card", and never "Holiday not found". */
const SURE = 8;
const GAP = /^\{\{(\w+)\}\}$/;

/**
 * Finds a sentence in the dictionary: answers the entries that say it, or null. The same tries as server-words.ts:
 * the text itself, with and without its full stop and with a capital, then one with gaps, then sentence by sentence.
 */
function readerOf(french) {
  const withCapital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
  /** A name or a word of the app, as it stands or in Title Case (nameInFrench). With a gap in it, it is neither. */
  const isWord = (text) => !text.includes("{{") && [text, text.replace(/(?<= )\p{Ll}/gu, (letter) => letter.toUpperCase())].some((form) => french.hasWords(form));
  /** "Invoice {{label}}", "{{label}}: {{noun}} {{number}}" (recordWords). */
  const isRecord = (text) => {
    const [, kind, rest] = /^([^{}]*?) ?((?:\{\{\w+\}\}[ :,]*)*)$/.exec(text) ?? [];
    return kind ? french.has(`${withCapital(kind)}_record`) : !!rest;
  };
  /** What a gap of the dictionary's sentence takes (filling): a gap of the server's own, or words that have French. */
  const takes = (gap, text) => {
    // What it cost comes after its name: "cash request {{ref}} ({{amount}})".
    if (gap === "record") return isRecord(text.replace(/ \(\{\{\w+\}\}\)$/, ""));
    // The words of a template's cells, each under its code: "BANK_cell".
    if (gap === "cells") return text.split(", ").every((part) => GAP.test(part) || french.has(`${part}_cell`));
    if (/^(list|fields|charges|kpis|people)$/.test(gap)) return text.split(/, | and | or /).every((part) => GAP.test(part.replace(/ (more|others?)$/, "")) || isWord(part) || isWord(withCapital(part)) || !/\p{Ll}/u.test(part));
    // What a program calls a right: "MOD-00A.edit", "{{module}}.{{action}}".
    if (gap === "key") return /^(\{\{\w+\}\}|[\w-]+)(\.(\{\{\w+\}\}|\w+))*$/.test(text);
    if (gap === "holder" && GAP.test(text.replace(/^the /, ""))) return true;
    // "{{days}}d {{hours}}h": how long something lasted.
    if (gap === "elapsed") return /^\{\{\w+\}\}[dhm]?( \{\{\w+\}\}[hm])*$/.test(text);
    // A permission, by its name in both languages (packages/shared/data/modules.js) or its key.
    if (gap === "module") return true;
    const [, bare = text] = /^["(]([^]*)[")]$/.exec(text) ?? [];
    const [, mine] = GAP.exec(bare) ?? [];
    if (!mine && COUNTED.test(gap)) return /^[+-]?\d[\d\s.,]*%?$/.test(bare);
    if (!mine && AMOUNT.test(gap) && /\p{L}/u.test(bare) && !/\d/.test(bare)) return false;
    return mine ? !((COUNTED.test(gap) || AMOUNT.test(gap)) && NAMED.test(mine)) : /^typed\d*$/.test(gap) || /^\p{Lu}{2,}$/u.test(bare) || isWord(bare);
  };
  const patterns = french.texts().filter((key) => key.includes("{{") && LOOKED_FOR(key)).map((key) => ({
    key,
    start: key.slice(0, key.indexOf("{{")),
    gaps: gapsOf(key),
    sure: letters(key) >= SURE || SHORT.test(key),
    text: new RegExp(`^${key.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\{\w+\}\}/g, "([^]+?)").replace(/(\\\.|(?<=[^)?]))$/, "\\.?")}$`),
  }));
  const withGaps = (text) => patterns.find(({ start, gaps, sure, text: pattern }) => {
    const found = text.startsWith(start) && pattern.exec(text);
    return !!found && gaps.every((gap, i) => (sure || /^[\p{Lu}\d{]/u.test(found[i + 1])) && takes(gap, found[i + 1]));
  })?.key;
  const find = (text) => {
    const capital = withCapital(text);
    const entry = [text, `${text}.`, text.replace(/\.$/, ""), capital, `${capital}.`].find((t) => french.has(t)) ?? withGaps(text) ?? withGaps(capital);
    if (entry) return [entry];
    // A gap before a sentence of its own was said by another one: "{{described}} It is awaiting your approval."
    const parts = text.split(/(?<=[.!?]|^\{\{\w+\}\}) (?=[\p{Lu}\d"“«{])/u);
    if (parts.length < 2) return boxAndProblem(text);
    const from = (i) => {
      if (i === parts.length) return [];
      for (let end = i + 1; end <= parts.length; end += 1) {
        // A sentence by itself, or a piece that somebody typed several into: "Note: {{note}}".
        const one = end > i + 1 ? [withGaps(parts.slice(i, end).join(" "))].filter(Boolean) : GAP.test(parts[i]) ? [] : find(parts[i]);
        const rest = one && (one.length || end === i + 1) ? from(end) : null;
        if (rest) return [...one, ...rest];
      }
      return null;
    };
    return from(0) ?? boxAndProblem(text);
  };
  /** "Logo: use a PNG, JPEG, WebP, SVG or GIF image": a box of the form, then what is wrong with it (boxAndProblem). */
  const boxAndProblem = (text) => {
    const [, box, problem] = /^([^:.{]{2,40}): ([^]+)$/.exec(text) ?? [];
    return box && isWord(box) ? find(problem) : null;
  };
  return find;
}

/** The sentences with no French, as `[{ file, rule: "server", line, text }]`. */
function scanServer({ root, french, sources = null, sentences = serverSentences({ root, sources }) }) {
  const find = readerOf(french);
  return sentences.filter((s) => !find(s.text)).map((s) => ({ file: s.file, rule: "server", line: s.line, text: s.text }));
}

module.exports = { scanServer, serverSentences, readerOf };

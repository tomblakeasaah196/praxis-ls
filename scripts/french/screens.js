/**
 * Finds the words a person reads in the tenant app (client/src) that would stay
 * English for a French reader. Called by scripts/check-french.js; the rules a
 * writer needs are in doc/TRANSLATION_GUIDE.md.
 *
 * It parses the files (@babel/parser) instead of matching lines, because the
 * question is never "is there English here" but "where does this English end
 * up": the same `"Overview"` is a tab's address in one place and its label in
 * another. Each finding has a rule:
 *
 *   missing  handed to tr()/tv()/trc()/navT()/tn()/t(), and has no French
 *   raw      drawn as it is typed: JSX text, a title or a label, a toast
 *   label    kept in a constant or returned for something else to draw, and has
 *            no French, so whatever draws it cannot find any
 *   drawn    a constant's label, drawn without tr(): it may well have French
 *   twice    tr(enumLabel(x)) and the like, which translate twice
 *   memo     translated once: inside a useMemo that does not depend on the
 *            language, or while the file loads, so it stays in the first one when
 *            the reader switches
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { parse } = require("@babel/parser");
const { children, unwrap, nameOf, clean, keptLines, parsed } = require("./ast");

/** The functions that look a text up, and which argument holds it. */
const TRANSLATORS = new Map(Object.entries({ tr: [0], tv: [0], trc: [0], trx: [0], tn: [1, 2], navT: [1], trIn: [1] }));

/** What already answers in the reader's language (client/src/lib/format.ts and names.ts). */
const SPEAKS = new Set([
  "enumLabel", "labelOf", "friendlyModule", "humanizeEvent", "humanizeRef", "fmtRelative", "fieldLabel", "smartCell", "cell",
  "money", "money0", "moneyCompact", "amount", "num", "dateFmt", "dateDmy", "dateTimeFmt", "timeFmt", "fileSizeFmt", "distanceFmt",
  "localName", "trWords", "countryName", "currencyName", "roleName", "documentTypeName", "clientCategoryName", "supplierCategoryName",
  "accountCategoryName", "familyName", "typeLabel", "percentFmt", "invoiceStatus",
]);

/** What is said in the reader's language without being told which: inside a useMemo that is the first one, for good. */
const SAID_ONCE = new Set(
  `tr tv trc trx tn navT enumLabel labelOf friendlyModule fieldLabel localName trWords countryName currencyName roleName documentTypeName
   clientCategoryName supplierCategoryName accountCategoryName familyName typeLabel invoiceStatus monthName monthFmt monthYear fmtRelative`.split(/\s+/),
);
const LANGUAGE_DEP = /^(t|i18n|lang|language|locale|fr|isFr|french)$/;

/** Attributes and properties that hold a code, an address or a style, never words. */
const CODE_NAMES = new Set(
  `className class id key type name href to src role htmlFor style ref variant size tone target rel autoComplete inputMode method action
   accept d viewBox fill stroke strokeLinecap strokeLinejoin xmlns align side as mode kind pattern encType crossOrigin loading decoding
   preload color colour path queryKey param field area width height transform points clipPath mask filter x y cx cy r rx ry offset
   stopColor gradientUnits textAnchor fontSize fontWeight fontFamily dominantBaseline autoCapitalize autoCorrect spellCheck enterKeyHint
   strokeDasharray strokeWidth module moduleKey docType entityType storageKey draftKey tabParam basePath whenDenied layout density
   orientation position placement intent status state env slot shape fit cols gap lang dir srcDoc sandbox allow referrerPolicy download
   media sizes srcSet event scope headers value defaultValue code icon route url slug permission grant feature topic channel
   en fr name_en name_fr label_en label_fr title_en title_fr description_en description_fr text_en text_fr body_en body_fr
   mime contentType engine format dateStyle timeStyle timeZone locale currency display behavior block inline cursor
   testId tag signature stack hash algorithm provider model layoutId ease keywords aliases synonyms terms search needle tab defaultTab`.split(/\s+/),
);
/**
 * Of those, the ones a component may draw: `<KpiTile value="Not set yet">`, `<StatusPill status="On site">`.
 * A phrase in one of them is words. One word alone may be a code ("DRAFT", a tab's address), and stays one.
 */
const MAY_BE_WORDS = new Set("name kind type value status state field position feature".split(" "));
/** `<TabsContent value="Identity & Registrations">` and `<option value="Bank transfer">`: an address, or what is stored. */
const HOLDS_VALUES = /^(Tab|Option|Radio|Select|Segment|Toggle|Choice)|(Tabs?|Option|Radio|Item|Trigger|Content|Provider)$/;
const isPhrase = (text) => /\p{L}\s+(\S+\s+)*\p{L}/u.test(text);
const READABLE_ARIA = new Set(["aria-label", "aria-description", "aria-valuetext", "aria-roledescription", "aria-placeholder"]);
const isCodeName = (name) =>
  CODE_NAMES.has(name) || /^(data-|on[A-Z])/.test(name) || /(ClassName|Key|Id|Url|Path|Href|Icon|Ref|Class|Tone|Param)$/.test(name) ||
  (name.startsWith("aria-") && !READABLE_ARIA.has(name));

/** `NOTES_FR`, `labelFr`, `body_en`: it says which language it holds, so both are written there. */
const isOneLanguage = (name) => /(^|_)(FR|EN|DE)$|^(FR|EN|DE)_|[a-z](Fr|En|De)$|_(fr|en|de)$|^(fr|en|de)$/.test(name);
/** `slug_en: "Slug (EN)"`: the name of a field that holds one language, read in the reader's own like any other. */
const namesALanguage = (text) => /\((EN|FR|English|French)\)$|^(English|French) \p{Ll}/u.test((text || "").trim());

/** On an HTML element, only these are read. */
const HTML_READABLE = new Set(["title", "alt", "placeholder", ...READABLE_ARIA]);

/**
 * Calls whose text is for a developer, a server or the machine. `throw new
 * Error("…")` is caught and logged; an error a person is shown comes from the
 * server, or is written with tr().
 */
const CODE_CALLS =
  /^(console\.\w+|Error|TypeError|RangeError|invariant|assert|reportFailure|reportError|reportClientError|captureException|logger?\.\w+|require|import|fetch|reportOnce|api|get|post|put|patch|del|delete|request|download\w*|upload\w*|useCan|can|useCanOpenRoute|canOpen|hasPermission|useResource|useList|useQuery|useSearchParams|querySelector(All)?|closest|matches|getElementById|getAttribute|setAttribute|getResponseHeader|setRequestHeader|removeAttribute|hasAttribute|addEventListener|removeEventListener|dispatchEvent|getItem|setItem|removeItem|includes|startsWith|endsWith|indexOf|lastIndexOf|split|join|replace|replaceAll|match|matchAll|test|localeCompare|normalize|padStart|padEnd|cn|clsx|cva|twMerge|RegExp|URL|URLSearchParams|Intl\.\w+|DateTimeFormat|NumberFormat|toLocaleString|toLocaleDateString|toLocaleTimeString|createElement|createElementNS|createContext|matchMedia|supports|setProperty|getPropertyValue|removeProperty|lazy|describe|it|expect|Symbol|CustomEvent|Event|KeyboardEvent|BroadcastChannel|postMessage|has|append|set|delete|getAll|navigate|useMatch|matchPath|generatePath|open|execCommand|getContext|mark|measure|observe|define|registerServiceWorker|useLocalStorage|useSessionStorage|usePersistentState|useDraft|keys?|clear|raw|css)$/;
const lastPart = (name) => name.slice(name.lastIndexOf(".") + 1);
const isCodeCall = (name) => CODE_CALLS.test(name) || CODE_CALLS.test(lastPart(name));

/** Calls that show their text to the person at once. */
const SHOWN_CALLS = /(^|\.)(toast|notify|announce|alert|confirm|prompt|setError|setErr|setMessage|setNotice|setFormError|setProblem|setWarning)(\.\w+)?$/;

/** Written the same in French: names, codes and units (BRAND_GLOSSARY_FR_EN.md §6). */
const SAME = new Set(
  `praxis praxisls ls ai ohada syscohada dsf incoterm incoterms eta ata etd atd b/l awb lta tva xaf xof eur usd mm ngn cnps niu rccm iban
   swift bic rib pdf csv xls xlsx docx png jpg jpeg svg webp gif ico json xml html css url api id sms whatsapp google microsoft outlook gmail
   youtube linkedin facebook instagram tiktok twitter x teams zoom slack github mtn orange momo visa mastercard paypal chrome safari
   firefox edge android ios iphone ipad windows macos mac linux km kg cbm mb gb kb tb ok n/a v h min utc gmt vs ctrl shift
   alt esc tab enter cmd qr pwa otp pin rgb rgba hex hsl wcag seo en fr english français faq kyc avl hs cif fob exw dap ddp fcl lcl imo
   e-mail tel fax ttc ht vat fx kpi http https bearer iso elf iana tzdb cm cemac beac bceao claude gemini openai messenger telegram
   opera chromeos`.split(/\s+/),
);

/** Does it read as words, and not as a code, an address or a class list? */
function readsAsWords(text) {
  const t = text.trim();
  if (!/\p{L}/u.test(t)) return false;
  if (/^(https?:|mailto:|tel:|data:|blob:|www\.)/.test(t)) return false;
  if (/^[/.#?&@]/.test(t) && !/\s/.test(t)) return false; // a path or a selector
  if (/^\S+@\S+\.\S+$/.test(t)) return false; // an example address
  if (/^<(!doctype|[a-z]+)[\s>]/i.test(t) && /<\/\w+>/.test(t)) return false; // a page or a drawing
  if (/^[^\s]*=[^\s]*$/.test(t)) return false; // FREQ=DAILY, a=b;c
  if (/^[a-z0-9]+([._:/#?&=%-][A-Za-z0-9_{}$*]*)+$/.test(t)) return false; // dotted.key, kebab-case, a/route
  if (/^[a-z][a-zA-Z0-9]*$/.test(t)) return false; // camelCase, one lowercase word
  if (/^[A-Z][A-Z0-9_./-]*$/.test(t)) return false; // CODE, SCREAMING_CODE
  if (/^([A-Z][a-z0-9]+){2,}$/.test(t)) return false; // PascalCase, a component's name
  if (/^#?[0-9a-f]{3,8}$/i.test(t) && /\d/.test(t)) return false; // a colour
  if (/^[Mm][\d\s.,-]+[A-Za-z]/.test(t)) return false; // a drawing's path
  if (/^((-?[\d.]+(px|r?em|m?s|v[hw]|%|fr|ch|deg)?|ease(-in|-out|-in-out)?|linear|opacity|transform|solid|dashed|dotted|auto|none|inherit|center|top|bottom|left|right)[\s,]*)+$/.test(t)) return false; // a style
  if (/^[A-Z]{2,}[-_ ]?[\d#X/-]+$/.test(t)) return false; // a specimen number
  if (/^(--?[\w-]+|\$\{…\}|[<>{}[\]()|\\^~`=+*;,.])+$/.test(t)) return false;
  if (/(calc|var|rgba?|hsla?|color-mix|(linear|radial|conic)-gradient|translate|scale|rotate|cubic-bezier|url|minmax|repeat)\(/.test(t)) return false;
  if (/^((-?[\d.]+(px|r?em)?\s+){2,}|[a-z-]+\s+[\d.]+m?s\b)/.test(t)) return false; // a shadow, a transition
  if (/(^|,\s*)(sans-serif|serif|monospace|system-ui|cursive)$/.test(t)) return false; // a list of fonts
  if (t.split(/[^\p{L}]+/u).filter(Boolean).every((w) => /^(d{1,4}|D{1,4}|M{1,5}|m{1,2}|y{2,4}|Y{2,4}|H{1,2}|h{1,2}|s{1,2}|[aAT]|E{1,4}|Z{1,2})$/.test(w))) return false; // dd/MM/yyyy
  if (/\{\s*[a-z-]+\s*:[^}]*\}/.test(t)) return false; // a style sheet
  // A list of CSS classes: every part is one, and at least one looks like nothing else.
  const parts = t.replace(/\$\{…\}/g, "").trim().split(/\s+/);
  if (parts.every((p) => /^[-!a-z0-9:[\]/.()%#,_&>*=~'"@]+$/.test(p)) && parts.some((p) => /[a-z\d]-[a-z\d]|:|\[/.test(p)) && !/[.!?…]$/.test(t)) return false;
  const words = t.replace(/\$\{…\}|\{\{\w+\}\}/g, " ").match(/[\p{L}][\p{L}\d'’&/-]*/gu) || [];
  return words.some((w) => w.length > 1 && !SAME.has(w.toLowerCase()));
}

/** Between two tags every word is read, a small lone one too: "or", "base", "match". */
const hasSmallWord = (text) => text.split(/[^\p{L}-]+/u).some((w) => w.length > 1 && !SAME.has(w.toLowerCase()));

/** "The two PINs don't match.": told to somebody, whatever function it is written in. */
const isSentence = (text) => /\s/.test(text.trim()) && /\p{L}{2}[)"”]?[.!?…]$/u.test(text.trim());

/** Words clearly enough that no name around them has to say so: a phrase, or a capitalised word. */
const readsAsLabel = (text) => /^[\p{Lu}\d]/u.test(text.trim()) || /\p{L}\s+\p{L}/u.test(text);

/** Properties that hold words even when the word is a single lowercase one ("files"). */
const WORD_NAMES =
  /^(label|title|hint|placeholder|message|heading|description|desc|about|caption|empty|emptyText|emptyTitle|emptyHint|summary|detail|details|note|help|subtitle|eyebrow|legend|header|group|noun|unit|confirmLabel|cancelLabel|okLabel|submitLabel|actionLabel|alt|aria-label)$/;

const templateText = (node) =>
  node.quasis.map((q, i) => q.value.cooked + (i < node.expressions.length ? "${…}" : "")).join("");

/** A plain text, or null. Two texts joined by + count as one. */
function textOf(n) {
  const node = unwrap(n);
  if (!node) return null;
  if (node.type === "StringLiteral") return node.value;
  if (node.type === "TemplateLiteral" && !node.expressions.length) return node.quasis[0].value.cooked;
  if (node.type === "BinaryExpression" && node.operator === "+") {
    const [a, b] = [textOf(node.left), textOf(node.right)];
    return a !== null && b !== null ? a + b : null;
  }
  return null;
}

/** `fr ? "Bonjour" : "Hello"`: both languages are written right there. */
function picksLanguage(n) {
  const node = unwrap(n);
  if (!node) return false;
  if (node.type === "Identifier") return /^(fr|isFr|french|isFrench)$/.test(node.name);
  if (node.type === "BinaryExpression" && /^[!=]==?$/.test(node.operator)) return [node.left, node.right].some((side) => /^(fr|en)$/i.test(textOf(side) ?? ""));
  return /CallExpression$/.test(node.type) && /\.startsWith$/.test(nameOf(node.callee)) && /^(fr|en)$/i.test(textOf(node.arguments[0]) ?? "");
}

/** Every plain text an expression can come out as: both arms of a ?:, both sides of || and ??. */
function textsOf(n) {
  const node = unwrap(n);
  if (!node) return [];
  const text = textOf(node);
  if (text !== null) return [{ node, text }];
  if (node.type === "ConditionalExpression") return picksLanguage(node.test) ? [] : [...textsOf(node.consequent), ...textsOf(node.alternate)];
  if (node.type === "LogicalExpression") return node.operator === "&&" ? textsOf(node.right) : [...textsOf(node.left), ...textsOf(node.right)];
  return [];
}

const keysOf = (object) =>
  new Set((object.properties || []).filter((p) => p.type === "ObjectProperty").map((p) => String(p.key.name || p.key.value)));
/** `one` beside `oneFr`: the French is written right there. */
const hasTwin = (name, names) => names.has(`${name}Fr`) || names.has(`${name}_fr`);

const parseFile = (source, file) =>
  parsed(file, () => parse(source, { sourceType: "module", errorRecovery: true, plugins: file.endsWith("x") ? ["typescript", "jsx"] : ["typescript"] }));

/**
 * The words a literal holds: `{ OPEN: "Open" }` has them as its values,
 * `[{ label: "Overview" }]` in the properties named. Null when it holds none.
 */
function wordsOf(n) {
  const init = unwrap(n);
  if (!init) return null;
  const props = new Set();
  const collect = (object) => {
    const names = keysOf(object);
    for (const p of object.properties) {
      if (p.type !== "ObjectProperty") continue;
      const key = String(p.key.name || p.key.value);
      const text = textOf(p.value);
      if (text !== null && !isCodeName(key) && !hasTwin(key, names) && readsAsWords(text) && readsAsLabel(text)) props.add(key);
    }
  };
  let values = false;
  if (init.type === "ObjectExpression") {
    // `{ en: {…}, fr: {…} }` holds both languages.
    if (["en", "fr"].every((language) => keysOf(init).has(language))) return null;
    for (const p of init.properties) {
      if (p.type !== "ObjectProperty") continue;
      const text = textOf(p.value);
      if (text !== null && readsAsWords(text) && readsAsLabel(text)) values = true;
      const inner = unwrap(p.value);
      if (inner && inner.type === "ObjectExpression") collect(inner);
    }
  } else if (init.type === "ArrayExpression") {
    for (const element of init.elements) {
      const inner = unwrap(element);
      if (inner && inner.type === "ObjectExpression") collect(inner);
    }
  }
  return values || props.size ? { values, props } : null;
}

/** Does this function answer with words as they are typed: `return "Held by us"`? One marked `@french:keep` is a name. */
function answersWords(fn, kept) {
  let found = false;
  const look = (n) => {
    if (textsOf(n).some(({ node, text }) => !kept.has(node.loc.start.line) && readsAsWords(text) && readsAsLabel(text))) found = true;
  };
  const walk = (node) => {
    if (found || !node) return;
    if (node.type === "ReturnStatement") look(node.argument);
    if (/Function|JSX/.test(node.type)) return;
    for (const [child] of children(node)) walk(child);
  };
  if (fn.body.type === "BlockStatement") walk(fn.body);
  else look(fn.body);
  return found;
}

/** What runs its function there and then. Any other function inside a useMemo runs later, in the language of that moment. */
const AT_ONCE = /^(map|filter|flatMap|forEach|find|some|every|reduce|sort|from|useMemo)$/;

/** The first thing said in the reader's language while a function runs: `tr("New Invoice")`. `says` knows the app's own helpers. */
function firstSaid(n, runs = true, says = () => false) {
  if (!runs && /Function|Method$/.test(n.type)) return null;
  if (/CallExpression$/.test(n.type) && (SAID_ONCE.has(nameOf(n.callee)) || says(nameOf(n.callee)))) {
    const text = n.arguments.map(textOf).find((t) => t);
    return `${nameOf(n.callee)}(${text ? `"${text}"` : "…"})`;
  }
  const atOnce = /CallExpression$/.test(n.type) && AT_ONCE.test(lastPart(nameOf(n.callee)));
  for (const [child] of children(n)) {
    const said = firstSaid(child, atOnce, says);
    if (said) return said;
  }
  return null;
}

/** The functions of a file that answer in the reader's language: `const kindLabel = (k) => tr(KIND[k])`. A component draws, and is not one. */
function sayers(ast) {
  const found = new Set();
  for (const statement of ast.program.body) {
    const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    const functions =
      declaration?.type === "FunctionDeclaration" ? [[declaration.id?.name, declaration]]
      : declaration?.type === "VariableDeclaration" ? declaration.declarations.map((d) => [d.id.name, unwrap(d.init)])
      : [];
    for (const [name, fn] of functions) if (/^(?!use[A-Z])[a-z]/.test(name || "") && fn && /Function/.test(fn.type) && firstSaid(fn.body)) found.add(name);
  }
  return found;
}

/** The module constants of a file that hold words, and its functions that answer with them. */
function wordConstants(ast) {
  const found = new Map();
  const kept = keptLines(ast);
  for (const statement of ast.program.body) {
    const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (!declaration) continue;
    if (declaration.type === "FunctionDeclaration" && /^[a-z]/.test(declaration.id?.name || "")) {
      if (!isOneLanguage(declaration.id.name) && answersWords(declaration, kept)) found.set(declaration.id.name, { answers: true, props: new Set() });
      continue;
    }
    if (declaration.type !== "VariableDeclaration") continue;
    for (const d of declaration.declarations) {
      if (d.id.type !== "Identifier" || isOneLanguage(d.id.name)) continue;
      const init = unwrap(d.init);
      if (init && /Function/.test(init.type)) {
        if (/^[a-z]/.test(d.id.name) && answersWords(init, kept)) found.set(d.id.name, { answers: true, props: new Set() });
        continue;
      }
      const words = wordsOf(init);
      if (words) found.set(d.id.name, words);
      // `const EMAIL_HELP = "Enter your full email address."`
      else if (init && readsAsWords(textOf(init) || "") && readsAsLabel(textOf(init))) found.set(d.id.name, { text: true, props: new Set() });
    }
  }
  return found;
}

/**
 * Scans one parsed file. `french` is `{ has(text), hasNav(text), hasKey(dotted) }`;
 * `constantsOf(name)` answers for a constant this file imports, and `says(name)` for a
 * function of the app that answers in the reader's language.
 *
 * Besides its findings it reports what one file cannot decide alone: `draws`,
 * the words a component here draws straight from a list it is given
 * (`tabs.map((t) => <b>{t.label}</b>)`), and `hands`, the lists of words this
 * file gives to a component. `scanScreens()` puts the two together.
 */
function scanScreen({ ast, french, constants = wordConstants(ast), constantsOf = () => null, says = () => false }) {
  const kept = keptLines(ast);
  const constant = (name) => constants.get(name) || constantsOf(name);
  const findings = [];
  const draws = new Map();
  const hands = [];
  const drawsFrom = (from, name) => {
    const key = `${from.component} ${from.prop}`;
    if (!draws.has(key)) draws.set(key, new Set());
    draws.get(key).add(name);
  };
  const push = (rule, node, text, extra) => {
    const line = node.loc.start.line;
    if (kept.has(line)) return;
    findings.push({ rule, line, text: clean(text), ...extra });
  };

  /** Functions that run while the file loads. */
  const atLoad = new Set();
  /** What a useMemo makes again when the language changes. */
  const madeAgain = new Set();
  const own = new Set();
  for (const statement of ast.program.body) {
    if (statement.type === "ImportDeclaration" && /\/(format|i18n|names)$/.test(statement.source.value))
      for (const s of statement.specifiers) own.add(s.local.name);
  }
  const speaks = (n) => {
    const node = unwrap(n);
    return !!node && /CallExpression$/.test(node.type) && SPEAKS.has(nameOf(node.callee)) && own.has(nameOf(node.callee));
  };

  /** The words a list holds: one made here, one of the file's or an imported constant, or a prop. */
  const listOf = (name, scope) => {
    const known = scope.get(name);
    if (known) return known.element || known.typed ? null : known;
    return constant(name);
  };
  const elementOfList = (list) => (list && list.component ? { ...list, element: true } : list);

  /** What `t` is in `TABS.map((t) => …)`, `const cfg = MAP[x]`, `TABS.find(…)`. */
  const elementOf = (n, scope) => {
    const node = unwrap(n);
    if (!node) return null;
    if (node.type === "LogicalExpression") return elementOf(node.left, scope) || elementOf(node.right, scope);
    if ((node.type === "MemberExpression" || node.type === "OptionalMemberExpression") && node.computed)
      return elementOfList(listOf(nameOf(node.object), scope));
    if (/CallExpression$/.test(node.type) && /\.(find|at)$/.test(nameOf(node.callee)))
      return elementOfList(listOf(nameOf(node.callee).replace(/\.\w+$/, ""), scope));
    return null;
  };

  /** `<Tabs tabs={TABS}>`: what is handed over, for the other file to answer for. */
  const hand = (tag, prop, n, scope) => {
    const node = unwrap(n);
    if (!node) return;
    if (node.type === "Identifier") {
      const list = listOf(node.name, scope);
      if (list && list.component) hands.push({ tag, prop, from: list });
      else if (list) hands.push({ tag, prop, names: [...list.props], what: node.name, line: node.loc.start.line });
      return;
    }
    const words = node.type === "ArrayExpression" ? wordsOf(node) : null;
    if (words) hands.push({ tag, prop, names: [...words.props], what: "", line: node.loc.start.line });
  };

  /** Is this expression a constant's words, drawn as they are? */
  const drawnConstant = (n, scope) => {
    const node = unwrap(n);
    if (!node) return null;
    // `WAITS[type] && tr(WAITS[type])` draws what is after the && only.
    if (node.type === "LogicalExpression") return drawnConstant(node.operator === "&&" ? node.right : node.left, scope);
    if (node.type === "ConditionalExpression") return drawnConstant(node.consequent, scope) || drawnConstant(node.alternate, scope);
    if (node.type === "Identifier") return scope.has(node.name) ? (scope.get(node.name).said ?? null) : constant(node.name)?.text ? node.name : null;
    if (/CallExpression$/.test(node.type)) {
      const name = nameOf(node.callee);
      return (scope.get(name) || constant(name))?.answers ? `${name}(…)` : null;
    }
    if (node.type !== "MemberExpression" && node.type !== "OptionalMemberExpression") return null;
    if (node.computed) {
      const known = listOf(nameOf(node.object), scope);
      return known && known.values ? `${nameOf(node.object)}[…]` : null;
    }
    const object = unwrap(node.object);
    const known = object.type === "Identifier" ? scope.get(object.name) : elementOf(object, scope);
    if (known && known.component) {
      if (known.element) drawsFrom(known, node.property.name);
      return null;
    }
    return known && known.props.has(node.property.name) ? `${object.name || nameOf(object.object) + "[…]"}.${node.property.name}` : null;
  };

  /** The pieces of `"Last seen " + when`, through both arms of a ?:. */
  const piecesOf = (n) => {
    const node = unwrap(n);
    if (!node) return [];
    if (node.type === "ConditionalExpression") return picksLanguage(node.test) ? [] : [...piecesOf(node.consequent), ...piecesOf(node.alternate)];
    if (node.type === "LogicalExpression") return [...piecesOf(node.left), ...piecesOf(node.right)];
    if (node.type !== "BinaryExpression" || node.operator !== "+" || textOf(node) !== null) return [];
    return [node.left, node.right].flatMap((half) => (piecesOf(half).length ? piecesOf(half) : textsOf(half)));
  };

  /** A text at a place where it is drawn as typed; `child` when that is between two tags. */
  const drawn = (n, scope, child = false) => {
    const node = unwrap(n);
    if (!node) return;
    for (const { node: at, text } of [...textsOf(node), ...piecesOf(node)]) if (readsAsWords(text) || (child && hasSmallWord(text))) push("raw", at, text);
    eachTemplate(node, (template) => {
      if (readsAsWords(templateText(template))) push("raw", template, templateText(template));
      // `${isNew ? "New" : "Edit"} · ${name}`: what fills it is read as well.
      for (const inner of template.expressions) drawn(inner, scope);
    });
    const label = drawnConstant(node, scope);
    if (label) push("drawn", node, label);
    // `const title = isNew ? "New Client" : "Edit Client"`, then `<Modal title={title}>`.
    const typed = node.type === "Identifier" ? scope.get(node.name) : null;
    if (typed && typed.typed && !typed.told) {
      typed.told = true;
      drawn(typed.typed, scope);
    }
  };

  const eachTemplate = (n, visit) => {
    const node = unwrap(n);
    if (!node) return;
    if (node.type === "TemplateLiteral" && node.expressions.length) visit(node);
    else if (node.type === "ConditionalExpression") { if (!picksLanguage(node.test)) { eachTemplate(node.consequent, visit); eachTemplate(node.alternate, visit); } }
    else if (node.type === "LogicalExpression") { eachTemplate(node.left, visit); eachTemplate(node.right, visit); }
    else if (node.type === "BinaryExpression" && node.operator === "+") { eachTemplate(node.left, visit); eachTemplate(node.right, visit); }
  };

  /** A text kept for something else to draw: it needs French to be found. */
  const keptText = (node, text, name, inside = false) => {
    // Inside a function the writer translates, whether or not the French is there already.
    if (inside && isSentence(text) && readsAsWords(text)) return push("raw", node, text);
    if (!readsAsWords(text) && !(WORD_NAMES.test(name || "") && /^[a-z]{3,}$/.test(text.trim()) && !SAME.has(text.trim()))) return;
    if (!readsAsLabel(text) && !WORD_NAMES.test(name || "")) return;
    if (!french.has(clean(text)) && !french.has(text) && !french.hasNav(text)) push("label", node, text);
  };

  const translate = (node, name) => {
    for (const at of TRANSLATORS.get(name)) {
      const arg = node.arguments[at];
      if (!arg) continue;
      const inner = unwrap(arg);
      for (const part of [inner, inner.left, inner.right, inner.consequent, inner.alternate])
        if (part && speaks(part)) push("twice", part, `${name}(${nameOf(unwrap(part).callee)}(…))`);
      for (const { node: from, text } of textsOf(arg)) {
        if (!/\p{L}/u.test(text)) continue;
        const context = { trc: textOf(node.arguments[1]), tn: textOf(node.arguments[3]) }[name];
        const found = name === "navT" ? french.hasNav(text) || french.has(text) : (context && french.has(`${text}_${context}`)) || french.has(text);
        if (!found) push("missing", from, text);
      }
      eachTemplate(arg, (template) => push("raw", template, templateText(template)));
    }
  };

  /** Only what goes through a translator, wherever it is in `n`. */
  const translations = (n) => {
    const name = /CallExpression$/.test(n.type) ? nameOf(n.callee) : "";
    if (TRANSLATORS.has(name)) translate(n, name);
    for (const [child] of children(n)) translations(child);
  };

  const visit = (node, key, parent, scope) => {
    // `auditActionFr()` and `frenchDate()` hold one language on purpose.
    if (/Function/.test(node.type) && isOneLanguage(node.id?.name || (parent?.type === "VariableDeclarator" && parent.id.name) || "")) return;
    switch (node.type) {
      case "ImportDeclaration":
      case "TSTypeAliasDeclaration":
      case "TSInterfaceDeclaration":
      case "TSTypeAnnotation":
      case "TSTypeParameterInstantiation":
      case "TSTypeParameterDeclaration":
      case "TSEnumDeclaration":
        return;
      case "TSAsExpression":
      case "TSSatisfiesExpression":
      case "TSNonNullExpression":
        visit(node.expression, "expression", node, scope);
        return;

      case "JSXText":
        if (readsAsWords(node.value) || hasSmallWord(node.value)) push("raw", node, node.value);
        return;

      case "JSXAttribute": {
        const name = nameOf(node.name);
        const tag = nameOf(parent.name);
        const value = node.value;
        if (!value) return;
        const html = /^[a-z]/.test(tag);
        const reads = html ? HTML_READABLE.has(name) : !isCodeName(name) || (tag === "ErrorBoundary" && name === "name");
        if (!html && MAY_BE_WORDS.has(name) && !reads && !HOLDS_VALUES.test(tag)) {
          for (const { node: at, text } of textsOf(value.type === "JSXExpressionContainer" ? value.expression : value))
            if (isPhrase(text) && readsAsWords(text)) push("raw", at, text);
        }
        if (reads) {
          if (value.type === "StringLiteral") {
            if (readsAsWords(value.value) && (readsAsLabel(value.value) || WORD_NAMES.test(name))) push("raw", value, value.value);
          } else if (value.type === "JSXExpressionContainer") drawn(value.expression, scope);
        }
        if (value.type === "JSXExpressionContainer") {
          if (!html) hand(tag, name, value.expression, scope);
          visit(value.expression, "drawn", node, scope);
        }
        return;
      }

      case "JSXExpressionContainer":
        // A child of an element: what it comes out as is what is read.
        drawn(node.expression, scope, true);
        visit(node.expression, "drawn", node, scope);
        return;

      case "CallExpression":
      case "OptionalCallExpression":
      case "NewExpression": {
        const name = nameOf(node.callee);
        const short = lastPart(name);
        if (!scope.inside && ((SAID_ONCE.has(name) && own.has(name)) || says(name))) push("memo", node, firstSaid(node, true, says));
        if (TRANSLATORS.has(name)) {
          translate(node, name);
          node.arguments.forEach((arg, i) => {
            if (TRANSLATORS.get(name).includes(i)) return;
            visit(arg, "vars", node, scope);
            // What fills a gap is read inside the French sentence: `{ module: spec.moduleName }`.
            const vars = unwrap(arg);
            if (vars && vars.type === "ObjectExpression") for (const p of vars.properties) if (p.type === "ObjectProperty") drawn(p.value, scope);
          });
          return;
        }
        if (name === "t" || name === "i18n.t") {
          for (const { node: from, text } of textsOf(node.arguments[0])) if (/^[a-zA-Z]+\.\S/.test(text) && !french.hasKey(text)) push("missing", from, text);
          return;
        }
        if (short === "useMemo" && node.arguments[0]) {
          const said = firstSaid(node.arguments[0], true, says);
          const deps = (unwrap(node.arguments[1])?.elements || []).map((dep) => nameOf(dep));
          const again = deps.some((dep) => LANGUAGE_DEP.test(lastPart(dep)) || madeAgain.has(dep));
          // What depends on this one is made again with it.
          if (again && parent?.type === "VariableDeclarator") madeAgain.add(nameOf(parent.id));
          if (said && !again) push("memo", node, said);
        }
        visit(node.callee, "callee", node, scope);
        const code = node.type === "NewExpression" ? !/^(ApiError|AppError)$/.test(name) : isCodeCall(name);
        const shown = SHOWN_CALLS.test(name);
        // `TABS.map((t) => …)`: inside, `t` is one of TABS.
        const list = /^(map|filter|forEach|find|flatMap|some|every)$/.test(short) ? elementOfList(listOf(name.replace(/\.\w+$/, ""), scope)) : null;
        for (const arg of node.arguments) {
          const fn = unwrap(arg);
          // `const VIEWS = LIST.map((v) => tr(LABELS[v]))`, in the open: it runs while the file loads.
          if (!scope.inside && fn && /Function/.test(fn.type) && AT_ONCE.test(short)) atLoad.add(fn);
          if (list && fn && /Function/.test(fn.type) && fn.params[0] && fn.params[0].type === "Identifier") {
            const inner = new Map(scope);
            inner.component = scope.component;
            inner.inside = scope.inside;
            inner.set(fn.params[0].name, list);
            visit(fn, "argument", node, inner);
          } else {
            if (shown) drawn(arg, scope);
            visit(arg, code ? "code" : shown ? "drawn" : "argument", node, scope);
          }
        }
        return;
      }

      case "VariableDeclarator": {
        if (!node.init || (node.id.type === "Identifier" && isOneLanguage(node.id.name))) return;
        // `const cfg = STATUS[x]`: from here on, `cfg` is one of STATUS. `const tabs = [{…}]` is a list of its own.
        if (node.id.type === "Identifier" && scope.component) {
          // `const label = (x) => (x ? "Paid" : "Open")`, made where it is used.
          const answers = /Function/.test(unwrap(node.init).type) && /^[a-z]/.test(node.id.name) && answersWords(unwrap(node.init), kept);
          const known = answers ? { answers, props: new Set() } : elementOf(node.init, scope) || wordsOf(node.init);
          const said = drawnConstant(node.init, scope);
          const text = !known && textsOf(node.init).some((t) => readsAsWords(t.text));
          let template = false;
          if (!known && !text) eachTemplate(node.init, (t) => { template = template || readsAsWords(templateText(t)); });
          if (said) scope.set(node.id.name, { ...(known || { props: new Set() }), said });
          else if (known) scope.set(node.id.name, known);
          else if (text || template) scope.set(node.id.name, { typed: node.init, props: new Set() });
        }
        visit(node.init, "kept", node, scope);
        return;
      }

      case "ObjectProperty": {
        const name = String(node.key.name || node.key.value || "");
        if (node.computed) visit(node.key, "code", node, scope);
        const text = textOf(node.value);
        if (!namesALanguage(text) && (isOneLanguage(name) || (parent && hasTwin(name, keysOf(parent))))) return;
        // `{ value: "Bank transfer", label: … }` stores its value; one with no label is drawn by it.
        const names = parent ? keysOf(parent) : new Set();
        const stored = !/^(name|kind|type)$/.test(name) && [...names].some((other) => WORD_NAMES.test(other) || other === "name");
        const phrase = text !== null && MAY_BE_WORDS.has(name) && !stored && isPhrase(text);
        // `headers: { Accept: "…" }` is for a server, `headers: [{ label: "Holder" }]` heads a table's columns.
        const columns = name === "headers" && unwrap(node.value)?.type === "ArrayExpression";
        // `{ fill: { label: "Fill Empty Fields" } }`: under a code, what has a label holds words.
        const held = unwrap(node.value);
        const labelled = held?.type === "ObjectExpression" && [...keysOf(held)].some((inner) => WORD_NAMES.test(inner));
        if (key === "code" || (isCodeName(name) && !phrase && !columns && !labelled)) {
          if (text === null) visit(node.value, "code", node, scope);
          return;
        }
        // Inside a function the words are made when they are drawn: tr() goes right there.
        if (scope.inside && WORD_NAMES.test(name)) {
          drawn(node.value, scope);
          visit(node.value, "drawn", node, scope);
        } else if (text !== null) keptText(node.value, text, name, scope.inside);
        else visit(node.value, "kept", node, scope);
        return;
      }

      case "BinaryExpression":
        if (/^(===|!==|==|!=|in|instanceof|<|>|<=|>=)$/.test(node.operator)) {
          visit(node.left, "code", node, scope);
          visit(node.right, "code", node, scope);
          return;
        }
        // Two halves of one text stay what the whole is: words, or a log's.
        visit(node.left, key, node, scope);
        visit(node.right, key, node, scope);
        return;
      case "AssignmentExpression":
        if (/\.(displayName|className|cssText)$/.test(nameOf(node.left))) return;
        break;
      case "SwitchCase":
        for (const inner of node.consequent) visit(inner, "body", node, scope);
        return;
      case "MemberExpression":
      case "OptionalMemberExpression":
        visit(node.object, "object", node, scope);
        if (node.computed) visit(node.property, "code", node, scope);
        return;
      case "Directive":
        return;

      case "StringLiteral":
      case "TemplateLiteral": {
        const text = textOf(node);
        if (text === null) {
          if (key !== "code" && key !== "drawn" && readsAsWords(templateText(node)) && readsAsLabel(templateText(node))) push("raw", node, templateText(node));
          for (const inner of node.expressions) visit(inner, "vars", node, scope);
          return;
        }
        if (key !== "code" && key !== "drawn" && key !== "object" && readsAsLabel(text)) keptText(node, text, "", scope.inside);
        return;
      }
      case "ConditionalExpression":
        // Both languages written right there need nothing; a tr() in one of the two still needs its French.
        if (picksLanguage(node.test)) {
          translations(node.consequent);
          translations(node.alternate);
          return;
        }
        visit(node.test, "code", node, scope);
        visit(node.consequent, key, node, scope);
        visit(node.alternate, key, node, scope);
        return;
      case "LogicalExpression":
        visit(node.left, key, node, scope);
        visit(node.right, key, node, scope);
        return;
      case "ArrayExpression":
      case "ObjectExpression":
        for (const [inner] of children(node)) visit(inner, key === "code" ? "code" : "kept", node, scope);
        return;
      default:
        break;
    }
    let inner = scope;
    if (/Function|BlockStatement/.test(node.type)) {
      inner = new Map(scope);
      inner.component = scope.component;
      inner.inside = scope.inside || (/Function/.test(node.type) && !atLoad.has(node)) || /Method$/.test(parent?.type || "");
      if (/Function/.test(node.type)) {
        const name = componentName(node, parent);
        if (name) {
          inner.component = name;
          const props = node.params[0] && unwrap(node.params[0]);
          if (props && props.type === "ObjectPattern") {
            for (const p of props.properties) {
              const preset = p.type === "ObjectProperty" && p.value.type === "AssignmentPattern" ? p.value : null;
              const local = p.type === "ObjectProperty" ? unwrap(preset ? preset.left : p.value) : null;
              if (!local || local.type !== "Identifier") continue;
              // `({ label = "Save" })`: what is drawn when nobody hands one over.
              const typed = preset && textsOf(preset.right).some((t) => readsAsWords(t.text)) ? { typed: preset.right } : {};
              inner.set(local.name, { component: name, prop: p.key.name, props: new Set(), ...typed });
            }
          }
        }
      }
    }
    for (const [child, childKey] of children(node)) visit(child, childKey === "test" ? "code" : "body", node, inner);
  };

  visit(ast.program, "program", null, new Map());
  return { findings, draws, hands, kept };
}

/** `function Tabs(…)` and `const Tabs = (…) => …`; a function with a small letter draws nothing. */
function componentName(node, parent) {
  const id = node.id || (parent && parent.type === "VariableDeclarator" ? parent.id : null) || (parent && parent.wrapped) || null;
  return id && /^[A-Z]/.test(id.name || "") ? id.name : "";
}

/**
 * Every finding in the tenant app, as `[{ file, rule, line, text }]`. `sources`
 * replaces the files on disk (tests).
 */
function scanScreens({ root, french, sources = null }) {
  const src = path.join(root, "client", "src");
  const files = new Map();
  for (const file of sources ? Object.keys(sources) : screenFiles(root)) {
    const ast = parseFile(sources ? sources[file] : fs.readFileSync(file, "utf8"), file);
    const imports = new Map();
    for (const statement of ast.program.body) {
      if (statement.type !== "ImportDeclaration") continue;
      for (const s of statement.specifiers) {
        if (s.type === "ImportSpecifier") imports.set(s.local.name, [statement.source.value, s.imported.name || s.imported.value]);
      }
    }
    files.set(file, { ast, imports, constants: wordConstants(ast), sayers: sayers(ast) });
  }
  const home = (from, spec) => {
    const base = spec.startsWith("@/") ? path.join(src, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
    return base && [".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => base + end).find((f) => files.has(f));
  };
  /** Where a name used in `file` is written: `[its file, its name there]`, through one re-export. */
  const origin = (file, name) => {
    const imported = files.get(file).imports.get(name);
    if (!imported) return [file, name];
    const at = home(file, imported[0]);
    if (!at) return null;
    for (const statement of files.get(at).ast.program.body) {
      if (statement.type !== "ExportNamedDeclaration" || !statement.source) continue;
      const again = statement.specifiers.find((s) => (s.exported.name || s.exported.value) === imported[1]);
      const from = again && home(at, statement.source.value);
      if (from) return [from, again.local.name];
    }
    return [at, imported[1]];
  };

  const out = [];
  const scans = new Map();
  for (const [file, { ast, constants }] of files) {
    const constantsOf = (name) => {
      if (!files.get(file).imports.has(name)) return null;
      const at = origin(file, name);
      return (at && files.get(at[0]).constants.get(at[1])) || null;
    };
    const says = (name) => {
      if (files.get(file).sayers.has(name)) return true;
      const at = files.get(file).imports.has(name) ? origin(file, name) : null;
      return !!at && files.get(at[0]).sayers.has(at[1]);
    };
    const scan = scanScreen({ ast, french, constants, constantsOf, says });
    scans.set(file, scan);
    for (const finding of scan.findings) out.push({ file, ...finding });
  }

  // A component that passes its list on draws what the next one draws.
  const drawnBy = (file, tag, prop, seen = new Set()) => {
    const at = origin(file, tag);
    const key = at && `${at[0]} ${at[1]} ${prop}`;
    if (!at || seen.has(key) || !scans.has(at[0])) return new Set();
    seen.add(key);
    const names = new Set(scans.get(at[0]).draws.get(`${at[1]} ${prop}`) || []);
    for (const h of scans.get(at[0]).hands)
      if (h.from && h.from.component === at[1] && h.from.prop === prop) for (const n of drawnBy(at[0], h.tag, h.prop, seen)) names.add(n);
    return names;
  };
  for (const [file, { hands, kept }] of scans) {
    for (const h of hands) {
      if (h.from || kept.has(h.line)) continue;
      const drawn = drawnBy(file, h.tag, h.prop);
      for (const name of h.names) if (drawn.has(name)) out.push({ file, rule: "drawn", line: h.line, text: `${h.what || h.prop}.${name} in <${h.tag}>` });
    }
  }
  // A text put in a constant and then drawn is one text to fix, not two.
  const place = (f) => `${f.file} ${f.line} ${f.text}`;
  const raw = new Set(out.filter((f) => f.rule === "raw").map(place));
  return out
    .filter((f) => f.rule !== "label" || !raw.has(place(f)))
    .map((f) => ({ ...f, file: path.relative(root, f.file).split(path.sep).join("/") }));
}

/** Every screen file the check reads: the tenant app, without its tests, its stories and the folders tests build screens in (`__scaffold_check__`, `use-resource-fixtures`). */
function screenFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (!/^__|-fixtures$/.test(entry.name)) walk(full); }
      else if (/\.tsx?$/.test(entry.name) && !/(\.test|\.stories|\.d|\.generated)\.tsx?$/.test(entry.name) && entry.name !== "i18n-dict.ts") out.push(full);
    }
  };
  walk(path.join(root, "client", "src"));
  return out.sort();
}

module.exports = { scanScreens, screenFiles, readsAsWords };

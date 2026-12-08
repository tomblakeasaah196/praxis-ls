/**
 * WRITE CONTROLS THAT DO NOT ASK FOR THEIR GRANT.
 *
 * The reader behind the third half of `check-access-links.mjs`. It is kept in
 * its own file so the gate stays readable and so a test can hand it a snippet.
 *
 * The page-header half of the gate reads one place, the `action` of a
 * `<PageHeader>`, by regular expression. That was enough for the place a
 * screen's primary write lives, and it is not enough for the rest: a row's
 * Edit and Deactivate, a 360's Approve, a tab's New, a menu's Delete. A role
 * set to View saw all of those (08/12/2026: the Financial Dictionary's Edit and
 * Deactivate, Smart Comms' New Shared Mailbox), filled a form in and was
 * refused on Save. So this reads the syntax tree, which is what makes "is this
 * button inside a `can(…) &&`?" a question with an answer.
 *
 * ── WHAT IS A WRITE CONTROL ─────────────────────────────────────────────────
 *
 * A `<Button>`, `<IconButton>`, `<DropdownItem>` or raw `<button>`, or an
 * object `{ label, onClick | onSelect }` (a menu entry or an action list),
 * whose words open with a write verb (`WRITE_VERB` below: New, Edit, Delete,
 * Deactivate, Approve, Send, Import, …). The words are the children, or the
 * `aria-label` / `label` / `title` of an icon-only control, read through
 * `tr("…")`. A `<TransitionButtons>` or `<StatusActionBar>` is a write
 * whatever its labels say: it changes a status.
 *
 * NOT read, deliberately: anything inside a `<form>` / `<Form>`, a `footer=`,
 * `<FormButtons>` or a `type="submit"`. A form's "Add line" changes the form,
 * not the record, and the form is reached through a control that IS read,
 * which is where the question belongs. Save, Cancel and Close are not write
 * verbs here for the same reason.
 *
 * ── WHAT COUNTS AS ASKING ───────────────────────────────────────────────────
 *
 * The control, or something it sits inside, is conditional on a grant:
 *
 *   {can("edit") && <Button>Edit</Button>}      a `&&` or a `? :`
 *   if (!can("edit")) return null;             an early return in a function
 *                                              the control is inside
 *   items.filter((i) => mayMove(i.to))         a filter over an action list
 *   { label: "Edit", hidden: !canEdit, … }     a `hidden` / `visible` / `show`
 *                                              / `when` on the entry itself
 *   <EditDialog …/> drawn only behind a guard  a component of THIS file whose
 *                                              every use is guarded is guarded
 *                                              inside too
 *
 * "A grant" is read off the words of the condition, leniently: `can(…)`,
 * `canEdit`, `mayMove(…)`, `canOpen(…)`, `readOnly`, `editable`, `writable`.
 * A prop named `canEdit` passed down from a parent that asked is the normal
 * way a child knows, and it reads as asking.
 *
 * `// @access:open <reason>` on the control's line or the one above, or above
 * the component that draws it, is the exception: something every signed-in
 * person may do (their own note, their own conversation). The reason is
 * required.
 *
 * ── ITS LIMITS, SAID PLAINLY ────────────────────────────────────────────────
 *
 * It reads words, so a write labelled "Done" or a read labelled "Send to
 * printer" is misjudged. It trusts any condition that LOOKS like a grant: a
 * `canEdit` computed from the record's status and nothing else passes. It does
 * not follow a component into another file, so a guard in the parent is seen
 * only when it travels down as a `canX` prop. It is a floor, like the rest of
 * the gate, and the per-area tests are what prove a View role sees nothing.
 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");

/** The verbs that change something. Save / Cancel / Close / Done are a form's
 *  own footer; Run / Generate / Export / Download / Print / Copy are reads. */
export const WRITE_VERB =
  /^(New|Add|Create|Edit|Delete|Remove|Deactivate|Activate|Reactivate|Archive|Unarchive|Restore|Import|Upload|Approve|Reject|Decline|Send|Resend|Post|Unpost|Submit|Publish|Unpublish|Void|Reverse|Disburse|Issue|Record|Schedule|Reschedule|Raise|Grant|Revoke|Invite|Assign|Reassign|Unassign|Reopen|Suspend|Duplicate|Clone|Rename|Merge|Attach|Detach|Validate|Terminate|Convert|Release|Allocate|Dispatch|Transfer|Settle|Reconcile|Disable|Enable|Lock|Unlock|Retire|Dispose|Accept|Sign|Pay|Log|Report|Book|Hire|Onboard|Offboard|Promote|Mark|Set|Invalidate|Withdraw|Escalate|Close out|Write off|Replace|Link|Unlink)\b/;

const CONTROL_TAGS = new Set(["Button", "IconButton", "DropdownItem", "button"]);
const STATUS_TAGS = new Set(["TransitionButtons", "StatusActionBar"]);
const LABEL_ATTRS = ["aria-label", "label", "title"];

/** The words of a condition that ask about a grant. Lenient on purpose: a
 *  `canEdit` prop is how a child hears what its parent asked. */
export const GUARD =
  /\b(?:can|may)(?:[A-Z_]\w*)?\b|\b(?:readOnly|readonly|writable|editable|isCeo|holdsModule)\b/;

/** The reason is words: `{/* @access:open *\/}` has a `*` after it, not a reason. */
const MARKER = /@access:open\s+[A-Za-z]/;

/** The literal a label expression shows first: "x", tr("x"), t("x"),
 *  `x`, a ? "x" : "y". null when nothing literal is in it. */
function literalOf(node) {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text || null;
  if (ts.isParenthesizedExpression(node)) return literalOf(node.expression);
  if (ts.isJsxExpression(node)) return literalOf(node.expression);
  if (ts.isCallExpression(node) && node.arguments.length) {
    const callee = node.expression.getText();
    if (/^(tr|t|tv|navT|i18n\.t)$/.test(callee)) return literalOf(node.arguments[0]);
  }
  if (ts.isConditionalExpression(node)) return literalOf(node.whenTrue) ?? literalOf(node.whenFalse);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
    return literalOf(node.left) ?? literalOf(node.right);
  return null;
}

/** What a JSX control says: its children's words, else its accessible name. */
function jsxLabel(el) {
  const opening = ts.isJsxElement(el) ? el.openingElement : el;
  if (ts.isJsxElement(el)) {
    const words = [];
    const read = (kids) => {
      for (const k of kids) {
        if (ts.isJsxText(k)) {
          const t = k.text.replace(/\s+/g, " ").trim();
          if (t) words.push(t);
        } else if (ts.isJsxExpression(k)) {
          const lit = literalOf(k);
          if (lit) words.push(lit);
        } else if (ts.isJsxElement(k)) read(k.children);
      }
    };
    read(el.children);
    const text = words.join(" ").trim();
    if (text) return text;
  }
  for (const name of LABEL_ATTRS) {
    const attr = opening.attributes.properties.find(
      (p) => ts.isJsxAttribute(p) && p.name.getText() === name,
    );
    if (attr && attr.initializer) {
      const lit = literalOf(attr.initializer);
      if (lit) return lit.trim();
    }
  }
  return "";
}

function tagName(el) {
  const opening = ts.isJsxElement(el) ? el.openingElement : el;
  return opening.tagName.getText();
}

function attr(el, name) {
  const opening = ts.isJsxElement(el) ? el.openingElement : el;
  return opening.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name);
}

/** The name a function-like node is known by: `function X`, `const X = () =>`. */
function functionName(fn) {
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  const p = fn.parent;
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  // React.memo(function X…) / forwardRef((…) => …) assigned to a const
  if (p && ts.isCallExpression(p) && p.parent && ts.isVariableDeclaration(p.parent) && ts.isIdentifier(p.parent.name))
    return p.parent.name.text;
  return null;
}

const isFunction = (n) =>
  ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);

/** Does a function body bail out on a grant before it draws? `if (!can(…))
 *  return …;` anywhere in its own top-level statements. */
function bailsOnGrant(fn) {
  const body = fn.body;
  if (!body || !ts.isBlock(body)) return false;
  return body.statements.some(
    (s) =>
      ts.isIfStatement(s) &&
      GUARD.test(s.expression.getText()) &&
      (ts.isReturnStatement(s.thenStatement) ||
        (ts.isBlock(s.thenStatement) && s.thenStatement.statements.some(ts.isReturnStatement))),
  );
}

/** A marker on a node's first line or the line above it. */
function markedAt(node, lines, sf) {
  const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
  return MARKER.test(lines[line] || "") || MARKER.test(lines[line - 1] || "") || MARKER.test(lines[line - 2] || "");
}

/**
 * Every write control in one file's source, each with whether it asks.
 * `file` only names the result; nothing is read from disk here.
 */
export function writeControls(text, file = "x.tsx") {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = text.split("\n");
  const found = [];
  const components = new Map(); // name -> function node
  const uses = new Map(); // name -> [jsx nodes]

  /** Is `node` conditional on a grant, looking outward to the file's top? */
  function guardedBy(node, guardedComponents) {
    let child = node;
    // An action-list entry may carry its own condition: `{ label, hidden: !can("x") }`.
    for (let p = ts.isObjectLiteralExpression(node) ? node : node.parent; p; child = p, p = p.parent) {
      if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        if (p.right === child && GUARD.test(p.left.getText())) return true;
      }
      if (ts.isConditionalExpression(p) && p.condition !== child && GUARD.test(p.condition.getText()))
        return true;
      if (ts.isIfStatement(p) && p.expression !== child && GUARD.test(p.expression.getText())) return true;
      if (
        ts.isCallExpression(p) &&
        ts.isPropertyAccessExpression(p.expression) &&
        p.expression.name.text === "filter" &&
        p.arguments.some((a) => GUARD.test(a.getText()))
      )
        return true;
      if (ts.isObjectLiteralExpression(p)) {
        const gate = p.properties.find(
          (q) =>
            ts.isPropertyAssignment(q) &&
            /^(hidden|visible|show|when|allowed|enabled)$/.test(q.name.getText()) &&
            GUARD.test(q.initializer.getText()),
        );
        if (gate) return true;
      }
      if (ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p)) {
        // A wrapper that renders its children only for a grant (`<Can …>`).
        const opening = ts.isJsxElement(p) ? p.openingElement : p;
        if (p !== node && /^(Can|IfCan|Gate|Guard)$/.test(opening.tagName.getText())) return true;
      }
      if (isFunction(p)) {
        if (bailsOnGrant(p)) return true;
        if (markedAt(p.parent && ts.isVariableDeclaration(p.parent) ? p.parent.parent : p, lines, sf)) return true;
        const name = functionName(p);
        if (name && guardedComponents.has(name)) return true;
      }
      if (ts.isVariableStatement(p) && markedAt(p, lines, sf)) return true;
    }
    return false;
  }

  /** Inside a form: its `footer=`, its `<FormButtons>`, or anywhere in a
   *  `<form>`. A form's "Add line" and "Remove" change the form, not the
   *  record; the write is the form, and the form is reached through a control
   *  that is read. */
  function inFooter(node) {
    for (let p = node.parent; p; p = p.parent) {
      if (ts.isJsxAttribute(p) && /^(footer|actions?Footer)$/.test(p.name.getText())) return true;
      if ((ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p)) && /^(form|Form|FormButtons|DialogFooter|ModalFooter)$/.test(tagName(p)))
        return true;
    }
    return false;
  }

  const candidates = [];
  function visit(node) {
    if (isFunction(node)) {
      const name = functionName(node);
      if (name && /^[A-Z]/.test(name)) components.set(name, node);
    }
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = tagName(node);
      if (/^[A-Z]\w*$/.test(tag)) {
        if (!uses.has(tag)) uses.set(tag, []);
        uses.get(tag).push(node);
      }
      if (CONTROL_TAGS.has(tag)) {
        const type = attr(node, "type");
        const submit = type && type.initializer && literalOf(type.initializer) === "submit";
        const label = jsxLabel(node);
        if (!submit && WRITE_VERB.test(label) && !inFooter(node)) candidates.push({ node, label });
      } else if (STATUS_TAGS.has(tag)) {
        const items = attr(node, "items") || attr(node, "transitions");
        const asks = items && items.initializer && GUARD.test(items.initializer.getText());
        if (!asks) candidates.push({ node, label: "Status change", asks: false });
      }
    }
    if (ts.isObjectLiteralExpression(node)) {
      const props = new Map(
        node.properties
          .filter((p) => ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || ts.isMethodDeclaration(p))
          .map((p) => [p.name.getText(), p]),
      );
      const acts = ["onClick", "onSelect", "onAction", "run", "action"].some((k) => props.has(k));
      const labelProp = props.get("label");
      if (acts && labelProp && ts.isPropertyAssignment(labelProp)) {
        const label = (literalOf(labelProp.initializer) || "").trim();
        if (WRITE_VERB.test(label)) candidates.push({ node, label });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);

  // A component of this file every one of whose uses is guarded is guarded
  // inside too: the "Edit" dialog drawn only behind `can("edit") &&`. Iterate,
  // since a guarded component may be the only user of another.
  const guardedComponents = new Set();
  for (let changed = true; changed; ) {
    changed = false;
    for (const [name] of components) {
      if (guardedComponents.has(name)) continue;
      const u = uses.get(name) || [];
      if (u.length && u.every((n) => guardedBy(n, guardedComponents) || markedAt(n, lines, sf))) {
        guardedComponents.add(name);
        changed = true;
      }
    }
  }

  for (const c of candidates) {
    const asks = c.asks === false ? false : guardedBy(c.node, guardedComponents) || markedAt(c.node, lines, sf);
    const line = sf.getLineAndCharacterOfPosition(c.node.getStart(sf)).line + 1;
    found.push({ file, line, label: c.label.replace(/\s+/g, " ").slice(0, 60), asks });
  }
  return found;
}

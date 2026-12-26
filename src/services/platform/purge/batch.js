/**
 * Several records in one purge (PRG-07): the test clients, suppliers and leads
 * an organisation wants gone, or several of its papers, ticked into ONE request. One CEO approval, one
 * password and code, one transaction; each item keeps its own plan, its own
 * section in the preview and its own purge_log line.
 *
 * ORDER AND OVERLAP. Items are planned in the order of types.js, what holds the
 * others first (a client, then its operation file, then the papers of the
 * file), each from the rows the earlier items do not already remove (`claimed`). A lead that goes with its client is therefore
 * planned once, under the client, and the lead's own item says "removed with
 * Client …" and still gets its log line. Nothing is planned or removed twice.
 *
 * BLOCKED ITEMS. Every item is checked on its own, with its own dry run. One
 * blocked or failing item names itself, and the request cannot be sent until
 * it is unticked: the CEO approves exactly the items that would succeed.
 *
 * NUMBERS are worked out over the whole request, not item by item: the last two
 * invoices, ticked as two items, are both handed back.
 *
 * WHOLE OR NOTHING. The run removes the items one after another inside the
 * caller's transaction. A failure in any item throws, the caller rolls the
 * whole transaction back, and nothing at all is removed.
 */
"use strict";

const crypto = require("crypto");
const { AppError } = require("../../../utils/errors");
const catalogue = require("./catalogue");
const planner = require("./plan");
const executor = require("./execute");
const numbering = require("./numbers");
const labels = require("./labels");
const { TYPES, PARTY_TYPES } = require("./types");

const MAX_ITEMS = 50;

const itemKey = (it) => `${it.type}:${it.id}`;
const rank = (type) => Object.keys(TYPES).indexOf(type);

/** Each item once, in the order they are removed. */
function normalise(items) {
  const seen = new Set();
  const out = [];
  for (const it of items) {
    const k = itemKey(it);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(it);
  }
  return out.map((it, i) => ({ it, i })).sort((a, b) => rank(a.it.type) - rank(b.it.type) || a.i - b.i).map((x) => x.it);
}

/** "1 client", "2 clients": an invoice is asked for as an invoice, whatever else its table holds. */
const WORDS = { invoice: ["invoice", "invoices"] };
const counted = (type, n) => `${n} ${WORDS[type] ? WORDS[type][n === 1 ? 0 : 1] : labels.words((TYPES[type] || {}).table || type, n)}`;

function joinWords(parts) {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** What the request is called: the one record, or "3 clients, 1 supplier and 7 leads". */
function label(items) {
  if (items.length === 1) return items[0].label;
  const by = new Map();
  for (const it of items) by.set(it.type, (by.get(it.type) || 0) + 1);
  return joinWords([...by].map(([t, n]) => counted(t, n)));
}

/**
 * Plan every item.
 *
 * @param c      a client on the tenant schema, inside a transaction
 * @param sel    { items: [{ type, id, exclude?, include? }], mail?: 'delete'|'unlink' }
 */
async function build(c, sel) {
  const items = Array.isArray(sel.items) ? sel.items : [];
  if (!items.length) throw new AppError("PURGE_NO_ITEMS", "Tick at least one record to purge.", 422);
  if (items.length > MAX_ITEMS) throw new AppError("PURGE_TOO_MANY", `A request takes at most ${MAX_ITEMS} records. Send the rest in another request.`, 422);
  const mail = mailOf(items, sel.mail);
  const cat = await catalogue.load(c);
  const claimed = new Map(); // node key -> the label of the item that removes it
  const asked = new Set(items.filter((it) => TYPES[it.type]).map((it) => `${TYPES[it.type].table}:${it.id}`));
  const planned = [];
  for (const it of normalise(items)) {
    const t = TYPES[it.type];
    if (!t || t.hidden) throw new AppError("PURGE_BAD_TYPE", `Unknown record type: ${it.type}`, 422);
    const plan = await planner.build(
      c,
      { type: it.type, id: it.id, exclude: it.exclude || [], include: it.include || [], mail },
      { cat, claimed: new Set(claimed.keys()), asked },
    );
    const name = executor.rootLabel(plan);
    const coveredBy = plan.covered ? claimed.get(plan.root.key) || "another record of this request" : null;
    for (const n of plan.nodes) claimed.set(n.key, name);
    planned.push({ key: itemKey(it), type: it.type, id: it.id, label: name, covered_by: coveredBy, plan });
  }

  // A link from one item's row to a row ANOTHER item removes (a client that
  // is also a supplier, both ticked) is not "kept, link cleared": both rows go.
  // It is still cleared first, or the first delete would be refused, so it
  // moves to the item's detach list, which runs before its deletes and is not
  // shown as something kept.
  const goneBy = new Map();
  for (const it of planned) for (const n of it.plan.nodes) goneBy.set(n.key, it.key);
  for (const it of planned) {
    const keep = [];
    for (const u of it.plan.unlink) {
      const other = goneBy.get(u.key);
      if (other && other !== it.key && u.by === "purge" && u.fk) {
        it.plan.detach = [...(it.plan.detach || []), { key: u.key, table: u.table, pk: u.pk, id: u.id, column: u.column }];
      } else if (!(other && other !== it.key)) {
        keep.push(u);
      }
    }
    it.plan.unlink = keep;
  }

  // One count down through every number of the request.
  const all = await numbering.planNumbers(c, numberedIn(planned), { lock: false });
  for (const it of planned) planner.setNumbers(it.plan, numbersOf(it, all));

  const counts = {};
  const mailCounts = { choice: mail, threads: 0, messages: 0, attachments: 0 };
  // Said about a record of the list: its name goes first, unless the sentence already names it.
  const named = (it, text) => text.includes(it.label) || (it.plan.root.number && text.includes(it.plan.root.number));
  const tag = (it) => (x) => ({ ...x, item: it.key, item_label: it.label, message: named(it, x.message) ? x.message : `${it.label}: ${x.message}` });
  for (const it of planned) {
    for (const [table, n] of Object.entries(it.plan.counts)) counts[table] = (counts[table] || 0) + n;
    if (it.plan.mail) for (const k of ["threads", "messages", "attachments"]) mailCounts[k] += it.plan.mail[k] || 0;
  }
  const batch = {
    kind: "batch",
    root: { type: "batch", what: label(planned), number: null },
    mail: mailCounts,
    items: planned,
    nodes: [],
    unlink: planned.flatMap((it) => it.plan.unlink),
    journal: planned.flatMap((it) => it.plan.journal),
    files: planned.flatMap((it) => it.plan.files),
    numbers: planned.flatMap((it) => it.plan.numbers),
    counts,
    total: planned.reduce((a, it) => a + it.plan.total, 0),
    warnings: planned.flatMap((it) => it.plan.warnings.map(tag(it))),
    notes: planned.flatMap((it) => it.plan.notes.map(tag(it))),
    labels: Object.assign({}, ...planned.map((it) => it.plan.labels || {})),
    blockers: planned.flatMap((it) => it.plan.blockers.map(tag(it))),
  };
  batch.hash = crypto.createHash("sha256")
    .update(JSON.stringify({ mail, items: planned.map((it) => [it.key, it.plan.hash]) }))
    .digest("hex");
  return batch;
}

const numberedIn = (items) => items.flatMap((it) => it.plan.numbered || []);
/** One item's share of the request's numbers. */
function numbersOf(it, all) {
  const mine = new Set((it.plan.numbered || []).map((d) => d.key));
  return all.filter((n) => mine.has(n.key));
}

/** The request's one choice for the emails. Unsaid, clients, suppliers and leads delete theirs; with any other record among them, the emails are kept. */
function mailOf(items, choice) {
  if (choice === "unlink" || choice === "delete") return choice;
  return items.every((it) => planner.defaultMail(it.type) === "delete") ? "delete" : "unlink";
}

/**
 * The whole request run and rolled back, item by item, so each item's answer
 * is its own: "Client X: the database refused …" names the one to untick.
 */
async function dryRun(c, batch) {
  if (batch.blockers.length) return { ok: false, skipped: true, items: [] };
  const items = [];
  await c.query("SAVEPOINT purge_dry_batch");
  try {
    for (const [i, it] of batch.items.entries()) {
      if (it.covered_by) {
        items.push({ key: it.key, ok: true, covered: true });
        continue;
      }
      await c.query("SAVEPOINT purge_dry_item");
      try {
        await executor.run(c, it.plan, {
          purge_id: crypto.randomUUID(), ref: "DRY-RUN", reason: "dry run", item: i,
          actor: { name: "dry run", email: "dry-run@praxisls.invalid" }, approval: {},
        }, { dryRun: true, numbers: it.plan.numbers });
        await c.query("RELEASE SAVEPOINT purge_dry_item");
        items.push({ key: it.key, ok: true });
      } catch (err) {
        await c.query("ROLLBACK TO SAVEPOINT purge_dry_item");
        items.push({ key: it.key, ok: false, label: it.label, message: err.message });
      }
    }
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT purge_dry_batch");
  }
  const failed = items.filter((x) => !x.ok);
  return {
    ok: failed.length === 0,
    items,
    total: batch.total,
    message: failed.length ? failed.map((f) => `${f.label}: ${f.message}`).join(" ") : undefined,
  };
}

/**
 * Remove every item, in the caller's transaction. Each item writes its own
 * purge_log line (item 0, 1, 2 …). Returns the totals, and `lines` for the
 * platform's copy of the log.
 */
async function run(c, batch, meta) {
  if (batch.blockers.length) {
    throw new AppError("PURGE_BLOCKED", batch.blockers.map((b) => b.message).join(" "), 409, { blockers: batch.blockers });
  }
  const numbers = await numbering.planNumbers(c, numberedIn(batch.items), { lock: true });
  await numbering.apply(c, numbers.updates);
  const lines = [];
  for (const [i, it] of batch.items.entries()) {
    const m = { ...meta, kind: "record", item: i };
    const out = it.covered_by ? await executor.logCovered(c, it.plan, m, it.covered_by) : await executor.run(c, it.plan, m, { numbers: numbersOf(it, numbers) });
    lines.push({
      item: i, root_type: it.type, root_id: it.id,
      root_label: it.covered_by ? `${it.label} (removed with ${it.covered_by})` : it.label,
      ...out,
    });
  }
  const counts = {};
  for (const l of lines) for (const [t, n] of Object.entries(l.counts)) counts[t] = (counts[t] || 0) + n;
  const snapshot = { items: lines.map((l) => ({ item: l.item, root_label: l.root_label, snapshot_sha256: l.snapshot_sha256 })) };
  return {
    counts,
    total: lines.reduce((a, l) => a + l.total, 0),
    numbers: lines.flatMap((l) => l.numbers),
    journal: lines.flatMap((l) => l.journal),
    files: lines.flatMap((l) => l.files),
    unlinked: lines.flatMap((l) => l.unlinked),
    snapshot,
    snapshot_sha256: crypto.createHash("sha256").update(executor.canonical(snapshot)).digest("hex"),
    lines,
  };
}

/** A party type, or a selection that names several items, is planned as a batch. */
function isBatch(sel) {
  return Array.isArray(sel.items) || PARTY_TYPES.includes(sel.type);
}

/** One party sent the old way, as a batch of one. */
function selectionOf(sel) {
  const items = Array.isArray(sel.items) ? sel.items : [{ type: sel.type, id: sel.id, exclude: sel.exclude || [], include: sel.include || [] }];
  return { items, mail: mailOf(items, sel.mail) };
}

module.exports = { build, dryRun, run, isBatch, selectionOf, label, MAX_ITEMS };

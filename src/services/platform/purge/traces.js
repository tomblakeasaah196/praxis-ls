/**
 * The traces a record leaves without a declared link (part A of the purge
 * brief of 26/12/2026): signatures and their codes, approvals, bells,
 * reminders, tasks, calendar events, unsent emails, secure links, what the
 * assistant remembers. links.js says what becomes of each; this finds the rows.
 *
 * Called again and again by plan.js until nothing new turns up, each time with
 * the ids found since the last call: a signature request is a trace of its
 * paper, and has bells of its own.
 *
 * `h` is the plan being built (plan.js, planState). `h.gone(id)` is true for
 * the id of any row this request removes, in this item or in an earlier one.
 */
"use strict";

const catalogue = require("./catalogue");
const links = require("./links");

const LIMIT = 5001;
const REF_ID = (col) => `lower(substring(${col} from '${links.UUID_SQL}'))`;

/** Every undeclared link to these ids, whatever table holds it. */
async function undeclared(c, h, ids) {
  if (!ids.length) return;
  for (const [table, all] of h.cat.undeclared()) {
    const cols = all.map((l) => ({ ...l, rule: links.ruleFor(table, l) })).filter((l) => l.rule);
    if (!cols.length) continue;
    const where = cols.map((l) => {
      const col = catalogue.ident(l.col);
      if (l.kind === "uuid") return `${col} = ANY($1::uuid[])`;
      if (l.kind === "uuids") return `${col} && $1::uuid[]`;
      return `${REF_ID(col)} = ANY($1::text[])`;
    });
    // One parameter, two types: Postgres reads it as text and casts.
    const { rows } = await c.query(
      `SELECT * FROM ${catalogue.ident(table)} WHERE ${where.join(" OR ").replace(/\$1::uuid\[\]/g, "$1::text[]::uuid[]")} LIMIT ${LIMIT}`,
      [ids],
    );
    if (!rows.length) continue;
    const pk = h.cat.pkOf(table);
    const wanted = new Set(ids);
    for (const r of rows) {
      if (pk && h.taken(h.key(table, catalogue.idOf(pk, r)))) continue;
      const hits = [];
      for (const l of cols) {
        for (const v of l.kind === "uuids" ? r[l.col] || [] : [l.kind === "text" ? links.idIn(r[l.col]) : r[l.col]]) {
          if (v && wanted.has(v)) hits.push({ l, id: v });
        }
      }
      if (!hits.length) continue;
      const parent = h.ownerOf(hits[0].id);
      if (!pk) {
        h.block("no_key", `The ${h.words(table)} of ${h.nameOf(parent)} could not be listed one by one, so they cannot be removed safely.`, { node: parent, table });
        continue;
      }
      const x = hits.find((y) => y.l.rule === "goes");
      if (x && !(x.l.nullable && h.excluded(h.key(table, catalogue.idOf(pk, r))))) {
        h.addNode(table, pk, r, { via: "owned", phase: "doc", parent: h.ownerOf(x.id) });
        continue;
      }
      for (const { l, id } of hits) h.addUnlink(table, pk, r, l.col, h.ownerOf(id), l.rule === "remove" ? { remove: id } : {});
    }
  }
}

/** Rows a purged row has to itself, though no foreign key says so (links.js, BRINGS). */
async function brought(c, h, fresh) {
  for (const n of fresh) {
    for (const b of links.BRINGS[n.table] || []) {
      const pk = h.cat.pkOf(b.table);
      const value = b.col ? n.row[b.col] : n.id;
      if (!pk || !value || (b.asked && !["root", "related"].includes(n.via))) continue;
      const { rows } = await c.query(`SELECT * FROM ${catalogue.ident(b.table)} WHERE ${b.col ? `${catalogue.ident(pk)} = $1` : b.where}`, [value]);
      for (const r of rows) h.addNode(b.table, pk, r, { via: "owned", phase: "doc", parent: n.key });
    }
  }
}

/**
 * An email written about the record and never sent: the draft goes by its
 * reference, and so does its place in the outgoing queue, or it would still be
 * sent on the hour it was set for.
 */
async function unsent(c, h, fresh) {
  const drafts = fresh.filter((n) => n.table === "email_draft").map((n) => n.id);
  if (!drafts.length || !h.cat.pkOf("email_send_queue")) return;
  const { rows } = await c.query(
    "SELECT * FROM email_send_queue WHERE email_draft_id = ANY($1::uuid[]) AND status NOT IN ('SENT', 'SENDING')",
    [drafts],
  );
  for (const r of rows) h.addNode("email_send_queue", "email_send_queue_id", r, { via: "owned", phase: "doc", parent: h.ownerOf(r.email_draft_id) });
}

/**
 * Signing windows and one-time codes. One window (five minutes after a code)
 * can sign several papers, so another paper's signature may rest on the code
 * asked for on this one. That signature's proof is not ours to break: the
 * window and the code then stay, and only stop naming the paper that goes.
 */
async function windowsAndCodes(c, h) {
  if (!h.cat.pkOf("signing_window") || !h.cat.pkOf("signature_otp")) return;
  const signatures = [...h.nodes.values()].filter((n) => n.table === "document_signature").map((n) => n.row);
  const ids = h.ids();
  const { rows: windows } = await c.query(
    `SELECT * FROM signing_window WHERE ${REF_ID("opened_for_entity_ref")} = ANY($1::text[]) OR window_id = ANY($2::uuid[])`,
    [ids, signatures.map((s) => s.signing_window_id).filter(Boolean)],
  );
  const staying = async (col, list) => {
    if (!list.length) return [];
    const { rows } = await c.query(`SELECT signature_id, entity_ref, ${col} AS held FROM document_signature WHERE ${col} = ANY($1::uuid[])`, [list]);
    return rows.filter((r) => !h.taken(h.key("document_signature", r.signature_id)));
  };
  const users = await staying("signing_window_id", windows.map((w) => w.window_id));
  for (const w of windows) {
    const named = links.idIn(w.opened_for_entity_ref);
    const parent = h.ownerOf(named);
    if (users.some((u) => u.held === w.window_id)) {
      if (named && h.gone(named)) h.addUnlink("signing_window", "window_id", w, "opened_for_entity_ref", parent);
    } else if (!named || h.gone(named)) {
      h.addNode("signing_window", "window_id", w, { via: "owned", phase: "doc", parent });
    }
  }
  const spent = [...signatures.map((s) => s.otp_challenge_id), ...[...h.nodes.values()].filter((n) => n.table === "signing_window").map((n) => n.row.otp_challenge_id)].filter(Boolean);
  const pk = h.cat.pkOf("signature_otp");
  const { rows: codes } = await c.query(
    `SELECT * FROM signature_otp WHERE ${REF_ID("entity_ref")} = ANY($1::text[]) OR ${catalogue.ident(pk)} = ANY($2::uuid[])`,
    [ids, spent],
  );
  const restOn = await staying("otp_challenge_id", codes.map((o) => o[pk]));
  const { rows: open } = await c.query("SELECT window_id, otp_challenge_id, opened_for_entity_ref FROM signing_window WHERE otp_challenge_id = ANY($1::uuid[])", [codes.map((o) => o[pk])]);
  for (const o of codes) {
    if (h.taken(h.key("signature_otp", o[pk]))) continue;
    const named = links.idIn(o.entity_ref);
    if (named && !h.gone(named)) continue;
    const other = restOn.find((s) => s.held === o[pk]);
    const window = open.find((w) => w.otp_challenge_id === o[pk] && !h.taken(h.key("signing_window", w.window_id)));
    if (!other && !window) {
      h.addNode("signature_otp", pk, o, { via: "owned", phase: "doc", parent: h.ownerOf(named) });
      continue;
    }
    // Its reference cannot be empty, so it takes that of the paper it still proves.
    const keptRef = window && users.find((u) => u.held === window.window_id);
    const to = (other && other.entity_ref) || (keptRef && keptRef.entity_ref) || (window && !h.gone(links.idIn(window.opened_for_entity_ref)) && window.opened_for_entity_ref);
    h.addUnlink("signature_otp", pk, o, "entity_ref", h.ownerOf(named), { set: to || `signing_window:${window.window_id}` });
  }
}

/** The assistant's card of a client, supplier, lead or file is filed under its CODE, which the next one would inherit. */
const CARDS = { client_master: ["client", "ref"], supplier_master: ["supplier", "ref"], lead: ["lead", "public_ref"], dossier: ["dossier", "ref"] };

async function cards(c, h, fresh) {
  const refs = new Map();
  for (const n of fresh) {
    const card = CARDS[n.table];
    if (card && n.row[card[1]]) refs.set(`${card[0]}:${n.row[card[1]]}`, n.key);
  }
  if (!refs.size || !h.cat.pkOf("ai_document")) return;
  const { rows } = await c.query("SELECT * FROM ai_document WHERE source_ref = ANY($1::text[])", [[...refs.keys()]]);
  for (const r of rows) h.addNode("ai_document", "ai_document_id", r, { via: "owned", phase: "doc", parent: refs.get(r.source_ref) });
}

/** One round, over the rows found since the last one. */
async function collect(c, h, fresh) {
  await undeclared(c, h, fresh.map((n) => n.id).filter(links.isUuid));
  await brought(c, h, fresh);
  await cards(c, h, fresh);
  await unsent(c, h, fresh);
}

module.exports = { collect, windowsAndCodes, REF_ID };

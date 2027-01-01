"use strict";
/**
 * The paper behind a journal entry, by the number people call it (INV-60).
 *
 * `source_doc_ref` names the paper by its id ("invoice:7a41…"), or by its
 * approval when that is what posted it ("approval:7a41…"). Each row leaves here
 * with `source_paper`, the same reference with the number in the place of the id
 * ("invoice:INV-2026-0012"), which a screen prints as "Invoice INV-2026-0012"
 * (client/src/lib/record-label.ts `sourceDocument`). It is null where there is
 * nothing to add: a reference typed by hand, or a paper with no number.
 *
 * The number alone: whose paper it is stays with the paper's own screen.
 */
const { factsFor } = require("../../workflow/approval-facts");
const { UUID, guarded } = require("../../../shared/notifications/record-label");

/** What an approval posts. An id is only ever in one of them; a credit note is a row of `invoice`. */
const POSTED_BY_APPROVAL = ["invoice", "supplier_invoice"];
/** A client's deposit is written under its table's name. */
const WRITTEN_AS = { advance: "proforma_advance" };

const partsOf = (ref) => {
  const [type, id] = String(ref || "").split(":");
  return UUID.test(id || "") ? { type, id: id.toLowerCase() } : null;
};

/** An asset goes by its tag, or its name when nobody tagged it. */
async function assetNames(client, ids) {
  if (!ids.length) return {};
  const rows = await guarded(client, async () =>
    (await client.query("SELECT asset_id::text AS id, COALESCE(NULLIF(tag, ''), label) AS label FROM asset WHERE asset_id = ANY($1::uuid[])", [ids])).rows);
  return Object.fromEntries((rows || []).map((r) => [`asset:${r.id}`, r.label]));
}

async function withPapers(client, rows) {
  const asked = new Map();
  for (const { source_doc_ref: ref } of rows) {
    const at = partsOf(ref);
    if (at) asked.set(ref, (at.type === "approval" ? POSTED_BY_APPROVAL : [WRITTEN_AS[at.type] || at.type]).map((type) => `${type}:${at.id}`));
  }
  const refs = [...asked.values()].flat();
  const facts = await factsFor(client, refs);
  const assets = await assetNames(client, refs.filter((r) => r.startsWith("asset:")).map((r) => r.slice(6)));
  const paperOf = (ref) => {
    for (const named of asked.get(ref) || []) {
      const { number, kind } = facts[named] || {};
      if (number) return `${kind === "CREDIT_NOTE" ? "credit_note" : named.split(":")[0]}:${number}`;
      if (assets[named]) return `asset:${assets[named]}`;
    }
    return null;
  };
  return rows.map((r) => ({ ...r, source_paper: paperOf(r.source_doc_ref) }));
}

module.exports = { withPapers };

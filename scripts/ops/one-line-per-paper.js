#!/usr/bin/env node
/**
 * One paper, one line of the document list (PPL-07), for a company that holds the
 * same paper under two names: "Procuration" beside "Power of Attorney". The work
 * is party_document_type.join, which says what moves and who is asked what.
 *
 * It reads every list Praxis holds papers in: clients', suppliers', the group's
 * own companies', the staff's, and the types of file of a shipment.
 *
 * Without --apply it does the joins inside a transaction, counts them, and takes
 * all of it back: what is printed is what would happen, and nothing is kept.
 * LIVE is only ever applied by a person, after the owner has read the list and
 * typed his yes. --apply joins only the lines it is given by name, with --join,
 * so that nothing is joined that nobody read.
 *
 * It prints the lines of the list and counts: never a client, a supplier or an
 * employee. Safe to run again: what is joined is left as it is.
 *
 * ── USE ─────────────────────────────────────────────────────────────────────
 *
 *   node scripts/ops/one-line-per-paper.js --slug=<tenant> [--env=sandbox]
 *   node scripts/ops/one-line-per-paper.js --slug=<tenant> [--env=sandbox] --apply \
 *        --join="<CODE>:<CODE>"    the first goes into the second; say it once per pair
 *
 * --join without --apply counts those lines, and may name two that Praxis does
 * not recognise as one paper, when the company says they are.
 */
"use strict";

const path = require("path");
const { SYSTEM } = require("../../src/shared/db/viewer");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const { run, FILED } = require("../../src/modules/master/party_document_type/party_document_type.join");

const values = (name) => process.argv.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3));
const out = (line) => process.stdout.write(`${line}\n`);

const SIDES = { CLIENT: "clients", SUPPLIER: "suppliers", BOTH: "clients and suppliers", ALL: "everybody", ENTITY: "our companies", EMPLOYEE: "staff" };
const called = (l) => `"${l.name}" (${l.code})`;
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One join, in sentences. */
function say({ kept, off, moves, stays, takes, choose, sides, moved, forms }) {
  const lines = [`${called(off)} goes into ${called(kept)}, for ${moves.map((s) => SIDES[s]).join(" and ")}`];
  for (const s of moves.filter((x) => !sides[x].papers)) lines.push(`  no paper of ${SIDES[s]} is filed under it`);
  for (const s of moves.filter((x) => sides[x].papers)) lines.push(`  ${count(sides[s].papers, "paper")} of ${count(sides[s].holders, FILED[s].one, FILED[s].many)} ${sides[s].papers === 1 ? "moves" : "move"}`);
  for (const [table, who] of [["client_request", "clients"], ["employee_document_request", "staff"]]) {
    const r = moved[table];
    if (!r) continue;
    if (r.moved.length) lines.push(`  ${count(r.moved.length, "question")} to ${who} ${r.moved.length === 1 ? "moves" : "move"}`);
    if (r.cancelled.length) lines.push(`  ${count(r.cancelled.length, "question")} asked twice ${r.cancelled.length === 1 ? "is" : "are"} cancelled`);
    if (r.answered && r.answered.length) lines.push(`  ${count(r.answered.length, "question")} ${r.answered.length === 1 ? "is" : "are"} closed: the valid paper was already there`);
  }
  if ((moved.compliance_flag || []).length) lines.push(`  ${count(moved.compliance_flag.length, "alert")} about ${called(off)} ${moved.compliance_flag.length === 1 ? "is" : "are"} closed`);
  if ((moved.document_vault || []).length) lines.push(`  ${count(moved.document_vault.length, "paper")} in the Trash would come back under ${called(kept)}`);
  for (const f of forms) lines.push(f.asked_twice ? "  an online form asked for it twice, and asks once" : "  an online form files it under the line that stays");
  lines.push(stays ? `  ${called(off)} stays, for ${SIDES[stays]} only` : `  ${called(off)} is switched off, not deleted`);
  if (takes.name) lines.push(`  ${called(kept)} is called "${takes.name}" from now on`);
  if (takes.is_required || takes.required_for_activation) lines.push(`  ${called(kept)} becomes required, as ${called(off)} was`);
  if (choose.length) lines.push(`  TO DECIDE: ${called(off)} was required and ${called(kept)} is not. It is about more people, so it is left as it is: the company chooses in Settings`);
  const excused = moves.reduce((n, s) => n + sides[s].excused, 0);
  if (excused) lines.push(`  ${excused} excused from ${called(off)} ${excused === 1 ? "is" : "are"} still asked for ${called(kept)}, as today`);
  return lines;
}

async function main() {
  const [slug] = values("slug");
  const env = values("env")[0] || "live";
  const apply = process.argv.includes("--apply");
  const pairs = values("join").map((v) => v.split(":").map((x) => x.trim()));
  if (!slug || !["live", "sandbox"].includes(env) || pairs.some((p) => p.length !== 2 || !p[0] || !p[1])) {
    console.error('usage: one-line-per-paper.js --slug=<tenant> [--env=live|sandbox] [--join="<CODE>:<CODE>"]... [--apply]');
    process.exit(2);
  }
  if (apply && !pairs.length) {
    console.error("one-line-per-paper: run it without --apply first, then name the lines to join with --join.");
    process.exit(2);
  }
  const registry = require("../../src/services/tenant/registry.service");
  const meta = await registry.resolveBySlug(slug);
  if (!meta) {
    console.error(`one-line-per-paper: tenant "${slug}" is not in the registry`);
    process.exit(2);
  }
  out(apply ? `APPLYING: ${slug}, ${env}.` : `COUNT ONLY: ${slug}, ${env}. All of it is taken back.`);
  const { lines, joins, files } = await registry.withTenantConnection(meta, env, (client) => run(client, { pairs: pairs.length ? pairs : null, apply }), { viewer: SYSTEM });

  if (!apply && !pairs.length) {
    out("\nThe document list, with what is filed under each line. Two names for one paper that Praxis does not know show here:");
    for (const side of ["CLIENT", "SUPPLIER", "BOTH", "ALL", "ENTITY", "EMPLOYEE"]) {
      const here = lines.filter((l) => (l.applies_to || "BOTH") === side);
      if (here.length) out(`  For ${SIDES[side]}`);
      for (const l of here) {
        const filed = Object.entries(l.filed).map(([s, f]) => `${count(f.papers, "paper")} of ${count(f.people, FILED[s].one, FILED[s].many)}`).join(", ");
        out(`    ${l.name} (${l.code})${l.is_active === false ? ", switched off" : ""}${l.required_for_activation || l.is_required ? ", required" : ""}${filed ? `: ${filed}` : ""}`);
      }
    }
    if (files.length) out("\nTypes of file of a shipment that say the same. Only pointed out: they are changed in Settings:");
    for (const [a, b] of files) out(`  ${a.name_en} / ${a.name_fr} (${a.code})  and  ${b.name_en} / ${b.name_fr} (${b.code})`);
  }

  out(joins.length ? `\n${apply ? "Joined" : "One paper under two names"}:` : "\nNo paper is on the list twice: nothing to join.");
  for (const j of joins) for (const line of say(j)) out(line);
  if (joins.length && !apply) {
    out("\nTo keep it, once the owner has said yes to each line above:");
    out(`  node scripts/ops/one-line-per-paper.js --slug=${slug} --env=${env} --apply ${joins.map((j) => `--join="${j.off.code}:${j.kept.code}"`).join(" ")}`);
  }
  process.exit(0);
}

if (require.main === module) main().catch((err) => {
  console.error("one-line-per-paper:", err.message);
  process.exit(1);
});

module.exports = { say };

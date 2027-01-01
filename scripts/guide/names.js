"use strict";
/**
 * No real company in a picture (JBS Praxis, 01/01/2027; doc/HELP_CENTER.md §6.1).
 *
 * The TEST sample data and the videos' ground borrow the names of real clients, suppliers and banks. The films are
 * made with those names, so the ground keeps them: the pictures' copy changes them for invented ones once the
 * ground is made, and puts them back before it is made again, since the ground finds its own records by name.
 * Only on the filming copy (`ground.guard`), in every text and JSON column of LIVE and TEST.
 *
 * A name the product itself offers is not touched: the shipping lines of Extra Charges, MTN Mobile Money and
 * Orange Money. Each pair goes one way and back, so an invented name is written nowhere else in the sample.
 */
const ground = require("../video/ground");

/** [what the sample says, what a picture says], the longer name before one it contains. */
const NAMES = Object.freeze([
  ["Brasseries du Cameroun", "Brasseries Mont Fébé"],
  ["SABC Boissons", "Mont Fébé Boissons"],
  ["SABC", "BMFB"],
  ["Guinness Cameroun", "Mbam Boissons"],
  ["CIMENCAM", "Ciments du Mbam"],
  // Not "Nkolo" alone: the My Notes film has a client of its own, Nkolo Trading SARL.
  ["Dangote Cement", "Nkolo Cement"],
  ["pour Dangote", "pour Nkolo"],
  ["SODECOTON", "Coton du Mayo"],
  ["Total Energies", "Nyong Petroleum"],
  ["Total Carburants", "Nyong Carburants"],
  ["Chococam", "Choco Mungo"],
  ["Nestlé Cameroun", "Mungo Foods"],
  ["Prometal", "Mungo Métal"],
  ["Maersk Cameroun", "Ligne Atlantique Cameroun"],
  ["MSC Cameroun", "Ligne Équateur Cameroun"],
  ["Bolloré Logistics", "Rive Gauche Logistics"],
  ["Afriland First Bank", "Banque du Wouri"],
  ["Société Générale Cameroun", "Crédit du Wouri"],
  ["MAERSK SELAH", "ATLANTIC SELAH"],
  ["MSC LUCIA", "EQUATOR LUCIA"],
  ["MSC KRIBI", "EQUATOR KRIBI"],
  ["RC/DLA/1948/B/0012", "RC/DLA/2016/B/0417"],
  ["@sodecoton-sample.test", "@coton-mayo.test"],
  ["@dangote.test", "@nkolo.test"],
  ["@total.test", "@nyong-petroleum.test"],
  ["sabc.example", "mont-febe-boissons.example"],
  ["prometal.example", "mungo-metal.example"],
  ["nestle.example", "mungo-foods.example"],
  ["chococam.example", "choco-mungo.example"],
  ["maersk-cm.example", "ligne-atlantique.example"],
  ["brasseries-cm.example", "brasseries-mont-febe.example"],
]);

const ident = (s) => `"${s.replace(/"/g, '""')}"`;
const text = (s) => `'${s.replace(/'/g, "''")}'`;

/** Every table of `schema` with its columns that can hold a name, lists included (the people of a mail thread). */
async function textColumns(client, schema) {
  const { rows } = await client.query(
    `SELECT c.relname AS table, array_agg(a.attname::text) AS columns, array_agg(format_type(a.atttypid, NULL)) AS types
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' AND a.attidentity = ''
      WHERE n.nspname = $1 AND c.relkind = 'r' AND format_type(a.atttypid, NULL) IN ('text', 'character varying', 'citext', 'public.citext', 'json', 'jsonb', 'text[]', 'character varying[]', 'citext[]', 'public.citext[]')
      GROUP BY c.relname`,
    [schema],
  );
  return rows;
}

/** Every name of `from` written as its pair, in one schema; returns the rows changed. */
async function rewrite(client, schema, pairs) {
  let changed = 0;
  const any = `ARRAY[${pairs.map(([from]) => text(`%${from}%`)).join(", ")}]`;
  for (const t of await textColumns(client, schema)) {
    const set = t.columns.map((col, i) => {
      const value = pairs.reduce((sql, [from, to]) => `replace(${sql}, ${text(from)}, ${text(to)})`, `${ident(col)}::text`);
      return `${ident(col)} = (${value})::${t.types[i]}`;
    });
    const where = t.columns.map((col) => `${ident(col)}::text LIKE ANY (${any})`);
    const { rowCount } = await client.query(`UPDATE ${ident(schema)}.${ident(t.table)} SET ${set.join(", ")} WHERE ${where.join(" OR ")}`);
    changed += rowCount;
  }
  return changed;
}

/** Do the sample's clients carry the invented names? Both schemas change in one transaction, so one answers for all. */
async function isInvented(client) {
  const { rowCount } = await client.query("SELECT 1 FROM sandbox.client_master WHERE starts_with(name, $1) LIMIT 1", [NAMES[0][1]]);
  return rowCount > 0;
}

/**
 * Put the sample's own names (`"sample"`) or the invented ones (`"invented"`) on the filming copy. A copy no
 * picture was prepared on has nothing to put back, and is left alone: what a film wrote there is its own.
 */
async function putNames(which, log = console.warn) {
  ground.guard();
  const pairs = which === "invented" ? NAMES : NAMES.map(([real, invented]) => [invented, real]);
  const client = await ground.tenantClient();
  try {
    if (which === "sample" && !(await isInvented(client))) return;
    // `guard` reads the platform's address; the tenant's own is written in it, and a restored copy may name another machine.
    if (!["localhost", "127.0.0.1", "::1"].includes(client.host)) throw new Error(`The names are changed on this machine's databases only, not on ${client.host}.`);
    await client.query("BEGIN");
    // A signed or posted record refuses a change, rightly: this is the sample being printed in other words.
    await client.query("SET LOCAL session_replication_role = replica");
    const changed = (await rewrite(client, "live", pairs)) + (await rewrite(client, "sandbox", pairs));
    await client.query("COMMIT");
    log(`names: ${which}, ${changed} row(s)`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    await client.end();
  }
}

module.exports = { NAMES, putNames };

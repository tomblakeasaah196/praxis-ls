/**
 * Praxis AI, asked by each reader for everything it can read.
 *
 * The model is replaced by a stand-in that asks for every reading tool it was
 * offered, so the whole of the real path runs: what the person may use, the
 * tool itself, the masking. What is searched is what the model would be told,
 * its instructions and memory included, and what the person is answered.
 */
"use strict";

const { PEOPLE, byKey } = require("./people");
const { Lookout } = require("./answers");
const { sent } = require("./app");
const { withAdmin } = require("./databases");
const { each } = require("./walk");

/** What a tool wants, filled from the other company's records. */
function payloadFor(tool, ledger, side, pk) {
  let schema = tool.payload_schema;
  if (typeof schema === "string") schema = JSON.parse(schema);
  const props = (schema && schema.properties) || {};
  const out = {};
  const wanted = new Set((schema && schema.required) || []);
  const somebody = PEOPLE.find((p) => p.side === side && p.user_id && !p.is_ceo);
  for (const [name, d] of Object.entries(props)) {
    const isId = /(^id$|_id$)/.test(name);
    if (!wanted.has(name) && !isId && !/^(q|search|query|name|term|text)$/.test(name)) continue;
    if (/employee/.test(name)) out[name] = somebody.employee_id;
    else if (/(user|assignee|owner|manager|_by)/.test(name)) out[name] = somebody.user_id;
    else if (isId) {
      const word = name === "id" ? tool.action_key.replace(/^(get|read|show|view)_/, "") : name.replace(/_id$/, "");
      const table = [...pk].find(([, k]) => k === name)?.[0] || [...pk.keys()].find((t) => t === word || t.endsWith(`_${word}`) || t.startsWith(word));
      const row = table && ((ledger.sample[side] || {})[table] || [])[0];
      if (row) out[name] = row[pk.get(table)];
    } else if (d.enum) out[name] = d.enum[0];
    else if (/^(q|search|query|name|term|text)$/.test(name)) out[name] = somebody.family;
    else if (d.type === "number" || d.type === "integer") out[name] = 1;
    else if (/date|from|to|_on/.test(name)) out[name] = "2026-12-01";
    else if (/period/.test(name)) out[name] = "2026-12";
  }
  return out;
}

async function askAi({ app, db, ledger, tokens, readers }) {
  const pk = new Map([...ledger.tables.values()].filter((t) => t.pk.length === 1).map((t) => [t.name, t.pk[0]]));
  const tools = (await withAdmin(db.dbName, (c) => c.query("SELECT action_key, payload_schema, required_permission FROM live.ai_action_catalogue WHERE ai_enabled AND NOT is_write ORDER BY 1"))).rows;
  const out = { tools: tools.length, answered: {}, refused: {}, broken: [], leaks: [], tells: [], turns: 0 };
  const PER_TURN = 40;
  for (const reader of readers) {
    const look = new Lookout(reader, ledger);
    const behind = reader.side === "a" ? "b" : "a";
    const asks = tools.flatMap((t) => {
      const given = payloadFor(t, ledger, behind, pk);
      const plain = Object.fromEntries(Object.entries(given).filter(([k]) => !/(^id$|_id$|^q$|^search$|^query$|^name$|^term$|^text$)/.test(k)));
      return Object.keys(given).length === Object.keys(plain).length ? [[t, plain]] : [[t, plain], [t, given]];
    });
    const turns = [];
    for (let i = 0; i < asks.length; i += PER_TURN) turns.push(asks.slice(i, i + PER_TURN));
    let conversation;
    for (const turn of turns) {
      out.turns += 1;
      let round = 0;
      sent.prompts.take();
      sent.model = () => {
        round += 1;
        if (round > 1) return { text: "Wall check answer.", toolCalls: [] };
        return { text: "", toolCalls: turn.map(([t, payload], i) => ({ id: `call_${i}`, type: "function", function: { name: t.action_key, arguments: JSON.stringify(payload) } })) };
      };
      const res = await app.ask({
        host: db.host, method: "POST", path: "/api/tenant/ai/ask", token: tokens[reader.key], timeout: 60000,
        body: { message: `Tell me about ${byKey[behind === "b" ? "hrB" : "hrA"].department}`, ...(conversation ? { conversation_id: conversation } : {}) },
      });
      sent.model = null;
      if (res.status !== 200) { out.broken.push({ reader: reader.key, status: res.status, said: res.body.toString().slice(0, 200) }); break; }
      const said = JSON.parse(res.body).data || {};
      conversation = said.conversation_id || conversation;
      const prompts = sent.prompts.take();
      const last = prompts[1] || prompts[0] || { messages: [] };
      for (const m of last.messages) {
        const text = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
        const n = m.role === "tool" && /^call_(\d+)$/.exec(m.tool_call_id || "");
        const tool = n ? turn[Number(n[1])][0].action_key : null;
        if (tool) {
          const no = /No action named|not available|does not allow|PERMISSION|permission/i.test(text.slice(0, 200)) ? "refused" : "answered";
          out[no][reader.key] = (out[no][reader.key] || 0) + 1;
        }
        // What the person asked is their own words, not an answer.
        if (m.role === "user") continue;
        const asked = n ? JSON.stringify(turn[Number(n[1])][1]) : "";
        for (const f of look.findings(text)) {
          if (f.kind === "id only" || (asked && asked.toLowerCase().includes(String(f.seen).toLowerCase()))) continue;
          out.leaks.push({ reader: reader.key, by: "Praxis AI", what: tool || `its instructions (${m.role})`, ...f });
        }
      }
      for (const f of look.findings(res.body.toString("utf8"))) if (f.kind !== "id only" && !turn.some(([, p]) => JSON.stringify(p).includes(f.seen))) out.leaks.push({ reader: reader.key, by: "Praxis AI", what: "its answer", ...f });
    }
  }
  return out;
}

module.exports = { askAi, payloadFor, each };

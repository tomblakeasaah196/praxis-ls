"use strict";
/**
 * Praxis AI's ground: the conversations the Help Center pictures and the two Praxis AI videos are
 * taken over (doc/HELP_CENTER.md, doc/manual/praxis-ai.md).
 *
 * The filming copy has no AI provider key, and a picture of a live model would change every time it
 * was retaken. So the MODEL's choices are scripted here, and nothing else is: each question runs
 * through the real assistant (`assistant.service.ask`) as Serge Ndzana, the invented Finance
 * Manager, in TEST. The reads are the real reads under his real grants, the figures, charts and
 * tables are drawn by the real answer builder from what those reads returned, and the conversation
 * is stored by the real history code. The words of each answer are written from the numbers the
 * reads returned, never typed in, so a change to the TEST data changes the answer with it.
 *
 *   node scripts/video/ai-ground.js        clears Serge's TEST conversations and asks them again
 *
 * Refused anywhere but a development database on this machine (ground.guard).
 */
const ground = require("./ground");

const ASKER = "serge.ndzana@smartls.test";
const ENV = Symbol.for("praxis.conn.env");
const TENANT = Symbol.for("praxis.conn.tenant");

/* ── the scripted model ─────────────────────────────────────────────────────────────────────── */

let seq = 0;
const call = (name, args) => ({ id: `film_${++seq}`, type: "function", function: { name, arguments: JSON.stringify(args) } });
const say = (text, toolCalls = []) => ({ provider: "anthropic", model: "filming-script", text, toolCalls, usage: {} });

/** Every tool result so far in this turn, parsed, in order. */
function results(messages) {
  return messages
    .filter((m) => m.role === "tool")
    .map((m) => {
      try {
        return JSON.parse(m.content);
      } catch {
        /* @silent:parse a tool result that is not JSON is prose; the scenes below never need one */
        return { text: m.content };
      }
    });
}

const bySource = (rs, source) => rs.find((r) => r && String(r.source || "").toLowerCase() === source.toLowerCase());
/** "56 430 000", the way an amount in XAF reads on every screen. */
const xaf = (n) => Math.round(Number(n) || 0).toLocaleString("fr-FR").replace(/[\u202f\u00a0]/g, " ");
/** "03/12/2026", day first. */
const day = (iso) => String(iso).slice(0, 10).split("-").reverse().join("/");

/**
 * The approved invoice, what has been received against it and what is still owed, read from the
 * real results. The scenes are written for one open invoice part-paid by one receipt, as the TEST
 * sample has it; if the sample changes shape the ground stops here and says so, rather than film
 * an answer the figures no longer support.
 */
function balanceOf(rs, invoice) {
  const ageing = rs.find((r) => r && r.as_of && r.total !== undefined);
  const receipts = (bySource(rs, "Receipts") || {}).sample || [];
  const received = receipts.reduce((a, r) => a + Number(r.amount || 0), 0);
  const owed = Number(ageing.total);
  if (ageing.open_count !== 1 || Math.round(Number(invoice.total_ttc) - received) !== Math.round(owed))
    throw new Error(
      `The TEST receivables no longer match the Praxis AI scenes (open invoices ${ageing.open_count}, ` +
        `${invoice.doc_number} ${invoice.total_ttc}, received ${received}, owed ${owed}). Rewrite the scenes in scripts/video/ai-ground.js.`,
    );
  const last = receipts.map((r) => r.received_on).sort().pop();
  return { ageing, received, owed, receivedOn: last };
}

/** The task the Act scene prepares, by its title, so a confirmed take can be found and taken away. */
const TASK_TITLE = (name) => `Call ${name} about the balance on SBX-INV-0001`;

/** The coming Friday (next week's when today is Friday or later in the week), as YYYY-MM-DD. */
function friday(now = new Date()) {
  const d = new Date(now.getTime());
  d.setDate(d.getDate() + (((5 - d.getDay() + 7) % 7) || 7));
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}

/**
 * A scene: the question as Serge types it, the answer mode and Space he picked, the screen he is
 * on, and the model's side of the turn as a function of what has come back so far.
 */
const SCENES = [
  {
    // Ask, from Billing, Invoices (the Finance hub until 17/12/2026): the Overview page (figures, a chart, Open buttons, follow-ups)
    // and the Table page.
    question: "How much do our customers owe us, and which invoices are due?",
    mode: "ask",
    scope: "billing",
    screen: { route: "/billing/invoices", title: "Invoices" },
    brain(step, rs) {
      if (step === 1)
        return say("", [call("list_final_invoices", {}), call("receivables_ageing", {}), call("list_receipts", {}), call("find_screen", { query: "invoices" })]);
      const inv = bySource(rs, "Final invoices");
      if (step === 2)
        return say("", [call("aggregate_data", { dataset: inv.dataset, group_by: ["status"], date_bucket: "none", metrics: [{ op: "sum", column: "total_ttc" }, { op: "count", column: "" }], filters: [], sort_by: "", order: "default", limit: 0 })]);
      const receiptsSet = bySource(rs, "Receipts");
      const agg = rs.find((r) => r && r.dataset && r.dataset !== inv.dataset && (!receiptsSet || r.dataset !== receiptsSet.dataset));
      const screens = rs.find((r) => r && Array.isArray(r.screens)) || { screens: [] };
      const invoices = screens.screens.find((s) => /invoice/i.test(s.title || s.label || "")) || screens.screens[0];
      const rows = inv.sample || [];
      const total = rows.reduce((a, r) => a + Number(r.total_ttc || 0), 0);
      const approved = rows.filter((r) => r.status === "APPROVED_LOCKED");
      const { ageing, received, owed, receivedOn } = balanceOf(rs, approved[0]);
      const drafts = rows.filter((r) => r.status === "DRAFT");
      const late = drafts.filter((r) => r.payment_due_on && r.payment_due_on < ageing.as_of);
      const older = Number(ageing.d31_60) + Number(ageing.d61_90) + Number(ageing.d90_plus);
      const text = [
        `Your customers owe **${xaf(owed)} XAF** on ${ageing.open_count} open invoice${ageing.open_count === 1 ? "" : "s"}, ` +
          (older ? `${xaf(older)} XAF of it more than 30 days late.` : "all of it less than 30 days past due. Nothing is older than that."),
        "",
        `You have issued ${rows.length} final invoices for **${xaf(total)} XAF** in all:`,
        ...approved.map(
          (r) =>
            `- **${r.doc_number}**, ${xaf(r.total_ttc)} XAF, is approved and was due on ${day(r.payment_due_on)}. ` +
            `${xaf(received)} XAF of it was received on ${day(receivedOn)}, so **${xaf(owed)} XAF** is still to come in.`,
        ),
        ...(drafts.length
          ? [`- ${drafts.map((r) => `**${r.doc_number}**`).join(" and ")} ${drafts.length === 1 ? "is" : "are"} still ${drafts.length === 1 ? "a draft" : "drafts"}, so not yet owed.`]
          : []),
        ...(late.length
          ? ["", `${late.map((r) => r.doc_number).join(", ")} has a due date that has already passed (${late.map((r) => day(r.payment_due_on)).join(", ")}): approve it, or move the date before you send it.`]
          : []),
      ].join("\n");
      const metric = (agg.columns || []).map((c) => c.name).find((n) => /^sum_/.test(n)) || "sum_total_ttc";
      return say(text, [
        call("show_figures", {
          figures: [
            { label: "Invoiced", dataset: inv.dataset, op: "sum", column: "total_ttc", filters: [], unit: "XAF" },
            { label: "Received", dataset: receiptsSet.dataset, op: "sum", column: "amount", filters: [], unit: "XAF" },
            { label: "Final Invoices", dataset: inv.dataset, op: "count", column: "", filters: [], unit: "" },
            { label: "Still in Draft", dataset: inv.dataset, op: "count", column: "", filters: [{ column: "status", op: "eq", value: "DRAFT" }], unit: "" },
          ],
        }),
        call("show_chart", { title: "Invoiced by Status", dataset: agg.dataset, kind: "donut", x: "status", series: [{ column: metric, label: "Amount" }], unit: "XAF" }),
        call("show_table", { title: "Final Invoices", dataset: inv.dataset, columns: ["doc_number", "status", "service_ht", "vat_total", "total_ttc", "payment_due_on"], filters: [], sort_by: "payment_due_on", order: "asc" }),
        ...(invoices ? [call("show_links", { links: [{ route: invoices.route, label: `Open ${invoices.title || "Invoices"}` }] })] : []),
        call("suggest_follow_ups", { questions: ["Draft a reminder for the overdue invoice", "Which clients have the longest payment terms?", "Show invoices due next month"] }),
      ]);
    },
  },
  {
    // Draft: a long answer with a heading, which opens in the Canvas.
    question: "Draft a payment reminder to the customer for invoice SBX-INV-0001.",
    mode: "draft",
    scope: "billing",
    screen: null,
    brain(step, rs) {
      if (step === 1) return say("", [call("list_final_invoices", {}), call("list_clients", {}), call("receivables_ageing", {}), call("list_receipts", {})]);
      const inv = (bySource(rs, "Final invoices").sample || []).find((r) => r.doc_number === "SBX-INV-0001");
      if (step === 2) return say("", [call("get_final_invoice", { id: inv.invoice_id })]);
      const full = rs.find((r) => r && r.doc_number === "SBX-INV-0001" && Array.isArray(r.lines));
      const client = (bySource(rs, "Clients").sample || []).find((c) => c.client_id === full.client_id);
      const { received, owed, receivedOn } = balanceOf(rs, full);
      const text = [
        `Here is a reminder for **${full.doc_number}**, ready to send. It is in the Canvas, where you can copy it or download it as a Word document.`,
        "",
        `# Payment Reminder: Invoice ${full.doc_number}`,
        "",
        `Dear ${client ? client.name : "Sir or Madam"},`,
        "",
        `Our invoice **${full.doc_number}**, for **${xaf(full.total_ttc)} XAF**, fell due on **${day(full.payment_due_on)}**. ` +
          `Thank you for your payment of ${xaf(received)} XAF, received on ${day(receivedOn)}. A balance of **${xaf(owed)} XAF** remains open.`,
        "",
        "| Item | Amount (XAF) |",
        "| --- | --- |",
        `| Our services, excluding VAT | ${xaf(full.service_ht)} |`,
        `| Disbursements paid on your behalf | ${xaf(full.disbursement_total)} |`,
        `| VAT | ${xaf(full.vat_total)} |`,
        `| Invoice total | ${xaf(full.total_ttc)} |`,
        `| Received on ${day(receivedOn)} | ${xaf(-received)} |`,
        `| **Balance due** | **${xaf(owed)}** |`,
        "",
        "Could you let us know when the balance will be paid? If it has already been sent, please share the payment reference so that we can match it to the invoice.",
        "",
        "Kind regards,",
        "",
        "**Serge Ndzana**",
        "",
        "Finance Manager",
      ].join("\n");
      return say(text);
    },
  },
  {
    // Act: a change prepared for Serge to check and confirm, one his role may make (a purchase
    // request was the first choice, and is refused to a Finance Manager: Praxis AI audit A28).
    // Left waiting, as a person would find it.
    question: "Create a task for me to call the customer on Friday at 10:00 about the balance on SBX-INV-0001.",
    mode: "act",
    scope: "billing",
    screen: null,
    brain(step, rs) {
      if (step === 1) return say("", [call("list_final_invoices", {}), call("list_clients", {}), call("receivables_ageing", {}), call("list_receipts", {})]);
      const listed = (bySource(rs, "Final invoices").sample || []).find((r) => r.doc_number === "SBX-INV-0001");
      // The list carries no customer: the invoice itself does, as in the Draft scene.
      if (step === 2) return say("", [call("get_final_invoice", { id: listed.invoice_id })]);
      const inv = rs.find((r) => r && r.doc_number === "SBX-INV-0001" && Array.isArray(r.lines));
      const client = (bySource(rs, "Clients").sample || []).find((c) => c.client_id === inv.client_id);
      const { owed } = balanceOf(rs, inv);
      const due = friday();
      if (step === 3)
        return say(
          `I have prepared the task: call ${client.name} on ${day(due)} at 10:00 about the **${xaf(owed)} XAF** still open on ` +
            `**${inv.doc_number}**. Check it below and press **Confirm** to save it. Nothing is saved until you do.`,
          [
            call("create_task", {
              title: TASK_TITLE(client.name),
              description: `${xaf(owed)} XAF is still open on ${inv.doc_number}. Ask when the balance will be paid, and for the payment reference.`,
              priority: "HIGH",
              due_at: `${due}T10:00`,
            }),
          ],
        );
      return say("The task is ready for you to confirm.");
    },
  },
];

/* ── running it ─────────────────────────────────────────────────────────────────────────────── */

async function asker() {
  const live = await ground.tenantClient(ground.SLUG, "live");
  try {
    const { rows } = await live.query(
      `SELECT u.user_id, u.email, u.full_name AS display_name,
              COALESCE(array_agg(DISTINCT ur.role_id) FILTER (WHERE ur.role_id IS NOT NULL), '{}') AS role_ids,
              COALESCE(bool_or(r.code = 'CEO'), false) AS is_ceo
         FROM app_user u LEFT JOIN user_role ur ON ur.user_id = u.user_id LEFT JOIN role r ON r.role_id = ur.role_id
        WHERE u.email = $1 GROUP BY u.user_id`,
      [ASKER],
    );
    if (!rows[0]) throw new Error(`${ASKER} is not in the filming copy: run the ground first (doc/TRAINING_VIDEOS.md §4).`);
    return rows[0];
  } finally {
    await live.end();
  }
}

/** A TEST client stamped as the server stamps one, so identity reads go to LIVE (identity-cache). */
async function testClient() {
  const c = await ground.tenantClient(ground.SLUG, "sandbox");
  const { rows } = await c.query("SELECT tenant_id FROM platform.tenant WHERE slug = $1", [ground.SLUG]).catch(() => ({ rows: [] }));
  let tenantId = rows[0] && rows[0].tenant_id;
  if (!tenantId) {
    const { Client } = require("pg");
    const cfg = require("../../src/config/env").config;
    const p = new Client({ host: cfg.DB_HOST, port: cfg.DB_PORT, database: cfg.DB_NAME, user: cfg.DB_USER, password: cfg.DB_PASSWORD });
    await p.connect();
    tenantId = (await p.query("SELECT tenant_id FROM platform.tenant WHERE slug = $1", [ground.SLUG])).rows[0].tenant_id;
    await p.end();
  }
  c[ENV] = "sandbox";
  c[TENANT] = tenantId;
  return c;
}

/**
 * Serge's TEST conversations, cleared and asked again. `only` names the modes to ask (the videos ask
 * the others on camera, and a second copy of the same question in the list would be a take showing);
 * left out, all three are asked, as the Help Center pictures want.
 */
async function ensureAiConversations(log = console.warn, { only } = {}) {
  ground.guard();
  const llm = require("../../src/services/ai/llm.service");
  const service = require("../../src/modules/ai/assistant/assistant.service");
  const user = await asker();
  const c = await testClient();
  const real = llm.chat;
  try {
    // Serge's TEST conversations, gone, so a retake starts from the same three.
    const mine = "SELECT conversation_id FROM ai_conversation WHERE user_id = $1";
    await c.query(`DELETE FROM ai_action_run WHERE conversation_id IN (${mine})`, [user.user_id]);
    await c.query(`DELETE FROM ai_conversation WHERE user_id = $1`, [user.user_id]);

    // A task a take confirmed on camera, gone with it, so the next take prepares it afresh.
    await c.query(`DELETE FROM task WHERE created_by = $1 AND title LIKE $2`, [user.user_id, TASK_TITLE("%")]);

    for (const scene of SCENES.filter((s) => !only || only.includes(s.mode))) {
      let step = 0;
      llm.chat = async ({ messages }) => scene.brain(++step, results(messages));
      const { conversation_id } = await service.clearHistory(c, { user });
      const out = await service.ask(c, {
        user,
        message: scene.question,
        conversationId: conversation_id,
        allowed: ["normal"],
        mode: scene.mode,
        scope: scene.scope,
        screen: scene.screen || undefined,
        allowWrites: true,
      });
      if (out.blocked) throw new Error(`Praxis AI refused the scene "${scene.question}": ${out.answer}`);
      log(`[ai-ground] ${scene.mode}: ${scene.question} (${(out.actions || []).length} change${(out.actions || []).length === 1 ? "" : "s"} waiting)`);
    }
  } finally {
    llm.chat = real;
    await c.end();
  }
}

module.exports = { ensureAiConversations, SCENES, ASKER, results, call, say, ENV, TENANT };

if (require.main === module) {
  require("dotenv").config();
  ensureAiConversations()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

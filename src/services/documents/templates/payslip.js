/**
 * The payslip (bulletin de paie), on one A4 sheet (14790).
 *
 * ── WHAT IT MUST CARRY ─────────────────────────────────────────────────────
 *
 * Arrêté 16/MTPS/1968 art. 1 lists what a Cameroonian payslip states, and
 * CGI art. 81 adds the tax withheld. In the order a reader looks for them:
 *
 *   the employer        name, address, NIU, RCCM, CNPS employer number, and the
 *                       collective agreement that sets the pay scale
 *   the employee        name, staff number, CNPS number, job, category, hire date
 *   the period          the month, its dates, the days paid, the hours
 *   the pay             base, each allowance and bonus, time not worked
 *   the withholdings    each one with its base and its rate, employee and
 *                       employer side by side
 *   other deductions    each one named, with what is still owed
 *   the net             in figures and in words, how and when it is paid
 *
 * plus what the owner asked for on 2 Dec 2026: the employer's contributions
 * beside the employee's, the year-to-date totals, the leave balance, and the
 * verification code once the payslip is sealed.
 *
 * ── WHAT IT MUST NOT CARRY ─────────────────────────────────────────────────
 *
 * The legal warnings the run page shows (a deduction without a signed
 * assignment) are for the employer. They are never printed on the employee's
 * copy (owner decision, 2 Dec 2026).
 *
 * ── ONE PAGE ───────────────────────────────────────────────────────────────
 *
 * The same contract as the instrument sheets: a flex column exactly one page
 * tall, every metric `calc(N * var(--k))`, and `k` solved from what is about to
 * be printed (kit.fitScale). A payslip with twelve allowances and four
 * deductions comes out set tighter, never on two sheets.
 */
"use strict";
const k = require("./kit");

const L = (fr, en) => ({ fr, en });

/**
 * Millimetres at k = 1, measured off the render at the A4 print width (178mm)
 * on 2 Dec 2026, each including the margin above it. Re-measure after any
 * change to the stylesheet below: the numbers are measurements, and an
 * estimate that comes out short is a second sheet.
 */
const HEIGHT_MM = {
  name: 14.7,        // the centred title and the reference under it
  factsRow: 9.1,     // one row of a facts grid at this sheet's 8.2pt
  factsLine: 3.7,    // each extra line a wrapped value adds to its row
  band: 5.5,         // a ruled block's label band
  gap: 2.2,          // the margin above each block
  tableHead: 8.6,    // margin, border and the column headings
  row: 4.7,          // one line of the pay table, group and subtotal rows alike
  rowLine: 3.0,      // each extra line under a row: a wrapped label, a reason
  summary: 19.2,     // the four figures, without the words under the net
  wordsLine: 2.4,    // each line of the net in words
  lower: 29.4,       // year to date beside payment and leave
  foot: 7.4,         // the rule, the page label and the provenance line
  // The signature boxes around the seal: the margin above them (2.2), their
  // heading band (5.6) and the box's own padding above and below the seal
  // (3.2). Was 5.6, which left out the margin and the padding: on 4 Dec 2026
  // the unsigned payslip measured 265.4mm on a 265mm page and printed two.
  signHead: 11.0,
};
/*
 * Millimetres that do not shrink with k.
 *
 * The signature box (14820) is reserved on EVERY copy, signed or not, so that
 * sealing never reflows the sheet: `seal` is one seal (or the empty well that
 * waits for it), `stampedSeal` one carrying a company seal (27mm round, plus
 * the box's padding). The QR is inside the seal now and the foot no longer
 * prints a second one, so the foot's QR is gone from this budget.
 */
// `seal` and `stampedSeal` are both the measured seal (kit.SEAL_MM) since the
// drawn signature got its fixed 14mm: the company seal beside it (27mm) is no
// longer the taller of the two.
// `code` is the QR at the foot, for a slip whose company prints no box of its own.
const FIXED_MM = { seal: k.SEAL_MM, stampedSeal: k.SEAL_MM, stampRow: 21, rowRule: 0.15, blockRules: 0.5, code: 27 };

/* How many characters a line holds, for the wrap estimate (measured). */
const PER_LINE = { facts4: 28, label: 44, why: 50, words: 34 };
const linesOf = (text, per) => Math.max(1, Math.ceil(String(text || "").replace(/<[^>]*>/g, "").length / per));

const MONTHS = {
  fr: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};
function periodLabel(code, lang, { inSentence = false } = {}) {
  const [y, m] = String(code || "").split("-").map(Number);
  if (!y || !m) return code || "";
  const name = MONTHS[lang === "fr" ? "fr" : "en"][m - 1];
  return lang === "fr" && !inSentence ? `${name.charAt(0).toUpperCase()}${name.slice(1)} ${y}` : `${name} ${y}`;
}

const DEDUCTION = {
  ACOMPTE: L("Acompte sur salaire", "Pay advance (acompte)"),
  GARNISHMENT: L("Saisie-arrêt", "Court attachment"),
  ADVANCE: L("Avance sur salaire", "Salary advance"),
  LOAN: L("Prêt au personnel", "Staff loan"),
  DAMAGE: L("Retenue pour dommage", "Damage recovery"),
  OVERPAYMENT: L("Trop-perçu", "Overpayment recovery"),
  OTHER: L("Retenue", "Deduction"),
  STANDING: L("Retenue permanente", "Standing deduction"),
};
const PAYMENT = {
  BANK_TRANSFER: L("Virement bancaire", "Bank transfer"),
  MOBILE_MONEY: L("Mobile money", "Mobile money"),
  CASH: L("Espèces", "Cash"),
  CHEQUE: L("Chèque", "Cheque"),
};
const MARITAL = {
  SINGLE: L("Célibataire", "Single"),
  MARRIED: L("Marié(e)", "Married"),
  DIVORCED: L("Divorcé(e)", "Divorced"),
  WIDOWED: L("Veuf/veuve", "Widowed"),
};

/**
 * Drop a fact with nothing to say. The kit prints a dash for an empty value,
 * which is right on a form somebody fills in by hand and wrong on a payslip:
 * a label over a dash reads as "we forgot", and the run page already warns
 * the employer about what is missing.
 */
const known = (list) => list.filter((c) => c && c[1] !== null && c[1] !== undefined && String(c[1]).trim() !== "");

/**
 * A figure for proportional type. `figure` groups with U+202F, a NARROW space,
 * which reads as a gap in the monospaced table and as no gap at all in bold
 * sans ("3456000"). A full no-break space keeps the groups visible and the
 * figure on one line.
 */
const fig = (n) => k.figure(n).replace(/\u202f/g, "\u00a0");

/** A rate as it prints: 4,2 % in French, 4.2% in English. */
function pct(rate, lang) {
  const v = Math.round(Number(rate || 0) * 10000) / 100;
  return lang === "fr" ? `${String(v).replace(".", ",")} %` : `${v}%`;
}

/** Years and months between two ISO dates, as a payslip states seniority. */
function seniority(from, to, lang) {
  if (!from || !to) return "";
  const [fy, fm, fd] = String(from).slice(0, 10).split("-").map(Number);
  const [ty, tm, td] = String(to).slice(0, 10).split("-").map(Number);
  let months = (ty - fy) * 12 + (tm - fm) - (td < fd ? 1 : 0);
  if (months < 0) return "";
  const y = Math.floor(months / 12);
  months %= 12;
  const parts = [];
  if (y) parts.push(lang === "fr" ? `${y} an${y > 1 ? "s" : ""}` : `${y} yr${y > 1 ? "s" : ""}`);
  parts.push(lang === "fr" ? `${months} mois` : `${months} mo`);
  return parts.join(" ");
}

/** The rows of the pay table, in the order a payslip reads. */
function payRows(d, lang) {
  const s = d.slip || {};
  const ee = s.employee || {};
  const er = s.employer || {};
  const r = s.rates || {};
  const t = (pair) => k.t(pair, lang);
  const rows = [];
  const add = (row) => rows.push({ kind: "row", ...row });
  const group = (pair) => rows.push({ kind: "group", label: t(pair) });
  const sub = (pair, cols, soft = false) => rows.push({ kind: soft ? "soft" : "sub", label: t(pair), ...cols });

  group(L("Rémunération", "Pay"));
  const emp = s.employment || {};
  const prorated = emp.days && emp.period_days && emp.days < emp.period_days;
  add({
    code: "100",
    label: t(L("Salaire de base", "Base salary")) + (prorated ? ` (${emp.days}/${emp.period_days} ${t(L("jours", "days"))})` : ""),
    base: s.base_salary,
    rate: prorated ? `${emp.days}/${emp.period_days}` : "",
    gain: s.base,
  });
  let code = 110;
  for (const l of s.cash_lines || []) {
    add({
      code: String(code),
      label: k.esc(l.label) + (l.prorated_days ? ` (${l.prorated_days} ${t(L("j", "d"))})` : ""),
      gain: l.amount,
      raw: true,
    });
    code += 1;
  }
  let bik = 150;
  for (const l of s.benefits_in_kind || []) {
    add({
      code: String(bik),
      label: `${k.esc(l.label)} <span class="ps-memo">${t(L("en nature, non versé", "in kind, not paid"))}</span>`,
      gainText: `(${k.figure(l.amount)})`,
      raw: true,
      memo: true,
    });
    bik += 1;
  }
  const att = s.attendance || {};
  if (s.absence_deduction) {
    const days = (att.absent_days || 0) + (att.late_days || 0);
    add({ code: "190", label: t(L("Absences et retards non justifiés", "Unexcused absence and lateness")) + (days ? ` (${days} ${t(L("j", "d"))})` : ""), gain: -s.absence_deduction, neg: true });
  }
  if (s.unpaid_leave_deduction) {
    add({ code: "195", label: t(L("Congé sans solde", "Unpaid leave")) + (att.unpaid_leave_days ? ` (${att.unpaid_leave_days} ${t(L("j", "d"))})` : ""), gain: -s.unpaid_leave_deduction, neg: true });
  }
  // A month already paid, put right on this one: taken, or given back.
  let late = 196;
  for (const l of s.late_time_off || []) {
    const what = l.kind === "UNPAID_LEAVE" ? L("Congé sans solde", "Unpaid leave") : L("Absences et retards", "Absence and lateness");
    const back = Number(l.amount) < 0 ? `, ${t(L("rendu", "given back"))}` : "";
    const n = Math.abs(Number(l.days) || 0);
    const count = n ? ` (${String(n).replace(".", lang === "fr" ? "," : ".")} ${t(L("j", "d"))})` : "";
    add({ code: String(late), label: `${t(what)}, ${periodLabel(l.period, lang, { inSentence: true })}${back}${count}`, gain: -l.amount, neg: Number(l.amount) > 0 });
    late += 1;
  }
  sub(L("Salaire brut", "Gross pay"), { gain: s.gross });

  group(L("Cotisations sociales (CNPS)", "Social security (CNPS)"));
  add({ code: "410", label: t(L("Pension vieillesse, invalidité, décès", "Old age, invalidity and death pension")), base: s.cnps_base_capped, rate: pct(r.cnps_pension, lang), ret: ee.cnps_pension, erRate: pct(r.cnps_pension, lang), er: er.pension });
  add({ code: "420", label: t(L("Prestations familiales", "Family allowances")), base: s.cnps_base_capped, erRate: pct(r.cnps_family, lang), er: er.family });
  add({ code: "430", label: t(L("Accidents du travail", "Work injury")), base: s.cnps_base, erRate: pct(r.cnps_injury, lang), er: er.injury });

  group(L("Impôts et taxes", "Taxes"));
  add({ code: "510", label: t(L("Impôt sur le revenu (IRPP)", "Income tax (IRPP)")), base: s.irpp_base, rate: t(L("barème", "scale")), ret: ee.irpp });
  add({ code: "520", label: t(L("Centimes additionnels communaux", "Communal surcharge (CAC)")), base: ee.irpp, rate: pct(r.cac, lang), ret: ee.cac });
  // Two rows, because the two halves of the CFC are levied on different bases:
  // the employee's on taxable pay, the employer's on all pay including
  // non-taxable allowances (payroll.rules `employer_base`). One row with one
  // base would print a rate beside a figure it was not applied to.
  add({ code: "530", label: t(L("Crédit foncier, part salariale", "Crédit Foncier (CFC), employee")), base: s.cfc_base, rate: pct(r.cfc_employee, lang), ret: ee.cfc });
  add({ code: "531", label: t(L("Crédit foncier, part patronale", "Crédit Foncier (CFC), employer")), base: s.employer_base, erRate: pct(r.cfc_employer, lang), er: er.cfc });
  add({ code: "540", label: t(L("Fonds national de l'emploi", "National Employment Fund (FNE)")), base: s.employer_base, erRate: pct(r.fne, lang), er: er.fne });
  add({ code: "550", label: t(L("Redevance audiovisuelle", "Broadcasting fee (RAV)")), base: s.taxable_gross, rate: t(L("barème", "scale")), ret: ee.rav });
  add({ code: "560", label: t(L("Taxe de développement local", "Local development tax (TDL)")), base: s.base_salary, rate: t(L("barème", "scale")), ret: ee.tdl });
  sub(L("Total des retenues légales", "Total statutory deductions"), { ret: s.total_employee_deductions, er: s.total_employer_charges });

  const taken = (s.post_tax_deductions || []).filter((x) => Number(x.amount) > 0);
  if (taken.length) {
    sub(L("Net avant autres retenues", "Net before other deductions"), { gain: s.net_before_recovery }, true);
    group(L("Autres retenues", "Other deductions"));
    let c = 610;
    for (const x of taken) {
      const name = t(DEDUCTION[x.kind] || DEDUCTION.OTHER);
      const why = [
        x.reason ? k.esc(x.reason) : "",
        x.outstanding_after === null || x.outstanding_after === undefined || !Number.isFinite(Number(x.outstanding_after))
          ? ""
          : Number(x.outstanding_after) > 0
            ? `${t(L("Reste dû", "Still owed"))}: ${fig(x.outstanding_after)}`
            : t(L("Soldé", "Settled")),
      ].filter(Boolean).join(" · ");
      add({ code: String(c), label: `${name}${why ? `<div class="ps-why">${why}</div>` : ""}`, ret: x.amount, raw: true, why });
      c += 1;
    }
  }
  return rows;
}

function payTable(rows, lang) {
  const t = (pair) => k.t(pair, lang);
  const n = (v) => (v === null || v === undefined || v === "" ? "" : k.figure(v));
  const head = `<thead><tr>
    <th class="c">${t(L("Code", "Code"))}</th><th>${t(L("Rubrique", "Item"))}</th>
    <th class="num">${t(L("Base", "Base"))}</th><th class="num">${t(L("Taux", "Rate"))}</th>
    <th class="num">${t(L("Gains", "Earnings"))}</th><th class="num">${t(L("Retenues", "Deductions"))}</th>
    <th class="num er">${t(L("Taux pat.", "Empl. rate"))}</th><th class="num er">${t(L("Part patronale", "Employer"))}</th>
  </tr></thead>`;
  const body = rows.map((r) => {
    if (r.kind === "group") return `<tr class="ps-grp"><td></td><td colspan="7">${r.label}</td></tr>`;
    if (r.kind === "sub" || r.kind === "soft") {
      return `<tr class="ps-sub${r.kind === "soft" ? " soft" : ""}"><td></td><td>${r.label}</td><td></td><td></td>`
        + `<td class="num">${n(r.gain)}</td><td class="num">${n(r.ret)}</td><td></td><td class="num er">${n(r.er)}</td></tr>`;
    }
    const label = r.raw ? r.label : k.esc(r.label);
    return `<tr class="${[r.neg ? "neg" : "", r.memo ? "memo" : ""].filter(Boolean).join(" ")}">`
      + `<td class="c">${k.esc(r.code)}</td><td>${label}</td>`
      + `<td class="num">${n(r.base)}</td><td class="num rt">${k.esc(r.rate || "")}</td>`
      + `<td class="num">${r.gainText ? k.esc(r.gainText) : n(r.gain)}</td><td class="num">${n(r.ret)}</td>`
      + `<td class="num rt er">${k.esc(r.erRate || "")}</td><td class="num er">${n(r.er)}</td></tr>`;
  }).join("");
  return `<div class="ps-pay"><table>${head}<tbody>${body}</tbody></table></div>`;
}

/** The scoped stylesheet. Every size follows --k, like the kit's own sheet. */
const STYLE = `<style>
  .ps-pay { border: 0.25mm solid var(--ps-rule); border-radius: 3px; margin-top: calc(2.2mm * var(--k)); overflow: hidden; }
  /* The table's frame takes the page's slack, so a short payslip reads as a
     ruled form with room to spare rather than a table followed by a gap. */
  .grow > .ps-pay { flex: 1 1 auto; }
  .ps-pay table { width: 100%; border-collapse: collapse; }
  .ps-pay th { background: var(--ps-band); border-bottom: 0.25mm solid var(--ps-rule); text-align: left;
    padding: calc(1mm * var(--k)) calc(1.6mm * var(--k)); font-size: calc(6.2pt * var(--k)); font-weight: 700;
    letter-spacing: 0.06em; text-transform: uppercase; white-space: nowrap; }
  .ps-pay th.num { text-align: right; }
  .ps-pay td { padding: calc(0.55mm * var(--k)) calc(1.6mm * var(--k)); font-size: calc(7.6pt * var(--k));
    border-bottom: 0.15mm solid var(--ps-line); vertical-align: top; line-height: 1.3; }
  .ps-pay td.c { color: var(--ps-muted); font-family: inherit; font-variant-numeric: tabular-nums; font-size: calc(7pt * var(--k)); width: 9mm; }
  .ps-pay td.rt { color: var(--ps-muted); }
  .ps-pay .er { background: var(--ps-er); }
  .ps-pay th.er { background: var(--ps-er-head); }
  .ps-pay tr.neg td.num { color: var(--ps-ink); }
  .ps-pay tr.memo td { color: var(--ps-muted); }
  .ps-pay .ps-memo { font-size: calc(6.6pt * var(--k)); font-style: italic; margin-left: 1mm; }
  .ps-pay .ps-why { font-size: calc(6.6pt * var(--k)); color: var(--ps-muted); }
  .ps-pay tr.ps-grp td { background: var(--ps-band); font-size: calc(6.4pt * var(--k)); font-weight: 700;
    letter-spacing: 0.08em; text-transform: uppercase; padding-top: calc(0.9mm * var(--k)); padding-bottom: calc(0.7mm * var(--k)); }
  .ps-pay tr.ps-sub td { font-weight: 700; border-top: 0.25mm solid var(--ps-rule); }
  .ps-pay tr.ps-sub.soft td { font-weight: 600; color: var(--ps-muted); }
  .ps-pay tbody tr:last-child td { border-bottom: 0; }
  .ps-sum { display: grid; grid-template-columns: 1fr 1fr 1fr 1.6fr; margin-top: calc(2.2mm * var(--k));
    border: 0.25mm solid var(--ps-rule); border-radius: 3px; overflow: hidden; }
  .ps-sum > div { padding: calc(1.6mm * var(--k)) calc(2.2mm * var(--k)); border-right: 0.25mm solid var(--ps-rule); min-width: 0; }
  .ps-sum > div:last-child { border-right: 0; }
  .ps-sum .k { font-size: calc(6.2pt * var(--k)); text-transform: uppercase; letter-spacing: 0.08em; color: var(--ps-muted); }
  .ps-sum .v.num { text-align: left; }
  .ps-sum .v { font-size: calc(10.5pt * var(--k)); font-weight: 700; margin-top: calc(0.4mm * var(--k)); }
  .ps-sum .net { background: var(--ps-net); }
  .ps-sum .net { border-left: 0.7mm solid var(--ps-accent); }
  .ps-sum .net .v { font-size: calc(15pt * var(--k)); }
  .ps-sum .net .w { font-size: calc(6.6pt * var(--k)); color: var(--ps-muted); line-height: 1.3; margin-top: calc(0.4mm * var(--k)); }
  .ps-low .facts .v, .ps-parties .facts .v { font-size: calc(8.2pt * var(--k)); }
  .ps-low .facts .c, .ps-parties .facts .c { padding-top: calc(1mm * var(--k)); padding-bottom: calc(1mm * var(--k)); }
  .ps-ln { font-size: calc(7.8pt * var(--k)); line-height: 1.35; }
  .ps-ln + .ps-ln { margin-top: calc(1mm * var(--k)); }
  .ps-ln .k { display: block; font-size: calc(6.2pt * var(--k)); text-transform: uppercase; letter-spacing: 0.08em; color: var(--ps-muted); }
  /* The two signature boxes (14820): the company's about three quarters of the
     width, the employee's about one quarter. */
  .ps-sign .sb:first-child { flex: 3 1 0; }
  .ps-sign .sb:last-child { flex: 1 1 0; }
</style>`;

/*
 * The sheet's colours, as custom properties on the sheet. Each value is
 * checked to be a hex colour before it is interpolated: `cfg` is merged from a
 * tenant-saved settings row, and a style attribute is an injection point.
 * Anything else falls back to the kit's default.
 */
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const colour = (v, fallback) => (HEX.test(String(v || "")) ? v : fallback);
function vars(cfg) {
  const accent = colour(cfg.accent, "#F5821F");
  return `--ps-rule:${colour(cfg.rule, "#B7C4D6")};--ps-line:${colour(cfg.line, "#E4ECF6")};`
    + `--ps-band:${colour(cfg.band, "#F2F6FB")};--ps-muted:${colour(cfg.muted, "#6B7A90")};`
    + `--ps-ink:${colour(cfg.ink, "#101E34")};--ps-er:#f7f9fc;--ps-er-head:#e9eef6;`
    + `--ps-net:color-mix(in srgb, ${accent} 9%, white);--ps-accent:${accent};`;
}

/**
 * The leave line's figures, so that they add up to the balance beside them
 * (PAY-43). What is nil is not printed, except earned and taken.
 */
function leaveParts(l) {
  const n = (v) => Number(v || 0);
  return [
    [L("Report", "Brought forward"), n(l.carried) + n(l.opening)],
    [L("Acquis", "Earned"), n(l.accrued), true],
    [L("Corrigé", "Adjusted"), n(l.adjustments)],
    [L("pris", "taken"), n(l.taken), true],
    [L("perdu", "lapsed"), n(l.forfeited)],
  ].filter(([, v, always]) => always || v);
}

const PAYSLIP = {
  docType: "PAYSLIP",
  title: L("Bulletin de paie", "Payslip"),
  module: "hr/payroll",
  fields: ["statutory breakdown", "employer contributions", "year to date", "leave balance", "net in words"],
  HEIGHT_MM,
  FIXED_MM,
  payRows,
  build: (d, given, entity, verify) => {
    const lang = given.language === "fr" ? "fr" : "en";
    // Not validated: the figures can still change, and the page says so (PAY-42).
    const cfg = d.draft ? { ...given, watermark: given.watermark || (lang === "fr" ? "BROUILLON" : "DRAFT") } : given;
    const t = (pair) => k.t(pair, lang);
    const s = d.slip || {};
    const e = d.employee || {};
    const er = d.employer || {};
    const rows = payRows(d, lang);
    const H = HEIGHT_MM;

    // ── What is about to print, as data, before any of it is rendered ────
    const from = d.period_from;
    const to = d.period_to;
    const emp = s.employment || {};
    const periodCells = known([
      [L("Période", "Period"), periodLabel(d.period_code, lang)],
      [L("Du / au", "From / to"), `${k.dateFmt(emp.from || from)} ${t(L("au", "to"))} ${k.dateFmt(emp.to || to)}`],
      [L("Jours payés", "Days paid"), emp.period_days ? `${emp.days} / ${emp.period_days}` : ""],
      [L("Horaire", "Hours"), d.weekly_hours ? `${d.weekly_hours} h / ${t(L("semaine", "week"))}` : ""],
    ]);

    const ids = (Array.isArray(entity.identifiers) ? entity.identifiers : []).map((i) => [i.kind, i.number]);
    if (!ids.length) {
      if (entity.niu) ids.push(["NIU", entity.niu]);
      if (entity.rccm) ids.push(["RCCM", entity.rccm]);
    }
    // The letterhead above already names the employer and says where it is;
    // this row is what a payslip adds to that: the numbers a CNPS inspector or
    // the tax office reads the payslip by, and the agreement that sets the pay
    // scale (Arrêté 16/MTPS/1968 art. 1).
    const employerCells = known([
      ...ids.slice(0, 2).map(([kind, num]) => [{ fr: kind, en: kind }, num]),
      [L("N° employeur CNPS", "CNPS employer no."), er.cnps_number],
      [L("Convention collective", "Collective agreement"), er.collective_agreement],
    ]);

    const family = [
      e.marital_status ? t(MARITAL[e.marital_status] || { fr: e.marital_status, en: e.marital_status }) : "",
      Number(e.dependent_children) > 0
        ? `${e.dependent_children} ${t(Number(e.dependent_children) === 1 ? L("enfant", "child") : L("enfants", "children"))}`
        : "",
    ].filter(Boolean).join(", ");
    const contract = e.contract && typeof e.contract === "object" ? t(e.contract) : e.contract;
    const since = seniority(e.hired_on, to, lang);
    const employeeCells = known([
      [L("Nom", "Name"), e.name],
      [L("Matricule", "Staff no."), e.staff_no],
      [L("N° CNPS", "CNPS no."), e.cnps_number],
      [L("NIU", "Tax id (NIU)"), e.niu],
      [L("Emploi", "Job"), [e.job_title, e.department].filter(Boolean).join(", ")],
      [L("Catégorie et contrat", "Category and contract"), [e.category, contract].filter(Boolean).join(", ")],
      [L("Embauche", "Hired on"), e.hired_on ? `${k.dateFmt(e.hired_on)}${since ? ` (${since})` : ""}` : ""],
      [L("Situation de famille", "Family status"), family],
    ]);

    const ccy = d.currency || "XAF";
    const cfa = ["XAF", "XOF"].includes(String(ccy).toUpperCase());
    const unit = k.unitFor(s.net_pay, cfa ? k.CFA_WORDS[lang === "fr" ? "fr" : "en"] : String(ccy), lang);
    const words = k.wordsWithUnit(k.words(s.net_pay, lang, 0), unit, lang);

    const ytd = s.ytd || null;
    const leave = d.leave || null;
    const pay = d.payment || {};
    const days = (n) => `${String(Math.round(Number(n || 0) * 10) / 10).replace(".", lang === "fr" ? "," : ".")} ${t(L("j", "d"))}`;
    const paidBy = pay.method ? t(PAYMENT[pay.method] || { fr: pay.method, en: pay.method }) : "";
    const paidLine = [paidBy, pay.date ? `${t(L("le", "on"))} ${k.dateFmt(pay.date)}` : ""].filter(Boolean).join(" ");
    const side = [
      paidLine || pay.account
        ? `<div class="ps-ln"><span class="k">${t(L("Paiement", "Payment"))}</span>${k.esc(paidLine)}${pay.account ? `<div>${k.esc(pay.account)}</div>` : ""}</div>`
        : "",
      leave
        ? `<div class="ps-ln"><span class="k">${t(L("Congés payés", "Paid leave"))}</span>`
          + `${leaveParts(leave).map(([pair, v]) => `${t(pair)} ${days(v)}`).join(", ")}, ${t(L("solde", "left"))} <b>${days(leave.balance)}</b></div>`
        : "",
    ].filter(Boolean).join("");

    /*
     * The seals (14820): the employer's, applied when the run is validated,
     * and the employee's acknowledgement (reason ACKNOWLEDGED), each in its
     * own box. The employee's prints without a QR: the page carries one, on
     * the employer's seal, and the verification page it opens lists both.
     */
    const seals = Array.isArray(d.seals) ? d.seals.filter(Boolean) : [];
    const received = seals.filter((x) => x.reasonCode === "ACKNOWLEDGED").map((x) => ({ ...x, code: null, qrSvg: null }));
    const issued = seals.filter((x) => x.reasonCode !== "ACKNOWLEDGED");
    const F = FIXED_MM;
    const issuedMm = issued.length
      ? issued.reduce((mm, x) => mm + (x.companySealB64 || x.nameStampB64 ? F.stampedSeal : F.seal), 0)
      : F.seal;
    const receivedMm = received.reduce((mm, x) => mm + F.seal + (x.companySealB64 || x.nameStampB64 ? F.stampRow : 0), 0);
    // What the company chose to print (Settings, Numbering & Signatures).
    const box = { ours: true, theirs: true, ...(cfg.boxes || {}) };
    const signMm = Math.max(box.ours ? issuedMm : 0, box.theirs ? receivedMm : 0) || (box.theirs ? F.seal : 0);
    // The page carries one QR: on the employer's seal, else at the foot.
    const code = box.ours || !(verify && verify.code) ? null : verify;

    // ── The fit, solved from what is about to print ──────────────────────
    const shell = k.shellMm(entity, cfg);
    const factsMm = (cells, cols, banded) => {
      if (!cells.length) return 0;
      let mm = H.gap + (banded ? H.band : 0);
      for (let i = 0; i < cells.length; i += cols) {
        const tallest = Math.max(...cells.slice(i, i + cols).map((c) => linesOf(c[1], PER_LINE.facts4)));
        mm += H.factsRow + (tallest - 1) * H.factsLine;
      }
      return mm;
    };
    const tableMm = H.tableHead + rows.reduce((mm, r) => mm + H.row
      + (linesOf(r.kind === "group" ? "" : r.label.replace(/<div class="ps-why">[\s\S]*$/, ""), PER_LINE.label) - 1) * H.rowLine
      + (r.why ? linesOf(r.why, PER_LINE.why) * H.rowLine : 0), 0);
    const scalingMm = shell.headScaling + H.name
      + factsMm(periodCells, 4, false) + factsMm(employerCells, 4, true) + factsMm(employeeCells, 4, true)
      + tableMm
      + H.summary + linesOf(words, PER_LINE.words) * H.wordsLine
      + (ytd || side ? H.lower : 0)
      + (box.ours || box.theirs ? H.signHead : 0)
      + H.foot + shell.foot;
    /*
     * Hairlines do not scale: a 0.15mm rule is 0.15mm at every k. Forty rows
     * of them are 6mm the solver cannot shrink, and counting them as type
     * spilled the heaviest payslip by two millimetres onto a second sheet.
     */
    const ruled = 9; // period, employer, employee, table, summary, two lower blocks, signatures, foot
    const fixedMm = shell.fixed + signMm + (code ? F.code : 0)
      + rows.length * FIXED_MM.rowRule + ruled * FIXED_MM.blockRules;
    const cfgFit = { ...cfg, fit: k.fitScale(scalingMm, k.fitBudgetMm(cfg), fixedMm) };

    // ── The sheet ────────────────────────────────────────────────────────
    const block = (label, cells) => (cells.length
      ? k.ruledBlock(label, k.factsGrid(cells, cfgFit, { cols: 4 }), cfgFit, { bare: true })
      : "");
    const parties = `<div class="ps-parties">`
      + block(null, periodCells)
      + block(L("Employeur", "Employer"), employerCells)
      + block(L("Salarié", "Employee"), employeeCells)
      + `</div>`;

    const otherDeductions = (s.post_tax_deductions || []).reduce((n, x) => n + Number(x.amount || 0), 0);
    const summary = `<div class="ps-sum">`
      + `<div><div class="k">${t(L("Brut imposable", "Taxable gross"))}</div><div class="v num">${k.figure(s.taxable_gross)}</div></div>`
      + `<div><div class="k">${t(L("Total retenues", "Total deductions"))}</div><div class="v num">${k.figure(Number(s.total_employee_deductions || 0) + otherDeductions)}</div></div>`
      + `<div><div class="k">${t(L("Coût employeur", "Employer cost"))}</div><div class="v num">${k.figure(s.employer_cost)}</div></div>`
      + `<div class="net"><div class="k">${t(L("Net à payer", "Net pay"))} (${k.esc(ccy)})</div><div class="v num">${k.figure(s.net_pay)}</div>`
      + `<div class="w">${k.esc(words)}</div></div>`
      + `</div>`;

    const year = String(d.period_code || "").slice(0, 4);
    const lower = ytd || side
      ? `<div class="ps-low">` + k.pairRow([
        // A slip computed before 14790 has no year-to-date figures. Printing
        // zeros for them would state a falsehood, so the block is left out.
        ytd && k.ruledBlock(L(`Cumuls ${year}`, `Year to date ${year}`), k.factsGrid([
          [L("Brut", "Gross"), fig(ytd.gross)],
          [L("Brut imposable", "Taxable gross"), fig(ytd.taxable)],
          [L("Net payé", "Net paid"), fig(ytd.net)],
          [L("CNPS salarié", "Employee CNPS"), fig(ytd.cnps)],
          [L("IRPP et CAC", "IRPP and CAC"), fig(ytd.irpp)],
        ], cfgFit, { cols: 3 }), cfgFit, { bare: true, wide: true }),
        side ? k.ruledBlock(L("Paiement et congés", "Payment and leave"), side, cfgFit) : "",
      ]) + `</div>`
      : "";

    const company = entity.legal_name || "";
    const strip = k.signStrip([
      box.ours && {
        title: { fr: `Pour ${k.esc(company)}`, en: `For ${k.esc(company)}` },
        html: k.sealsOrReserve(issued, cfgFit, { titled: true, reserveMm: F.seal }),
      },
      box.theirs && {
        // Empty until the employee confirms receipt: no line, no placeholder.
        title: { fr: "Reçu par le salarié", en: "Received by the employee" },
        html: received.map((x) => k.sealBlock(x, cfgFit, { titled: true, narrow: true })).join(""),
      },
    ], cfgFit);
    const signatures = strip && `<div class="ps-sign">${strip}</div>`;

    const body = `<div class="sheet" style="${vars(cfg)}">${STYLE}`
      + k.standardHead(entity, cfgFit)
      + k.docName(L("Bulletin de paie", "Payslip"), d.number, cfgFit, { ref: true })
      + parties
      + `<div class="grow">${payTable(rows, lang)}</div>`
      + summary
      + lower
      + signatures
      + k.standardFoot(entity, cfgFit, code, {
        pageLabel: `${t(L("Page", "Page"))} 1 / 1`,
        provenance: cfa
          ? t(L("Montants en francs CFA", "Amounts in CFA francs"))
          : `${t(L("Montants en", "Amounts in"))} ${ccy}`,
      })
      + `</div>`;
    return k.shell(`${t(L("Bulletin de paie", "Payslip"))} ${d.number || ""}`, body, cfgFit);
  },
};

/* The sample the Studio previews: a real engine run, so the preview can never
 * show figures the engine would not produce. */
const { computePayslip } = require("../../../modules/hr/payroll/payroll.rules");
const sampleSlip = computePayslip({ base_salary: 450000, risk_class_rate: 0.025 }, {
  base: 450000,
  base_salary: 450000,
  earnings: [
    { label: "Prime de responsabilité", amount: 50000 },
    { label: "Indemnité de transport", amount: 25000, taxable: false, cnps: false },
    { label: "Logement", amount: 67500, kind: "BENEFIT_IN_KIND", cash: false },
  ],
  absence_deduction: 20455,
  post_tax_deductions: [
    { label: "Salary advance", kind: "ADVANCE", amount: 50000 },
    { label: "Damage recovery", kind: "DAMAGE", amount: 15000, reason: "Écran de bureau endommagé le 12/06/2026" },
  ],
});
sampleSlip.employment = { from: "2026-07-01", to: "2026-07-31", days: 31, period_days: 31 };
sampleSlip.attendance = { absent_days: 1, late_days: 0, unpaid_leave_days: 0 };
sampleSlip.post_tax_deductions[0].outstanding_after = 50000;
sampleSlip.post_tax_deductions[1].outstanding_after = 30000;
sampleSlip.ytd = { gross: 3456000, taxable: 3901000, irpp: 341200, cnps: 145100, net: 2610400 };

PAYSLIP.sampleData = {
  number: "BP-2026-07-014",
  period_code: "2026-07",
  period_from: "2026-07-01",
  period_to: "2026-07-31",
  weekly_hours: 40,
  currency: "XAF",
  employer: { cnps_number: "312-0045678-K", collective_agreement: "Convention collective des auxiliaires de transport" },
  employee: {
    name: "Jean Mballa", staff_no: "EMP-014", cnps_number: "1 85 07 1234567 8", niu: "P098765432109Z",
    job_title: "Chef de quai", category: "7B", hired_on: "2022-02-03", contract: "CDI",
    marital_status: "MARRIED", dependent_children: 2,
  },
  leave: { accrued: 10.5, carried: 7.5, taken: 6, balance: 12 },
  payment: { method: "BANK_TRANSFER", date: "2026-08-05", account: "Afriland First Bank ···· 4821" },
  slip: sampleSlip,
};

module.exports = PAYSLIP;

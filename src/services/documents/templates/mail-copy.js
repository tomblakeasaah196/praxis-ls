/**
 * The certified copy of emails: the letterhead, what the copy holds and leaves
 * out, each email in full with what was checked about it, and the page that
 * says how to check the copy itself.
 *
 * ── THE EMAILS ARE NOT IN THIS FILE'S HTML ──────────────────────────────────
 *
 * Each email prints in a frame this template draws empty (`data-mail="1"`).
 * Its own HTML is mounted there by certified_copy/print.js, behind a wall its
 * styles cannot cross. Everything written here is ours, and is escaped.
 *
 * Every fact is worked out before this runs. The template decides the page.
 */
"use strict";

const k = require("./kit");

const L = (en, fr) => ({ en, fr });

const WORDS = {
  title: L("Certified Copy of Emails", "Copie certifiée d’e-mails"),
  subject: L("Conversation", "Conversation"),
  mailbox: L("Taken from the mailbox", "Extraite de la boîte aux lettres"),
  issuedBy: L("Issued by", "Émise par"),
  issuedOn: L("Issued on", "Émise le"),
  holds: L("What This Copy Holds", "Ce que contient cette copie"),
  no: L("No.", "N°"),
  date: L("Date", "Date"),
  from: L("From", "De"),
  to: L("To", "À"),
  cc: L("Cc", "Cc"),
  sent: L("Sent", "Envoyé le"),
  received: L("Received", "Reçu le"),
  email: L("Email {n} of {of}", "E-mail {n} sur {of}"),
  place: L("Number {n} of {of} in the conversation", "Numéro {n} sur {of} dans la conversation"),
  noSubject: L("(no subject)", "(sans objet)"),
  noText: L("This email has no text.", "Cet e-mail ne contient aucun texte."),
  attachments: L("Attachments", "Pièces jointes"),
  fingerprint: L("Fingerprint (SHA-256)", "Empreinte (SHA-256)"),
  notStored: L("not kept", "non conservée"),
  checked: L("What Was Checked", "Ce qui a été vérifié"),
  pictures: L("{n} pictures this email loads from the internet are not shown: they were never part of the email itself.", "{n} images que cet e-mail charge depuis Internet ne sont pas affichées\u00a0: elles n’ont jamais fait partie de l’e-mail."),
  picture: L("1 picture this email loads from the internet is not shown: it was never part of the email itself.", "1 image que cet e-mail charge depuis Internet n’est pas affichée\u00a0: elle n’a jamais fait partie de l’e-mail."),
  how: L("How to Check This Copy", "Comment vérifier cette copie"),
  step1: L("Scan the QR code, or open {host}/verify and type the code printed under it.", "Scannez le code QR, ou ouvrez {host}/verify et saisissez le code imprimé dessous."),
  step2: L("The page names the company that issued this copy, and lists each email with its sender, its recipients, its date and its subject.", "La page nomme l’entreprise qui a émis cette copie et liste chaque e-mail avec son expéditeur, ses destinataires, sa date et son objet."),
  step3: L("Drop the PDF file there. The page answers whether it is the exact file issued, or names the email whose text was changed. The file is not kept.", "Déposez-y le fichier PDF. La page indique s’il s’agit du fichier exact qui a été émis, ou nomme l’e-mail dont le texte a été modifié. Le fichier n’est pas conservé."),
  paper: L("A paper copy can be compared with the list on the page. To check its full text, ask the company for the PDF file.", "Une copie papier peut être comparée à la liste affichée sur la page. Pour vérifier le texte complet, demandez le fichier PDF à l’entreprise."),
  statement: L("{company} certifies that the emails above are reproduced in full, as they are held in its mailbox on Praxis LS.", "{company} certifie que les e-mails ci-dessus sont reproduits en entier, tels qu’ils sont conservés dans sa boîte aux lettres sur Praxis LS."),
  page: L("Page", "Page"),
  of: L("of", "sur"),
  verifyAt: L("Check this copy at", "Vérifiez cette copie sur"),
};

const PLAIN = "font-variant-ligatures:none;font-feature-settings:'calt' 0,'liga' 0;";

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_m, key) => (values[key] ?? ""));

function style(cfg) {
  const c = { ...k.defaults(), ...cfg };
  const ink = c.accentInk || c.accent;
  return `<style>
    /* Without the font's joined signs: they copy out of the PDF as no character at all. */
    .mc { font-size: 9.4pt; line-height: 1.5; color: ${c.ink}; ${PLAIN} }
    .mc h2 { font-size: 11pt; margin: 6mm 0 2mm; break-after: avoid; }
    .mc p { margin: 0 0 2mm; }
    .mc-facts { display: grid; grid-template-columns: max-content 1fr; gap: 1mm 5mm; margin: 4mm 0 0; }
    .mc-facts dt { color: ${c.muted}; }
    .mc-facts dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
    .mc-list { width: 100%; border-collapse: collapse; font-size: 8.6pt; }
    .mc-list th { text-align: left; font-weight: 600; color: ${c.muted}; padding: 1.4mm 2mm; border-bottom: 0.35mm solid ${c.ink}; }
    .mc-list td { padding: 1.6mm 2mm; border-bottom: 0.2mm solid ${c.rule}; vertical-align: top; overflow-wrap: anywhere; }
    .mc-list tr { break-inside: avoid; }
    .mc-list .n { width: 9mm; font-weight: 700; }
    .mc-list .d { width: 33mm; }
    /* One email: its heading never parts from its first lines. */
    .mc-mail { margin-top: 9mm; }
    .mc-head { border-top: 0.6mm solid ${c.accent}; padding-top: 2.5mm; break-inside: avoid; break-after: avoid; }
    .mc-no { display: flex; justify-content: space-between; gap: 6mm; font-weight: 700; color: ${ink}; }
    .mc-no span:last-child { font-weight: 400; color: ${c.muted}; }
    .mc-subject { font-size: 12.5pt; font-weight: 700; line-height: 1.3; margin: 1mm 0 2mm; overflow-wrap: anywhere; }
    .mc-lines { display: grid; grid-template-columns: max-content 1fr; gap: 0.4mm 4mm; }
    .mc-lines dt { color: ${c.muted}; }
    .mc-lines dd { margin: 0; overflow-wrap: anywhere; }
    /* Where a stranger's HTML prints. It cannot paint outside this box, nor
       place anything against the page: print.js relies on every line here. */
    .mc-frame { margin: 3mm 0; border: 0.25mm solid ${c.rule}; background: #fff; color: #111;
                padding: 4mm; overflow: clip; contain: layout paint; position: relative; isolation: isolate;
                box-decoration-break: clone; -webkit-box-decoration-break: clone; }
    .mc-frame > div { display: block !important; position: static !important; visibility: visible !important;
                      opacity: 1 !important; transform: none !important; margin: 0 !important; }
    .mc-none { color: ${c.muted}; font-style: italic; }
    .mc-files { width: 100%; border-collapse: collapse; font-size: 8pt; margin: 0 0 3mm; }
    .mc-files th { text-align: left; color: ${c.muted}; font-weight: 600; padding: 1mm 2mm 1mm 0; }
    .mc-files td { padding: 0.8mm 2mm 0.8mm 0; vertical-align: top; overflow-wrap: anywhere; border-top: 0.2mm solid ${c.rule}; }
    .mc-files .h { font-family: ${c.monoFont}; font-size: 6.2pt; width: 86mm; white-space: nowrap; }
    .mc-files .s { white-space: nowrap; }
    .mc-files tr { break-inside: avoid; }
    .mc-checks { background: ${c.band}; padding: 2.5mm 3.5mm; break-inside: avoid; font-size: 8.8pt; }
    .mc-checks b { display: block; margin-bottom: 0.8mm; }
    .mc-checks ul { margin: 0; padding: 0; list-style: none; }
    .mc-checks li { display: grid; grid-template-columns: 5mm 1fr; padding: 0.5mm 0; }
    .mc-checks svg { width: 3.2mm; height: 3.2mm; margin-top: 0.9mm; }
    .mc-end { margin-top: 10mm; border: 0.4mm solid ${c.accent}; padding: 5mm; break-inside: avoid; }
    .mc-end h2 { margin-top: 0; }
    .mc-cert { display: flex; gap: 7mm; align-items: flex-start; }
    .mc-cert ol { margin: 0; padding-left: 5mm; flex: 1; }
    .mc-cert li { margin-bottom: 1.4mm; }
    .mc-cert + p { margin: 3mm 0 0; }
    .mc-qr { flex: none; width: 32mm; text-align: center; }
    .mc-qr svg { width: 32mm; height: 32mm; display: block; }
    .mc-qr .code { font-family: ${c.monoFont}; font-weight: 700; font-size: 9pt; margin-top: 1.5mm; }
  </style>`;
}

/** Three marks that read the same in black and white: a tick, a warning, a dash. */
const MARK = {
  ok: '<svg viewBox="0 0 16 16" fill="none" stroke="#1B7F4B" stroke-width="2.4"><path d="M2.5 8.5l3.6 3.6L13.5 4.5"/></svg>',
  warn: '<svg viewBox="0 0 16 16" fill="none" stroke="#B3261E" stroke-width="2"><path d="M8 1.8l6.6 12H1.4z"/><path d="M8 6.2v3.6M8 11.4v1"/></svg>',
  info: '<svg viewBox="0 0 16 16" fill="none" stroke="#5B6B82" stroke-width="2.4"><path d="M3 8h10"/></svg>',
};

/** A file size a person reads. */
function size(bytes, lang) {
  const n = Number(bytes) || 0;
  const [value, unit] = n >= 1024 * 1024 ? [n / 1024 / 1024, lang === "fr" ? "Mo" : "MB"] : [Math.max(1, n / 1024), lang === "fr" ? "Ko" : "KB"];
  const text = value >= 10 || unit.startsWith("K") ? String(Math.round(value)) : value.toFixed(1);
  return `${lang === "fr" ? text.replace(".", ",") : text}\u00a0${unit}`;
}

const lines = (rows) => `<dl class="mc-lines">${rows.filter((r) => r[1]).map(([label, value]) => `<dt>${label}</dt><dd>${k.esc(value)}</dd>`).join("")}</dl>`;

function files(list, w, lang) {
  if (!list.length) return "";
  const rows = list.map((f) => `<tr><td>${k.esc(f.name)}</td><td class="s">${size(f.size, lang)}</td><td class="h">${f.sha256 ? k.esc(f.sha256) : w("notStored")}</td></tr>`).join("");
  return `<table class="mc-files"><thead><tr><th>${w("attachments")} (${list.length})</th><th></th><th>${w("fingerprint")}</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function email(e, d, w, lang) {
  return `<section class="mc-mail">
    <div class="mc-head">
      <div class="mc-no"><span>${fill(w("email"), { n: e.n, of: d.emails.length })}</span><span>${fill(w("place"), { n: e.place, of: d.total })}</span></div>
      <div class="mc-subject">${k.esc(e.subject || w("noSubject"))}</div>
      ${lines([[w("from"), e.from], [w("to"), e.to], [w("cc"), e.cc], [w(e.direction === "OUT" ? "sent" : "received"), e.date]])}
    </div>
    <div class="mc-frame">${e.empty ? `<p class="mc-none">${w("noText")}</p>` : `<div data-mail="${e.n}"></div>`}</div>
    ${files(e.files, w, lang)}
    <div class="mc-checks"><b>${w("checked")}</b><ul>${e.checks.map((c) => `<li>${MARK[c.state] || MARK.info}<span>${k.esc(c.text)}</span></li>`).join("")}${
      /* print.js counts them once the email is mounted: it fills this line, or removes it. */
      e.empty ? "" : `<li data-pictures="${e.n}" data-one="${k.esc(w("picture"))}" data-many="${k.esc(w("pictures"))}">${MARK.info}<span></span></li>`}</ul></div>
  </section>`;
}

/** On every sheet: the code, the page, and where to check it. */
function pageFooter(d, cfg, w) {
  const c = { ...k.defaults(), ...cfg };
  return `<div style="width:100%;font-size:7.5px;color:${c.muted};padding:0 ${c.margin_mm}mm;display:flex;justify-content:space-between;font-family:sans-serif;${PLAIN}">`
    + `<span>${k.formatVerifyCode(d.verify.code)}</span>`
    + `<span>${w("page")} <span class="pageNumber"></span> ${w("of")} <span class="totalPages"></span></span>`
    + `<span>${w("verifyAt")} ${k.esc(d.host)}/verify</span></div>`;
}

const companyOf = (entity) => (entity && (entity.legal_name || entity.trading_name)) || "";

/**
 * @param {object} d  { subject, mailbox, issuer: {name, title}, issued_at, extent, total,
 *   emails: [{ n, place, direction, from, to, cc, date, subject, empty, files, checks }],
 *   verify: { code, qrSvg }, host }. Dates are already written out.
 */
function build(d, cfg, entity) {
  const lang = cfg.language === "en" ? "en" : "fr";
  const w = (key) => WORDS[key][lang];
  const company = companyOf(entity);
  const rows = d.emails.map((e) => `<tr><td class="n">${e.n}</td><td class="d">${k.esc(e.date)}</td><td>${k.esc(e.from)}</td><td>${k.esc(e.subject || w("noSubject"))}</td></tr>`).join("");
  const by = [d.issuer.name, d.issuer.title].filter(Boolean).join(", ");

  const body = [
    `<meta name="praxis-page-footer" content="${k.esc(pageFooter(d, cfg, w))}">`,
    style(cfg),
    k.standardHead(entity, cfg, { title: WORDS.title }),
    `<div class="mc">
      <dl class="mc-facts">
        <dt>${w("subject")}</dt><dd>${k.esc(d.subject || w("noSubject"))}</dd>
        <dt>${w("mailbox")}</dt><dd>${k.esc(d.mailbox)}</dd>
        <dt>${w("issuedBy")}</dt><dd>${k.esc(by)}</dd>
        <dt>${w("issuedOn")}</dt><dd>${k.esc(d.issued_at)}</dd>
      </dl>
      <h2>${w("holds")}</h2>
      <p>${k.esc(d.extent)}</p>
      <table class="mc-list"><thead><tr><th>${w("no")}</th><th>${w("date")}</th><th>${w("from")}</th><th>${lang === "en" ? "Subject" : "Objet"}</th></tr></thead><tbody>${rows}</tbody></table>
      ${d.emails.map((e) => email(e, d, w, lang)).join("")}
      <section class="mc-end">
        <p><b>${k.esc(fill(w("statement"), { company }))}</b></p>
        <p>${w("issuedBy")} ${k.esc(by)}, ${lang === "en" ? "on" : "le"} ${k.esc(d.issued_at)}.</p>
        <h2>${w("how")}</h2>
        <div class="mc-cert"><ol><li>${fill(w("step1"), { host: k.esc(d.host) })}</li><li>${w("step2")}</li><li>${w("step3")}</li></ol>
          <div class="mc-qr">${d.verify.qrSvg || ""}<div class="code">${k.formatVerifyCode(d.verify.code)}</div></div></div>
        <p>${w("paper")}</p>
      </section>
    </div>`,
    k.standardFoot(entity, cfg, null),
  ].join("");
  return k.shell(`${w("title")} ${k.formatVerifyCode(d.verify.code)}`, body, cfg);
}

/**
 * The sentences of ours a copy can be cut at, to say WHICH email of a file
 * differs (certified_copy/file-check.js): the heading of each email, the line
 * that opens the closing block, and the line at the foot of each page.
 */
function marks({ language, count, company, code, host }) {
  const lang = language === "en" ? "en" : "fr";
  const w = (key) => WORDS[key][lang];
  return {
    emails: Array.from({ length: count }, (_x, i) => fill(w("email"), { n: i + 1, of: count })),
    end: fill(w("statement"), { company }),
    foot: [k.formatVerifyCode(code), `${w("page")} `, ` ${w("of")} `, `${w("verifyAt")} ${host}/verify`],
  };
}

module.exports = { build, size, marks, companyOf };

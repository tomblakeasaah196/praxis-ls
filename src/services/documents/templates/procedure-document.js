/**
 * SOP_DOCUMENT, on the approved design (priced-document.js): a procedure as it
 * was written on screen, one block for each of its headings.
 *
 * It is issued, not agreed between two parties, so it carries one sign-off. A
 * long one runs over several pages and parts between its paragraphs and the
 * items of its lists, never inside one.
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");

const { L, has } = s;

/** Who it applies to, in words: the column holds a code. */
function appliesTo(d, cfg) {
  if (d.scope === "DEPARTMENT") return d.department || p.pick(L("Un département", "One department"), cfg);
  if (d.scope === "OPERATIONS") return p.pick(L("Toute personne qui effectue la tâche", "Whoever performs the task"), cfg);
  if (d.scope === "COMPANY") return p.pick(L("Tout le personnel", "All staff"), cfg);
  return d.scope;
}

const BLOCK = /<p>([\s\S]*?)<\/p>|<(ul|ol)>([\s\S]*?)<\/\2>/g;
/**
 * A section as parts a page may stop between: a paragraph each, and each item
 * of a list with its own bullet or number. `html` was made from the typed text
 * by the loader, already escaped (hr_contract/library/markdown.js).
 */
function partsOf(section) {
  if (!has(section.html)) return [{ typed: section.body }];
  return [...String(section.html).matchAll(BLOCK)].flatMap(([, paragraph, list, items]) => {
    if (!list) return [{ html: paragraph }];
    return [...items.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([, item], i) => ({
      html: `<${list} class="q-p"${list === "ol" && i ? ` start="${i + 1}"` : ""}><li>${item}</li></${list}>`,
    }));
  });
}

const procedure = p.paper((d) => L(d.title || "Procédure", d.title || "Procedure"), (d, cfg) => [
  s.facts([
    [L("S'applique à", "Applies To"), appliesTo(d, cfg)],
    [L("Version", "Version"), d.version],
    [L("En vigueur le", "In Force From"), k.dateFmt(d.effective_on)],
    [L("À revoir le", "Review Due"), k.dateFmt(d.review_on)],
  ]),
  ...(d.sections || []).map((x) => s.text(x.title || null, partsOf(x), { pt: s.LETTER })),
  p.signers([[L("Approuvé par", "Approved By")]], { ...cfg, show: { ...cfg.show, signature: true } }, { seals: d.seals }),
]);

const procedureSample = {
  number: "SOP-2026-0004", title: "Chargement d'un conteneur à quai", scope: "OPERATIONS", version: 2, effective_on: "2026-09-01", review_on: "2027-09-01",
  sections: [
    { title: "Objet", body: "Dire comment un conteneur est chargé, plombé et libéré au quai." },
    { title: "Étapes", body: "1. Vérifier le plombage et l'état du conteneur.\n2. Pointer la marchandise avec la liste de colisage.\n3. Poser le plomb et noter son numéro sur le bon." },
    { title: "Traces à garder", body: "La liste de colisage pointée et la photo du plomb, dans le dossier." },
  ],
  currency: null,
};

module.exports = { procedure, procedureSample };

"use strict";

/**
 * Which signature boxes a paper prints (SIG-08, owner decision, 29/12/2026):
 * one tick for ours and one for whoever else signs, per paper, in Settings,
 * Numbering & Signatures. The papers and the ones that cannot be changed are in
 * @praxis/shared `paperBoxes`.
 *
 * It is one choice for the whole company group, kept in `setting` section
 * `signature_boxes` under the paper's type. A paper nobody has ticked prints
 * every box it has, except where the Document Studio's old "Signature Block"
 * tick had been taken off: that still counts until this one is used.
 */

const { getSetting, getSection } = require("../../shared/config/settings");
const { paperBoxes } = require("@praxis/shared");

const SECTION = "signature_boxes";
const STUDIO = "document_template_config";

const OFF = Object.freeze({ ours: false, theirs: false });
const hidden = (config) => !!(config && config.show && config.show.signature === false);

/** { ours, theirs } for one paper. `show` is the Studio's own, already resolved for its company. */
async function of(client, docType, show = null) {
  if (!paperBoxes.paperOf(docType)) return paperBoxes.shown(docType, hidden({ show }) ? OFF : null);
  const saved = await getSetting(client, SECTION, docType, null);
  return paperBoxes.shown(docType, saved || (hidden({ show }) ? OFF : null));
}

/**
 * Every paper with what it prints today. `off_for`: the companies whose old
 * Studio tick is off for a paper that has no choice of its own yet.
 */
async function all(client) {
  const [saved, studio] = [await getSection(client, SECTION), await getSection(client, STUDIO)];
  const { rows: companies } = await client.query("SELECT entity_id, legal_name FROM corporate_entity WHERE is_active ORDER BY legal_name");
  return paperBoxes.PAPERS.map((paper) => {
    const old = saved[paper.type] || paper.locked ? null : (id) => hidden(studio[`${paper.type}:${id}`]);
    const box = paperBoxes.shown(paper.type, saved[paper.type] || (old && old("default") ? OFF : null));
    return {
      doc_type: paper.type,
      ours: paper.boxes.includes("ours") ? box.ours : null,
      theirs: paper.boxes.includes("theirs") ? box.theirs : null,
      locked: paper.locked === true,
      off_for: old && !old("default") ? companies.filter((c) => old(c.entity_id)).map((c) => c.legal_name) : [],
    };
  });
}

/** Whose box a signature stands in. */
const sideOf = (signature) => (signature.party && signature.party !== "INTERNAL" ? "theirs" : "ours");

module.exports = { SECTION, of, all, sideOf };

"use strict";

/**
 * Which signature boxes each paper prints (SIG-08), one tick per box, in
 * Settings, Numbering & Signatures. It decides what is drawn on the paper and
 * nothing about who signs or how: the papers are in @praxis/shared
 * `paperBoxes`, the reading is services/documents/paper-boxes.js.
 */

const { paperBoxes: { paperOf } } = require("@praxis/shared");
const { putSetting } = require("../../../shared/config/settings");
const boxes = require("../../../services/documents/paper-boxes");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");
const events = require("./signature_box.events");

const list = (client) => boxes.all(client);
const SIDES = ["ours", "theirs"];

/** Print a box, or leave it out. The box not named keeps what it had. */
async function put(client, { docType, patch, actor = {}, ip = null }) {
  const type = String(docType || "").trim().toUpperCase();
  const paper = paperOf(type);
  if (!paper) throw new AppError("UNKNOWN_DOC", "There is no paper of that kind.", 404);
  if (paper.locked) throw new AppError("BOXES_ALWAYS_PRINT", "This paper means nothing without its signature, so its boxes always print.", 409);
  if (SIDES.some((side) => patch[side] !== undefined && !paper.boxes.includes(side))) {
    throw new AppError("NO_SUCH_BOX", "This paper does not have that signature box.", 422);
  }
  return atomically(client, async () => {
    const now = async () => (await list(client)).find((row) => row.doc_type === type);
    const before = await now();
    const value = Object.fromEntries(paper.boxes.map((side) => [side, patch[side] ?? before[side]]));
    await putSetting(client, { section: boxes.SECTION, key: type, value, actor });
    const entityRef = `signature_box:${type}`;
    await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id || null });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef, ip,
      before: { ours: before.ours, theirs: before.theirs }, after: value,
    });
    return now();
  });
}

module.exports = { list, put };

/**
 * The AI read contract, and what in a manifest breaks it.
 *
 * Its rule and its reason are at the head of read-facts.js: what a read is asked
 * with is declared, told to the model, checked, and handed over whole. This is
 * the half of it a manifest can be held to as it is written, by
 * `tests/unit/ai-read-contract.test.js`:
 *
 *   · each fact has a plain name (snake_case, as every row the model reads) and
 *     says what it is about;
 *   · an id names the read it comes from, and that read exists, so a question
 *     that does not say which one can be answered with "which of these?";
 *   · a `get_` that opens one record has a list its record is in;
 *   · whose things are read is never asked for: see `PEOPLE_ASKED_FOR`.
 *
 * The other half is what the services really do with it, which only running them
 * can tell: `tests/integration/ai-reads-answer.test.js` asks every read on a
 * real database.
 */
"use strict";

const { loadManifests, buildCatalogue, listsBehind } = require("./action-registrar");
const { sourcesOf } = require("./read-facts");

/**
 * The facts that name a person, and why each may. Whose notifications, mail or
 * tasks are read is the caller's own, always (`caller-scope.callerId`). These name
 * somebody else and open nothing of theirs.
 */
const PEOPLE_ASKED_FOR = {
  "my_task_board.assigned_to": "narrows the asker's own board to what they gave one person",
  "comms_person_card.user_id": "a colleague's card: the name, post and hours everybody in the company sees",
};

/** Is this fact a person rather than a thing: `user_id`, `assigned_to`, `viewer_id`? */
const isPerson = (fact) => /(^|_)(user|viewer|owner|caller|asker|holder|custodian|actor|author|person)(_user)?(_id)?s?$|^(assigned|requested|created|raised|approved)_(to|by)$/i.test(fact);

const PAGING = new Set(["limit", "offset", "page", "page_size", "per_page", "sort", "focus"]);

/** Every way the manifests break the contract, one sentence each. Empty when none does. */
function problems(manifests = loadManifests()) {
  const out = [];
  const reads = manifests.flatMap(({ manifest }) => (manifest && manifest.reads) || []);
  const keys = new Set(reads.map((r) => r.key));
  const told = new Map(buildCatalogue(manifests).filter((a) => !a.is_write).map((a) => [a.action_key, a.payload_schema]));
  const lists = listsBehind(manifests);

  for (const read of reads) {
    const props = (told.get(read.key) || {}).properties || {};
    if (!read.schema) {
      if (props.id && !lists.get(read.key)) out.push(`${read.key} opens one record, and no list_ read gives its id: declare it, schema: asks({ …_id: idFrom("list_…") })`);
      continue;
    }
    const from = sourcesOf(read.schema);
    for (const [fact, source] of Object.entries(from)) {
      if (!keys.has(source)) out.push(`${read.key} takes ${fact} from ${source}, which is not a read`);
    }
    for (const [fact, prop] of Object.entries(props)) {
      if (PAGING.has(fact)) continue;
      if (!/^[a-z][a-z0-9_]*$/.test(fact)) out.push(`${read.key} is asked with ${fact}: a fact's name is snake_case`);
      if (/_ids?$/.test(fact) && prop.format === "uuid" && !from[fact]) out.push(`${read.key} takes ${fact} without saying which read gives it: idFrom("list_…"), or withLists on a page's own rules`);
      if (isPerson(fact) && !PEOPLE_ASKED_FOR[`${read.key}.${fact}`]) out.push(`${read.key} asks for a person (${fact}): whose things are read is the caller's own, callerId(caller)`);
    }
  }
  return out;
}

module.exports = { problems, isPerson, PEOPLE_ASKED_FOR };

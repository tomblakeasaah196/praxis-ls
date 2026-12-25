"use strict";
/**
 * Praxis AI's door into the Help Center (doc/HELP_CENTER.md §10): `search_help`,
 * the first read for any how-to question. It returns what the Help panel would
 * return to THIS person for the same words: sections and tasks of the guide with
 * the step that answers, and moments of the training videos with their time,
 * each with the link the assistant cites.
 *
 * OPEN TO EVERY SIGNED-IN PERSON, CUT TO EACH (decided with JBS Praxis,
 * 07/12/2026). Help has no module everyone holds, and inventing one would mean
 * every role must be given it. So the read declares `permission: { selfGated:
 * true }` (stored as "signed-in"; action-authz lets any signed-in caller run it
 * and still refuses a null) and cuts its own answer: the caller's navAccess, read
 * on the LIVE identity schema as the field masks are, builds the same reader the
 * panel and ⌘K use (help.service.readerOf), so a role without Finance never
 * receives a Finance section or a Finance moment here either.
 *
 * A read, so no write contract applies; there is nothing to write.
 */
const { z } = require("zod");
const { help: shared } = require("@praxis/shared");
const service = require("./help.service");
const { accessOf } = require("./help-access");
const embeddings = require("../../services/ai/embeddings.service");
const { appLanguage } = require("../../shared/notifications/mail/language");

const NOTHING = Object.freeze({ sections: [], moments: [] });

/** How the assistant cites what it read: the rule the system prompt gives, next to the data it applies to. */
const HOW_TO_CITE = {
  en:
    'Link a section as [title](link) and a moment as "Watch *video* at time" linked to its link. ' +
    "Name screens and buttons exactly as written here. Use nothing that is not here.",
  // The French guide writes "**Send for Approval** (« Envoyer pour approbation »)":
  // a person whose screen is in French has only the second one in front of them.
  fr:
    'Link a section as [title](link) and a moment as "Regardez *video* à time" linked to its link. ' +
    "Where a name is followed by its French in « », that French is what this person's screen says: " +
    "use it alone. Use nothing that is not here.",
};

async function searchHelp(client, payload, caller) {
  const q = String((payload && (payload.q || payload.query)) || "").replace(/\s+/g, " ").trim().slice(0, 200);
  // Fail closed: no caller, no reader, nothing.
  if (!caller || !caller.user_id || q.length < 2) return NOTHING;
  const user = { user_id: caller.user_id, role_ids: caller.role_ids || [], is_ceo: Boolean(caller.is_ceo) };
  // Grants are identity data, which lives in the LIVE schema even while the
  // assistant runs in TEST (read-runner resolves the field masks the same way).
  const { onLedger } = require("../ai/governance/governance.service");
  const access = await onLedger(client, (live) => accessOf(live, user));
  const reader = await service.readerOf(access);
  // The guide this person reads, whatever language they ask in.
  const lang = await appLanguage(client, caller.user_id);
  // The assistant only runs with AI on, so the meaning takes part whenever an
  // embeddings vendor is configured; whatever fails there, the words answer.
  const meaning = Boolean(await embeddings.currentModel(null));
  const found = await service.search({ q, limit: 5, lang }, reader, { meaning, moments: 3 });
  return {
    sections: found.results.map((r) => ({
      title: r.title,
      chapter: r.chapterTitle,
      ...(r.kind === "task" ? { section: r.section.title } : {}),
      step: r.step,
      text: r.text,
      link: shared.helpHref(r.id, r.step),
    })),
    moments: found.moments.map((m) => ({
      video: m.title,
      chapter: m.chapter.title,
      time: m.time,
      line: m.line,
      link: shared.momentHref(m.slug, m.at),
    })),
    how_to_cite: HOW_TO_CITE[lang],
  };
}

module.exports = {
  entity: "help",
  module_key: null,
  reads: [
    {
      key: "search_help",
      service: searchHelp,
      schema: z.object({ q: z.string().min(2).max(200) }),
      permission: { selfGated: true },
      describe:
        "How to do something in Praxis LS, which screen does it, or where a training video shows it: " +
        "the Help Center's guide sections (with the step that answers) and video moments (with the time), " +
        "only those this person may open. The first read for any how-to question.",
    },
  ],
  writes: [],
  searchHelp,
};

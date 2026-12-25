/**
 * ⌘K's My Notes group: the reader's own notes and nobody else's.
 *
 * SELF-GATED, like Help: no module's grant decides, the person does. `gate`
 * returns who is asking, and the query binds it, so a search with no person
 * finds nothing.
 *
 * THE LIVE SCHEMA, WHATEVER THE CHIP SAYS. The search hands every provider the
 * connection of the data on screen, which in TEST is the sandbox, where nobody
 * has notes. So the query names the live table. Pointing the connection at live
 * and back (smartcomm.env `onLive`) would not do here: the search undoes a
 * failed provider to a savepoint, and the way back would fail with it.
 */
"use strict";
const { LIVE_SCHEMA, isSandboxClient } = require("../../smartcomm/smartcomm.env");
const service = require("./notes.service");

module.exports = {
  type: "my_note",
  module: null,
  label: { en: "My Notes", fr: "Mes notes" },
  route: "/workspace/notes",

  async gate(_identityClient, user) {
    return user && user.user_id ? { userId: user.user_id } : null;
  },

  async search(client, { term, limit, context }) {
    if (!context || !context.userId) return [];
    const { notes } = await service.list(client, {
      userId: context.userId,
      q: term,
      view: "notes",
      limit,
      table: isSandboxClient(client) ? `${LIVE_SCHEMA}.user_note` : "user_note",
    });
    return notes.map((n) => ({
      id: n.note_id,
      type: "my_note",
      ref: null,
      title: n.label,
      title_fr: null,
      sub: n.snippet || null,
      status: null,
      amount: null,
      currency: null,
      date: n.updated_at,
      url: `/workspace/notes?note=${encodeURIComponent(n.note_id)}`,
    }));
  },
};

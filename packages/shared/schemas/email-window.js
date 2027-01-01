"use strict";
/**
 * The email window of a record (MAI-40): what the sender chose at the top of
 * it, the same for every window that writes to somebody outside.
 *
 *   from_connection_id  the mailbox it leaves from (absent: the company's
 *                       outgoing address)
 *   conversation_id     the conversation it is a reply in, whose subject it keeps
 *   cc, bcc             people in copy
 *   subject             of a new email; absent, the standard one
 *
 * Whom it goes to and what it says are the window's own fields. Whether the
 * mailbox or the conversation is theirs is the server's to decide.
 */
const { z } = require("zod");
const { uuid, blankToUndefined } = require("./common");

const address = z.string().trim().email("Enter a valid email address.").max(320);
const copies = z.array(address).max(10, "At most ten copies.").optional();

const choice = z
  .object({
    from_connection_id: uuid.optional().nullable(),
    conversation_id: uuid.optional().nullable(),
    cc: copies,
    bcc: copies,
    subject: blankToUndefined(z.string().trim().max(200, "At most 200 characters.")),
  })
  .strict();

// Named exports: see common.js.
exports.address = address;
exports.choice = choice;

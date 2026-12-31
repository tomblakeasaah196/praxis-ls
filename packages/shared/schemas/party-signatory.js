"use strict";
/**
 * Who may sign for a client or a lead (SIG-23, owner, 31/12/2026).
 *
 *   PAPERS       the kinds of paper a person may be listed for; `OTHER` is any
 *                other paper sent through Send for Signature
 *   paperOf      the kind a document type belongs to
 *   create       the Signatories tab. No kind chosen: every paper
 *   update       the same, a part of it; `null` clears the role or the phone
 *   named        the person named in a Send window, where the list was empty
 *
 * The address is required: the code to sign goes to it, and to no other.
 */
const { z } = require("zod");
const { requiredText, optionalText, phone } = require("./common");

const PAPERS = Object.freeze(["QUOTATION", "TRANSIT_ORDER", "DELIVERY_NOTE", "OTHER"]);
const paperOf = (docType) => (PAPERS.includes(docType) ? docType : "OTHER");

const address = z.string().trim().min(1, "Enter their email address.").email("Enter a valid email address.").max(320);
const papers = z.array(z.enum(PAPERS)).max(PAPERS.length);

const fields = {
  full_name: requiredText("Their full name"),
  role: optionalText,
  email: address,
  phone,
  papers: papers.optional(),
};

const create = z.object(fields).strict();
const update = z
  .object({ ...fields, role: optionalText.nullable(), phone: phone.nullable(), is_active: z.boolean() })
  .partial()
  .strict();
const named = z.object({ full_name: fields.full_name, role: optionalText.nullable(), email: address }).strict();

// Named exports: see common.js.
exports.PAPERS = PAPERS;
exports.paperOf = paperOf;
exports.create = create;
exports.update = update;
exports.named = named;

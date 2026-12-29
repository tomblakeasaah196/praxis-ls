"use strict";

/** Changing which signature boxes a paper prints (rules/paper-boxes.js): one box or both. */
const { z } = require("zod");

const sides = z.object({ ours: z.boolean().optional(), theirs: z.boolean().optional() });
const asked = (v) => v.ours !== undefined || v.theirs !== undefined;
const NOTHING = "Say which box to print or leave out.";

const put = sides.strict().refine(asked, NOTHING);
const aiPut = sides.extend({ doc_type: z.string().min(1).max(60) }).strict().refine(asked, NOTHING);

module.exports = { put, aiPut };

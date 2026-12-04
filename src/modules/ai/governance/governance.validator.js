"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");
const schemas = {
  setFeature: z.object({ is_enabled: z.boolean().optional(), default_provider: z.string().optional(), default_model: z.string().optional(), est_cost_per_call_xaf: z.number().nonnegative().optional(), description: z.string().optional() }),
  // The organisation's monthly AI budget in CFA; null removes it. One number:
  // the 80% warning is derived (governance.rules.warnAt).
  setBudget: z.object({ monthly_cap_xaf: z.number().nonnegative().max(1e12).nullable() }).strict(),
  setVendor: z.object({ api_key: z.string().optional(), display_name: z.string().optional(), endpoint_url: z.string().optional(), default_model: z.string().optional(), current_model: z.string().optional(), cost_per_1k_input_tokens: z.number().nonnegative().optional(), cost_per_1k_output_tokens: z.number().nonnegative().optional(), cost_per_audio_minute: z.number().nonnegative().optional(), cost_native_currency: z.string().length(3).optional(), per_vendor_monthly_cap_xaf: z.number().nonnegative().optional().nullable(), is_active: z.boolean().optional() }),
};
const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data; return next();
};
module.exports = { setFeature: mw("setFeature"), setBudget: mw("setBudget"), setVendor: mw("setVendor"), schemas };

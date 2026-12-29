/** Customer advances (MOD-50): what recording one asks for, said the same way by the form's checks and the service. */
"use strict";

/** The owner's words (24/12/2026): what to do, not only what is wrong. */
const { depositInvoice: { FILE_NEEDED } } = require("@praxis/shared");

/** What a deposit pays for is read on the quotation the client accepted, when its VAT is counted (BIL-03), or said by whoever asks for it (INV-44). */
const QUOTATION_NEEDED = "This file has no accepted quotation to read the VAT of this deposit on. Say how much of it pays disbursements, or record first that the client accepted the quotation.";
const PART_ABOVE = "The part for disbursements cannot be more than the deposit.";
const RATE_NEEDED = "The accepted quotation of this file has no exchange rate, so the VAT in the deposit cannot be counted. Give the quotation its rate first.";

module.exports = { FILE_NEEDED, QUOTATION_NEEDED, RATE_NEEDED, PART_ABOVE };

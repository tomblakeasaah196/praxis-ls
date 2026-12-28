/** Customer advances (MOD-50): what recording one asks for, said the same way by the form's checks and the service. */
"use strict";

/** The owner's words (24/12/2026): what to do, not only what is wrong. */
const FILE_NEEDED = "Choose the client's file. If there is none yet, open it first.";

/** What a deposit pays for is read on the quotation the client accepted, when its VAT is counted (BIL-03). */
const QUOTATION_NEEDED = "This file has no accepted quotation, so the VAT in the deposit cannot be counted. Record that the client accepted the quotation, then record the deposit.";
const RATE_NEEDED = "The accepted quotation of this file has no exchange rate, so the VAT in the deposit cannot be counted. Give the quotation its rate first.";

module.exports = { FILE_NEEDED, QUOTATION_NEEDED, RATE_NEEDED };

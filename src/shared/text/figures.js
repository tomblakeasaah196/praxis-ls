/**
 * An amount or a day in a sentence: an email, a notice, a reminder, a refusal.
 *
 * Documents print figures through the kit (`templates/kit.js`), screens through
 * their own formatter. What the server writes in words had a formatter per
 * caller, each fixed on one language: a French reader got "1,344,000 XAF", and
 * a euro lost its cents. The spaces are no-break and full width: a thin one is
 * an empty box in Outlook.
 */
"use strict";

const { isoDecimals } = require("../../services/documents/templates/kit");

const langOf = (v) => (String(v || "").toLowerCase().startsWith("fr") ? "fr" : "en");

/** "4,284,973 XAF", "4 284 973 XAF", "6,500.50 EUR"; empty when there is no amount. */
function moneyText(amount, currency = "XAF", lang = "en") {
  if (amount === null || amount === undefined || amount === "") return "";
  const n = Number(amount);
  if (!Number.isFinite(n)) return "";
  const ccy = String(currency || "XAF");
  const digits = isoDecimals(ccy);
  const figure = new Intl.NumberFormat(langOf(lang) === "fr" ? "fr-FR" : "en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
  return `${figure.replace(/\u202f/g, "\u00a0")}\u00a0${ccy}`;
}

/** A quantity: "54,000", "54 000", "12.5". Empty when there is none. */
function quantityText(value, lang = "en") {
  if (value === null || value === undefined || value === "") return "";
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  return new Intl.NumberFormat(langOf(lang) === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: 3 }).format(n).replace(/\u202f/g, "\u00a0");
}

/** A day in a sentence, day first: "25/12/2026". Empty when there is none. */
function dayText(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

module.exports = { moneyText, quantityText, dayText, langOf };

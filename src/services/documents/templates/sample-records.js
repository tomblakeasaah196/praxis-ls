/**
 * The people and companies of the sample records: what a document shows in the
 * Studio while a company has none of its own yet.
 *
 * All invented. A tenant may put these previews in front of its own clients, and
 * the repository is public, so no sample ever names a real company, a real person
 * or a number that could be somebody's.
 */
"use strict";

const CLIENT = Object.freeze({ name: "Exemple Trading SARL", lines: ["NIU P0123456789A", "RCCM RC/DLA/2020/B/1234"] });
/** Its address, as the loaders give one: the sheet names the country in its own language. */
const CLIENT_ADDRESS = Object.freeze({ address: "12 rue de l'Exemple, Douala", country: { fr: "Cameroun", en: "Cameroon" }, po_box: "1234" });
const SUPPLIER = Object.freeze({ name: "Exemple Transit SARL", lines: ["NIU M0123456789B", "Zone portuaire, Douala"] });

module.exports = { CLIENT, CLIENT_ADDRESS, SUPPLIER };

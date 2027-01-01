"use strict";

/**
 * The person who may sign for the client, named in the send as the Send window
 * names them (SIG-23): no paper leaves to be signed while nobody is listed, on
 * any paper, so every suite that sends one says who.
 *
 *   sending.send(c, { id, input: { to, subject, message, signatory: listedSignatory() }, … })
 *
 * Whoever answers on the client's page answers under this name.
 */
const listedSignatory = (over = {}) => ({ full_name: "Awa Ndiaye", email: "awa.ndiaye@client.test", ...over });

module.exports = { listedSignatory };

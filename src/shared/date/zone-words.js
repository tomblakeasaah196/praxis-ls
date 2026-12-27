/**
 * A time zone as a person says it: "Douala time", "Heure de Douala".
 *
 * What is stored is a code ("Africa/Douala"), and no paper a client keeps prints
 * a code. The city is the last part of it; the few the two languages spell
 * differently are listed.
 */
"use strict";

/** code's city -> [English, French], where it is not written as in the code. */
const CITY = {
  Ndjamena: ["N'Djamena", "N'Djamena"], Lome: ["Lomé", "Lomé"], Sao_Tome: ["São Tomé", "São Tomé"], Sao_Paulo: ["São Paulo", "São Paulo"],
  Algiers: ["Algiers", "Alger"], Cairo: ["Cairo", "Caire"], London: ["London", "Londres"], Brussels: ["Brussels", "Bruxelles"],
  Lisbon: ["Lisbon", "Lisbonne"], Vienna: ["Vienna", "Vienne"], Warsaw: ["Warsaw", "Varsovie"], Copenhagen: ["Copenhagen", "Copenhague"],
  Athens: ["Athens", "Athènes"], Bucharest: ["Bucharest", "Bucarest"], Moscow: ["Moscow", "Moscou"], Beirut: ["Beirut", "Beyrouth"],
  Dubai: ["Dubai", "Dubaï"], Singapore: ["Singapore", "Singapour"], Seoul: ["Seoul", "Séoul"], Montreal: ["Montreal", "Montréal"],
};

/** A name the clock does not know: the times beside it are then in UTC. */
function known(zone) {
  try {
    return Boolean(new Intl.DateTimeFormat("en", { timeZone: zone }));
  } catch { /* @silent:parse */
    return false;
  }
}

/** "Africa/Douala" in one language. A zone that names no city ("UTC") stands as it is. */
function zoneWords(zone, language) {
  const code = String(zone || "").trim();
  if (!code || !known(code)) return "UTC";
  if (!code.includes("/") || code.startsWith("Etc/")) return code;
  const last = code.split("/").pop();
  const [en, fr] = CITY[last] || [last.replace(/_/g, " "), last.replace(/_/g, " ")];
  if (language !== "fr") return `${en} time`;
  if (fr === "Caire") return "Heure du Caire";
  return /^[aeiouâàéèêëîïôöûü]/i.test(fr) ? `Heure d'${fr}` : `Heure de ${fr}`;
}

module.exports = { zoneWords };

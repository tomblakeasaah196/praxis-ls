"use strict";

/** A paper a client keeps says "Douala time", never the stored code "Africa/Douala". */

const { zoneWords } = require("../../src/shared/date/zone-words");

it.each([
  ["Africa/Douala", "Douala time", "Heure de Douala"],
  ["Europe/London", "London time", "Heure de Londres"],
  ["Africa/Abidjan", "Abidjan time", "Heure d'Abidjan"],
  ["Africa/Cairo", "Cairo time", "Heure du Caire"],
  ["Africa/Ndjamena", "N'Djamena time", "Heure de N'Djamena"],
  ["America/New_York", "New York time", "Heure de New York"],
  ["America/Argentina/Buenos_Aires", "Buenos Aires time", "Heure de Buenos Aires"],
  ["UTC", "UTC", "UTC"],
])("%s reads %s, and %s in French", (zone, en, fr) => {
  expect(zoneWords(zone, "en")).toBe(en);
  expect(zoneWords(zone, "fr")).toBe(fr);
});

it("a zone the clock does not know is UTC, as the times printed beside it", () => {
  for (const zone of ["Africa/Nowhere", "", null]) expect(zoneWords(zone, "fr")).toBe("UTC");
});

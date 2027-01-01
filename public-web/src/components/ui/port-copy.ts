/**
 * What a port or airport field says (components/ui/port-input.tsx), in both
 * languages. Two object literals and nothing else, like `i18n-dict.ts`:
 * `check:i18n` reads this file as data. Registered by `port-i18n.ts` when the
 * field loads, so the first page nobody asked a port on does not carry it.
 */
export const en = {
  hintSea: "Type the port, the city or the code, then pick it from the list.",
  hintAir: "Type the airport, the city or the code, then pick it from the list.",
  listSea: "Ports",
  listAir: "Airports",
  toConfirmSea: "Port to confirm: we will check it with you.",
  toConfirmAir: "Airport to confirm: we will check it with you.",
  mustPickSea: "Choose the port from the list.",
  mustPickAir: "Choose the airport from the list.",
  noneSea: "No port matches “{{term}}”.",
  noneAir: "No airport matches “{{term}}”.",
  noneTyped: "Keep what you typed and we will confirm it with you.",
  nonePick: "Check the spelling, or try the city or the country.",
  failed: "The list did not answer.",
  failedPick: "Check your connection and try again.",
  found: "Results: {{count}}",
  ask: "We only need to know where your goods leave from. If you do not know it yet, say so.",
  unknown: "I do not know it yet",
  unanswered: "Give it here, or tick “I do not know it yet”.",
} as const;

export const fr = {
  hintSea: "Saisissez le port, la ville ou le code, puis choisissez dans la liste.",
  hintAir: "Saisissez l’aéroport, la ville ou le code, puis choisissez dans la liste.",
  listSea: "Ports",
  listAir: "Aéroports",
  toConfirmSea: "Port à confirmer : nous le vérifierons avec vous.",
  toConfirmAir: "Aéroport à confirmer : nous le vérifierons avec vous.",
  mustPickSea: "Choisissez le port dans la liste.",
  mustPickAir: "Choisissez l’aéroport dans la liste.",
  noneSea: "Aucun port ne correspond à « {{term}} ».",
  noneAir: "Aucun aéroport ne correspond à « {{term}} ».",
  noneTyped: "Gardez ce que vous avez saisi, nous le confirmerons avec vous.",
  nonePick: "Vérifiez l’orthographe, ou essayez la ville ou le pays.",
  failed: "La liste n’a pas répondu.",
  failedPick: "Vérifiez votre connexion et réessayez.",
  found: "Résultats : {{count}}",
  ask: "Il nous manque seulement le lieu de départ de votre marchandise. Si vous ne le connaissez pas encore, dites-le.",
  unknown: "Je ne le sais pas encore",
  unanswered: "Indiquez-le ici, ou cochez « Je ne le sais pas encore ».",
} as const;

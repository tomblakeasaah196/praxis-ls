/**
 * The copy for the Our Work page (`site.portfolioPage.*`), EN and FR, kept OUT of
 * `lib/i18n-dict.ts`.
 *
 * `i18n-dict.ts` is in the ENTRY graph, so every string in it is downloaded by
 * every visitor to every page; these are read on one lazy route. The same move
 * `features/partners/partners-copy.ts` made, with the same two rules:
 *
 *   1. NO IMPORTS, NO TYPE ANNOTATIONS, NO EXPRESSIONS: two object literals
 *      and an `as const`. The catalogue generator and `check-i18n` read this
 *      file as data; the registration is in the `-i18n.ts` file next door.
 *   2. The keys are the dictionary's: a tenant's copy override still
 *      applies, because registration never overwrites.
 */

export const en = {
  title: "Success stories",
  titleMain: "Success",
  titleAccent: "stories",
  sub: "Operations we have run, in our own words.",
  empty: "Nothing published yet.",
  unavailable: "Story unavailable",
  back: "All stories",
  summary: "The brief",
  execution: "How it ran",
  results: "What it changed",
  client: "Client",
} as const;

export const fr = {
  title: "Nos réalisations",
  titleMain: "Nos",
  titleAccent: "réalisations",
  sub: "Des opérations que nous avons menées, dans nos propres mots.",
  empty: "Rien de publié pour l’instant.",
  unavailable: "Réalisation indisponible",
  back: "Toutes les réalisations",
  summary: "Le besoin",
  execution: "Le déroulé",
  results: "Ce que cela a changé",
  client: "Client",
} as const;

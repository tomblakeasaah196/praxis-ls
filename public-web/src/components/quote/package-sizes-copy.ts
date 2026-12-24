/**
 * The packages question's words, EN and FR (E2E-19), read by `package-sizes.tsx`
 * alone: they load with the question, an air request's, and not with the quote
 * page. Mounted at `site.packageSizes`; the rules are quote-steps-copy.ts's (two
 * object literals and nothing else, each key classified in site-copy-case.js).
 */

export const en = {
  title: "Packages",
  hint: "Air freight is priced on weight and on size. One line for each size of package.",
  qty: "How many",
  length: "Length (cm)",
  width: "Width (cm)",
  height: "Height (cm)",
  add: "Add another size",
  remove: "Remove this size",
  volume: "Volume (m³)",
  volumeHint: "If you know it and not the sizes.",
  volumeIs: "Volume: {{volume}} m³, from the sizes above.",
  incomplete: "Give the number of packages, and the length, width and height together.",
} as const;

export const fr = {
  title: "Colis",
  hint: "Le fret aérien se chiffre au poids et à l’encombrement. Une ligne par taille de colis.",
  qty: "Nombre",
  length: "Longueur (cm)",
  width: "Largeur (cm)",
  height: "Hauteur (cm)",
  add: "Ajouter une autre taille",
  remove: "Retirer cette taille",
  volume: "Volume (m³)",
  volumeHint: "Si vous le connaissez, sans les dimensions.",
  volumeIs: "Volume : {{volume}} m³, d’après les dimensions ci-dessus.",
  incomplete: "Indiquez le nombre de colis, et la longueur, la largeur et la hauteur ensemble.",
} as const;

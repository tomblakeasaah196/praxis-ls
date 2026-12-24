/** What a cargo is packed as, and what it adds up to. See packages.js. */
export type PackageSize = { qty: number; length_cm?: number | null; width_cm?: number | null; height_cm?: number | null };
export const MAX_ROWS: number;
export const MAX_SIDE_CM: number;
/** How many packages in all, or null when none is counted. */
export function countOf(rows: readonly PackageSize[] | null | undefined): number | null;
/** The volume in m³, or null unless every row gives its three sides. */
export function volumeOf(rows: readonly PackageSize[] | null | undefined): number | null;
/** "2 of 120 × 80 × 100 cm, 3 of 60 × 40 × 40 cm"; `figure` writes a number the reader's way. */
export function sizesText(rows: readonly PackageSize[] | null | undefined, lang?: string, figure?: (n: number) => string): string;
/** The count and the sizes as one phrase; the count alone when no size is known or they no longer agree. */
export function describe(count: string | number | null | undefined, rows: readonly PackageSize[] | null | undefined, lang?: string, figure?: (n: number) => string): string;
export function figures(input?: { package_sizes?: readonly PackageSize[] | null; package_count?: number | null; volume_cbm?: number | null }): {
  package_sizes: PackageSize[];
  package_count: number | null;
  volume_cbm: number | null;
};

/** How a typed port or airport is matched: one ranking for the API and the browsers. See place-search.js. */

/** What the ranking reads about a place. Every field but the name may be missing. */
export type SearchablePlace = {
  geo_place_id?: string | null;
  name?: string | null;
  official_name?: string | null;
  city?: string | null;
  other_names?: string[] | null;
  unlocode?: string | null;
  iata?: string | null;
  icao?: string | null;
  country?: string | null;
  region?: string | null;
  formatted?: string | null;
  kind?: string | null;
  traffic_rank?: number | null;
  verified_at?: string | null;
  is_reference_point?: boolean | null;
};

export type PlaceQuery = {
  whole: string;
  tight: string;
  words: string[];
  core: string[];
  coreText: string;
};

export declare function fold(value: unknown): string;
export declare function readQuery(text: string): PlaceQuery;
export declare function score(
  query: PlaceQuery,
  place: SearchablePlace,
  loose?: boolean,
): number;
/** The places that answer `text`, best first. `loose: false` corrects no spelling. */
export declare function rank<T extends SearchablePlace>(
  text: string,
  places: T[],
  options?: { limit?: number; loose?: boolean },
): T[];
/** The text is this place's code, its name or another of its names. */
export declare function isExact(text: string, place: SearchablePlace): boolean;
/** IATA at an airport, UN/LOCODE elsewhere. */
export declare function codeOf(
  place: SearchablePlace | null | undefined,
): string | null;
export declare function countryWords(code: string | null | undefined): string[];
/** The countries a typed word may mean. Used by the API to look them up by code. */
export declare function countryCodes(
  word: string,
  options?: { close?: boolean },
): string[];
export declare function spellings(word: string): string[];
export declare function distance(a: string, b: string, max: number): number;
export declare const NOISE: Set<string>;
export declare const VAGUE: Set<string>;
export declare const STEP: Record<string, number>;

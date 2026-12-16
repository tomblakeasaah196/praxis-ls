/**
 * The forgiving in-page list filter (the access editor's module search, the
 * Help Center's video folders). One copy, in @praxis/shared, since 16/12/2026:
 * the platform console keeps a copy held to it, so the app and the console find
 * a video with the same words. The rules are in that file.
 */
export {
  similarity,
  fuzzyMatches,
  FUZZY_THRESHOLD,
} from "@praxis/shared/text/fuzzy-match";

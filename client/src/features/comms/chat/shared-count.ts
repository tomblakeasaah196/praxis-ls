import { tr, tv } from "@/lib/i18n";

/** "18 photos, 3 files", or nothing when there is neither. */
export function sharedCountText(photos: number, files: number): string {
  return [
    photos === 1 ? tr("1 photo") : photos ? tv("{{n}} photos", { n: photos }) : "",
    files === 1 ? tr("1 file") : files ? tv("{{n}} files", { n: files }) : "",
  ]
    .filter(Boolean)
    .join(", ");
}

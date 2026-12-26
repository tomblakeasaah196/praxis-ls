/**
 * The size of a figure on a phone tile. A tile there is about 150px wide, and a
 * full-precision amount with its currency ("16,700,000 XAF", fourteen
 * characters) does not fit at 17px beside a drill-in chevron: the Treasury 360
 * showed "16,700,000 ..." and "4,200,000 X...", so the reader lost the very
 * digits the tile exists for. A long figure steps down a size instead, and the
 * ellipsis stays only as the last resort for one longer still.
 *
 * The steps are measured on the narrowest tile there is, the one inside a
 * record's sheet: 114px for the figure on a 390px phone, where "30,993,968 XAF"
 * needs 116px at 14px. On a 375px phone every step keeps its figure under 103px;
 * "512,375 XAF" took 107 at 17px and lost the end of its currency (FIL-09).
 */
export function phoneValueSize(value: string | undefined): string {
  const n = value ? value.length : 0;
  if (n >= 17) return "text-[11px]";
  if (n >= 15) return "text-[12px]";
  if (n >= 14) return "text-[13px]";
  if (n >= 12) return "text-[14px]";
  if (n >= 11) return "text-[16px]";
  return "text-[17px]";
}

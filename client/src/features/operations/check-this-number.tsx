/**
 * A container number whose last digit does not agree with the others. A likely
 * typing slip, said where the number is, and never a refusal: some boxes are
 * painted wrong, and the paper has to say what the box says.
 */
import { containerNumber } from "@shared";
import { tr } from "@/lib/i18n";

export function CheckThisNumber({ value }: { value?: string | null }) {
  if (!containerNumber.isDoubtful(value)) return null;
  // @prose:keep a likely slip, seen where the number is and before Save.
  return (
    <p role="status" className="text-xs text-warn">
      {tr("Check this number: its last digit does not match the others.")}
    </p>
  );
}

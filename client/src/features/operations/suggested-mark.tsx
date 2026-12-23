/** A field's name, marked when its value was worked out for the reader and is
 *  worth a look before saving. The word is part of the field's name, so a
 *  screen reader hears it too. */
import type * as React from "react";
import { Pill } from "@/components/ui/pill";
import { tr } from "@/lib/i18n";

export function SuggestedMark({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <>
      {children}
      {on && (
        <Pill tone="warn" className="ml-2">
          {tr("Check This")}
        </Pill>
      )}
    </>
  );
}

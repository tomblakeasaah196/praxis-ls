/** A section heading inside a master-data form: chrome, so Title Case (rule six). */
import * as React from "react";

export function FormSection({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="sm:col-span-2 pt-1 text-xs font-semibold text-muted-foreground">
      {children}
    </h3>
  );
}

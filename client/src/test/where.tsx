/** Writes the address the reader is at, for a test that a row or a button navigates (`where()` in `record-page.tsx`). */
import { useLocation } from "react-router-dom";

export function Where() {
  const at = useLocation();
  return <output data-testid="where">{at.pathname + at.search}</output>;
}

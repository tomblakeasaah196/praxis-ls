/**
 * Whose tabs are these? The name a pinned tab strip shows once the record's own
 * heading has scrolled away (`scroll-strip.tsx`).
 *
 * `<SplitPane>` provides it from the `activeKind` and `sheetTitle` it already
 * has, so a list-with-360 screen passes nothing. `<RecordSheet>` provides null:
 * its header says the name, right above the tabs. A record that is a page of its
 * own passes `record` to `<SectionTabs>`.
 */
import * as React from "react";

export type PinnedRecord = {
  /** Already translated: `tr("Service type")`. */
  kind?: string;
  name: string;
};

export const PinnedRecordContext = React.createContext<PinnedRecord | null>(null);

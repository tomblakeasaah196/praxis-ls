/**
 * The department picker's value, for a record that keeps only the name.
 *
 * A procedure and a training requirement store the department as words. Handed
 * to the picker as they are, it opens as a typing box, because it cannot know
 * the words came from the chart. This finds them there first.
 */
import * as React from "react";
import type { DepartmentValue } from "@/components/department-select";
import { fetchScopeOptions } from "@/lib/scope-api";
import { useResource } from "@/lib/use-resource";

export function useDepartmentByName(name?: string | null) {
  const [value, setValue] = React.useState<DepartmentValue>({ scope_id: null, department: name || null });
  const scopes = useResource(() => (name ? fetchScopeOptions() : Promise.resolve([])), [name]);
  const [ready, setReady] = React.useState(!name);
  React.useEffect(() => {
    if (ready || scopes.loading) return;
    const match = (scopes.data || []).find((s) => s.name === name);
    if (match) setValue({ scope_id: match.scope_id, department: match.name });
    // Not on the chart, or the chart could not be read: the typing box is right.
    setReady(true);
  }, [ready, scopes.loading, scopes.data, name]);
  return { value, setValue, ready };
}

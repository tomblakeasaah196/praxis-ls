/**
 * After a change on a record's page: read the record again now, and everything
 * else the next time it is opened.
 *
 * A list keeps what it read for half a minute (lib/query-client.ts). Without
 * this, starting a job on its page and going back showed the job still waiting.
 * Nothing that is not on screen is read before somebody opens it.
 *
 * @example
 * const refresh = useRecordRefresh([order.reload, lines.reload], onChanged);
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { TENANT_KEY } from "@/lib/query-client";

export function useRecordRefresh(read: (() => void)[], onChanged?: () => void): () => void {
  const qc = useQueryClient();
  const latest = React.useRef({ read, onChanged });
  latest.current = { read, onChanged };
  return React.useCallback(() => {
    void qc.invalidateQueries({ queryKey: [TENANT_KEY], refetchType: "none" });
    latest.current.read.forEach((again) => again());
    latest.current.onChanged?.();
  }, [qc]);
}

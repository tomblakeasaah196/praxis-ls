import * as React from "react";

/** A draft or a queued send, drawn the same way. */
export function PendingRow({
  title,
  who,
  when,
  meta,
  tone,
  actions,
  onOpen,
}: {
  title: string;
  who: string;
  when: string;
  meta?: React.ReactNode;
  tone?: React.ReactNode;
  actions: React.ReactNode;
  onOpen?: () => void;
}) {
  return (
    <li className="flex items-start gap-2 border-b border-border px-3 py-2.5">
      <div className="min-w-0 flex-1">
        {onOpen ? (
          <button type="button" onClick={onOpen} className="block w-full min-w-0 text-left">
            <span className="block truncate text-sm font-medium">{title}</span>
            <span className="num block truncate text-xs text-muted-foreground">{who}</span>
          </button>
        ) : (
          <>
            <span className="block truncate text-sm font-medium">{title}</span>
            <span className="num block truncate text-xs text-muted-foreground">{who}</span>
          </>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <span className="num text-xs text-muted-foreground">{when}</span>
          {tone}
        </div>
        {meta}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
    </li>
  );
}

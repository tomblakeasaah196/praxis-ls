/**
 * The name chips a bubble draws for @mentions. Who a mention names is decided
 * by `mentionDetect`, as on the server (see `mentions.tsx`).
 */
import * as React from "react";
import { mentionDetect } from "@praxis/shared";
import { cn } from "@/lib/cn";
import { everyoneMention, useMentionContext, type MentionContextValue, type MentionPerson } from "./mention-model";

/**
 * One run of text as plain pieces and name chips, against the conversation's
 * members from `MentionProvider`. `plain` renders the pieces between mentions
 * (the link detector runs on those), so a mention is never read inside a URL
 * and a URL never swallows a mention.
 *
 * Every piece is an element, never a bare text node (`plain` draws its words
 * in spans, and a chip's name is the only child of its own element), so a page
 * translator that swaps text for its own nodes cannot crash the bubble when a
 * name turns into a chip. See "NO BARE TEXT" in `message-text.tsx`.
 */
export function MentionText({
  text,
  plain,
}: {
  text: string;
  plain: (piece: string, key: string) => React.ReactNode;
}) {
  const ctx = useMentionContext();
  const found = ctx.people.length ? mentionDetect.findMentions(text, ctx.people) : [];
  if (!found.length) return <>{plain(text, "t")}</>;
  const byId = new Map(ctx.people.map((p) => [p.user_id, p]));
  const out: React.ReactNode[] = [];
  let cursor = 0;
  found.forEach((m, i) => {
    if (m.start > cursor) out.push(plain(text.slice(cursor, m.start), `p${i}`));
    out.push(<MentionChip key={`m${i}`} mention={m} ctx={ctx} person={byId.get(m.user_ids[0]) || null} />);
    cursor = m.end;
  });
  if (cursor < text.length) out.push(plain(text.slice(cursor), "end"));
  return <>{out}</>;
}

function MentionChip({
  mention,
  ctx,
  person,
}: {
  mention: ReturnType<typeof mentionDetect.findMentions>[number];
  ctx: MentionContextValue;
  person: MentionPerson | null;
}) {
  // The solid accent means "your NAME". `@all` reaches the reader too, but the
  // bubble's border already says so, and in the writer's own message it never
  // named them at all.
  const me = !!ctx.meId && !mention.all && mention.user_ids.includes(ctx.meId);
  const className = cn("chat-mention", me && "chat-mention-me");
  const marker = mention.all ? "all" : mention.user_ids.join(" ");
  // A person's chip opens their card, as their name over a bubble does. Not
  // their own (the reader knows who they are) and not @all (nobody to open).
  if (person && ctx.onOpenPerson && person.user_id !== ctx.meId) {
    const open = ctx.onOpenPerson;
    return (
      <button
        type="button"
        data-mention={marker}
        data-mention-me={me ? "true" : undefined}
        className={className}
        onClick={(e) => {
          e.stopPropagation();
          open(person);
        }}
      >
        {mention.raw}
      </button>
    );
  }
  return (
    <span data-mention={marker} data-mention-me={me ? "true" : undefined} className={className}>
      {mention.all ? everyoneMention() : mention.raw}
    </span>
  );
}


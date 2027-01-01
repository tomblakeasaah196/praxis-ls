import * as React from "react";
import { useTranslation } from "react-i18next";
import PortInput from "@/components/ui/port-input";
import { Input } from "@/components/ui/field";
import { MIN_CHARS, type PlaceKind, type PortChoice } from "@/lib/port-search";

/** What the server asks of a client who accepted (OPS-13): the service's own
 *  words for it, and the library it is picked from, or null where it is typed. */
export type OriginAsked = { label: string; kind: PlaceKind | null };
/** What it is answered: the place, or that they do not know it yet. */
export type OriginAnswer = { origin_port?: string; origin_place_id?: string; origin_unknown?: true };

/**
 * Where do your goods leave from? (OPS-13, owner decision D15)
 *
 * Asked of a client who has accepted, on the quotation's link and in the portal,
 * and only when their service needs the place and nobody has it.
 *
 * "I do not know it yet" is an answer like the other. Ticking it empties the
 * field and typing in the field unticks it, so the two never disagree.
 *
 * Both pages fetch it when it is asked and not before: nobody waits for the port
 * search to read a quotation (check-bundle F-18). So everything about the
 * question is here, its state too, and a page is only told the answer.
 */
export default function OriginQuestion({
  asked,
  missing,
  onAnswer,
}: {
  asked: OriginAsked;
  /** They pressed Send without an answer. */
  missing: boolean;
  onAnswer: (answer: OriginAnswer | null) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = React.useState("");
  const [choice, setChoice] = React.useState<PortChoice | null>(null);
  const [unknown, setUnknown] = React.useState(false);
  const say = (typed: string, port: PortChoice | null, notYet = false) => {
    setText(typed);
    setChoice(port);
    setUnknown(notYet);
    const name = typed.trim();
    if (notYet) onAnswer({ origin_unknown: true });
    else if (name.length < MIN_CHARS) onAnswer(null);
    else onAnswer({ origin_port: name, origin_place_id: port?.geo_place_id });
  };
  const field = {
    id: "origin",
    label: asked.label,
    value: text,
    error: missing && !unknown && text.trim().length < MIN_CHARS ? t("site.port.unanswered") : undefined,
  };
  return (
    <div className="grid gap-2">
      <p className="text-sm text-muted-foreground">{t("site.port.ask")}</p>
      {asked.kind ? (
        <PortInput {...field} kind={asked.kind} choice={choice} onChange={say} />
      ) : (
        <Input {...field} onChange={(e) => say(e.target.value, null)} maxLength={200} autoComplete="off" />
      )}
      <label className="flex cursor-pointer items-center gap-3 text-sm font-medium">
        <input
          type="checkbox"
          checked={unknown}
          onChange={(e) => say("", null, e.target.checked)}
          className="h-4 w-4 shrink-0 accent-[rgb(var(--brand-orange))]"
        />
        <span>{t("site.port.unknown")}</span>
      </label>
    </div>
  );
}

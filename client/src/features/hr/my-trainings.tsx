/**
 * My HR › Trainings: the signed-in person's own sessions (Empower QA HIR-24).
 *
 * They were booked by HR and never told, and nothing in their own pages showed
 * it. The booking now rings a bell and lands in their calendar; this is where
 * both of those open. What is coming first, with where to be or the link to
 * join; then what they attended and until when each pass is good.
 */
import { tr, trc, tv } from "@/lib/i18n";
import { isFeatureDisabled, useResource } from "@/lib/use-resource";
import { dateFmt, dateTimeFmt } from "@/lib/format";
import * as hrApi from "@/lib/hr-api";
import { Panel } from "@/components/ui/panel";
import { Pill, type Tone } from "@/components/ui/pill";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { MODE_LABEL } from "./training-shared";

const VALIDITY: Record<string, { tone: Tone; label: string }> = {
  CURRENT: { tone: "ok", label: "Current" },
  EXPIRING: { tone: "warn", label: "Expiring" },
  EXPIRED: { tone: "bad", label: "Expired" },
};

function When({ t }: { t: hrApi.MyTraining }) {
  if (!t.starts_at) return <>{t.session_on ? dateFmt(t.session_on) : tr("No date yet")}</>;
  return <>{t.ends_at ? tv("{{from}} to {{to}}", { from: dateTimeFmt(t.starts_at), to: dateTimeFmt(t.ends_at) }) : dateTimeFmt(t.starts_at)}</>;
}

function Row({ t }: { t: hrApi.MyTraining }) {
  const validity = t.attended && t.requirement_title ? VALIDITY[t.validity || ""] : undefined;
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 rounded-lg border bg-card px-3 py-2.5 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-medium text-foreground">{t.title || tr("Training")}</p>
        <p className="num text-muted-foreground">
          <When t={t} />
        </p>
        <p className="text-muted-foreground">
          {[t.location, !t.location && t.mode ? tr(MODE_LABEL[t.mode] || t.mode) : null, t.facilitator_name].filter(Boolean).join(" · ")}
        </p>
        {t.is_upcoming && t.join_url && (
          <a className="break-all text-primary-ink underline underline-offset-2" href={t.join_url} target="_blank" rel="noreferrer noopener">
            {tr("Open the session link")}
          </a>
        )}
        {t.is_upcoming && t.description && <p className="mt-1 whitespace-pre-line text-muted-foreground">{t.description}</p>}
        {t.attended && t.requirement_title && (
          <p className="text-muted-foreground">
            {t.valid_until
              ? tv("{{pass}}, valid until {{date}}", { pass: t.requirement_title, date: dateFmt(t.valid_until) })
              : tv("{{pass}}, never lapses", { pass: t.requirement_title })}
          </p>
        )}
      </div>
      {t.status === "CANCELLED" ? (
        <Pill tone="bad">{trc("Cancelled", "session")}</Pill>
      ) : validity ? (
        <Pill tone={validity.tone}>{trc(validity.label, "pass")}</Pill>
      ) : t.attended ? (
        <Pill tone="ok">{tr("Attended")}</Pill>
      ) : t.is_upcoming ? (
        <Pill tone="blue">{tr("Booked")}</Pill>
      ) : null}
    </li>
  );
}

export function MyTrainingsTab() {
  const res = useResource(() => hrApi.listMyTrainings(), []);
  if (isFeatureDisabled(res.errorCode)) return <EmptyState title={tr("Trainings are not turned on for your company.")} />;
  if (res.error) {
    return (
      <div className="space-y-2">
        <ErrorState message={res.error} />
        <Button size="sm" variant="outline" onClick={() => void res.reload()}>
          {tr("Try Again")}
        </Button>
      </div>
    );
  }
  if (!res.data) return <LoadingRow />;
  const coming = res.data
    .filter((t) => t.is_upcoming && t.status !== "CANCELLED")
    .sort((a, b) => String(a.starts_at || "").localeCompare(String(b.starts_at || "")));
  const past = res.data.filter((t) => !coming.includes(t));
  if (!res.data.length) {
    return <EmptyState title={tr("No trainings yet")} hint={tr("When you are booked on a session, it shows here and you are told.")} />;
  }
  return (
    <div className="space-y-4">
      <Panel title={tr("Coming Up")}>
        {coming.length ? (
          <ul className="space-y-2">{coming.map((t) => <Row key={t.training_attendance_id} t={t} />)}</ul>
        ) : (
          <p className="text-sm text-muted-foreground">{tr("Nothing booked for you right now.")}</p>
        )}
      </Panel>
      {past.length > 0 && (
        <Panel title={tr("Past Sessions")}>
          <ul className="space-y-2">{past.map((t) => <Row key={t.training_attendance_id} t={t} />)}</ul>
        </Panel>
      )}
    </div>
  );
}

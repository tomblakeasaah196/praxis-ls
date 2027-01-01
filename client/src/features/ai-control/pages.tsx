/**
 * AI Control: what Praxis AI cost this month, and the monthly budget.
 *
 * ONE page since the Configure review (AI-01, 10/12/2026), a tab of Control,
 * written for the person who pays for the assistant rather than the one who
 * runs it: this month's spend against the budget, with the 80% warning, the
 * average cost of a question, spend per person and the latest questions with
 * what each cost, in CFA. The budget and the AI switches are a window opened
 * from Settings at the top right, offered to Approve and above on MOD-70 (the
 * owner's answer of 10/12/2026; the server asks the same). `?settings=open`
 * opens it, which is where the old /ai-control/settings address now lands.
 *
 * What left these screens, deliberately: who may use Praxis AI (now the Praxis
 * AI line in role permissions, MOD-78), per-person grants and limits (the owner
 * decided there are none), and models, tokens, vendors and health signals
 * (Praxis operations, in the platform console). Test and Live spend count as
 * one figure. Server-side gate: MOD-70 view to read, approve to change.
 */
import { pageShell } from "@/lib/layout";
import { tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { Panel } from "@/components/ui/panel";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { SettingsCard, Field, Toggle } from "@/components/settings/controls";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useResource, errMsg } from "@/lib/use-resource";
import { dateDmy, dateTimeFmt, num, percentFmt } from "@/lib/format";
import * as api from "@/lib/ai-governance-api";
import { reportActionError } from "@/lib/action-error";
import { useCan } from "@/lib/route-access";
import { forgetMailAi } from "@/features/comms/inbox/use-mail-ai";
import { cfa } from "./money";

const shell = pageShell.wide;

/** What a call with no question behind it was for, in plain words. */
const FEATURE_LABEL: Record<string, string> = {
  assistant: "Praxis AI",
  mail_ai: "Mail AI",
  chat_cleanup: "Chat Clean-Up",
  my_notes: "My Notes",
  voice: "Voice Note",
  calls: "Call Summary",
  proposal_generation: "Quotation Draft",
  service_page_copy: "Website Page Text",
  portal_quote_fill: "Client Portal Quote",
  success_story_generation: "Success Story Draft",
  "ai.dictionary_posting": "Suggested Account",
};
const featureLabel = (key?: string | null) =>
  tr((key && FEATURE_LABEL[key]) || "Other AI Use");

/** The day the budget starts again: the 1st of the month after `monthEnd`. */
function nextMonthStart(monthEnd?: string | null): string | null {
  if (!monthEnd) return null;
  const [y, m] = monthEnd.slice(0, 10).split("-").map(Number);
  if (!y || !m) return null;
  const d = new Date(Date.UTC(y, m, 1));
  return d.toISOString().slice(0, 10);
}

/* ═══════════════════════ The budget meter ═══════════════════════ */

/**
 * Spend against the cap: a track, the fill, and a mark at 80%, where the
 * administrators are warned. The figure beside it says the same thing in
 * words, so nothing is carried by colour alone. Fill colour follows the state:
 * the brand accent while on track, warning past 80%, bad at the cap.
 */
export function BudgetMeter({ budget }: { budget: api.BudgetStatus }) {
  const cap = budget.cap_xaf;
  const spent = Number(budget.spent_xaf || 0);
  if (cap === null || cap === undefined) return null;
  const pct = cap > 0 ? Math.min(100, (spent / cap) * 100) : 100;
  const fill =
    budget.state === "BLOCK"
      ? "bg-[rgb(var(--bad))]"
      : budget.state === "WARN"
        ? "bg-[rgb(var(--warn))]"
        : "bg-primary";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="num text-2xl font-semibold tabular-nums text-foreground">
          {cfa(spent)}
        </span>
        <span className="num text-sm tabular-nums text-muted-foreground">
          {budget.pct_used !== null && budget.pct_used !== undefined
            ? tv("of {{amount}} ({{pct}})", { amount: cfa(cap), pct: percentFmt(budget.pct_used) })
            : tv("of {{amount}}", { amount: cfa(cap) })}
        </span>
      </div>
      {/* The tick stands proud of the bar, above and below, so the 80% line
          reads against a full bar as well as an empty one. */}
      <div className="relative py-1">
        <div
          role="meter"
          aria-label={tr("This month's AI spend against the monthly budget")}
          aria-valuemin={0}
          aria-valuemax={cap}
          aria-valuenow={Math.min(spent, cap)}
          aria-valuetext={tv("{{spent}} of {{cap}}", { spent: cfa(spent), cap: cfa(cap) })}
          className="h-3 overflow-hidden rounded-full bg-[rgb(var(--ink-3)/0.18)]"
        >
          <div
            className={`h-full rounded-full ${fill}`}
            style={{ width: `${spent > 0 ? Math.max(1, pct) : 0}%` }}
          />
        </div>
        <span
          aria-hidden
          className="absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full bg-[rgb(var(--ink)/0.65)]"
          style={{ left: "80%" }}
        />
      </div>
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{tv("Warning at 80%: {{amount}}", { amount: cfa(budget.warn_at_xaf) })}</span>
        <span>{tv("Stops at {{amount}}", { amount: cfa(cap) })}</span>
      </div>
    </div>
  );
}

function StatePill({ state }: { state?: string | null }) {
  if (state === "BLOCK") return <Pill tone="bad">{tr("Stopped")}</Pill>;
  if (state === "WARN") return <Pill tone="warn">{tr("Over 80%")}</Pill>;
  return <Pill tone="ok">{tr("On Track")}</Pill>;
}

/* ═══════════════════════ AI Control ═══════════════════════ */

type PersonRow = api.OverviewPerson & Record<string, unknown>;
type QuestionRow = api.OverviewQuestion & Record<string, unknown>;

export function AiControlPage() {
  // Changing the budget and the switches is `approve` on MOD-70
  // (governance.routes.js), so the button is offered to exactly those people.
  const can = useCan("MOD-70");
  const [params, setParams] = useSearchParams();
  const settingsOpen = params.get("settings") === "open" && can("approve");
  const setSettingsOpen = (open: boolean) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (open) next.set("settings", "open");
        else next.delete("settings");
        return next;
      },
      { replace: true },
    );
  const o = useResource(() => api.getOverview(), []);
  const d = o.data;
  const b = d?.budget;
  const spent = Number(b?.spent_xaf || 0);
  const again = nextMonthStart(b?.month_end);

  const people: Column<PersonRow>[] = [
    {
      key: "name",
      label: tr("Person"),
      render: (r) => (
        <span className="font-medium text-foreground">
          {r.name || tr("System")}
        </span>
      ),
    },
    {
      key: "questions",
      label: tr("Questions"),
      className: "num text-right",
      render: (r) => num(r.questions),
    },
    {
      key: "spent_xaf",
      label: tr("Spent"),
      className: "num text-right",
      render: (r) => cfa(r.spent_xaf),
    },
    {
      key: "share",
      label: trc("Share", "portion"),
      className: "num text-right",
      render: (r) =>
        spent > 0 ? percentFmt(Math.round((r.spent_xaf / spent) * 100)) : "-",
    },
  ];

  const questions: Column<QuestionRow>[] = [
    {
      key: "asked_at",
      label: tr("When"),
      render: (r) => <span className="num">{dateTimeFmt(r.asked_at)}</span>,
    },
    {
      key: "name",
      label: tr("Person"),
      render: (r) => r.name || tr("System"),
    },
    {
      key: "question",
      label: tr("Question"),
      render: (r) =>
        r.question ? (
          <span className="line-clamp-2 text-foreground" title={r.question}>
            {r.question}
          </span>
        ) : (
          <span className="text-muted-foreground">
            {featureLabel(r.feature_key)}
          </span>
        ),
    },
    {
      key: "cost_xaf",
      label: tr("Cost"),
      className: "num text-right",
      render: (r) => cfa(r.cost_xaf),
    },
  ];

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Control" to="/control" />}
        title={tr("AI Control")}
        description={tr("What Praxis AI cost this month against the monthly budget. Test and Live count together. Administrators are told at 80%, and Praxis AI stops at 100% until next month or until the budget is raised. Who may use Praxis AI is set in role permissions, on the Praxis AI line.")}
        action={
          can("approve") && (
            <Button variant="outline" onClick={() => setSettingsOpen(true)}>
              {tr("Settings")}
            </Button>
          )
        }
      />
      <HubTabs />
      <AiSettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={o.reload}
      />

      {o.error ? (
        <ErrorState message={errMsg(o.error)} />
      ) : o.loading && !d ? (
        <LoadingRow label={tr("Loading…")} />
      ) : d && b ? (
        <div className="space-y-4">
          {b.state === "BLOCK" && (
            <Callout tone="bad" title={tr("Praxis AI has stopped for everyone")}>
              {again
                ? tv("This month's AI budget is used up. It starts again on {{date}}, or raise the budget in Settings.", { date: dateDmy(again) })
                : tr("This month's AI budget is used up. It starts again on the 1st of next month, or raise the budget in Settings.")}
            </Callout>
          )}
          {b.state === "WARN" && (
            <Callout tone="warn" title={tr("Over 80% of this month's AI budget")}>
              {tr("At 100% Praxis AI stops for everyone until next month or until the budget is raised.")}
            </Callout>
          )}
          {b.cap_xaf === null && (
            <Callout tone="info" title={tr("No monthly budget is set.")}>
              {tr("Praxis AI has no spending limit. Set one in Settings.")}
            </Callout>
          )}

          <KpiRow>
            <KpiTile label={tr("Spent This Month")} value={cfa(spent)} />
            <KpiTile
              label={tr("Monthly Budget")}
              value={b.cap_xaf === null ? tr("No limit") : cfa(b.cap_xaf)}
            />
            <KpiTile label={tr("Questions")} value={num(d.questions)} />
            <KpiTile
              label={tr("Average per Question")}
              value={cfa(d.avg_cost_per_question_xaf)}
            />
          </KpiRow>

          {b.cap_xaf !== null && (
            <Panel
              title={tr("This Month")}
              subtitle={tv("From {{from}} to {{to}}", { from: dateDmy(b.month_start), to: dateDmy(b.month_end) })}
              action={<StatePill state={b.state} />}
            >
              <BudgetMeter budget={b} />
            </Panel>
          )}

          <Panel title={tr("Spend per Person")}>
            <DataList
              columns={people}
              rows={d.people as PersonRow[]}
              error={null}
              loading={false}
              rowKey={(r, i) => String(r.user_id || `system-${i}`)}
              empty={{ title: tr("Nobody has used Praxis AI this month") }}
            />
          </Panel>

          <Panel title={tr("Latest Questions")}>
            <DataList
              columns={questions}
              rows={d.recent as QuestionRow[]}
              error={null}
              loading={false}
              rowKey={(r) => String(r.key)}
              empty={{ title: tr("No questions yet this month") }}
            />
          </Panel>
        </div>
      ) : null}
    </section>
  );
}

/* ═══════════════════════ The settings window ═══════════════════════ */

/**
 * The AI switches a tenant is offered, in plain words. Only switches that
 * change something live here: the rest of `ai_feature_flag` is either not read
 * by anything any more or belongs to another screen. Whether a PERSON may use
 * Praxis AI is the Praxis AI line in role permissions, not a switch.
 */
const SWITCHES: Record<string, string> = {
  "ai.dictionary_posting": "Suggest the accounts for a new Financial Dictionary entry",
  // Mail's (MLB-06). Off, a summary is written only for somebody who presses Summarise.
  "ai.mail_auto_summary": "Open a long email with its summary, without pressing Summarise",
};

function AiSettingsDialog({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tr("AI Settings")}
      description={tr("One monthly AI budget for the whole organisation, Test and Live together. Who may use Praxis AI is set in role permissions, on the Praxis AI line.")}
      size="lg"
    >
      {open && <AiSettingsBody onSaved={onSaved} />}
    </Dialog>
  );
}

function AiSettingsBody({ onSaved }: { onSaved: () => void }) {
  const can = useCan("MOD-70");
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const b = useResource(() => api.getBudget(), []);
  const flags = useResource(() => api.listFeatures(), []);
  const [draft, setDraft] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [flagBusy, setFlagBusy] = React.useState<string | null>(null);

  const current = b.data?.cap_xaf ?? null;
  const value = draft ?? (current === null ? "" : String(current));
  const parsed = value.trim() === "" ? null : Number(value);
  const invalid = parsed !== null && (!Number.isFinite(parsed) || parsed < 0);
  const unchanged = parsed === current;
  const spent = Number(b.data?.spent_xaf || 0);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (invalid || unchanged) return;
    if (parsed === null) {
      const ok = await confirm({
        title: tr("Remove the monthly AI budget?"),
        body: tr("Praxis AI will have no spending limit until a budget is set again. Nobody is warned at 80%."),
        confirmLabel: tr("Remove Budget"),
        destructive: true,
      });
      if (!ok) return;
    } else if (parsed <= spent) {
      const ok = await confirm({
        title: tr("Stop Praxis AI for this month?"),
        body: tv("{{spent}} is already spent this month, so a budget of {{budget}} stops Praxis AI for everyone now, until next month or until the budget is raised.", { spent: cfa(spent), budget: cfa(parsed) }),
        confirmLabel: tr("Set Budget and Stop"),
        destructive: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      await api.setMonthlyCap(parsed);
      setDraft(null);
      b.reload();
      onSaved();
      toast.success(tr("Monthly AI budget saved"));
    } catch (err) {
      reportActionError(err);
    } finally {
      setBusy(false);
    }
  }

  async function toggle(f: api.FeatureFlag) {
    setFlagBusy(f.feature_key);
    try {
      await api.setFeature(f.feature_key, { is_enabled: !f.is_enabled });
      flags.reload();
      forgetMailAi();
    } catch (err) {
      reportActionError(err);
    } finally {
      setFlagBusy(null);
    }
  }

  const switches = (flags.data || []).filter((f) => SWITCHES[f.feature_key]);
  const editable = can("approve");

  return (
    <>
      {confirmDialog}
      <div className="grid gap-4">
        <SettingsCard
          title={tr("Monthly AI Budget")}
          desc={tr("Administrators are told when this month's spend reaches 80% of the budget. At 100% Praxis AI stops for everyone until the 1st of next month, or until the budget is raised here. Leave it empty for no limit.")}
        >
          {b.error ? (
            <ErrorState message={errMsg(b.error)} />
          ) : b.loading && !b.data ? (
            <LoadingRow label={tr("Loading…")} />
          ) : (
            <form className="space-y-4" onSubmit={save} data-saved-in-place>
              <Field label={tr("Monthly Budget (CFA)")}>
                <Input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="1"
                  className="num text-right"
                  placeholder={tr("No limit")}
                  value={value}
                  disabled={!editable || busy || b.loading}
                  aria-invalid={invalid || undefined}
                  onChange={(e) => setDraft(e.target.value)}
                />
              </Field>
              {parsed !== null && !invalid && (
                <p className="text-sm text-muted-foreground">
                  {tv("Warning at {{amount}}", { amount: cfa(Math.round(parsed * 0.8)) })}
                </p>
              )}
              {invalid && (
                <p className="text-sm text-[rgb(var(--bad))]" role="alert">
                  {tr("Enter an amount of zero or more, or leave it empty for no limit.")}
                </p>
              )}
              {editable && (
                <div className="flex justify-end">
                  <Button type="submit" loading={busy} disabled={busy || invalid || unchanged}>
                    {tr("Save Budget")}
                  </Button>
                </div>
              )}
            </form>
          )}
        </SettingsCard>

        {switches.length > 0 && (
          <SettingsCard title={tr("AI Features")}>
            <div className="space-y-2">
              {switches.map((f) => (
                <Toggle
                  key={f.feature_key}
                  label={tr(SWITCHES[f.feature_key])}
                  checked={f.is_enabled}
                  onChange={() => {
                    if (editable && flagBusy !== f.feature_key) void toggle(f);
                  }}
                />
              ))}
            </div>
          </SettingsCard>
        )}
      </div>
    </>
  );
}

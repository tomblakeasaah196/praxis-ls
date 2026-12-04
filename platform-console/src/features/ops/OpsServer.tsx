/**
 * Ops Server: what the second server knows, read from the second server.
 *
 * It works when the main server is down, which is the point of it
 * (doc/OPS_ADMIN_CONSOLE.md): is the main server up, as the outside watcher
 * sees it every minute; which backups are held on the second server; how the
 * last weekly restore test went. Status and Backups show these same panels
 * when the main server does not answer.
 *
 * The live copy (doc/STANDBY.md) is shown here too: which server is active,
 * how far behind each database's copy is, and the last switches. The buttons
 * that switch over and back come with the controller; their place is kept,
 * switched off, so nobody looks for them elsewhere.
 */
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { platform, session } from "@/lib/api";
import { useToast } from "@/components/Toast";
import { fmtDateTime } from "@/lib/format";
import { ago, fmtBytes } from "@/lib/ops-api";
import {
  WatchError,
  redeemLink,
  renewPass,
  storedPass,
  watchAvailable,
  watchOverview,
  requestSwitch,
  type WatchOverview,
  type WatchStandby,
  type WatchStandbyDb,
  type WatchTarget,
} from "@/lib/watch-api";
import { Button, Card, ConfirmModal, Empty, Loading, PageHeader } from "@/components/ui";
import { Callout, HealthPill, KeyValue, StatusList, StatusRow } from "@/components/blocks";
import logo from "@/assets/praxis-ls-logo.webp";

const EVERY_MS = 60_000;

function targetState(t: WatchTarget): "up" | "degraded" | "down" {
  if (t.ok) return "up";
  return t.down_since ? "down" : "degraded";
}

function copyState(d: WatchStandbyDb): "up" | "degraded" | "down" {
  if (d.stale) return "degraded";
  if (d.level === "ok") return "up";
  return d.level === "broken" ? "down" : "degraded";
}

function copyDetail(d: WatchStandbyDb): string {
  if (d.level === "copying") return d.says;
  if (d.lag_seconds === null) return d.says;
  return d.lag_seconds < 2 ? "Up to the second" : `${Math.round(d.lag_seconds)} s behind${d.deferred ? `, ${d.deferred} schema change(s) waiting` : ""}`;
}

const EVENT_LABEL: Record<string, string> = {
  promote: "Took over",
  "reverse-sync": "Main server catching up",
  return: "Handed back",
  "return-refused": "Hand back refused",
};

/** The live copy on the second server, from its standby agent. */
function LiveCopyCard({ s }: { s: WatchStandby | null | undefined }) {
  if (!s) {
    return (
      <Card title="Live Copy" about="A copy of every database on the second server, kept a few seconds behind the main server, ready to take over if it fails.">
        <div className="empty-state"><b>The live copy has not reported yet</b></div>
      </Card>
    );
  }
  const worst = s.databases.some((d) => d.level === "broken") ? "down" : s.databases.every((d) => d.level === "ok" && !d.stale) && s.databases.length ? "up" : "degraded";
  const label = s.role === "active" ? "Standing In" : worst === "up" ? "In Step" : worst === "down" ? "Stopped" : s.databases.some((d) => d.level === "copying") ? "First Copy" : "Behind";
  const last = s.history.length ? s.history[s.history.length - 1] : null;
  return (
    <Card
      title="Live Copy"
      about="A copy of every database on the second server, kept a few seconds behind the main server, ready to take over if it fails. Documents live in shared storage that both servers read."
      actions={<HealthPill state={s.role === "active" ? "degraded" : worst} label={label} />}
      flush
    >
      {(!s.fresh || s.problems.length > 0 || s.settings_error) && (
        <div className="stack" style={{ padding: 12, gap: 8 }}>
          {!s.fresh && <Callout tone="warn">The standby agent last reported {ago(s.at)}. It may have stopped.</Callout>}
          {s.settings_error && <Callout tone="warn">{s.settings_error}</Callout>}
          {s.problems.filter((p) => p !== s.settings_error).map((p) => <Callout key={p} tone="bad">{p}</Callout>)}
        </div>
      )}
      <div style={{ padding: 12 }}>
        <KeyValue
          items={[
            ["Active Server", s.role === "active" ? "Second server (standing in)" : "Main server"],
            ["App On The Copy", s.app ? `${s.app.up ? "Running" : "Not running"}${s.app.commit ? `, version ${s.app.commit.slice(0, 8)}` : ""}${s.build?.building ? ", new version building" : ""}` : "Not built yet"],
            ["Last Switch", last ? `${EVENT_LABEL[last.event] ?? last.event}, ${fmtDateTime(last.at ?? "")}${last.ms ? ` (${Math.round(last.ms / 1000)} s)` : ""}` : "None yet"],
          ]}
        />
      </div>
      {s.databases.length > 0 && (
        <StatusList label="Database copies">
          {s.databases.map((d) => (
            <StatusRow key={d.db} state={copyState(d)} name={d.db} detail={copyDetail(d)} />
          ))}
        </StatusList>
      )}
    </Card>
  );
}

const LAGOS_TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit" });

/**
 * Switch over and back (doc/STANDBY_RUNBOOK.md). The buttons ask whichever
 * server is serving this console for a ten-minute permission (ops.restore) and
 * hand it to the second server, whose agent acts on it with the same rules as
 * the automatic switch: a switch back still waits until the main server holds
 * everything entered on the standby.
 */
function SwitchCard({ s }: { s: WatchStandby | null | undefined }) {
  const { toast } = useToast();
  const [confirm, setConfirm] = useState<"switch-now" | "switch-back-now" | null>(null);
  const w = s?.switch ?? null;
  const go = async (action: "switch-now" | "switch-back-now") => {
    try {
      const { token } = await platform.standbyToken(action);
      const r = await requestSwitch({ action, token });
      toast(r.message);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      toast(action === "switch-now" ? `Not switched: ${why}. If the main server is down, use the Switch now link in the alert email.` : `Not switched back: ${why}`);
      throw e;
    }
  };
  if (!w) {
    return (
      <Card title="Switch Over" about="Moves Praxis LS to the live copy on the second server, and back again.">
        <div className="empty-state"><b>The live copy has not reported yet</b></div>
      </Card>
    );
  }
  const deadline = w.incident?.deadline ? new Date(w.incident.deadline) : null;
  const minutesLeft = deadline ? Math.max(0, Math.ceil((deadline.getTime() - Date.now()) / 60_000)) : null;
  const returnAt = w.stand_in?.return_at ? new Date(w.stand_in.return_at) : null;
  const standInLine = returnAt
    ? `The switch back is booked for ${LAGOS_TIME.format(returnAt)} Lagos.`
    : w.reverse === "in_step"
      ? "The main server holds everything; the switch back is booked once it has been back 30 minutes."
      : w.reverse === "building" || w.reverse === "behind"
        ? "The main server is catching up with what was entered here."
        : "Waiting for the main server to come back.";
  const pillState = w.phase === "normal" ? (w.armed ? "up" : "unknown") : w.phase === "holdoff" ? "down" : "degraded";
  const pillLabel = w.phase === "holdoff" ? "Main Server Down" : w.phase === "standing_in" ? "Standing In" : w.armed ? "Armed" : "Manual Only";
  return (
    <Card
      title="Switch Over"
      about="If the main server stops answering and two independent checks agree, the second server takes over by itself after 10 minutes by day (07:00 to 19:00 Lagos) or 20 at night, emailing at the start and every 5 minutes. Once the main server is back and holds everything entered meanwhile, it switches back at the next quiet time (22:00 to 05:00 Lagos)."
      actions={<HealthPill state={pillState} label={pillLabel} />}
    >
      <div className="stack" style={{ gap: 12 }}>
        {w.phase === "holdoff" && deadline && (
          <Callout tone="bad">
            The main server is not answering. The second server takes over at {LAGOS_TIME.format(deadline)} Lagos, in {minutesLeft} minute{minutesLeft === 1 ? "" : "s"}, unless it comes back.
          </Callout>
        )}
        {w.phase === "standing_in" && (
          <Callout tone="warn">
            Praxis LS runs on the second server since {fmtDateTime(w.stand_in?.since ?? "")}. {standInLine}
          </Callout>
        )}
        {!w.armed && w.phase === "normal" && w.armed_why && <Callout tone="info">Automatic switching is off: {w.armed_why}. The buttons still work.</Callout>}
        {w.last_error && <Callout tone="bad">Last switch problem ({fmtDateTime(w.last_error.at)}): {w.last_error.error}</Callout>}
        <KeyValue
          items={[
            ["Watcher Sees The Main Server", w.observers.watcher === "up" ? "Answering" : w.observers.watcher === "down" ? "Not answering" : "Unknown"],
            ["Cloudflare Sees The Main Server", w.observers.edge === "up" ? "Answering" : w.observers.edge === "down" ? "Not answering" : "Unknown"],
            ["Last Drill", w.last_drill ? `${fmtDateTime(w.last_drill.at)}: over in ${Math.round(w.last_drill.over_ms / 1000)} s, back in ${Math.round(w.last_drill.back_ms / 1000)} s` : "None yet"],
            ["Monthly Drills", w.drills.enabled ? `On, next ${w.drills.next ? fmtDateTime(w.drills.next) : "being booked"}` : "Off until the first drill is approved"],
          ]}
        />
        <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
          {w.phase !== "standing_in" ? (
            <Button variant="danger" onClick={() => setConfirm("switch-now")}>Switch Now</Button>
          ) : (
            <Button variant="primary" onClick={() => setConfirm("switch-back-now")} disabled={w.reverse !== "in_step"}>Switch Back Now</Button>
          )}
        </div>
      </div>
      {confirm === "switch-now" && (
        <ConfirmModal
          title="Move Praxis LS To The Second Server?"
          danger
          confirmLabel="Switch To The Second Server"
          body="Every user moves to the live copy on the second server within about a minute; they keep the same addresses and stay signed in. If the main server still answers, it hands over its last rows first and every table is counted on both sides, so nothing is lost. Praxis LS then stays on the second server until the main server holds everything entered there, and moves back at a quiet hour."
          onConfirm={() => go("switch-now")}
          onClose={() => setConfirm(null)}
        />
      )}
      {confirm === "switch-back-now" && (
        <ConfirmModal
          title="Move Praxis LS Back To The Main Server Now?"
          confirmLabel="Switch Back Now"
          body="Users see a saving page for about a minute while the last changes reach the main server. Every table is counted on both servers before the move, and if any count differs nothing is switched."
          onConfirm={() => go("switch-back-now")}
          onClose={() => setConfirm(null)}
        />
      )}
    </Card>
  );
}

/** The one-time Switch now link from a hold-off email arrives as ?switch=... on this page. */
function SwitchLinkBanner({ link, onDone }: { link: string; onDone: () => void }) {
  const [state, setState] = useState<"ask" | "busy" | "done" | "failed">("ask");
  const [message, setMessage] = useState("");
  const [confirming, setConfirming] = useState(false);
  const press = async () => {
    setState("busy");
    try {
      const r = await requestSwitch({ action: "switch-now", link });
      setMessage(r.message);
      setState("done");
      onDone();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
      setState("failed");
    }
  };
  return (
    <div style={{ marginBottom: 16 }}>
      {state === "done" ? (
        <Callout tone="ok">{message}</Callout>
      ) : (
        <Callout
          tone={state === "failed" ? "bad" : "warn"}
          action={state === "failed" ? undefined : <Button variant="danger" onClick={() => setConfirming(true)} loading={state === "busy"}>Switch Now</Button>}
        >
          {state === "failed" ? message : "You opened the Switch now link from the alert email. The second server takes over within a minute of pressing it, instead of waiting for the end of the hold-off."}
        </Callout>
      )}
      {confirming && (
        <ConfirmModal
          title="Move Praxis LS To The Second Server Now?"
          danger
          confirmLabel="Switch To The Second Server"
          body="Every user moves to the live copy within about a minute. Data entered on the main server in its last seconds before it failed may be missing; everything before that is on the second server."
          onConfirm={press}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

/** The overview, reloaded every minute while the page is open. */
function useWatchOverview(enabled = true) {
  const [data, setData] = useState<WatchOverview | null>(null);
  const [error, setError] = useState<WatchError | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    if (!enabled) return;
    watchOverview()
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(e instanceof WatchError ? e : new WatchError(String(e))))
      .finally(() => setLoading(false));
  }, [enabled]);

  useEffect(() => {
    load();
    const t = window.setInterval(load, EVERY_MS);
    return () => window.clearInterval(t);
  }, [load]);

  return { data, error, loading, reload: load };
}

/** Main server, backups held, restore test, and the place for Restore. */
export function OpsServerPanels({ data, only }: { data: WatchOverview; only?: "status" | "backups" }) {
  const m = data.main;
  const b = data.backups;
  const t = data.restore_test;
  const a = b.agent;
  const down = m ? m.targets.filter((x) => !x.ok).length : 0;

  const mainCard = (
    <Card
      title="Is The Main Server Up?"
      about="The outside watcher on the second server checks the main server every minute, and emails when it stops answering."
      actions={m ? <HealthPill state={down ? "down" : "up"} label={down ? `${down} Down` : "All Up"} /> : undefined}
      flush
    >
      {!m ? (
        <div className="empty-state"><b>The watcher has not written a check yet</b></div>
      ) : (
        <>
          {!m.fresh && (
            <div style={{ padding: 12 }}>
              <Callout tone="warn">The watcher last checked {ago(m.checked_at)}. It may have stopped.</Callout>
            </div>
          )}
          <StatusList label="Main server checks">
            {m.targets.map((x) => (
              <StatusRow
                key={x.key}
                state={targetState(x)}
                name={x.name}
                detail={x.ok ? `Answered in ${x.ms ?? "?"} ms` : x.down_since ? `Down since ${fmtDateTime(x.down_since)}: ${x.detail ?? "no answer"}` : `Missed one check: ${x.detail ?? "no answer"}`}
              />
            ))}
          </StatusList>
        </>
      )}
    </Card>
  );

  const backupsCard = (
    <Card title="Backups Held Here" about="The full ladder of backup sets kept on the second server: every 6 hours for 7 days, daily for 90 days, monthly for ever.">
      <KeyValue
        items={[
          ["Newest Set", b.latest ? `${fmtDateTime(b.latest.at)} (${b.latest.tier})` : b.sets === null ? "Could not be read" : "None yet"],
          ["Sets Held", b.set_count === null ? "Could not be read" : String(b.set_count)],
          ["Document Copies", b.documents === null ? "Could not be read" : String(b.documents)],
          ["Space Used", b.bytes_held === null ? "Being measured" : fmtBytes(b.bytes_held)],
          ["Space Free", b.free_bytes === null ? "Unknown" : fmtBytes(b.free_bytes)],
          ["Last Collected", a ? ago(a.last_cycle_at) : "Never"],
        ] as const}
      />
      {a && a.pull_failures > 0 && (
        <div style={{ marginTop: 12 }}>
          <Callout tone={a.pull_failures >= 3 ? "bad" : "warn"}>
            Collecting from the main server has failed {a.pull_failures} {a.pull_failures === 1 ? "time" : "times"} in a row
            {a.pull_failing_since ? `, since ${fmtDateTime(a.pull_failing_since)}` : ""}.
          </Callout>
        </div>
      )}
      {a && !a.fresh && (
        <div style={{ marginTop: 12 }}>
          <Callout tone="warn">The backup agent last finished a round {ago(a.last_cycle_at)}. It may be stuck.</Callout>
        </div>
      )}
    </Card>
  );

  const testCard = (
    <Card
      title="Last Restore Test"
      about="Every Sunday the second server restores the newest backup into a scratch database and counts every table against the count taken when it was made."
      actions={t ? <HealthPill state={t.ok ? "up" : "down"} label={t.ok ? "Passed" : "Failed"} /> : undefined}
    >
      {!t ? (
        <div className="empty-state"><b>No restore test has run yet</b></div>
      ) : (
        <>
          <KeyValue
            items={[
              ["Backup Tested", t.set_id],
              ["Finished", t.finished_at ? fmtDateTime(t.finished_at) : "Still running"],
              ["Databases", String(t.databases)],
              ["Tables Checked", String(t.tables)],
              ["Rows Checked", t.rows_checked.toLocaleString("en-GB")],
              ["Differences", String(t.mismatches + t.restore_errors)],
            ] as const}
          />
          {t.error && (
            <div style={{ marginTop: 12 }}>
              <Callout tone="bad">{t.error}</Callout>
            </div>
          )}
        </>
      )}
    </Card>
  );

  const switchCard = <SwitchCard s={data.standby} />;

  return (
    <div className="stack" style={{ gap: 16 }}>
      {only !== "backups" && mainCard}
      {only !== "backups" && <LiveCopyCard s={data.standby} />}
      {only !== "status" && backupsCard}
      {only !== "status" && testCard}
      {switchCard}
    </div>
  );
}

/** Why there is nothing to show, and what to do about it. */
function WatchProblem({ error, onRetry }: { error: WatchError; onRetry: () => void }) {
  if (error.code === "PASS_REQUIRED" || error.code === "PASS_INVALID") {
    return (
      <Empty title="This device has no pass for the second server">
        Sign in once while the main server is up and the pass comes by itself. Without that, ask for a one-time link printed on the ops server.
      </Empty>
    );
  }
  return (
    <Empty title="The second server could not answer" action={<Button onClick={onRetry}>Try Again</Button>}>
      {error.message}
    </Empty>
  );
}

/**
 * Status and Backups, when the main server does not answer: one line saying
 * so, then what the second server knows.
 */
export function MainDownView({ page }: { page: "status" | "backups" }) {
  const live = watchAvailable();
  const { data, error, loading, reload } = useWatchOverview(live);
  return (
    <>
      <PageHeader title={page === "status" ? "Status" : "Backups"} />
      <div style={{ marginBottom: 16 }}>
        <Callout tone="bad">
          The main server is not answering. {live ? "Below is what the second server knows." : "This copy of the console has no second server to ask."}
        </Callout>
      </div>
      {!live ? null : loading ? <Loading /> : error ? <WatchProblem error={error} onRetry={reload} /> : data ? <OpsServerPanels data={data} only={page} /> : null}
    </>
  );
}

/** A one-time link arrives as ?link=… on this page: exchange it, then drop it from the address. */
function useRedeemLink(): { redeeming: boolean; failure: string | null } {
  const { search } = useLocation();
  const nav = useNavigate();
  const link = new URLSearchParams(search).get("link");
  const [redeeming, setRedeeming] = useState(!!link);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    if (!link) return;
    redeemLink(link)
      .catch((e) => setFailure(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        setRedeeming(false);
        nav("/ops/server", { replace: true });
      });
  }, [link, nav]);
  return { redeeming, failure };
}

export function OpsServer() {
  const live = watchAvailable();
  const { redeeming, failure } = useRedeemLink();
  const [renewed, setRenewed] = useState(false);

  // A signed-in person without a pass yet gets one now, if the main server answers.
  useEffect(() => {
    if (!live || redeeming || storedPass()) {
      setRenewed(true);
      return;
    }
    void renewPass(true).finally(() => setRenewed(true));
  }, [live, redeeming]);

  const ready = live && !redeeming && renewed;
  const { data, error, loading, reload } = useWatchOverview(ready);
  const switchLink = new URLSearchParams(useLocation().search).get("switch");

  return (
    <>
      <PageHeader
        title="Ops Server"
        desc="What the second server knows about the main server and the backups, read from the second server itself. It keeps working when the main server is down."
        sub={data ? `Checked ${fmtDateTime(data.checked_at)}` : undefined}
        actions={
          ready ? (
            <Button onClick={reload}>
              <RefreshCw size={18} aria-hidden="true" />
              Refresh
            </Button>
          ) : undefined
        }
      />
      {failure && (
        <div style={{ marginBottom: 16 }}>
          <Callout tone="bad">{failure}</Callout>
        </div>
      )}
      {switchLink && live && <SwitchLinkBanner link={switchLink} onDone={reload} />}
      {!live ? (
        <Empty title="This copy of the console runs on the main server">It cannot show what the second server knows.</Empty>
      ) : !ready || loading ? (
        <Loading />
      ) : error ? (
        <WatchProblem error={error} onRetry={reload} />
      ) : data ? (
        <OpsServerPanels data={data} />
      ) : null}
    </>
  );
}

/**
 * The page for someone who cannot sign in because the main server is down: a
 * pass or a one-time link, and no menu, since every other screen needs the
 * main server.
 */
export function OpsServerStandalone() {
  return (
    <div className="standalone-wrap" style={{ maxWidth: 960, margin: "0 auto", padding: "24px 16px" }}>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 24, gap: 12 }}>
        <img src={logo} alt="Praxis LS" width={153} height={36} />
        {session.token ? <Link to="/overview">Open The Console</Link> : <Link to="/login">Sign In</Link>}
      </div>
      <OpsServer />
    </div>
  );
}

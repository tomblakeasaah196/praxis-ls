/**
 * Ops Server: what the second server knows, read from the second server.
 *
 * It works when the main server is down, which is the point of it
 * (doc/OPS_ADMIN_CONSOLE.md): is the main server up, as the outside watcher
 * sees it every minute; which backups are held on the second server; how the
 * last weekly restore test went. Status and Backups show these same panels
 * when the main server does not answer.
 *
 * The Restore button that brings Praxis LS up here is the next update (PR 4).
 * Its place is kept, switched off, so nobody looks for it elsewhere.
 */
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { session } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";
import { ago, fmtBytes } from "@/lib/ops-api";
import {
  WatchError,
  redeemLink,
  renewPass,
  storedPass,
  watchAvailable,
  watchOverview,
  type WatchOverview,
  type WatchTarget,
} from "@/lib/watch-api";
import { Button, Card, Empty, Loading, PageHeader } from "@/components/ui";
import { Callout, HealthPill, KeyValue, StatusList, StatusRow } from "@/components/blocks";
import logo from "@/assets/praxis-ls-logo.webp";

const EVERY_MS = 60_000;

function targetState(t: WatchTarget): "up" | "degraded" | "down" {
  if (t.ok) return "up";
  return t.down_since ? "down" : "degraded";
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

  const restoreCard = (
    <Card title="Restore" about="Brings Praxis LS up on the second server from the newest backup and points praxisls.com at it. It comes with the stand-in update.">
      <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
        <Button variant="primary" disabled>Restore On This Server</Button>
        <span className="muted">Not available yet</span>
      </div>
    </Card>
  );

  return (
    <div className="stack" style={{ gap: 16 }}>
      {only !== "backups" && mainCard}
      {only !== "status" && backupsCard}
      {only !== "status" && testCard}
      {restoreCard}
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

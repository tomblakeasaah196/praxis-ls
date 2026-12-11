/**
 * Settings → Calls → Test Calls: the run's socket events, held until the
 * screen knows which run they belong to.
 *
 * CALL-01 (11/12/2026). The worker picks up step 1's job and sends step 3's
 * live signal a few milliseconds after the job is queued, which is BEFORE the
 * HTTP answer carrying the new run's id reaches this screen. The listener
 * compared the event's run id with a ref that was still empty, dropped the
 * signal as "not my run", and the server's watchdog then failed step 3 with
 * SIGNAL_LOST on every run, while the relay itself worked.
 *
 * So while a run is being started (`expect`), events for an unknown run are
 * held (a few, newest kept); `bind` hands over the ones for the run that was
 * started and drops the rest.
 */
export type RunEvent = { run_id?: string; kind?: string; nonce?: string } | null;

export const EARLY_MAX = 20;

export function createRunInbox(handle: (p: NonNullable<RunEvent> & { run_id: string }) => void) {
  let runId: string | null = null;
  let waiting = false;
  let early: Array<NonNullable<RunEvent> & { run_id: string }> = [];
  return {
    /** A run is being started: hold events until its id is known. */
    expect() {
      runId = null;
      waiting = true;
      early = [];
    },
    /** This screen now follows `id`; held events for it are handled now. */
    bind(id: string | null) {
      runId = id;
      waiting = false;
      const held = early;
      early = [];
      if (id) for (const p of held) if (p.run_id === id) handle(p);
    },
    accept(p: RunEvent) {
      if (!p || typeof p.run_id !== "string" || !p.run_id) return;
      const ev = p as NonNullable<RunEvent> & { run_id: string };
      if (ev.run_id === runId) {
        handle(ev);
      } else if (waiting) {
        early.push(ev);
        if (early.length > EARLY_MAX) early.shift();
      }
    },
    get runId() {
      return runId;
    },
  };
}

/**
 * Sync Now, in a line (faults 188dd4a9 and c96af756, owner's decisions of
 * 17/12/2026).
 *
 * WHY. Sync Now used to read the mailbox inside the request: one of the
 * organisation's 10 database connections held for as long as the mail server
 * took, and every message of a backlog in the API's memory. On 17/12/2026 one
 * person pressed it four times on one mailbox; each press held a connection
 * for over 2 minutes, the four ran side by side, and at 6 GB the server killed
 * the app.
 *
 * NOW. A press puts the mailbox in ONE line shared by every organisation
 * (`mail-sync-now`, concurrency 1 on the worker), so several organisations
 * connecting their mailboxes at once are synced one after the other. A press
 * on a mailbox already in the line joins it rather than adding a second sync
 * (one job id per mailbox). The request answers at once with where the
 * mailbox stands, and the screen asks again until it is done:
 *   waiting   in the line, behind other mailboxes
 *   syncing   being read now
 *   done      finished: `inserted` new, or the `error` that stopped it
 *   none      no Sync Now asked for in the last 10 minutes
 * The every-minute collection is unchanged and still brings anything a
 * batch left (imapSmtp.provider.js reads at most 100 messages at a time).
 */
"use strict";

const { logger } = require("../../../config/logger");

const QUEUE = "mail-sync-now";
/** How long a finished sync's answer is kept for the screen to read. */
const KEEP_S = 600;

const jobIdFor = (meta, id) => `mailsyncnow:${meta.db_name}:${id}`;

function producer() {
  return require("../../../jobs/queue-producer");
}

/** A finished job's answer, in the shape the screen reads. */
function finished(job, state) {
  if (state === "failed") return { state: "done", error: String(job.failedReason || "The sync failed.") };
  return answer(job.returnvalue);
}

/** What the screen is told of a finished sync, wherever it ran: these figures and nothing else it read. */
function answer(result) {
  const r = result || {};
  return {
    state: "done",
    inserted: Number(r.inserted) || 0,
    fetched: Number(r.fetched) || 0,
    ...(r.error ? { error: String(r.error) } : {}),
  };
}

/** Where this mailbox's Sync Now stands. */
async function status(meta, id) {
  const job = await producer().getQueue(QUEUE).getJob(jobIdFor(meta, id));
  if (!job) return { state: "none" };
  const state = await job.getState();
  if (state === "completed" || state === "failed") return finished(job, state);
  if (state === "active") return { state: "syncing" };
  return { state: "waiting" };
}

/**
 * Put the mailbox in the line, or join the sync already there for it, and say
 * where it stands. `inline` runs the sync here instead, and is used only when
 * there is no line to join (a request without tenant meta, or no Redis): the
 * read is in batches, so even then it is bounded.
 */
async function request(meta, id, { inline }) {
  if (!meta || !meta.db_name) return answer(await inline());
  try {
    await producer().enqueue("mail-sync-now", "sync", { tenantMeta: meta, env: "live", connectionId: id }, {
      jobId: jobIdFor(meta, id),
      attempts: 1,
      removeOnComplete: { age: KEEP_S },
      removeOnFail: { age: KEEP_S },
    });
    return await status(meta, id);
  } catch (err) {
    logger.warn({ err, connection: id }, "[mail] Sync Now could not join the line; syncing here");
    return answer(await inline());
  }
}

module.exports = { QUEUE, KEEP_S, jobIdFor, status, request };

/**
 * Is this address nobody's? (fault 28cd5916, 26/12/2026: "An app script failed
 * to load", from a page opened on the server's bare IP address.)
 *
 * Any address that reaches this server is answered with the staff app's page,
 * because a failed registry read must never take a workspace away
 * (host-surface.js). The page's scripts then carry an Origin, and the origin
 * rule in server.js refuses, with 403, every origin that is not ours or an
 * organisation's. So on an address that belongs to nobody the page can never
 * start: that is the rule working, seen by a scanner, not an app that broke.
 *
 * True only when it is PROVEN: the name is not one of ours and the registry
 * answered that no organisation has it. No name, no answer, or an answer that
 * is slow is false, and the caller files the fault.
 */

"use strict";

const { config } = require("../../config/env");
const registry = require("../../services/tenant/registry.service");

/** A report must not wait on a database that hangs. */
const ASK_MS = 3_000;

const hostFrom = (address) => {
  try {
    return new URL(String(address)).hostname.toLowerCase();
  } catch {
    // @silent:parse — not an address, so nothing can be shown about it.
    return "";
  }
};

/** Ours by configuration, known without asking anybody. */
function isOurs(host) {
  const base = String(config.APP_BASE_DOMAIN || "").toLowerCase();
  if (base && (host === base || host.endsWith(`.${base}`))) return true;
  if (host === String(config.PLATFORM_CONSOLE_HOST || "").toLowerCase()) return true;
  if (config.NODE_ENV !== "production" && (host === "localhost" || host === "127.0.0.1")) return true;
  return String(config.CORS_ORIGINS || "").split(",").some((o) => hostFrom(o.trim()) === host);
}

/** @param {string} url the address the page says it was opened on */
async function belongsToNobody(url) {
  const host = hostFrom(url);
  if (!host || isOurs(host)) return false;
  let timer;
  try {
    const late = new Promise((resolve) => {
      timer = setTimeout(resolve, ASK_MS, undefined);
    });
    return (await Promise.race([registry.resolveByHost(host), late])) === null;
  } catch {
    // @silent:teardown — nothing can be shown, so the caller files the fault.
    return false;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { belongsToNobody };

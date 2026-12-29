/**
 * A stored file over HTTP, whole or the slice a Range header asks for (206, and
 * 416 for a range outside it), never reading more than one slice of storage at
 * a time. A video player seeks with it, and a PDF reader opens page 400 of a
 * code of laws without fetching the 399 before it.
 */
"use strict";
const { pipeline } = require("node:stream/promises");
const { logger } = require("../../config/logger");
const storage = require("../../services/storage.service");

/** At most this much per 206: a seek fetches a slice, not the rest of a 100 MB file. */
const SLICE = 8 * 1024 * 1024;

/**
 * The byte range a Range header asks for, clamped to `size`. `null` for no (or an unusable) header,
 * which is answered with the whole file; `"unsatisfiable"` for a range outside it.
 */
function rangeOf(header, size) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  // Several ranges in one request ("bytes=0-1,5-9") are legal and rare; answering the whole file is too.
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start;
  let end;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (suffix === 0) return "unsatisfiable";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || end < start) return "unsatisfiable";
  return { start, end: Math.min(end, start + SLICE - 1) };
}

/** Send a stored part: the whole of it, or the slice a Range asks for. */
async function sendPart(req, res, part) {
  const size = part.size;
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Type", part.type);
  res.setHeader("X-Content-Type-Options", "nosniff");
  // The answer is this reader's: their own browser may keep it, nothing shared may.
  res.setHeader("Cache-Control", "private, max-age=3600");
  const range = rangeOf(req.headers.range, size);
  if (range === "unsatisfiable") {
    res.setHeader("Content-Range", `bytes */${size}`);
    res.status(416).end();
    return;
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;
  if (range) {
    res.status(206);
    res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
  }
  res.setHeader("Content-Length", String(end - start + 1));
  if (req.method === "HEAD") return void res.end();
  const body = await storage.getRange(part.key, start, end);
  try {
    if (Buffer.isBuffer(body)) res.end(body);
    else await pipeline(body, res);
  } catch (err) {
    // A viewer who seeks closes the request mid-slice: that is how players and readers work, not a fault.
    if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE") logger.warn({ err, key: part.key }, "[send-range] stream ended early");
  }
}

module.exports = { rangeOf, sendPart };

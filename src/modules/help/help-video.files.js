"use strict";
/**
 * What a help video's four files must be (doc/HELP_CENTER.md §7.1), checked on what they CONTAIN, never
 * on their names: the MP4 by its `ftyp` box and its length (read from `moov/mvhd`), the captions by
 * `WEBVTT`, the poster by its magic bytes. Pure functions over a `read(start, end)` that returns the
 * bytes start..end inclusive, so the same checks run on a ranged read from either storage driver and on
 * a buffer in a test.
 */

const MB = 1024 * 1024;

/** The four files of a revision, how big each may be, and how each is served. */
const KINDS = Object.freeze({
  video: { max: 100 * MB, type: "video/mp4", part: "video" },
  captions_en: { max: 2 * MB, type: "text/vtt; charset=utf-8", part: "captions-en" },
  captions_fr: { max: 2 * MB, type: "text/vtt; charset=utf-8", part: "captions-fr" },
  poster: { max: 5 * MB, type: null, part: "poster" },
});

/**
 * Each piece is 5 MiB, the last one whatever is left. S3 refuses a smaller part, R2 wants every part
 * but the last the same size, and a 5 MiB request body is under every proxy limit in front of the API.
 */
const PIECE_BYTES = 5 * MB;

/** The file name a kind is stored under: the manifest's own, so a download is named as it was assembled. */
function fileNameOf(manifest, kind) {
  if (kind === "video") return manifest.file;
  if (kind === "captions_en") return manifest.captions.en;
  if (kind === "captions_fr") return manifest.captions.fr;
  return manifest.poster;
}

/** The box at `offset`: { type, size, header } or null past the end. */
async function boxAt(read, offset, total) {
  if (offset + 8 > total) return null;
  const head = await read(offset, Math.min(offset + 15, total - 1));
  let size = head.readUInt32BE(0);
  const type = head.toString("latin1", 4, 8);
  let header = 8;
  if (size === 1) {
    if (head.length < 16) return null;
    size = Number(head.readBigUInt64BE(8));
    header = 16;
  } else if (size === 0) size = total - offset;
  if (size < header) return null;
  return { type, size, header };
}

/**
 * The length of an MP4 in seconds, or a sentence saying why it is not one. Walks the top-level boxes
 * with small ranged reads (a file assembled without `+faststart` keeps `moov` at the end, and that
 * must work too) and reads `mvhd`'s timescale and duration.
 */
async function mp4Duration(read, total) {
  const first = await boxAt(read, 0, total);
  if (!first || first.type !== "ftyp") return { error: "This is not an MP4 file: it does not start with an ftyp box." };
  let offset = 0;
  for (let guard = 0; guard < 1000 && offset < total; guard++) {
    const box = await boxAt(read, offset, total);
    if (!box) break;
    if (box.type === "moov") {
      if (box.size > 32 * MB) return { error: "The MP4's index (moov) is larger than expected." };
      const moov = await read(offset + box.header, offset + box.size - 1);
      let at = 0;
      while (at + 8 <= moov.length) {
        const size = moov.readUInt32BE(at);
        const type = moov.toString("latin1", at + 4, at + 8);
        if (size < 8) break;
        if (type === "mvhd") {
          const v = moov.readUInt8(at + 8);
          const body = at + 12;
          const timescale = v === 1 ? moov.readUInt32BE(body + 16) : moov.readUInt32BE(body + 8);
          const duration = v === 1 ? Number(moov.readBigUInt64BE(body + 20)) : moov.readUInt32BE(body + 12);
          if (!timescale) return { error: "The MP4 has no timescale." };
          return { seconds: duration / timescale };
        }
        at += size;
      }
      return { error: "The MP4 has no movie header (mvhd)." };
    }
    offset += box.size;
  }
  return { error: "The MP4 has no index (moov box): it may be cut short." };
}

/** WebVTT: the first line is WEBVTT (after an optional byte-order mark), alone or followed by a space. */
function isVtt(buf) {
  let b = buf;
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  const head = b.toString("utf8", 0, Math.min(b.length, 10));
  return /^WEBVTT(?:[ \t\r\n]|$)/.test(head);
}

/** The poster's type from its first bytes, or null when it is not a JPEG, PNG or WebP. */
function imageType(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length >= 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/**
 * Check one uploaded file. `{ ok: true, seconds?, type? }` or `{ ok: false, message }`, the message
 * written for the person who dropped the file.
 */
async function checkFile(kind, read, total) {
  if (kind === "video") {
    const r = await mp4Duration(read, total);
    return r.error ? { ok: false, message: r.error } : { ok: true, seconds: r.seconds, type: KINDS.video.type };
  }
  if (kind === "captions_en" || kind === "captions_fr") {
    const head = await read(0, Math.min(total - 1, 63));
    return isVtt(head) ? { ok: true, type: KINDS[kind].type } : { ok: false, message: "This is not a WebVTT file: it must start with WEBVTT. Use the .vtt files assemble wrote, not the .srt." };
  }
  const type = imageType(await read(0, Math.min(total - 1, 15)));
  return type ? { ok: true, type } : { ok: false, message: "The poster must be a JPEG, PNG or WebP picture." };
}

module.exports = { KINDS, PIECE_BYTES, fileNameOf, mp4Duration, isVtt, imageType, checkFile };

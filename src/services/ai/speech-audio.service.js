/**
 * A recording as samples, and samples as a file a speech service takes.
 *
 * The parts of a group call are listened to before they are sent, and only the
 * voice in them goes (modules/smartcomm/smartcomm.call.speech.js). 16 kHz mono
 * is what Whisper and Gemini turn every recording into anyway, and a WAV of it
 * needs no second encoding: two minutes are under 4 MB.
 */
"use strict";

const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const RATE = 16_000;
const DECODE_TIMEOUT_MS = 60_000;

/** Run ffmpeg. Resolves with what it wrote to its output, when `read`. */
function runFfmpeg(args, { timeoutMs, read = false }) {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args, { stdio: ["ignore", read ? "pipe" : "ignore", "pipe"] });
    let err = "";
    const out = [];
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    if (read) child.stdout.on("data", (d) => { out.push(d); });
    child.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`ffmpeg exited ${signal || code}: ${err.trim().split("\n").pop() || "no output"}`));
    });
  });
}

/**
 * The samples of one recording, in step with its own clock: where the container
 * says that time passed and nothing was written, there is silence. From a file
 * and not a pipe, because Safari's MP4 cannot always be read in one direction.
 *
 * @param {Buffer} audio
 * @returns {Promise<Int16Array>} 16 kHz, mono
 */
async function samplesOf(audio, { timeoutMs = DECODE_TIMEOUT_MS } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "praxis-voice-"));
  try {
    const input = path.join(dir, "part.bin");
    await fs.writeFile(input, audio);
    const pcm = await runFfmpeg(
      ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", input,
        "-vn", "-af", "aresample=async=1:first_pts=0", "-ac", "1", "-ar", String(RATE), "-f", "s16le", "pipe:1"],
      { timeoutMs, read: true },
    );
    const samples = new Int16Array(Math.floor(pcm.length / 2));
    for (let i = 0; i < samples.length; i += 1) samples[i] = pcm.readInt16LE(i * 2);
    return samples;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** One WAV file of these stretches of samples, one after another. */
function wavOf(stretches) {
  const bytes = stretches.reduce((n, s) => n + s.length * 2, 0);
  const out = Buffer.alloc(44 + bytes);
  out.write("RIFF", 0, "latin1");
  out.writeUInt32LE(36 + bytes, 4);
  out.write("WAVEfmt ", 8, "latin1");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); // PCM
  out.writeUInt16LE(1, 22); // mono
  out.writeUInt32LE(RATE, 24);
  out.writeUInt32LE(RATE * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36, "latin1");
  out.writeUInt32LE(bytes, 40);
  let at = 44;
  for (const s of stretches) for (let i = 0; i < s.length; i += 1, at += 2) out.writeInt16LE(s[i], at);
  return out;
}

module.exports = { RATE, runFfmpeg, samplesOf, wavOf };

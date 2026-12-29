/**
 * What a thread that opens PDFs with pdfjs needs from the program around it.
 *
 * pdfjs loads @napi-rs/canvas, even to read words only. When the last thread
 * that holds this native module closes, the module is unloaded with it and the
 * whole process dies (a segmentation fault, no error, no exit event): seen on
 * 29/12/2026, a minute after the last file, when the idle thread is stopped.
 * Held once by the main thread, it is never unloaded. Call before the thread
 * starts its first job.
 */
"use strict";

const holdCanvas = () => void require("@napi-rs/canvas");

module.exports = { holdCanvas };

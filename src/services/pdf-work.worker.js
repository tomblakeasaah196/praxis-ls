/**
 * The thread that takes PDFs apart and puts them together (pdf-work.js). One
 * message in, one out.
 */
"use strict";

const { parentPort } = require("worker_threads");

const TASKS = {
  lighten: ({ pdf }) => require("./pdf-lighter").lighten(pdf),
  measure: (input) => require("./pdf-join").measure(input),
  join: (input) => require("./pdf-join").join(input),
  words: (input) => require("./pdf-words").read(input),
};

/** The memory of the finished file goes back with it, instead of a copy. */
const moved = (out) => (out && out.pdf instanceof Uint8Array && out.pdf.byteLength === out.pdf.buffer.byteLength ? [out.pdf.buffer] : []);

parentPort.on("message", ({ id, task, input }) => {
  Promise.resolve()
    .then(() => TASKS[task](input))
    .then((out) => parentPort.postMessage({ id, out }, moved(out)))
    .catch((err) => parentPort.postMessage({ id, error: err.message, code: err.code || null }));
});

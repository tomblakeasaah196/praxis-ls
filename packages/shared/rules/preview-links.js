"use strict";
/**
 * A preview is the document's real PDF (owner, 22/12/2026: what you see is
 * what prints), and a PDF has no elements to click. So the values an editor
 * can jump from (a contract's merged fields, marked `data-field`) are printed
 * as links to this address plus their key: the server prints them
 * (src/services/pdf.service.js) and the page viewer turns them into buttons
 * (client/src/components/pdf-pages.tsx).
 *
 * `.invalid` resolves nowhere, by definition of the name (RFC 2606). The links
 * are in the preview only, never in a file that is downloaded or sent.
 */
exports.FIELD_LINK = "https://field.invalid/";

/**
 * The page a file is shown on when it can only be shown roughly: a Word file
 * the server turned to HTML because it could not turn it to PDF. A white sheet
 * with an A4 page's margins, on a desk, like the real pages beside it
 * (`components/pdf-pages.tsx`), and the caller says the layout is approximate.
 *
 * It fills a sandboxed frame, a separate document that cannot read the app's
 * tokens, so the colours are paper's.
 */
const CSS = `
  body { margin: 0; padding: 24px; background: #ededed; color: #1f2328; word-wrap: break-word;
         font: 14px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { box-sizing: border-box; max-width: 210mm; min-height: 297mm; margin: 0 auto; padding: 20mm;
         background: #fff; box-shadow: 0 1px 3px rgb(0 0 0 / .18), 0 8px 24px rgb(0 0 0 / .12); }
  @media (max-width: 560px) { body { padding: 10px; } main { min-height: 0; padding: 7vw; } }
  h1, h2, h3, h4 { line-height: 1.25; margin: 1.1em 0 .4em; }
  p { margin: .45em 0; }
  table { border-collapse: collapse; margin: .6em 0; font-size: 13px; }
  td, th { border: 1px solid #d0d7de; padding: 3px 8px; vertical-align: top; white-space: pre-wrap; }
  img { max-width: 100%; height: auto; }
  ul, ol { padding-left: 1.4em; }
`;

/** The frame's whole document. `html` was sanitised on the server. */
export const lightPage = (html: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${CSS}</style></head><body><main>${html}</main></body></html>`;

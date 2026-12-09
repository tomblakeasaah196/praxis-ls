"use strict";

/**
 * A Praxis AI draft (the Canvas) as a Word document, in the company's look.
 *
 * The Canvas used to download a `.md` file: a format the people this product
 * serves do not open, carrying none of the company's branding (Help Center
 * audit A21, owner's decision 09/12/2026). This turns the same markdown into a
 * .docx with the logo and company name in the header, headings and table
 * headers in the brand colour, the company's body font, and a footer saying
 * when it was prepared and by whom.
 *
 * The markdown is the subset the assistant writes: headings, paragraphs,
 * bullet and numbered lists, pipe tables, block quotes, rules, and inline
 * bold, italic, code and links. Anything else is printed as its text, never
 * dropped, so a construct this does not know still reaches the document.
 *
 * PURE apart from `Packer`: every input arrives in `context` (resolved by
 * `services/spreadsheet` resolveContext, the same branding the Excel exports
 * use), so the build is testable without a database.
 */

const {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} = require("docx");

const NUMBERED = "praxis-numbered";

/** "#1F6F43" → "1F6F43"; anything unusable → the neutral ink. */
function hex(colour, fallback = "1F2937") {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(colour || "").trim());
  return m ? m[1].toUpperCase() : fallback;
}

/** A family name Word can use: the first of a CSS font stack, unquoted. */
function family(stack, fallback) {
  const first = String(stack || "").split(",")[0].trim().replace(/^["']|["']$/g, "");
  return first || fallback;
}

/**
 * Inline markdown → runs. Bold, italic, code and links; a link keeps its words
 * and drops its address, because a Word reader cannot follow an in-app route.
 */
function runs(text, base = {}) {
  const out = [];
  // One token at a time, left to right: **bold**, *italic* / _italic_, `code`, [words](href).
  const re = /(\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_|`([^`]+)`|\[([^\]]+)\]\(([^)]*)\))/g;
  let last = 0;
  let m;
  const src = String(text || "");
  while ((m = re.exec(src))) {
    if (m.index > last) out.push(new TextRun({ ...base, text: src.slice(last, m.index) }));
    if (m[2] || m[3]) out.push(new TextRun({ ...base, text: m[2] || m[3], bold: true }));
    else if (m[4] || m[5]) out.push(new TextRun({ ...base, text: m[4] || m[5], italics: true }));
    else if (m[6]) out.push(new TextRun({ ...base, text: m[6], font: "Consolas" }));
    else if (m[7]) out.push(new TextRun({ ...base, text: m[7] }));
    last = re.lastIndex;
  }
  if (last < src.length) out.push(new TextRun({ ...base, text: src.slice(last) }));
  return out.length ? out : [new TextRun({ ...base, text: "" })];
}

const cells = (line) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());

const isRule = (line) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line);

function table(lines, brand) {
  const head = cells(lines[0]);
  const body = lines.slice(isRule(lines[1] || "") ? 2 : 1).map(cells);
  const width = head.length;
  const border = { style: BorderStyle.SINGLE, size: 4, color: "D1D5DB" };
  const borders = { top: border, bottom: border, left: border, right: border };
  const row = (values, header) =>
    new TableRow({
      tableHeader: header,
      children: Array.from({ length: width }, (_, i) =>
        new TableCell({
          borders,
          shading: header ? { type: ShadingType.CLEAR, color: "auto", fill: brand.primary } : undefined,
          margins: { top: 60, bottom: 60, left: 100, right: 100 },
          children: [
            new Paragraph({
              children: runs(values[i] ?? "", header ? { bold: true, color: brand.onPrimary } : {}),
            }),
          ],
        }),
      ),
    });
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [row(head, true), ...body.map((r) => row(r, false))],
  });
}

/**
 * Markdown → the document's body blocks.
 *
 * Line-based and forgiving: a list item, a heading or a table starts where its
 * line says it does, and consecutive prose lines join into one paragraph, as
 * markdown itself reads them.
 */
function blocks(markdown, brand) {
  const lines = String(markdown || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let para = [];
  let numbered = 0;

  const flush = () => {
    if (!para.length) return;
    out.push(new Paragraph({ spacing: { after: 160 }, children: runs(para.join(" ")) }));
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      flush();
      continue;
    }

    // A pipe table: this line and the ones after it that also start with "|".
    if (trimmed.startsWith("|")) {
      flush();
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(lines[i++]);
      i--;
      out.push(table(rows, brand));
      out.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      flush();
      const level = heading[1].length;
      out.push(
        new Paragraph({
          heading: level === 1 ? HeadingLevel.HEADING_1 : level === 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3,
          spacing: { before: 240, after: 120 },
          children: runs(heading[2], { color: brand.primary, bold: true }),
        }),
      );
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flush();
      out.push(
        new Paragraph({
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "D1D5DB", space: 1 } },
          spacing: { after: 160 },
          children: [],
        }),
      );
      continue;
    }

    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    if (bullet) {
      flush();
      out.push(
        new Paragraph({
          bullet: { level: Math.min(Math.floor(bullet[1].length / 2), 3) },
          children: runs(bullet[2]),
        }),
      );
      continue;
    }

    const number = /^(\s*)\d+[.)]\s+(.*)$/.exec(line);
    if (number) {
      flush();
      // A new list restarts its numbering: a gap, a heading or a paragraph
      // between two numbered runs makes them two lists, as in markdown.
      const prev = lines[i - 1] === undefined ? "" : lines[i - 1];
      if (!/^\s*\d+[.)]\s+/.test(prev)) numbered += 1;
      out.push(
        new Paragraph({
          numbering: { reference: NUMBERED, level: 0, instance: numbered },
          children: runs(number[2]),
        }),
      );
      continue;
    }

    const quote = /^>\s?(.*)$/.exec(trimmed);
    if (quote) {
      flush();
      out.push(
        new Paragraph({
          indent: { left: 360 },
          border: { left: { style: BorderStyle.SINGLE, size: 12, color: brand.primary, space: 8 } },
          spacing: { after: 120 },
          children: runs(quote[1], { italics: true, color: "4B5563" }),
        }),
      );
      continue;
    }

    para.push(trimmed);
  }
  flush();
  return out;
}

/** "27/07/2026", day first, in the company's own time zone. */
function dayFirst(date, timezone) {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: timezone || "Africa/Douala",
    }).format(date);
  } catch {
    /* @silent:parse an unknown zone falls back to the server's clock */
    return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
  }
}

/**
 * buildCanvasDocument(markdown, context, meta) → Promise<Buffer> of a .docx.
 *
 * `context` is a spreadsheet WorkbookContext (`tenant`, `entity`, `env`,
 * `timezone`, `generatedAt`); `meta.title` heads the document and
 * `meta.askedBy` names who prepared it in the footer.
 */
async function buildCanvasDocument(markdown, context = {}, meta = {}) {
  const tenant = context.tenant || {};
  const brand = {
    primary: hex(tenant.primary, "1F2937"),
    onPrimary: hex(tenant.primaryForeground, "FFFFFF"),
  };
  const body = family(tenant.fontBody, "Calibri");
  const display = family(tenant.fontDisplay, body);
  const company = tenant.name || (context.entity && context.entity.legal_name) || "";
  const title = String(meta.title || "").trim() || "Praxis AI Draft";
  const when = dayFirst(context.generatedAt || new Date(), context.timezone);
  const sandbox = context.env === "sandbox";

  const headerChildren = [];
  const logo = tenant.logo;
  if (logo && logo.base64) {
    headerChildren.push(
      new Paragraph({
        children: [
          new ImageRun({
            type: logo.extension === "jpeg" || logo.extension === "jpg" ? "jpg" : "png",
            data: Buffer.from(logo.base64, "base64"),
            // The cover logo is sized for a 48px row; a page header wants it smaller.
            transformation: { width: Math.round(logo.width * 0.75), height: Math.round(logo.height * 0.75) },
          }),
        ],
      }),
    );
  }
  headerChildren.push(
    new Paragraph({
      border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: brand.primary, space: 4 } },
      children: [
        new TextRun({ text: company, bold: true, color: brand.primary, font: display }),
        // A TEST copy says so on every page, as every other export does.
        ...(sandbox ? [new TextRun({ text: "    TEST SANDBOX", bold: true, color: "B45309" })] : []),
      ],
    }),
  );

  const footer = new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({
            text: `Prepared with Praxis AI${meta.askedBy ? ` for ${meta.askedBy}` : ""} on ${when}. Check the figures before you rely on them.`,
            size: 16,
            color: "6B7280",
          }),
        ],
      }),
    ],
  });

  const doc = new Document({
    creator: company || "Praxis",
    title,
    styles: {
      default: { document: { run: { font: body, size: 22 } } },
      paragraphStyles: [
        { id: "Title", name: "Title", run: { font: display, size: 40, bold: true, color: brand.primary } },
      ],
    },
    numbering: {
      config: [
        {
          reference: NUMBERED,
          levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.START, style: { paragraph: { indent: { left: 480, hanging: 360 } } } }],
        },
      ],
    },
    sections: [
      {
        headers: { default: new Header({ children: headerChildren }) },
        footers: { default: footer },
        children: [
          new Paragraph({ heading: HeadingLevel.TITLE, spacing: { after: 240 }, children: [new TextRun({ text: title })] }),
          ...blocks(markdown, brand),
        ],
      },
    ],
  });

  return Packer.toBuffer(doc);
}

module.exports = { buildCanvasDocument, _internal: { blocks, runs, hex, family, dayFirst } };

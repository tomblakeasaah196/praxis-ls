/** A PDF read a few pages at a time (pdf-source.ts): what is asked for, and what happens when some of it is lost. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ApiError } from "@/lib/api-client";

const { pdf } = vi.hoisted(() => ({ pdf: { transport: null as null | { length: number; requestDataRange: (a: number, b: number) => void; got: Map<number, Uint8Array> } } }));
vi.mock("@/lib/pdfjs", () => ({
  loadPdfjs: async () => ({
    PDFDataRangeTransport: class {
      got = new Map<number, Uint8Array>();
      requestDataRange: (a: number, b: number) => void = () => {};
      constructor(public length: number) {
        pdf.transport = this;
      }
      onDataRange(at: number, bytes: Uint8Array) {
        this.got.set(at, bytes);
      }
    },
    getDocument: () => ({ promise: Promise.resolve({ numPages: 3 }), destroy: vi.fn() }),
  }),
}));
import { openPdf, type Lost, type PdfSource } from "./pdf-source";

const FILE = Uint8Array.from({ length: 100 }, (_, i) => i);
const read = vi.fn(async (from: number, to: number) => FILE.slice(from, to));
const source = (map: Uint8Array | null): PdfSource => ({ kind: "pieces", bytes: FILE.length, read, map: async () => map });
const ask = async (from: number, to: number) => {
  pdf.transport!.requestDataRange(from, to);
  await vi.waitFor(() => expect(pdf.transport!.got.has(from)).toBe(true));
  return [...pdf.transport!.got.get(from)!];
};

beforeEach(() => read.mockClear());

describe("openPdf, in pieces", () => {
  it("gives the file, then its map right after it, and asks the server for the file only", async () => {
    await openPdf(source(Uint8Array.of(200, 201, 202)), vi.fn(), new AbortController().signal);
    expect(pdf.transport!.length).toBe(103);
    expect(await ask(0, 3)).toEqual([0, 1, 2]);
    expect(await ask(98, 103)).toEqual([98, 99, 200, 201, 202]);
    expect(await ask(101, 103)).toEqual([201, 202]);
    expect(read.mock.calls.map(([a, b]) => [a, b])).toEqual([[0, 3], [98, 100]]);
  });

  it("opens without a map, and when the map cannot be read", async () => {
    await openPdf(source(null), vi.fn(), new AbortController().signal);
    expect(pdf.transport!.length).toBe(100);
    await openPdf({ ...source(null), map: async () => { throw new Error("no"); } } as PdfSource, vi.fn(), new AbortController().signal);
    expect(pdf.transport!.length).toBe(100);
  });

  it("says what was lost, and asks for it again when told to", async () => {
    let lost: Lost | null = null;
    await openPdf(source(null), (l) => { lost = l; }, new AbortController().signal);
    read.mockRejectedValueOnce(new ApiError("FORBIDDEN", "Not yours", 403));
    pdf.transport!.requestDataRange(10, 12);
    await vi.waitFor(() => expect(lost).not.toBeNull());
    expect(pdf.transport!.got.has(10)).toBe(false);
    lost!.retry();
    await vi.waitFor(() => expect(pdf.transport!.got.get(10)).toEqual(Uint8Array.of(10, 11)));
    expect(lost).toBeNull();
  });
});

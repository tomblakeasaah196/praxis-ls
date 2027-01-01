/**
 * What the calls behind My Signature give their page, read from the answer the
 * server really sends: `{ data: … }`, which the client opens once for everybody.
 *
 * `previewSeal` opened it a second time, so "Will Be Saved As" said "Something
 * went wrong." under a seal the server had drawn (click test, 01/01/2027). The
 * page's own test replaced the call, and passed.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { previewSeal, setMark, setSeal } from "./my-signature-api";

const asked: string[] = [];
/** An upload the server answers, as `my_signature.controller.js` writes it. */
function answers(status: number, data: unknown) {
  asked.length = 0;
  vi.stubGlobal("XMLHttpRequest", class {
    status = status;
    statusText = "OK";
    responseText = JSON.stringify({ data });
    upload = {};
    onload: (() => void) | null = null;
    open(_method: string, url: string) { asked.push(url); }
    setRequestHeader() {}
    getResponseHeader() { return null; }
    abort() {}
    send() { queueMicrotask(() => this.onload?.()); }
  });
}
const seal = new File([new Uint8Array([137, 80, 78, 71])], "seal.png", { type: "image/png" });

afterEach(() => vi.unstubAllGlobals());

describe("My Signature's uploads", () => {
  it("previews the seal as it will be saved", async () => {
    answers(200, { image: "data:image/png;base64,AAAA", background_removed: true });
    await expect(previewSeal("e-1", seal)).resolves.toEqual({ image: "data:image/png;base64,AAAA", background_removed: true });
    expect(asked[0]).toContain("/tenant/my-signature/seals/e-1/preview");
  });

  it("gives back the mark and the seal it saved", async () => {
    answers(201, { kind: "signature" });
    await expect(setMark("signature", seal, {} as never, "UPLOADED")).resolves.toMatchObject({ kind: "signature" });
    answers(201, { seal_id: "s-1" });
    await expect(setSeal("e-1", seal, {} as never)).resolves.toMatchObject({ seal_id: "s-1" });
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { QUIET_DAYS, errorsApi, resolvedText } from "./errors-api";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("how a closed fault reads", () => {
  it("names the PR whose deploy fixed it", () => {
    expect(resolvedText({ resolved_via: "deploy", resolved_pr: 760 })).toBe("Fixed by PR #760, on its deploy");
    expect(resolvedText({ resolved_via: "deploy", resolved_pr: null })).toBe("Fixed on deploy");
  });

  it("says a quiet fault closed itself after the server's quiet days", () => {
    expect(QUIET_DAYS).toBe(3);
    expect(resolvedText({ resolved_via: "quiet" })).toBe("No new occurrence for 3 days");
    expect(resolvedText({ resolved_via: "service" })).toBe("The paid service answered again");
  });

  it("reads a fault closed before the field existed as closed by hand", () => {
    expect(resolvedText({ resolved_via: null, resolved_by_name: "Ada" })).toBe("By hand, by Ada");
    expect(resolvedText({})).toBe("By hand");
  });
});

describe("Download Fix Brief", () => {
  it("posts the ticked ids in order and keeps the server's file name", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response("# Fix Brief", {
        status: 200,
        headers: { "Content-Disposition": 'attachment; filename="praxis-fix-brief-2026-12-08-15-04.md"' },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const out = await errorsApi.fixBrief(["b", "a"]);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/errors\/brief$/);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ ids: ["b", "a"] });
    expect(out.name).toBe("praxis-fix-brief-2026-12-08-15-04.md");
    expect(out.blob.size).toBe("# Fix Brief".length);
  });

  it("says what the server said when it refuses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "Fault not found: x" } }), { status: 404 }),
      ),
    );
    await expect(errorsApi.fixBrief(["x"])).rejects.toThrow("Fault not found: x");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ops, type SupportContext } from "@/lib/ops-api";
import { TenantTelemetry } from "./Support";

/**
 * The open error count beside a ticket (25/12/2026): a customer with none
 * reads 0, and a count the sweep could not read says so. Leaving the line out,
 * as it did, read as "no errors".
 */
vi.mock("@/lib/ops-api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/ops-api")>();
  return { ...real, ops: { ...real.ops, supportContext: vi.fn() } };
});

type Health = SupportContext["health"];

async function openErrors(health: Health) {
  vi.mocked(ops.supportContext).mockResolvedValue({ health, usage: [], maintenance: [], summary: "Summary" } as unknown as SupportContext);
  render(<TenantTelemetry ticketId="t1" />);
  await screen.findByText("Summary");
  return screen.queryByText("Open errors (24h)")?.nextElementSibling?.textContent ?? null;
}

afterEach(cleanup);

describe("open errors beside a ticket", () => {
  it.each([[0, "0"], [3, "3"], [null, "Not known"]])("a sample with %s reads %s", async (count, text) => {
    expect(await openErrors({ status: "GREEN", error_count_24h: count })).toBe(text);
  });

  it("says nothing for a customer that was never sampled", async () => {
    expect(await openErrors({ status: null, note: "no health sample recorded" })).toBeNull();
  });
});

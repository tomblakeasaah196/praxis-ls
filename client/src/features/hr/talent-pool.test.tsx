/**
 * The talent pool keeps a way to reach somebody, and can be corrected
 * (Empower QA HIR-15, 21). Putting forward is Recruitment's right.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { TalentPoolView } from "./talent-pool";

// The list draws each row twice (a table, and cards for a phone), so a row's
// buttons are looked up as "the first of".

const ENTRY = { talent_pool_id: "p1", full_name: "Ada M.", email: "ada@example.com", phone: null, job_title: "Declarant", skills: "Customs", notes: null, created_at: "2026-12-01T09:00:00Z" };
const writes = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  const page = (rows: unknown[]) => ({ data: rows, total: rows.length, limit: 25, offset: 0, hasMore: false, meta: null });
  return {
    ...base,
    tenantPaged: async (p: string) => page(p.startsWith("/talent-pool") ? [ENTRY] : []),
    tenant: async (p: string, o?: { method?: string }) => {
      if (o?.method) return writes(p, o);
      return base.tenant(p);
    },
  };
});
const may = vi.hoisted(() => ({ consider: true }));
vi.mock("@/lib/route-access", async (orig) => ({
  ...(await orig<typeof import("@/lib/route-access")>()),
  useCan: (module: string) => () => (module === "MOD-11" ? may.consider : true),
}));
vi.mock("@/app/auth/auth-context", async () => authContextMock());

beforeEach(() => {
  writes.mockReset().mockResolvedValue({});
  may.consider = true;
});

/** Consider is on the row; the rest is behind its three dots. */
const choose = async (act: string) => {
  await userEvent.click((await screen.findAllByRole("button", { name: "Actions for Ada M." }))[0]);
  await userEvent.click(await screen.findByRole("menuitem", { name: act }));
};

describe("people added by hand", () => {
  it("carry one button, Consider, and the dots", async () => {
    renderScreen(<TalentPoolView />, {});
    await screen.findAllByRole("button", { name: "Consider" });
    for (const gone of ["Edit", "Remove"]) expect(screen.queryByRole("button", { name: gone })).toBeNull();
  });

  it("can be corrected, email and phone included", async () => {
    renderScreen(<TalentPoolView />, {});
    await choose("Edit");
    expect(await screen.findByRole("textbox", { name: "Email" })).toHaveValue("ada@example.com");
    await userEvent.type(screen.getByRole("textbox", { name: "Phone" }), "+237600000000");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes).toHaveBeenCalledWith("/talent-pool/p1", { method: "PATCH", body: expect.objectContaining({ phone: "+237600000000", job_title: "Declarant" }) }),
    );
  });

  it("leave the list only after asking", async () => {
    renderScreen(<TalentPoolView />, {});
    await choose("Remove");
    expect(writes).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Remove from Pool" }));
    await waitFor(() => expect(writes).toHaveBeenCalledWith("/talent-pool/p1", { method: "DELETE" }));
  });

  it("are not offered to a role by somebody without the right to recruit", async () => {
    may.consider = false;
    renderScreen(<TalentPoolView />, {});
    await screen.findAllByRole("button", { name: "Actions for Ada M." });
    expect(screen.queryByRole("button", { name: "Consider" })).not.toBeInTheDocument();
  });
});

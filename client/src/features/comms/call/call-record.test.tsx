/** A link to a call that leads nowhere is said in words, not in the server's. */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ApiError } from "@/lib/api-client";

const getCall = vi.fn();
vi.mock("@/lib/smartcomm-api", async (real) => ({ ...(await real<object>()), getCall: (id: string) => getCall(id) }));

import { CallRecord } from "./call-record";

describe("the page of a call", () => {
  it.each([["an address that is not one", 422, "Invalid path parameters"], ["a call that is gone", 404, "Not found"]])(
    "says what to do with %s",
    async (_what, status, said) => {
      getCall.mockRejectedValueOnce(new ApiError("X", said, status));
      render(<MemoryRouter><CallRecord callId="xyz" variant="page" /></MemoryRouter>);
      expect(await screen.findByText("Nothing has this address. Check the link, or open the record from its list.")).toBeInTheDocument();
      expect(screen.queryByText(said)).not.toBeInTheDocument();
    },
  );
});

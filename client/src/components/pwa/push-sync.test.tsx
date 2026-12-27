/**
 * The device is registered for whoever is signed in (SUP-1): not before the sign-in,
 * where the server answers 401, and again when somebody else signs in on it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

const sync = vi.hoisted(() => vi.fn(async () => "synced"));
const auth = vi.hoisted(() => ({ current: { status: "anon", user: null } as { status: string; user: { user_id: string } | null } }));
vi.mock("@/lib/push-sync", () => ({ syncPushSubscription: sync }));
vi.mock("@/app/auth/auth-context", () => ({ useAuth: () => auth.current }));

import { PushSync } from "./push-sync";

const as = (status: string, user_id?: string) => {
  auth.current = { status, user: user_id ? { user_id } : null };
};

beforeEach(() => sync.mockClear());

describe("PushSync", () => {
  it("asks nothing before the sign-in, then registers the device for that person, once", () => {
    as("anon");
    const { rerender } = render(<PushSync />);
    expect(sync).not.toHaveBeenCalled();
    as("authed", "u1");
    rerender(<PushSync />);
    rerender(<PushSync />);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("registers it again for the next person who signs in on it", () => {
    as("authed", "u1");
    const { rerender } = render(<PushSync />);
    as("anon");
    rerender(<PushSync />);
    as("authed", "u2");
    rerender(<PushSync />);
    expect(sync).toHaveBeenCalledTimes(2);
  });
});

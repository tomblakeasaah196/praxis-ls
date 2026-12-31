/** What keeps a minimised call from shrinking to its button (call-needs-me.ts). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const S = vi.hoisted(() => ({ call: {} as Record<string, unknown>, group: {} as Record<string, unknown>, shown: { group: {}, pair: {} } as Record<string, Record<string, unknown>>, can: true }));
vi.mock("./call-session", () => ({ useCall: () => S.call }));
vi.mock("./group-session", () => ({ groupShow: "group", useGroupPart: (part: (s: unknown) => unknown) => part(S.group) }));
vi.mock("./pair-show", () => ({ pairShow: "pair" }));
vi.mock("./group-show", () => ({ useShown: (show: string) => S.shown[show] }));
vi.mock("./screen-capture", () => ({ canShow: () => S.can }));

import { useNeedsMe } from "./call-needs-me";
const needs = (group: boolean) => renderHook(() => useNeedsMe(group)).result.current;

beforeEach(() => {
  S.call = { phase: "in_call", waitingCaller: null, parked: null, hold: null, micNeedsTap: false };
  S.group = { phase: "in_call", invite: null, cut: null, micNeedsTap: false, audioBlocked: false };
  S.shown = { group: { mine: null, lost: false }, pair: { mine: null, lost: false } };
  S.can = true;
});

describe("what waits for this person", () => {
  it("a call where nothing does", () => {
    expect([needs(true), needs(false)]).toEqual([false, false]);
  });

  it.each([["a group", true, "group"], ["a call of two", false, "pair"]] as const)("my own screen in %s: while it is shared, and when it was lost", (_what, group, own) => {
    S.shown[own] = { mine: "page", lost: false };
    expect([needs(group), needs(!group)]).toEqual([true, false]);
    S.shown[own] = { mine: null, lost: true };
    expect([needs(group), needs(!group)]).toEqual([true, false]);
    // A phone offers no sharing, so there is nothing to press.
    S.can = false;
    expect(needs(group)).toBe(false);
  });

  it("a call of two: somebody else calls, or the microphone needs a press", () => {
    S.call = { ...S.call, waitingCaller: { name: "Bruno" } };
    expect(needs(false)).toBe(true);
    S.call = { ...S.call, parked: { name: "Chi" } };
    expect(needs(false)).toBe(false);
    S.call = { ...S.call, hold: { me: true }, micNeedsTap: true };
    expect(needs(false)).toBe(true);
  });

  it("a group: its microphone or its sound needs a press, or another group calls", () => {
    for (const what of [{ micNeedsTap: true }, { audioBlocked: true }, { invite: { callId: "g2" } }]) {
      S.group = { phase: "in_call", invite: null, cut: null, micNeedsTap: false, audioBlocked: false, ...what };
      expect(needs(true)).toBe(true);
    }
  });
});

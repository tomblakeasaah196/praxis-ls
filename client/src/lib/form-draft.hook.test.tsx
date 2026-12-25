/**
 * The hook half of form drafts: when a draft is offered back, and when one is
 * written at all (E2E-51: a costing's draft was kept and never offered,
 * because its record loads after the screen does).
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readDraft, saveDraft, useFormDraft } from "./form-draft";

type V = { lines: string[] };
type P = { key?: string; values: V; enabled?: boolean; changed?: boolean; label?: string };
const hook = (initialProps: P) =>
  renderHook((p: P) => useFormDraft<V>({ key: "costing:1", ...p }), { initialProps });
const later = () => act(() => void vi.advanceTimersByTime(1000));
const hide = () => {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});

describe("useFormDraft", () => {
  it("offers the draft once the record has loaded, not only on mount", () => {
    saveDraft("costing:1", { lines: ["Freight"] });
    const h = hook({ values: { lines: [] }, enabled: false });
    expect(h.result.current.pending).toBeNull();
    h.rerender({ values: { lines: ["Stored"] }, enabled: true });
    expect(h.result.current.pending?.values).toEqual({ lines: ["Freight"] });
  });

  it("looks again when the screen moves to another record", () => {
    saveDraft("costing:2", { lines: ["Handling"] });
    const h = hook({ values: { lines: ["Stored"] }, enabled: true });
    expect(h.result.current.pending).toBeNull();
    h.rerender({ key: "costing:2", values: { lines: ["Other"] }, enabled: true });
    expect(h.result.current.pending?.values).toEqual({ lines: ["Handling"] });
  });

  it("keeps what is typed, and nothing of a screen that matches what is stored", () => {
    const h = hook({ values: { lines: ["Stored"] }, enabled: true, changed: false });
    h.rerender({ values: { lines: ["Reloaded"] }, enabled: true, changed: false });
    later();
    expect(readDraft("costing:1")).toBeNull();
    h.rerender({ values: { lines: ["Typed"] }, enabled: true, changed: true });
    later();
    expect(readDraft<V>("costing:1")?.values).toEqual({ lines: ["Typed"] });
  });

  it("a tab put away untouched leaves no draft; one put away mid-typing does", () => {
    const h = hook({ values: { lines: ["Stored"] }, enabled: true });
    act(hide);
    expect(readDraft("costing:1")).toBeNull();
    h.rerender({ values: { lines: ["Typed"] }, enabled: true });
    act(hide);
    expect(readDraft<V>("costing:1")?.values).toEqual({ lines: ["Typed"] });
  });

  it("pressing EN/FR over an open form renames its draft, and is not typing", () => {
    const values = { lines: ["Stored"] };
    const h = hook({ values, label: "Corporate entity" });
    h.rerender({ values, label: "Entité juridique" });
    later();
    act(hide);
    expect(readDraft("costing:1")).toBeNull();
    h.rerender({ values: { lines: ["Typed"] }, label: "Entité juridique" });
    later();
    expect(readDraft("costing:1")?.label).toBe("Entité juridique");
  });

  it("a save drops the draft, and putting the tab away afterwards does not bring it back", () => {
    const h = hook({ values: { lines: ["Stored"] }, enabled: true });
    h.rerender({ values: { lines: ["Typed"] }, enabled: true });
    later();
    act(() => h.result.current.clear());
    act(hide);
    expect(readDraft("costing:1")).toBeNull();
  });
});

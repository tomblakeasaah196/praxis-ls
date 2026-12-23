import { describe, it, expect } from "vitest";
import { StrictMode, useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { useSeedOnOpen } from "./use-seed-on-open";

function Form({ open, record }: { open: boolean; record: { id: string; name: string } | null }) {
  const [name, setName] = useState("");
  useSeedOnOpen(open && Boolean(record), record?.id, () => setName(record?.name ?? ""));
  return open ? <input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} /> : null;
}
const box = () => screen.getByLabelText("Name");

describe("useSeedOnOpen", () => {
  it("fills the form when it opens, and leaves it alone when the record comes back as a new object", () => {
    const { rerender } = render(<StrictMode><Form open record={{ id: "a", name: "Acme" }} /></StrictMode>);
    expect(box()).toHaveValue("Acme");
    fireEvent.change(box(), { target: { value: "Acme Ltd" } });
    rerender(<StrictMode><Form open record={{ id: "a", name: "Acme" }} /></StrictMode>);
    expect(box()).toHaveValue("Acme Ltd");
    rerender(<StrictMode><Form open record={{ id: "a", name: "Changed elsewhere" }} /></StrictMode>);
    expect(box()).toHaveValue("Acme Ltd");
  });

  it("seeds again for another record, and for the next opening", () => {
    const { rerender } = render(<Form open record={{ id: "a", name: "Acme" }} />);
    fireEvent.change(box(), { target: { value: "typed" } });
    rerender(<Form open record={{ id: "b", name: "Bravo" }} />);
    expect(box()).toHaveValue("Bravo");
    fireEvent.change(box(), { target: { value: "typed" } });
    rerender(<Form open={false} record={{ id: "b", name: "Bravo" }} />);
    rerender(<Form open record={{ id: "b", name: "Bravo" }} />);
    expect(box()).toHaveValue("Bravo");
  });

  it("waits for a record that is still loading", () => {
    const { rerender } = render(<Form open record={null} />);
    expect(box()).toHaveValue("");
    rerender(<Form open record={{ id: "a", name: "Acme" }} />);
    expect(box()).toHaveValue("Acme");
  });
});

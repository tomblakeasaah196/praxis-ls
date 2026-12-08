/**
 * THE READER BEHIND check:access's THIRD HALF.
 *
 * `scripts/access-writes.mjs` decides what a write control is and whether it
 * asks for its grant. A gate whose reader drifts passes everything, so each
 * shape it is meant to see is pinned here on a snippet, both ways.
 */
import { describe, it, expect } from "vitest";
// @ts-expect-error: a plain .mjs gate script, read for its one export
import { writeControls } from "../../scripts/access-writes.mjs";

type Found = { line: number; label: string; asks: boolean };
const read = (src: string): Found[] => writeControls(src, "x.tsx");
const open = (src: string) => read(src).filter((f) => !f.asks).map((f) => f.label);

describe("access-writes: what is a write control", () => {
  it("reads a Button's words, through tr()", () => {
    expect(open(`const A = () => <Button onClick={x}>{tr("Deactivate")}</Button>;`)).toEqual(["Deactivate"]);
  });

  it("reads an icon-only control by its accessible name", () => {
    expect(open(`const A = () => <IconButton aria-label={tr("Delete line")} onClick={x} />;`)).toEqual([
      "Delete line",
    ]);
  });

  it("reads a menu entry and an action-list object", () => {
    expect(open(`const A = () => <DropdownItem onSelect={x}>Edit</DropdownItem>;`)).toEqual(["Edit"]);
    expect(open(`const items = [{ label: "Archive", onClick: x }];`)).toEqual(["Archive"]);
  });

  it("does not read a read: Export, Print, Download, Close", () => {
    expect(
      open(`const A = () => <>
        <Button>Export</Button><Button>Print</Button><Button>Download PDF</Button><Button>Close</Button>
      </>;`),
    ).toEqual([]);
  });

  it("does not read a form's own buttons: the form's opener is where the question is", () => {
    expect(
      open(`const A = () => <form onSubmit={s}><Button onClick={add}>Add line</Button><Button type="submit">Create</Button></form>;`),
    ).toEqual([]);
    expect(open(`const A = () => <Dialog footer={<Button onClick={go}>Send</Button>} />;`)).toEqual([]);
  });

  it("holds a status bar whose items are not filtered", () => {
    expect(open(`const A = () => <TransitionButtons items={TRANSITIONS[s]} />;`)).toEqual(["Status change"]);
    expect(open(`const A = () => <TransitionButtons items={TRANSITIONS[s].filter(mayMove)} />;`)).toEqual([]);
  });
});

describe("access-writes: what counts as asking", () => {
  it("a can() && in front of it", () => {
    expect(open(`function A() { const can = useCan("MOD-1"); return <>{can("edit") && <Button>Edit</Button>}</>; }`)).toEqual([]);
  });

  it("a ternary, or a canX prop handed down by the parent", () => {
    expect(open(`const A = ({ canEdit }) => (canEdit ? <Button>Edit</Button> : null);`)).toEqual([]);
  });

  it("an early return on the grant", () => {
    expect(
      open(`function A() { const can = useCan("MOD-1"); if (!can("edit")) return null; return <Button>Delete</Button>; }`),
    ).toEqual([]);
  });

  it("a filter over an action list, or a hidden: on the entry", () => {
    expect(open(`const items = [{ label: "Delete", onClick: x }].filter((i) => can("delete"));`)).toEqual([]);
    expect(open(`const items = [{ label: "Delete", onClick: x, hidden: !can("delete") }];`)).toEqual([]);
  });

  it("a component of the same file drawn only behind a guard", () => {
    expect(
      open(`function Row() { return <Button>Deactivate</Button>; }
            function Page() { const can = useCan("MOD-1"); return <>{can("edit") && <Row />}</>; }`),
    ).toEqual([]);
  });

  it("but not one that is also drawn without it", () => {
    expect(
      open(`function Row() { return <Button>Deactivate</Button>; }
            function Page() { const can = useCan("MOD-1"); return <>{can("edit") && <Row />}<Row /></>; }`),
    ).toEqual(["Deactivate"]);
  });

  it("an unrelated condition is not asking", () => {
    expect(open(`const A = ({ r }) => <>{r.active && <Button>Deactivate</Button>}</>;`)).toEqual(["Deactivate"]);
  });

  it("@access:open with a reason, and only with one", () => {
    expect(
      open(`const A = () => (<>
        {/* @access:open your own passkey, no module gates it */}
        <Button>Remove</Button>
      </>);`),
    ).toEqual([]);
    expect(
      open(`const A = () => (<>
        {/* @access:open */}
        <Button>Remove</Button>
      </>);`),
    ).toEqual(["Remove"]);
  });
});

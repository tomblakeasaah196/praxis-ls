/**
 * The clauses of a contract, or of a company's wording for one kind (14830).
 *
 * One list, two screens: the contract editor (this contract's wording) and
 * Contracts › Configure (what every new contract of a kind starts from). Each
 * clause opens in place, one at a time, so there is only ever one rich text
 * editor mounted however long the contract is.
 *
 * What a person can do to a clause follows from what it is:
 *
 *   · a STATUTORY clause (one the Labour Code expects in the contract) can be
 *     reworded but not left out. The tick is disabled, and the pill says why.
 *   · a standard clause can be reworded, left out, and put back to the
 *     standard wording.
 *   · a CUSTOM clause, added here, can be removed.
 *
 * A clause that does not apply to this contract (a fixed-term renewal clause
 * on an open-ended one, the non-compete with no area) still shows, greyed, so
 * the person sees it was considered rather than lost.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import type { ContractClauseState, ContractFieldDef } from "@/lib/hr-api";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownItem, DropdownLabel, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { ChevronIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { useConfirm } from "@/components/ui/use-confirm";
import { ContractTextEditor } from "./contract-text-editor";
import { useContractEditor } from "./use-contract-editor";
import { GROUP_LABEL, GROUP_ORDER, fieldName } from "./contract-vocab";

/** Whether a clause has moved from the standard wording, as the server judges it. */
const differs = (c: ContractClauseState) =>
  c.custom || !c.standard || c.standard.title !== c.title || c.standard.body !== c.body || c.enabled === false;

/** The Insert Field menu: every field the wording may name, by group. */
export function InsertFieldMenu({
  catalog,
  onInsert,
  disabled,
}: {
  catalog: ContractFieldDef[];
  onInsert: (key: string) => void;
  disabled?: boolean;
}) {
  const groups = React.useMemo(
    () =>
      GROUP_ORDER.map((g) => ({ g, rows: catalog.filter((f) => f.group === g) })).filter((x) => x.rows.length),
    [catalog],
  );
  return (
    <DropdownMenu
      align="start"
      className="max-h-80 overflow-y-auto"
      trigger={
        <button
          type="button"
          disabled={disabled}
          className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-semibold text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          {tr("Insert Field")}
          <ChevronIcon width={12} height={12} />
        </button>
      }
    >
      {groups.map(({ g, rows }, i) => (
        <React.Fragment key={g}>
          {i > 0 && <DropdownSeparator />}
          <DropdownLabel>{tr(GROUP_LABEL[g] || g)}</DropdownLabel>
          {rows.map((f) => (
            <DropdownItem key={f.key} onSelect={() => onInsert(f.key)}>
              <span className="min-w-0 flex-1 truncate">{fieldName(f, f.key)}</span>
              <span className="num shrink-0 text-xs text-muted-foreground">{`{${f.key}}`}</span>
            </DropdownItem>
          ))}
        </React.Fragment>
      ))}
    </DropdownMenu>
  );
}

/** One clause's body, in its own editor. Mounted only while the clause is open. */
function ClauseBody({
  clause,
  catalog,
  readOnly,
  onBody,
}: {
  clause: ContractClauseState;
  catalog: ContractFieldDef[];
  readOnly: boolean;
  onBody: (md: string) => void;
}) {
  const byKey = React.useMemo(() => new Map(catalog.map((f) => [f.key, f])), [catalog]);
  const editor = useContractEditor({
    initialMd: clause.body,
    editable: !readOnly,
    onChange: onBody,
    mode: "clause",
    tokenLabel: (key) => (byKey.has(key) ? fieldName(byKey.get(key), key) : null),
    placeholder: tr("Write the clause here."),
    ariaLabel: tv("{{title}} wording", { title: clause.title || tr("Clause") }),
  });
  return (
    <ContractTextEditor
      editor={editor}
      readOnly={readOnly}
      mode="clause"
      className="min-h-[9rem]"
      tools={
        !readOnly && (
          <InsertFieldMenu
            catalog={catalog}
            onInsert={(key) => editor?.chain().focus().insertContent(`{${key}}`).run()}
          />
        )
      }
    />
  );
}

export function ClauseList({
  clauses,
  onChange,
  catalog,
  readOnly = false,
  open,
  onOpen,
}: {
  clauses: ContractClauseState[];
  onChange: (next: ContractClauseState[]) => void;
  catalog: ContractFieldDef[];
  readOnly?: boolean;
  /** The clause that is open, by key. Lifted so the preview can open one. */
  open: string | null;
  onOpen: (key: string | null) => void;
}) {
  const [confirm, confirmUi] = useConfirm();

  const patch = (key: string, change: Partial<ContractClauseState>) =>
    onChange(
      clauses.map((c) => {
        if (c.key !== key) return c;
        const next = { ...c, ...change };
        return { ...next, changed: differs(next) };
      }),
    );

  const move = (index: number, delta: number) => {
    const to = index + delta;
    if (to < 0 || to >= clauses.length) return;
    const next = clauses.slice();
    const [row] = next.splice(index, 1);
    next.splice(to, 0, row);
    onChange(next);
  };

  async function restore(c: ContractClauseState) {
    if (!c.standard) return;
    const ok = await confirm({
      title: tr("Restore the standard wording?"),
      body: tr("What was written in this clause is replaced by the standard text."),
      confirmLabel: tr("Restore Standard"),
      cancelLabel: tr("Cancel"),
    });
    if (!ok) return;
    // Closed first: the open editor read its text once, at mount, and would
    // keep showing the old wording over the restored one.
    onOpen(null);
    patch(c.key, { title: c.standard.title, body: c.standard.body, enabled: true });
  }

  async function remove(c: ContractClauseState) {
    const ok = await confirm({
      title: tv("Remove {{title}}?", { title: c.title || tr("this clause") }),
      body: tr("The clause and its wording are taken out of this document."),
      confirmLabel: tr("Remove Clause"),
      cancelLabel: tr("Cancel"),
      destructive: true,
    });
    if (!ok) return;
    if (open === c.key) onOpen(null);
    onChange(clauses.filter((x) => x.key !== c.key));
  }

  function add() {
    const key = `custom_${Date.now().toString(36)}`;
    onChange([
      ...clauses,
      {
        key,
        title: tr("New Clause"),
        body: "",
        enabled: true,
        statutory: false,
        custom: true,
        changed: true,
        standard: null,
      },
    ]);
    onOpen(key);
  }

  let number = 0;
  return (
    <div className="flex flex-col gap-2">
      {clauses.map((c, i) => {
        const prints = c.enabled !== false && c.applies !== false;
        if (prints) number += 1;
        const isOpen = open === c.key;
        return (
          <div
            key={c.key}
            data-clause={c.key}
            className={cn("rounded-lg border bg-card", isOpen && "ring-1 ring-ring")}
          >
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => onOpen(isOpen ? null : c.key)}
              className="flex w-full items-center gap-3 px-3 py-2.5 text-left"
            >
              <span className="num w-6 shrink-0 text-right text-xs text-muted-foreground">
                {prints ? number : ""}
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-sm font-medium",
                  !prints && "text-muted-foreground line-through decoration-1",
                )}
              >
                {c.title || tr("Untitled Clause")}
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {c.statutory && <Pill tone="blue">{trc("Statutory", "clause")}</Pill>}
                {c.custom ? (
                  <Pill tone="orange">{tr("Custom")}</Pill>
                ) : (
                  c.changed && c.enabled !== false && <Pill tone="warn">{tr("Changed")}</Pill>
                )}
                {c.enabled === false && <Pill tone="mute">{tr("Left Out")}</Pill>}
                {c.enabled !== false && c.applies === false && <Pill tone="mute">{tr("Does Not Apply")}</Pill>}
                <ChevronIcon className={cn("text-muted-foreground transition-transform", isOpen && "rotate-180")} />
              </span>
            </button>

            {isOpen && (
              <div className="flex flex-col gap-3 border-t px-3 pb-3 pt-3">
                <Field label={tr("Clause Title")}>
                  <Input
                    value={c.title}
                    disabled={readOnly}
                    maxLength={200}
                    onChange={(e) => patch(c.key, { title: e.target.value })}
                  />
                </Field>
                <ClauseBody
                  key={`${c.key}:${readOnly}`}
                  clause={c}
                  catalog={catalog}
                  readOnly={readOnly}
                  onBody={(md) => patch(c.key, { body: md })}
                />
                {!readOnly && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Checkbox
                      checked={c.enabled !== false}
                      disabled={c.statutory}
                      onCheckedChange={(on) => patch(c.key, { enabled: on })}
                      label={tr("Include in the Document")}
                      about={
                        c.statutory
                          ? tr("The Labour Code expects this clause in the contract, so it cannot be left out. Its wording can still be changed.")
                          : undefined
                      }
                    />
                    <span className="ml-auto flex flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={null}
                        disabled={i === 0}
                        aria-label={tr("Move Up")}
                        title={tr("Move Up")}
                        onClick={() => move(i, -1)}
                      >
                        <ChevronIcon className="rotate-180" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={null}
                        disabled={i === clauses.length - 1}
                        aria-label={tr("Move Down")}
                        title={tr("Move Down")}
                        onClick={() => move(i, 1)}
                      >
                        <ChevronIcon />
                      </Button>
                      {c.standard && c.changed && !c.custom && (
                        <Button size="sm" variant="outline" icon={null} onClick={() => void restore(c)}>
                          {tr("Restore Standard")}
                        </Button>
                      )}
                      {c.custom && (
                        <Button size="sm" variant="outline" onClick={() => void remove(c)}>
                          {tr("Remove Clause")}
                        </Button>
                      )}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
      {!readOnly && (
        <div>
          <Button size="sm" variant="outline" onClick={add}>
            {tr("Add Clause")}
          </Button>
        </div>
      )}
      {confirmUi}
    </div>
  );
}

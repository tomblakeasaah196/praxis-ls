/**
 * The option list behind a SELECT field: bonded status, charging basis, whatever
 * a company asks of its own. The customs regimes, the Incoterms and the weight
 * units are one list for every service since 16412: they are only shown here, with
 * the way to Operating Standards, where they are kept.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 *
 * These lists were seeded once (9092) and there was no way to change them without
 * a migration. The Details tab could rename a field, retag its meaning, mark it
 * required and retire it — but not touch the eleven values the dropdown actually
 * offers. So "we need DDP added" or "we don't use EX2" was a code change, which
 * for reference data that a customs department revises is the wrong shape
 * entirely.
 *
 * It also closed a hole in the tab beside it: `NewFieldForm` offered `SELECT` in
 * its type list and sent no options, and the server refuses a SELECT with an empty
 * list — so adding one always 422'd. A new SELECT now collects its options here
 * before it is created.
 *
 * ── WHAT A VALUE IS, AND WHY IT IS NOT THE LABEL ────────────────────────────
 *
 * `value` is what gets STORED on every file, cited by every document and grouped
 * by in every report. `label_fr`/`label_en` are what a person reads. They are
 * separate because a label is translated and rewritten, and a stored code must
 * not be: renaming "IM4 (Home Use)" to "IM4 (Mise à la consommation)" must not
 * silently orphan four years of files filed under the old string.
 *
 * That is also why an existing value is EDITABLE BUT WARNED ABOUT rather than
 * frozen. Freezing it would mean a typo in a seeded code could never be corrected;
 * leaving it silent would mean a rename looks free. The warning names the
 * consequence and the operator decides.
 *
 * ── VERSIONING ──────────────────────────────────────────────────────────────
 *
 * Nothing here writes to a published form. On a live version the dialog is a
 * read-only list, which is worth having on its own — "what regimes does this
 * service actually offer?" is a question people ask far more often than they
 * change the answer.
 */
import * as React from "react";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import type { DictRefKind } from "@/lib/masterdata-api";
import type { FieldOption } from "@/lib/operations-api";
import {
  nextKey,
  optionProblems,
  toDraft,
  toWireOptions,
  type DraftOption,
} from "./field-options";
import { STANDARD_LISTS, standardListPath } from "./operating-standards-lists";
import { tr, trx, tv, tn } from "@/lib/i18n";

export function FieldOptionsDialog({
  open,
  onClose,
  onSave,
  fieldLabel,
  fieldKey,
  options,
  editable,
  shared = null,
  busy,
}: {
  open: boolean;
  onClose: () => void;
  /** Commits the list. Not called when the version is live. */
  onSave: (options: FieldOption[]) => void;
  fieldLabel: string;
  fieldKey: string;
  options: FieldOption[];
  /** False on a published version — the dialog becomes a read-only list. */
  editable: boolean;
  /** One list for every service, kept in Operating Standards: only shown here. */
  shared?: DictRefKind | null;
  busy?: boolean;
}) {
  const list = shared ? STANDARD_LISTS.find((l) => l.kind === shared) : undefined;
  const [rows, setRows] = React.useState<DraftOption[]>(() => toDraft(options));

  // Reset whenever it opens, so cancelling really discards and reopening does not
  // resume somebody else's half-finished edit.
  React.useEffect(() => {
    if (!open) return;
    setRows(toDraft(options));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // An example is shown only where it fits the field (FIL-04): an Incoterm under
  // "Weight Unit" reads as if that were what to type.
  const incoterms = /incoterm/i.test(fieldKey);
  const wire = toWireOptions(rows);
  const problems = optionProblems(wire);

  /** A row that existed when the dialog opened and whose value has since changed.
   *  Those are the ones that orphan stored data. */
  const changedValues = rows.filter(
    (r) =>
      r._original !== undefined && r._original !== String(r.value || "").trim(),
  );

  const patch = (i: number, next: Partial<DraftOption>) =>
    setRows((s) => s.map((r, j) => (j === i ? { ...r, ...next } : r)));

  const move = (i: number, delta: number) =>
    setRows((s) => {
      const j = i + delta;
      if (j < 0 || j >= s.length) return s;
      const out = [...s];
      [out[i], out[j]] = [out[j], out[i]];
      return out;
    });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={tv("Options: {{fieldLabel}}", { fieldLabel })}
      description={
        shared
          ? tr("One list for every service. Add to it in Operating Standards.")
          : editable
          ? tr("The value is stored on every file and printed on every document. The labels are what people read.")
          : tr("This version is live, so the list is read-only. Create a new version to change it.")
      }
      footer={
        editable ? (
          <div className="flex gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              disabled={busy}
            >
              {tr("Cancel")}
            </Button>
            <Button
              type="button"
              loading={busy}
              disabled={problems.length > 0 || busy}
              onClick={() => onSave(wire)}
            >
              {tn(wire.length, "Save {{n}} option", "Save {{n}} options")}
            </Button>
          </div>
        ) : (
          <Button type="button" variant="outline" onClick={onClose}>
            {tr("Close")}
          </Button>
        )
      }
    >
      <div className="space-y-3">
        {list && (
          <p className="text-sm">
            <AccessLink className="text-primary-ink underline" to={standardListPath(list.tab)}>
              {tv("Open {{list}} in Operating Standards", { list: tr(list.label) })}
            </AccessLink>
          </p>
        )}
        <p className="micro text-muted-foreground">
          {trx("Field key {{key}}. The dropdown shows the options in this order.", {
            key: <span className="num font-semibold">{fieldKey}</span>,
          })}
        </p>

        {!rows.length && (
          <p className="text-sm text-muted-foreground">{tr("No options yet.")}</p>
        )}

        {rows.length > 0 && (
          <ul className="m-0 list-none space-y-2 p-0">
            {rows.map((row, i) => (
              <li key={row._key}>
                {/*
                  The group is an inner DIV, not the <li> itself. `role="group"` is
                  not an allowed role on a list item — it takes the element out of
                  the list, so the <ul> is left with children that are not listitems
                  and axe fails it (aria-allowed-role). The row still names itself,
                  which is the point: three inputs each labelled only "Value",
                  "Label (English)", "Label (French)", eleven times over, gives a
                  screen-reader user no way to know WHICH option they are editing.
                */}
                <div
                  role="group"
                  aria-label={(row.value ? tv("Option {{i}}: {{value}}", { i: i + 1, value: row.value }) : tv("Option {{i}}", { i: i + 1 }))}
                  className="grid gap-2 rounded-md border border-border p-2 sm:grid-cols-12"
                >
                  <div className="sm:col-span-2">
                    <label
                      className="micro block text-muted-foreground"
                      htmlFor={`${row._key}-value`}
                    >
                      {tr("Value")}
                    </label>
                    <Input
                      id={`${row._key}-value`}
                      className="num"
                      value={row.value}
                      disabled={!editable || busy}
                      placeholder={incoterms ? "FOB" : undefined}
                      onChange={(e) =>
                        patch(i, { value: e.target.value.toUpperCase() })
                      }
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label
                      className="micro block text-muted-foreground"
                      htmlFor={`${row._key}-en`}
                    >
                      {tr("Label (English)")}
                    </label>
                    <Input
                      id={`${row._key}-en`}
                      value={row.label_en || ""}
                      disabled={!editable || busy}
                      placeholder={incoterms ? "FOB: Free On Board" : undefined} // @french:keep the sample for the English label
                      onChange={(e) => patch(i, { label_en: e.target.value })}
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label
                      className="micro block text-muted-foreground"
                      htmlFor={`${row._key}-fr`}
                    >
                      {tr("Label (French)")}
                    </label>
                    <Input
                      id={`${row._key}-fr`}
                      value={row.label_fr || ""}
                      disabled={!editable || busy}
                      placeholder={incoterms ? "FOB: Franco à bord" : undefined} // @french:keep the sample for the French label
                      onChange={(e) => patch(i, { label_fr: e.target.value })}
                    />
                  </div>
                  {editable && (
                    <div className="flex items-end gap-1 sm:col-span-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={tv("Move {{value}} up", { value: row.value || tv("option {{i}}", { i: i + 1 }) })}
                        disabled={i === 0 || busy}
                        onClick={() => move(i, -1)}
                      >
                        ↑
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={tv("Move {{value}} down", { value: row.value || tv("option {{i}}", { i: i + 1 }) })}
                        disabled={i === rows.length - 1 || busy}
                        onClick={() => move(i, 1)}
                      >
                        ↓
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={tv("Remove {{value}}", { value: row.value || tv("option {{i}}", { i: i + 1 }) })}
                        disabled={busy}
                        onClick={() =>
                          setRows((s) => s.filter((_, j) => j !== i))
                        }
                      >
                        ✕
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {editable && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              setRows((s) => [
                ...s,
                { value: "", label_fr: "", label_en: "", _key: nextKey() },
              ])
            }
          >
            {tr("＋ Add an option")}
          </Button>
        )}

        {/*
          Renaming a value is allowed and is called out, in that order. Freezing it
          would mean a typo in a seeded code could never be corrected; saying
          nothing would make a rename look free, when in fact every file already
          filed under the old code keeps it and stops matching this list.
        */}
        {editable && changedValues.length > 0 && (
          <Callout tone="warn" title={tr("You are changing a stored value")}>
            {trx(
              "Files already filed under {{codes}} keep that code and will no longer match this list. Renaming a label is always safe; renaming a value is not. Add a new option and retire the old one if both need to exist.",
              {
                codes: changedValues.map((r) => (
                  <Pill key={r._key} tone="mute">
                    {r._original}
                  </Pill>
                )),
              },
            )}
          </Callout>
        )}

        {editable && problems.length > 0 && (
          <Callout tone="bad" title={tr("Not saveable yet")}>
            <ul className="m-0 list-disc space-y-1 pl-4">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Callout>
        )}
      </div>
    </Dialog>
  );
}

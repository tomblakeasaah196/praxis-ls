/**
 * A role's hidden fields (visible / masked / hidden), shown inside the role.
 *
 * This is the control that hides margin, salary and cost-rate from roles that
 * should not see them, so it is a genuine confidentiality surface, not a
 * display setting. It was its own tab (Field Visibility) until 4 Dec 2026,
 * when the owner folded it into each role: a role now shows what it can do and
 * what it cannot see in one place. The rules are the same rows; only where
 * they are edited moved.
 */

import * as React from "react";
import { tr } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { DataList, type Column } from "@/components/data-list";
import { Pill, type Tone } from "@/components/ui/pill";
import { useList, errMsg } from "@/lib/use-resource";
import { tenant } from "@/lib/api-client";
import { RowActions } from "@/components/ui/row-actions";
import { type FieldVis, type Role, ConfirmDelete } from "./shared";
import { useCan } from "@/lib/route-access";

const VISIBILITY = ["visible", "masked", "hidden"] as const;
const VIS_LABEL: Record<string, string> = { visible: "Visible", masked: "Masked", hidden: "Hidden" };
const visTone = (v: string): Tone =>
  v === "visible" ? "ok" : v === "masked" ? "warn" : "bad";

/** Field keys the backend masks today — offered as suggestions, free text allowed. */
const KNOWN_FIELDS = [
  "dossier.margin",
  "employee.salary",
  "employee.personal",
  "supplier.cost_rate",
  "invoice.cost_price",
  "quotation.margin",
];

function FieldVisForm({
  fv,
  roleId,
  onClose,
  onSaved,
}: {
  fv: FieldVis | null;
  roleId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = !!fv;
  const [fieldKey, setFieldKey] = React.useState(fv?.field_key || "");
  const [visibility, setVisibility] = React.useState(
    fv?.visibility || "masked",
  );
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = { role_id: roleId, field_key: fieldKey, visibility };
    try {
      if (editing && fv)
        await tenant(`/field-visibility/${fv.field_visibility_id}`, {
          method: "PATCH",
          body,
        });
      else await tenant("/field-visibility", { method: "POST", body });
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? "Edit Hidden Field" : "Hide a Field"}
      description="Masks a confidential field for this role. Enforced server-side on read, so it holds even under the TEST toggle."
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field
          label="Field Key"
          required
          hint="Dotted path, e.g. dossier.margin. Must match the key the backend masks on."
        >
          <Input
            value={fieldKey}
            onChange={(e) => setFieldKey(e.target.value)}
            list="known-field-keys"
            placeholder="dossier.margin"
          />
          <datalist id="known-field-keys">
            {KNOWN_FIELDS.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
        </Field>
        <Field
          label="Visibility"
          required
          hint="Masked shows a placeholder; hidden removes the key entirely."
        >
          <Select
            value={visibility}
            onChange={(e) => setVisibility(e.target.value)}
          >
            {VISIBILITY.map((v) => (
              <option key={v} value={v}>
                {tr(VIS_LABEL[v])}
              </option>
            ))}
          </Select>
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            loading={busy}
            disabled={busy || !fieldKey}
          >
            {editing ? "Save Changes" : "Hide Field"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** The role's hidden fields, as a section of the role page. */
export function RoleHiddenFields({ role }: { role: Role }) {
  const can = useCan("MOD-67");
  const { rows, error, loading, reload } =
    useList<FieldVis>("/field-visibility");
  const mine = React.useMemo(
    () => (rows || []).filter((r) => r.role_id === role.role_id),
    [rows, role.role_id],
  );
  const [form, setForm] = React.useState<{ fv: FieldVis | null } | null>(null);
  const [del, setDel] = React.useState<FieldVis | null>(null);
  // Same bar as the API: field_visibility writes take MOD-67 `approve`.
  const mayEdit = can("approve");

  const columns: Column<FieldVis>[] = [
    {
      key: "field_key",
      label: "Field",
      render: (r) => (
        <span className="num font-medium text-foreground">{r.field_key}</span>
      ),
    },
    {
      key: "visibility",
      label: "Visibility",
      render: (r) => <Pill tone={visTone(r.visibility)}>{tr(VIS_LABEL[r.visibility] || r.visibility)}</Pill>,
    },
    {
      key: "_a",
      label: "",
      render: (r) =>
        mayEdit && (
          <RowActions>
            <Button size="sm" variant="outline" onClick={() => setForm({ fv: r })}>
              {tr("Edit")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDel(r)}>
              {tr("Delete")}
            </Button>
          </RowActions>
        ),
    },
  ];

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{tr("Hidden Fields")}</h2>
        {mayEdit && (
          <Button size="sm" variant="outline" onClick={() => setForm({ fv: null })}>
            {tr("Hide a Field")}
          </Button>
        )}
      </div>
      <DataList
        columns={columns}
        rows={mine}
        error={error}
        loading={loading}
        rowKey={(r) => r.field_visibility_id}
        onRowClick={mayEdit ? (r) => setForm({ fv: r }) : undefined}
        empty={{ title: tr("Every field is visible to this role") }}
      />
      {form && (
        <FieldVisForm
          fv={form.fv}
          roleId={role.role_id}
          onClose={() => setForm(null)}
          onSaved={reload}
        />
      )}
      {del && (
        <ConfirmDelete
          title="Show This Field Again"
          what={`${del.field_key} · ${del.visibility}`}
          path={`/field-visibility/${del.field_visibility_id}`}
          onClose={() => setDel(null)}
          onDone={reload}
        />
      )}
    </section>
  );
}


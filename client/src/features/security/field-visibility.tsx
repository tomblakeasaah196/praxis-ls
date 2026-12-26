/**
 * A role's hidden fields, shown inside the role.
 *
 * This is the control that hides margin, salary and cost-rate from roles that
 * should not see them, so it is a genuine confidentiality surface, not a
 * display setting. It was its own tab (Field Visibility) until 4 Dec 2026,
 * when the owner folded it into each role: a role now shows what it can do and
 * what it cannot see in one place. The rules are the same rows; only where
 * they are edited moved.
 */

import * as React from "react";
import { tr, trc } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { DataList, type Column } from "@/components/data-list";
import { Pill, type Tone } from "@/components/ui/pill";
import { useList, errMsg } from "@/lib/use-resource";
import { tenant } from "@/lib/api-client";
import { RowActions } from "@/components/ui/row-actions";
import { type FieldVis, type Role, ConfirmDelete } from "./shared";
import { useCan } from "@/lib/route-access";
import { FIELD_LABEL } from "@/lib/rbac";

/** What the window offers. "hidden" is an older word for the same thing: a rule
 *  that still says it hides the field too, and keeps its word until changed. */
const VISIBILITY = ["masked", "visible"] as const;
const VIS_LABEL: Record<string, string> = { visible: "Visible", masked: "Masked", hidden: "Hidden" };
const visTone = (v: string): Tone =>
  v === "visible" ? "ok" : v === "masked" ? "warn" : "bad";

const fieldName = (key: string) => (FIELD_LABEL[key] ? tr(FIELD_LABEL[key]) : key);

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
      title={editing ? tr("Edit Hidden Field") : tr("Hide a Field")}
      description={tr("People with this role see the field empty, in LIVE and in TEST. If someone holds several roles, the strictest one applies.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Field")} required>
          <Select value={fieldKey} onChange={(e) => setFieldKey(e.target.value)}>
            <option value="">{tr("Choose…")}</option>
            {Object.keys(FIELD_LABEL).map((f) => (
              <option key={f} value={f}>
                {fieldName(f)}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={tr("Visibility")}
          required
        >
          <Select
            value={visibility}
            onChange={(e) => setVisibility(e.target.value)}
          >
            {[...VISIBILITY, ...(fv?.visibility === "hidden" ? ["hidden"] : [])].map((v) => (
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
            {tr("Cancel")}
          </Button>
          <Button
            type="submit"
            loading={busy}
            disabled={busy || !fieldKey}
          >
            {editing ? tr("Save Changes") : tr("Hide Field")}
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
    useList<FieldVis>(`/field-visibility?role_id=${encodeURIComponent(role.role_id)}`);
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
      label: tr("Field"),
      render: (r) => (
        <span className="font-medium text-foreground">{fieldName(r.field_key)}</span>
      ),
    },
    {
      key: "visibility",
      label: tr("Visibility"),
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
              {trc("Delete", "hidden_field")}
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
          title={tr("Show This Field Again")}
          what={`${fieldName(del.field_key)} · ${tr(VIS_LABEL[del.visibility] || del.visibility)}`}
          path={`/field-visibility/${del.field_visibility_id}`}
          onClose={() => setDel(null)}
          onDone={reload}
        />
      )}
    </section>
  );
}


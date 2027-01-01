/**
 * Signatories: who may sign for this company (SIG-23, owner, 31/12/2026). One
 * tab for Client 360 and Lead 360, so the two cannot come to differ.
 *
 * Strict: a person who is not here cannot accept a quotation, sign a transit
 * order or sign for a delivery. A new row starts as a contact when they are one
 * (Copy From a Contact); a storekeeper is listed for delivery notes only.
 *
 * The alert "somebody tried to sign" lands here with the form open on them:
 * `?tab=Signatories&signatory=<name>&paper=<kind>`, and the parameters go once
 * the form has them, so a refresh does not open it again.
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { partySignatory, type PartySignatoryPaper } from "@shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { FormButtons } from "@/components/ui/form-buttons";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { Field, Modal, Select } from "@/components/ui/modal";
import { MoreMenu } from "@/components/ui/more-menu";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { dateFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import {
  addSignatory,
  changeSignatory,
  fetchSignatories,
  removeSignatory,
  type Signatory,
  type SignatoryParty,
} from "@/lib/signatory-api";
import { errMsg, useResource } from "@/lib/use-resource";

const PAPER_LABEL: Record<PartySignatoryPaper, string> = {
  QUOTATION: "Quotations",
  TRANSIT_ORDER: "Transit Orders",
  DELIVERY_NOTE: "Delivery Notes",
  OTHER: "Any Other Paper",
};

export type ContactToCopy = { name?: string | null; title?: string | null; email?: string | null; phone?: string | null };
type Draft = { full_name: string; role: string; email: string; phone: string; papers: PartySignatoryPaper[] };
type Editing = { row: Signatory | null; start: Draft } | null;

const plain = (s: string | null | undefined) =>
  String(s || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).sort().join(" ");
const fromContact = (c: ContactToCopy) => ({ full_name: c.name || "", role: c.title || "", email: c.email || "", phone: c.phone || "" });
const EVERY = [...partySignatory.PAPERS];

export function SignatoriesTab({
  party,
  id,
  contacts,
  canEdit,
}: {
  party: SignatoryParty;
  id: string;
  contacts: ContactToCopy[];
  canEdit: boolean;
}) {
  const list = useResource(() => fetchSignatories(party, id), [party, id], { fresh: true });
  const [editing, setEditing] = React.useState<Editing>(null);
  const [busy, setBusy] = React.useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const toast = useToast();
  const [params, setParams] = useSearchParams();

  const asked = params.get("signatory");
  const paper = params.get("paper");
  React.useEffect(() => {
    if (!asked) return;
    if (canEdit) {
      const known = contacts.find((c) => plain(c.name) === plain(asked));
      const kind = EVERY.find((p) => p === paper);
      setEditing({ row: null, start: { full_name: asked, role: known?.title || "", email: known?.email || "", phone: known?.phone || "", papers: kind ? [kind] : EVERY } });
    }
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.delete("signatory");
        p.delete("paper");
        return p;
      },
      { replace: true },
    );
  }, [asked, paper, canEdit, contacts, setParams]);

  async function act(fn: () => Promise<unknown>, said: string) {
    setBusy(true);
    try {
      await fn();
      toast.success(said);
      list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(s: Signatory) {
    const yes = await confirm({
      title: tv("Remove {{name}} from the signatories?", { name: s.full_name }),
      body: tr("They can no longer sign for this company. What they have signed stays signed."),
      confirmLabel: tr("Remove"),
      destructive: true,
    });
    if (yes) await act(() => removeSignatory(party, id, s.signatory_id), tr("Signatory removed"));
  }

  return (
    <div className="space-y-3">
      {confirmDialog}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-semibold text-foreground">{tr("Signatories")}</h3>
          <InfoHint label={tr("About Signatories")}>
            {tr("Only these people can accept a quotation or sign a paper online for this company. The code to sign goes to their own email address.")}
          </InfoHint>
        </div>
        {canEdit ? (
          <Button size="sm" variant="outline" onClick={() => setEditing({ row: null, start: { full_name: "", role: "", email: "", phone: "", papers: EVERY } })}>
            {tr("+ Add")}
          </Button>
        ) : null}
      </div>

      {list.error ? (
        <ErrorState message={list.error} />
      ) : !list.data ? (
        <SkeletonTable rows={2} cols={2} />
      ) : list.data.length === 0 ? (
        <EmptyState title={tr("Nobody can sign online for this company yet")} />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {list.data.map((s) => (
            <li key={s.signatory_id} className="rounded-lg border bg-card p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">{s.full_name}</span>
                {s.is_active ? null : <Pill tone="mute">{tr("Cannot Sign")}</Pill>}
                {(s.papers.length ? s.papers : [null]).map((p) => (
                  <Pill key={p ?? "every"} tone="blue">
                    {p ? tr(PAPER_LABEL[p]) : tr("Every Paper")}
                  </Pill>
                ))}
                {canEdit ? (
                  <MoreMenu label={tv("Actions for {{name}}", { name: s.full_name })} className="ml-auto" disabled={busy}>
                    <DropdownItem
                      onSelect={() =>
                        setEditing({
                          row: s,
                          start: { full_name: s.full_name, role: s.role || "", email: s.email, phone: s.phone || "", papers: s.papers.length ? s.papers : EVERY },
                        })
                      }
                    >
                      {tr("Edit")}
                    </DropdownItem>
                    <DropdownItem
                      onSelect={() =>
                        void act(
                          () => changeSignatory(party, id, s.signatory_id, { is_active: !s.is_active }),
                          s.is_active ? tv("{{name}} can no longer sign", { name: s.full_name }) : tv("{{name}} can sign again", { name: s.full_name }),
                        )
                      }
                    >
                      {s.is_active ? tr("Stop Signing") : tr("Let Them Sign Again")}
                    </DropdownItem>
                    <DropdownSeparator />
                    <DropdownItem destructive onSelect={() => void remove(s)}>
                      {tr("Remove")}
                    </DropdownItem>
                  </MoreMenu>
                ) : null}
              </div>
              <p className="mt-1 break-words micro">{[s.role, s.email, s.phone].filter(Boolean).join(" · ")}</p>
              <p className="micro text-muted-foreground">
                {s.added_by_name
                  ? tv("Added by {{name}} on {{date}}", { name: s.added_by_name, date: dateFmt(s.created_at) })
                  : tv("Added on {{date}}", { date: dateFmt(s.created_at) })}
              </p>
            </li>
          ))}
        </ul>
      )}

      {editing ? (
        <SignatoryForm
          party={party}
          id={id}
          row={editing.row}
          start={editing.start}
          contacts={contacts}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            list.reload();
          }}
        />
      ) : null}
    </div>
  );
}

function SignatoryForm({
  party,
  id,
  row,
  start,
  contacts,
  onClose,
  onSaved,
}: {
  party: SignatoryParty;
  id: string;
  row: Signatory | null;
  start: Draft;
  contacts: ContactToCopy[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = React.useState<Draft>(start);
  const [copied, setCopied] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const toast = useToast();
  const set = (patch: Partial<Draft>) => setF((now) => ({ ...now, ...patch }));
  const named = contacts.filter((c) => c.name);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.papers.length) {
      setErrors({ papers: tr("Choose at least one paper.") });
      return;
    }
    const body = {
      full_name: f.full_name,
      role: f.role.trim() || (row ? null : undefined),
      email: f.email,
      phone: f.phone.trim() || (row ? null : undefined),
      // Every kind ticked is every paper, those Praxis learns later included.
      papers: f.papers.length === EVERY.length ? [] : f.papers,
    };
    const parsed = (row ? partySignatory.update : partySignatory.create).safeParse(body);
    if (!parsed.success) {
      const found: Record<string, string> = {};
      for (const i of parsed.error.issues) found[String(i.path[0] ?? "form")] ||= serverWords(i.message);
      setErrors(found);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      if (row) await changeSignatory(party, id, row.signatory_id, partySignatory.update.parse(body));
      else await addSignatory(party, id, partySignatory.create.parse(body));
      toast.success(tv("{{name}} can sign for this company", { name: f.full_name.trim() }));
      onSaved();
    } catch (err) {
      setErrors({ form: errMsg(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={row ? tr("Edit Signatory") : tr("Add Signatory")}>
      <form onSubmit={submit} className="space-y-3">
        {!row && named.length ? (
          <Field label={tr("Copy From a Contact")}>
            <Select
              value={copied}
              onChange={(e) => {
                setCopied(e.target.value);
                const c = named[Number(e.target.value)];
                if (e.target.value && c) set(fromContact(c));
              }}
            >
              <option value="">{tr("Choose a contact")}</option>
              {named.map((c, i) => (
                <option key={`${c.name}-${i}`} value={String(i)}>
                  {[c.name, c.title].filter(Boolean).join(" · ")}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("Full Name")} required about={tr("As they write it when they sign. Accents, capitals and the order of the names do not matter.")} error={errors.full_name}>
            <Input value={f.full_name} onChange={(e) => set({ full_name: e.target.value })} />
          </Field>
          <Field label={tr("Role")} error={errors.role}>
            <Input value={f.role} onChange={(e) => set({ role: e.target.value })} />
          </Field>
          <Field label={tr("Email")} required about={tr("The code to sign goes to this address, and to no other.")} error={errors.email}>
            <Input type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} />
          </Field>
          <Field label={tr("Phone")} error={errors.phone}>
            <Input type="tel" value={f.phone} onChange={(e) => set({ phone: e.target.value })} />
          </Field>
        </div>
        <Field label={tr("May Sign")} required about={tr("A storekeeper can be listed for delivery notes only.")} error={errors.papers}>
          <div className="grid gap-2 sm:grid-cols-2">
            {EVERY.map((p) => (
              <Checkbox
                key={p}
                label={tr(PAPER_LABEL[p])}
                checked={f.papers.includes(p)}
                onCheckedChange={(on) => set({ papers: EVERY.filter((k) => (k === p ? on : f.papers.includes(k))) })}
              />
            ))}
          </div>
        </Field>
        {errors.form ? <ErrorState message={errors.form} /> : null}
        <FormButtons busy={busy} onCancel={onClose} saveLabel={row ? tr("Save") : tr("Add Signatory")} />
      </form>
    </Modal>
  );
}

/**
 * One value of a list, added or edited: the same window on Operating Standards
 * and beside a picker that lets somebody add what is missing.
 *
 * THE CODE STAYS. Files, rates and papers hold it, so it is asked once and only
 * shown afterwards. Left blank it is made from the name, except where people know
 * the real one (a container type, a customs regime).
 *
 * `extra` REPLACES what is stored, so an edit starts from what the row has and
 * sends all of it back, the keys this window does not show included.
 */
import * as React from "react";
import { marks, standardList } from "@praxis/shared";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { codeFromName } from "@/lib/code-from-name";
import { familyName } from "@/lib/container-types";
import { focusFirstInvalid } from "@/lib/focus-first-invalid";
import { tr, tv } from "@/lib/i18n";
import { createDictRef, updateDictRef, type DictRef, type DictRefExtra, type DictRefKind } from "@/lib/masterdata-api";
import { errMsg } from "@/lib/use-resource";
import { STANDARD_LISTS } from "./operating-standards-lists";

/** Seeded families, so a first container type on a new company still has a list
 *  to choose from. The families in use are added to it. */
const SEED_FAMILIES = ["DRY", "REEFER", "FLATRACK", "OPENTOP", "ISOTANK", "VENTILATED", "BULK"];

type Form = {
  code: string; fr: string; en: string;
  camcis: string; direction: string; whenFr: string; whenEn: string;
  teu: string; size: string; family: string; aliases: string; token: string;
  sea: boolean; kg: string; symbol: string;
};

const formOf = (row: DictRef | null | undefined): Form => {
  const x = row?.extra || {};
  return {
    code: row?.code ?? "", fr: row?.name_fr ?? "", en: row?.name_en ?? "",
    camcis: x.camcis ?? "", direction: x.direction ?? "", whenFr: x.when_fr ?? "", whenEn: x.when_en ?? "",
    teu: x.teu ? String(x.teu) : "", size: x.size ?? "", family: x.family || "DRY",
    aliases: (x.aliases ?? []).join(", "), token: x.marks_token ?? "",
    sea: x.sea_only === true, kg: x.kg ? String(x.kg) : "", symbol: x.symbol ?? "",
  };
};

export function StandardValueDialog({
  kind,
  row,
  families = [],
  onClose,
  onSaved,
}: {
  kind: DictRefKind;
  /** The value being edited; none to add one. */
  row?: DictRef | null;
  /** Container types: the families already in use. */
  families?: string[];
  onClose: () => void;
  onSaved: (row: DictRef) => void;
}) {
  const toast = useToast();
  const formRef = React.useRef<HTMLFormElement>(null);
  const list = STANDARD_LISTS.find((l) => l.kind === kind)!;
  const isRegime = kind === "CUSTOMS_REGIME";
  const isContainer = kind === "CONTAINER_TYPE";
  const isIncoterm = kind === "INCOTERM";
  const isWeight = kind === "WEIGHT_UNIT";
  // The ICC names its own terms, and a tonne weighs what it weighs.
  const shipped = !!row?.is_system;
  const [f, setF] = React.useState<Form>(() => formOf(row));
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const set = (k: keyof Form, up = false) => (e: { target: { value: string } }) =>
    setF((s) => ({ ...s, [k]: up ? e.target.value.toUpperCase() : e.target.value }));

  // A regime known by its CAMCIS code alone is kept under that one.
  const code = row
    ? row.code
    : isRegime
      ? f.code.trim() || f.camcis.trim()
      : isContainer || isIncoterm
        ? f.code.trim()
        : codeFromName(f.code) || codeFromName(f.fr);
  // What the type prints on a marks and numbers line when nothing is typed. A
  // blank token would silently shorten a bill of lading.
  const token = f.token.trim() || marks.marksTokenFor({ code, extra: { size: f.size.trim(), family: f.family } });

  const extra = (): DictRefExtra | undefined => {
    if (isRegime)
      return {
        ...row?.extra,
        camcis: f.camcis.trim() || null,
        direction: (f.direction || null) as DictRefExtra["direction"],
        when_fr: f.whenFr.trim() || null,
        when_en: f.whenEn.trim() || null,
      };
    if (isIncoterm) return { ...row?.extra, sea_only: f.sea, when_fr: f.whenFr.trim() || null, when_en: f.whenEn.trim() || null };
    if (isWeight) return { ...row?.extra, kg: Number(f.kg), symbol: f.symbol.trim() };
    if (!isContainer) return undefined;
    const { aliases: _old, ...kept } = row?.extra || {};
    const aliases = f.aliases.split(",").map((a) => a.trim()).filter(Boolean);
    return { ...kept, teu: Number(f.teu), size: f.size.trim(), family: f.family, ...(aliases.length ? { aliases } : {}), marks_token: token };
  };

  // The server's own rules, so this window refuses what it would, in the same words.
  const facts = extra();
  const said = Object.fromEntries(standardList.extraProblems(kind, facts).map((p) => [p.field, tr(p.message)])) as Record<string, string | undefined>;
  const badCode = row ? null : standardList.codeProblem(kind, code);
  const wrong = {
    fr: !f.fr.trim() ? tr("Enter the French name.") : undefined,
    code: isRegime
      ? !code ? tr("Enter at least one of the two codes.") : undefined
      : badCode ? tr(badCode) : isContainer && !code ? tr("Type a code.") : undefined,
    camcis: said.camcis,
    teu: said.teu,
    size: said.size,
    kg: said.kg,
    symbol: said.symbol,
  };
  const shown = (k: keyof typeof wrong) => (tried ? wrong[k] : undefined);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // It opens on top of a form, and React hands that form this submit too.
    e.stopPropagation();
    if (Object.values(wrong).some(Boolean)) {
      setTried(true);
      focusFirstInvalid(formRef.current);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const names = { name_fr: f.fr.trim(), ...(facts ? { extra: facts } : {}) };
      const saved = row
        ? await updateDictRef(row.ref_id, { ...names, name_en: f.en.trim() || null })
        : await createDictRef({ kind, code, ...names, ...(f.en.trim() ? { name_en: f.en.trim() } : {}) });
      toast.success(tv(row ? "{{name}} saved" : "{{name}} added", { name: f.fr.trim() }));
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  const stays = tr("Files, rates and documents hold this code, so it stays.");
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr(row ? list.edit : list.add)}
      description={row ? undefined : tr("Every form offers it as soon as it is saved.")}
    >
      <form ref={formRef} onSubmit={submit} noValidate className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {isRegime && (
            <Field
              label={tr("CAMCIS Code")}
              about={tr("The new code of the regime, like IMP. Leave it blank outside Cameroon.")}
              error={shown("camcis") ?? (f.code.trim() ? undefined : shown("code"))}
            >
              <Input className="num" autoComplete="off" maxLength={10} placeholder="IMP" value={f.camcis} onChange={set("camcis", true)} />
            </Field>
          )}
          <Field
            label={isRegime ? tr("Old Code") : tr("Code")}
            required={isContainer || isIncoterm}
            about={
              row ? stays
                : isIncoterm ? tr("The three letters of the term. It cannot be changed later.")
                : isRegime ? tr("The SYDONIA code, like IM4. Files and transit orders keep it, so it cannot be changed later.")
                  : isContainer ? tr("It cannot be changed later.")
                    : tr("A short code. Leave it blank and it is made from the name. It cannot be changed later.")
            }
            error={isRegime ? undefined : shown("code")}
          >
            <Input className="num" autoComplete="off" maxLength={64} disabled={!!row} placeholder={isRegime ? "IM4" : isIncoterm ? "DAT" : undefined} value={f.code} onChange={set("code", true)} />
          </Field>
          <Field label={tr("Name (FR)")} required error={shown("fr")} about={isIncoterm && shipped ? tr("The ICC names its terms, so the name stays.") : undefined}>
            <Input autoComplete="off" maxLength={120} disabled={isIncoterm && shipped} value={f.fr} onChange={set("fr")} />
          </Field>
          <Field label={tr("Name (EN)")} about={isIncoterm && shipped ? undefined : tr("Left blank, the French name is used.")}>
            <Input autoComplete="off" maxLength={120} disabled={isIncoterm && shipped} value={f.en} onChange={set("en")} />
          </Field>
          {isWeight && (
            <>
              <Field label={tr("Symbol")} required error={shown("symbol")} about={tr("How it is written after a figure: 12 t.")}>
                <Input className="num" autoComplete="off" maxLength={12} placeholder="t" value={f.symbol} onChange={set("symbol")} />
              </Field>
              <Field
                label={tr("Kilograms in One")}
                required
                error={shown("kg")}
                about={shipped ? tr("Costings already made count on it, so it stays.") : tr("What one weighs in kilograms: 1,000 for a tonne. Costings and delivery notes use it.")}
              >
                <Input type="number" min="0" step="any" inputMode="decimal" className="num text-right" disabled={shipped} value={f.kg} onChange={set("kg")} />
              </Field>
            </>
          )}
          {isIncoterm && (
            <Checkbox
              className="sm:col-span-2"
              checked={f.sea}
              onCheckedChange={(v) => setF((s) => ({ ...s, sea: v === true }))}
              label={tr("Sea and Inland Waterway Only")}
              about={tr("The list shows it apart from the terms for any transport.")}
            />
          )}
          {isRegime && (
            <>
              <Field label={tr("Direction")} about={tr("The pickers list imports and exports apart.")} className="sm:col-span-2">
                <Select value={f.direction} onChange={set("direction")}>
                  <option value="">{tr("Import or export")}</option>
                  <option value="IMPORT">{tr("Import")}</option>
                  <option value="EXPORT">{tr("Export")}</option>
                </Select>
              </Field>
            </>
          )}
          {(isRegime || isIncoterm) && (
            <>
              <Field label={tr("When to Use It (FR)")} about={tr("One or two sentences, shown under the name in every list.")}>
                <Textarea rows={3} maxLength={400} value={f.whenFr} onChange={set("whenFr")} />
              </Field>
              <Field label={tr("When to Use It (EN)")}>
                <Textarea rows={3} maxLength={400} value={f.whenEn} onChange={set("whenEn")} />
              </Field>
            </>
          )}
          {isContainer && (
            <>
              <Field label={tr("TEU")} required error={shown("teu")} about={tr("Capacity. A 20' is 1, a 40' is 2.")}>
                <Input type="number" min="0" step="0.01" inputMode="decimal" className="num text-right" placeholder="2" value={f.teu} onChange={set("teu")} />
              </Field>
              <Field label={tr("Size Key")} required error={shown("size")} about={tr("What the rate card calls it: 20, 40, 40HC.")}>
                <Input
                  placeholder="50HC" // @french:keep a sample code
                  value={f.size}
                  onChange={set("size", true)}
                />
              </Field>
              <Field label={tr("Family")} about={tr("Groups the sized variants of one kind.")}>
                <Select value={f.family} onChange={set("family")}>
                  {[...new Set([...SEED_FAMILIES, ...families, f.family])].map((x) => (
                    <option key={x} value={x}>
                      {familyName(x)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={tr("Also Known As")} about={tr("Comma-separated, for the finder's search.")}>
                <Input
                  placeholder="50hq, 50dc" // @french:keep sample codes
                  value={f.aliases}
                  onChange={set("aliases")}
                />
              </Field>
              <Field
                label={tr("Marks Token")}
                className="sm:col-span-2"
                hint={tv("On marks & numbers: 02*{{marks_token}}. Leave blank to use the derived value.", { marks_token: token })}
              >
                <Input placeholder={token} value={f.token} onChange={set("token")} />
              </Field>
            </>
          )}
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={onClose} saveLabel={row ? tr("Save Changes") : tr("Add to the List")} />
      </form>
    </Dialog>
  );
}

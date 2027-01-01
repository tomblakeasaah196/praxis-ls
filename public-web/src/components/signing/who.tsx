import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/field";
import type { useNameFirst } from "./name-first";

/** Who is answering, on both links: their name as it goes on the paper. */
export function NameBox({ field, value, onChange, hint }: { field: ReturnType<typeof useNameFirst>["field"]; value: string; onChange: (v: string) => void; hint?: string }) {
  const { t } = useTranslation();
  return <Input {...field} label={t("site.signing.name")} hint={hint} value={value} onChange={(e) => onChange(e.target.value)} maxLength={200} autoComplete="name" required />;
}

/** And their role. No example in the box (E2E-35): "Finance Manager" read as an answer already given. */
export function RoleBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  return <Input label={t("site.signing.role")} value={value} onChange={(e) => onChange(e.target.value)} maxLength={120} autoComplete="organization-title" />;
}

/** One of a short list, read whole: how to sign, or why not. */
export function Choices({ name, title, options, value, onChange }: { name: string; title: string; options: { key: string; label: string; about?: string | null }[]; value: string; onChange: (key: string) => void }) {
  return (
    <fieldset className="grid gap-2">
      <legend className="field-label mb-1">{title}</legend>
      {options.map((o) => (
        <label key={o.key} className="flex cursor-pointer items-start gap-2.5 text-sm">
          <input type="radio" name={name} className="mt-1" value={o.key} checked={value === o.key} onChange={() => onChange(o.key)} />
          <span>
            {o.about ? <b className="block font-semibold">{o.label}</b> : o.label}
            {o.about ? <span className="block text-muted-foreground">{o.about}</span> : null}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

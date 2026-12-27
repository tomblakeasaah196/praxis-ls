/**
 * What the applicant will see: the form as it stands in the editor, for a
 * company from one country, in one of the form's languages. Worked out by the
 * same rules the website and the API use, so it cannot show a different form.
 */
import { tr } from "@/lib/i18n";
import { clientApplication, type AccountOpeningForm, type AccountOpeningLayout, type AccountOpeningStep, type ClientApplicationLangText } from "@shared";
import type { FormLanguage } from "@/lib/client-applications-api";
import { Field } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { FORM_LANGUAGES } from "@/lib/client-applications-api";
import { usePaperLanguage } from "@/lib/paper-languages";
import { CountrySelect } from "./countries";
import { LANG_LABEL } from "./form-words";

const standard = clientApplication.form;

/** The form's own page names, in its three languages (the website's words). */
const STEP_WORDS: Record<AccountOpeningStep, Required<ClientApplicationLangText>> = {
  company: { en: "Company", fr: "Société", de: "Unternehmen" },
  contacts: { en: "Addresses and Contacts", fr: "Adresses et Contacts", de: "Adressen und Kontakte" },
  payment: { en: "Payment", fr: "Règlement", de: "Zahlung" },
  documents: { en: "Signatory and Documents", fr: "Signataire et Pièces", de: "Unterzeichner und Unterlagen" },
};

type Box = { key: string; name: string; required: boolean; hint: string; wide?: boolean };

/** The lines of one page, named as this country and language reads them. */
function boxesOf(form: AccountOpeningForm, step: AccountOpeningStep, country: string, lang: FormLanguage): Box[] {
  const rules = clientApplication.registerRules(country);
  const given: Record<string, ClientApplicationLangText | undefined> = {
    "company.register.number": rules.register.label,
    "company.register.authority": rules.register.authority?.label,
    "company.tax.number": rules.tax[0]?.label,
  };
  return [
    ...standard.FIELDS.filter((f) => f.step === step && form.fields[f.key]?.on).map((f) => {
      const own = form.fields[f.key];
      return { key: f.key, name: standard.renamed(own.label, lang) || given[f.key]?.[lang] || f.label[lang], required: own.required, hint: standard.say(own.hint, lang) };
    }),
    ...form.questions.filter((q) => q.step === step).map((q) => ({
      key: q.id, name: standard.say(q.label, lang), required: q.required, hint: standard.say(q.hint, lang), wide: q.type === "LONG_TEXT",
    })),
  ];
}

export function FormPreview({
  layout,
  sepa,
  country,
  onCountry,
  lang: picked,
  onLang,
}: {
  layout: AccountOpeningLayout;
  sepa: boolean;
  country: string;
  onCountry: (code: string) => void;
  lang: FormLanguage;
  onLang: (l: FormLanguage) => void;
}) {
  const { only } = usePaperLanguage("ACCOUNT_OPENING");
  const lang = only ?? picked;
  const form = clientApplication.resolveForm(layout, country, { sepa });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={tr("A Company Registered In")} className="w-64">
          <CountrySelect value={country} onChange={onCountry} />
        </Field>
        {!only && (
          <Field label={tr("Language")}>
            <Segmented value={lang} onChange={onLang} options={FORM_LANGUAGES.map((l) => ({ value: l, label: LANG_LABEL[l] }))} label={tr("Language")} />
          </Field>
        )}
      </div>
      <div className="space-y-5 rounded-lg border bg-muted/20 p-4" lang={lang}>
        {standard.STEPS.filter((s) => standard.stepHas(form, s)).map((step) => (
          <section key={step} aria-label={STEP_WORDS[step][lang]} className="space-y-3">
            <h3 className="text-sm font-semibold">{STEP_WORDS[step][lang]}</h3>
            <ul className="grid gap-3 sm:grid-cols-2">
              {boxesOf(form, step, country, lang).map((b) => (
                <li key={b.key} className={b.wide ? "sm:col-span-2" : undefined}>
                  <span className="text-xs font-medium">
                    {b.name}
                    {b.required ? <span className="text-primary-ink"> *</span> : null}
                  </span>
                  <span aria-hidden className="mt-1 block h-8 rounded-md border bg-background" />
                  {b.hint ? <span className="mt-0.5 block text-xs text-muted-foreground">{b.hint}</span> : null}
                </li>
              ))}
            </ul>
            {step === "documents" && form.documents.length ? (
              <ul className="space-y-1.5">
                {form.documents.map((d) => {
                  const std = standard.DOCUMENTS.find((x) => x.key === d.key);
                  const hint = std ? standard.renamed(d.hint, lang) || std.hint[lang] : standard.say(d.hint, lang);
                  return (
                    <li key={d.key} className="rounded-md border bg-background px-3 py-2 text-sm">
                      <span className="font-medium">{std ? standard.renamed(d.label, lang) || std.label[lang] : standard.say(d.label, lang)}</span>
                      {d.required ? <span className="text-primary-ink"> *</span> : null}
                      {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </section>
        ))}
      </div>
      <p className="micro">{tr("* must be answered")}</p>
    </div>
  );
}

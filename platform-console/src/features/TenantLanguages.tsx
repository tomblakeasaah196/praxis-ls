/**
 * The languages an organisation's papers may be in (LAN-01, owner decision D6):
 * one choice for each of four families of papers, made here and nowhere else.
 * And one for its website with its client portal (LAN-03, decision D7).
 *
 * With one language, the organisation's staff are no longer asked which
 * language to print in, and the email and the signing page that carry the paper
 * follow it. With both, nothing changes for them.
 */
import { useState } from "react";
import { platform } from "@/lib/api";
import type { PaperFamily, PaperLanguage, TenantLanguages } from "@/lib/types";
import { useAsync } from "@/lib/useAsync";
import { Button, Card, Empty, InfoHint, Loading } from "@/components/ui";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/Toast";

type Row = PaperFamily | "WEBSITE";

const FAMILIES: Record<PaperFamily, { label: string; what: string }> = {
  OFFICIAL: { label: "Official papers", what: "Financial statements, tax returns and social security returns." },
  STAFF: { label: "Staff papers", what: "Employment contracts, payslips and salary advance agreements." },
  BUSINESS: {
    label: "Business papers",
    what: "What clients, suppliers and banks read: quotations, invoices, receipts, purchase orders, transit orders, delivery notes, account openings, letters to a bank, certified copies and signature certificates.",
  },
  INTERNAL: {
    label: "Internal papers",
    what: "What only the organisation's own people read: costings, payment and purchase requests, cash receipts, supplier invoices, goods received, work orders, reconciliations and management reports.",
  },
};

type Choice = "en,fr" | "en" | "fr";
const CHOICES: ReadonlyArray<readonly [Choice, string]> = [["en,fr", "English and French"], ["en", "English only"], ["fr", "French only"]];

const WEBSITE = {
  label: "Website and client portal",
  what: "With one language, both are in it and offer no other. With English and French, the organisation chooses what its website offers in its own Settings, Website. In French only, a text nobody has translated yet shows in English.",
};

const choiceOf = (languages: PaperLanguage[]): Choice => (languages.length === 1 ? languages[0] : "en,fr");
const languagesOf = (choice: Choice) => choice.split(",") as PaperLanguage[];

export function LanguagesCard({ slug, onSaved }: { slug: string; onSaved: () => void }) {
  const { toast, fail } = useToast();
  const now = useAsync<TenantLanguages>(() => platform.languages(slug), [slug]);
  const [saved, setSaved] = useState<TenantLanguages | null>(null);
  const [draft, setDraft] = useState<Partial<Record<Row, Choice>>>({});
  const [busy, setBusy] = useState(false);

  const held = saved ?? now.data;
  const rows: { key: Row; label: string; what: string; choice: Choice }[] = held
    ? [
        ...held.papers.map(({ family, languages }) => ({ key: family, ...FAMILIES[family], choice: choiceOf(languages) })),
        { key: "WEBSITE" as const, ...WEBSITE, choice: choiceOf(held.website.languages) },
      ]
    : [];
  const changed = rows.filter((r) => draft[r.key] && draft[r.key] !== r.choice).map((r) => [r.key, languagesOf(draft[r.key]!)] as const);

  const save = () => {
    setBusy(true);
    const { WEBSITE: website, ...papers } = Object.fromEntries(changed) as Partial<Record<Row, PaperLanguage[]>>;
    platform
      .setLanguages(slug, website ? { papers, website } : { papers })
      .then((after) => { toast("Languages saved"); setSaved(after); setDraft({}); onSaved(); })
      .catch(fail)
      .finally(() => setBusy(false));
  };

  return (
    <Card
      title="Languages"
      about="For papers: with one language, staff are not asked which language to print in, and the email and the signing page follow the paper. Papers already sent or filed do not change."
    >
      {now.loading && !now.data ? <Loading /> : now.error ? (
        <Empty title="Languages not loaded" action={<Button size="sm" onClick={now.reload}>Try Again</Button>}>{now.error.message}</Empty>
      ) : (
        <>
          <dl className="kv">
            {rows.map(({ key, label, what, choice }) => (
              <div key={key} style={{ display: "contents" }}>
                <dt className="row" style={{ gap: 2 }}>
                  {label}
                  <InfoHint label={label}>{what}</InfoHint>
                </dt>
                <dd>
                  <Select
                    aria-label={label}
                    value={draft[key] ?? choice}
                    onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value as Choice }))}
                    style={{ width: "auto" }}
                  >
                    {CHOICES.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                  </Select>
                </dd>
              </div>
            ))}
          </dl>
          <div className="row" style={{ justifyContent: "flex-end", marginTop: 14 }}>
            <Button size="sm" onClick={save} loading={busy} disabled={!changed.length}>Save Languages</Button>
          </div>
        </>
      )}
    </Card>
  );
}

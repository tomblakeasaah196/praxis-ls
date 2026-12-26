/**
 * The languages an organisation's papers may be in (LAN-01, owner decision D6):
 * one choice for each of four families of papers, made here and nowhere else.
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

const choiceOf = (languages: PaperLanguage[]): Choice => (languages.length === 1 ? languages[0] : "en,fr");

export function LanguagesCard({ slug, onSaved }: { slug: string; onSaved: () => void }) {
  const { toast, fail } = useToast();
  const now = useAsync<TenantLanguages>(() => platform.languages(slug), [slug]);
  const [saved, setSaved] = useState<TenantLanguages | null>(null);
  const [draft, setDraft] = useState<Partial<Record<PaperFamily, Choice>>>({});
  const [busy, setBusy] = useState(false);

  const papers = (saved ?? now.data)?.papers ?? [];
  const changed = papers.filter((p) => draft[p.family] && draft[p.family] !== choiceOf(p.languages));

  const save = () => {
    setBusy(true);
    platform
      .setLanguages(slug, Object.fromEntries(changed.map((p) => [p.family, draft[p.family]!.split(",") as PaperLanguage[]])))
      .then((after) => { toast("Languages of papers saved"); setSaved(after); setDraft({}); onSaved(); })
      .catch(fail)
      .finally(() => setBusy(false));
  };

  return (
    <Card
      title="Languages of Papers"
      about="With one language, staff are not asked which language to print in, and the email and the signing page follow the paper. Papers already sent or filed do not change."
    >
      {now.loading && !now.data ? <Loading /> : now.error ? (
        <Empty title="Languages not loaded" action={<Button size="sm" onClick={now.reload}>Try Again</Button>}>{now.error.message}</Empty>
      ) : (
        <>
          <dl className="kv">
            {papers.map(({ family, languages }) => (
              <div key={family} style={{ display: "contents" }}>
                <dt className="row" style={{ gap: 2 }}>
                  {FAMILIES[family].label}
                  <InfoHint label={FAMILIES[family].label}>{FAMILIES[family].what}</InfoHint>
                </dt>
                <dd>
                  <Select
                    aria-label={FAMILIES[family].label}
                    value={draft[family] ?? choiceOf(languages)}
                    onChange={(e) => setDraft((d) => ({ ...d, [family]: e.target.value as Choice }))}
                    style={{ width: "auto" }}
                  >
                    {CHOICES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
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

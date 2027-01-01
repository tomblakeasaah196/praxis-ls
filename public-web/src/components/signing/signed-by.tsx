import { useTranslation } from "react-i18next";
import { ShieldIcon } from "@/components/ui/icons";
import { dateFmt } from "@/lib/format";

/** "Signed by Marie Nguema, Finance · 18 Nov 2026", and the code anyone can check it with. */
export function SignedBy({ name, role, at, code, test }: { name: string; role: string | null; at: string; code: string | null; test?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-start gap-3">
      <ShieldIcon size={20} className="mt-0.5 shrink-0 text-primary-ink" />
      <div className="min-w-0">
        <p className="font-semibold">{t("site.signing.signedBy", { name })}</p>
        <p className="text-sm text-muted-foreground">{[role, dateFmt(at)].filter(Boolean).join(" · ")}</p>
        {code ? (
          <p className="mt-1 text-xs text-muted-foreground">
            {t("site.signing.verify")}{" "}
            <a
              className="font-mono font-semibold text-primary-ink underline-offset-2 hover:underline"
              href={`/v/${encodeURIComponent(code.replace(/-/g, ""))}${test ? "?e=sandbox" : ""}`}
            >
              {code}
            </a>
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** What a stamp puts on the paper, before they press. */
export function StampPreview({ name, role }: { name: string; role: string }) {
  return (
    <div className="max-w-sm rounded-[var(--radius)] border border-border px-4 py-3" aria-hidden="true">
      <span className="block font-semibold">{name}</span>
      {role ? <span className="block text-sm text-muted-foreground">{role}</span> : null}
      <span className="mt-1 block text-xs text-muted-foreground">{dateFmt(new Date())}</span>
    </div>
  );
}

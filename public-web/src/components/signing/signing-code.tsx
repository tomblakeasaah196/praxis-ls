import { useTranslation } from "react-i18next";
/* What every emailed code on this site uses. */
import { CodeInput } from "@/features/portal/ui/code-input";

/** The six digits we emailed and where they went, on both links: to sign, to accept and to refuse. */
export function SigningCode({ sentTo, ...field }: { sentTo: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <p className="text-sm">{t("site.signing.codeSent", { email: sentTo })}</p>
      <CodeInput
        {...field}
        label={t("site.signing.codeLabel")}
        digitLabel={(n) => t("site.signing.digit", { n })}
        className="grid max-w-sm grid-cols-6 gap-2"
        inputClassName="field h-14 w-full px-0 text-center font-mono text-2xl font-semibold"
      />
    </>
  );
}

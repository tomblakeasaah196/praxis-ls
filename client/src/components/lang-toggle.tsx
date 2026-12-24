/**
 * LangToggle — the top-bar EN/FR switch (PRD §617 "bilingual toggle in the
 * top bar"). Flips the whole app live via i18next, and saves the choice to the
 * account so every other device and every email Praxis sends this person follow
 * it (lib/language-sync.ts). Same pill styling as EnvToggle so it reads as a
 * session preference, not a nav item.
 */
import { useTranslation } from "react-i18next";
import { useAuth } from "@/app/auth/auth-context";
import { DropdownSegments } from "@/components/ui/dropdown-menu";
import { chooseLanguage } from "@/lib/language-sync";

export function LangToggle() {
  const { i18n } = useTranslation();
  const { user } = useAuth();
  const isFr = i18n.language?.startsWith("fr");
  return (
    <button
      type="button"
      onClick={() => chooseLanguage(user?.user_id, isFr ? "en" : "fr")}
      aria-label={isFr ? "Switch to English" : "Passer en français"}
      title={isFr ? "Switch to English" : "Passer en français"}
      className="grid h-8 w-8 place-items-center rounded-md border border-border bg-card text-[11px] font-semibold text-foreground transition-colors hover:bg-accent"
    >
      {isFr ? "EN" : "FR"}
    </button>
  );
}

/**
 * The same choice on a phone, in the account menu, where the top bar gives its
 * room to search and the environment (owner, 23/12/2026: it was hidden there and
 * offered nowhere else). Both languages are in sight and the one in use is filled.
 */
export function LangChoice() {
  const { i18n, t } = useTranslation();
  const { user } = useAuth();
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-1">
      <span className="micro font-semibold tracking-wide text-muted-foreground">
        {t("shell.language")}
      </span>
      <DropdownSegments
        label={t("shell.language")}
        value={i18n.language?.startsWith("fr") ? "fr" : "en"}
        onValueChange={(lang) => chooseLanguage(user?.user_id, lang)}
        options={[
          { value: "en", label: "EN", name: "English", lang: "en" },
          { value: "fr", label: "FR", name: "Français", lang: "fr" },
        ]}
      />
    </div>
  );
}

export default LangToggle;

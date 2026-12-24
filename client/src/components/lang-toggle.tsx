/**
 * LangToggle — the top-bar language button (PRD §617 "bilingual toggle in the
 * top bar"). Flips the whole app live via i18next, and saves the choice to the
 * account so every other device and every email Praxis sends this person follow
 * it (lib/language-sync.ts).
 *
 * IT SHOWS THE LANGUAGE IN USE, with its flag (the tenant's CEO, 24/12/2026).
 * It used to show the one you would switch TO: an app in French read "EN", and
 * nobody new knew the two letters were about translation at all.
 *
 *   Click   the other language. There are two, so one click is the choice.
 *   Hover   both languages drop down at once, the one in use ticked.
 *
 * The list is for the mouse only. It never takes focus, so passing over it on
 * the way to another button does not take the caret out of a half-filled form,
 * and a keyboard or a finger has the button itself, which does the same thing.
 */
import * as React from "react";
import * as RadixPopover from "@radix-ui/react-popover";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/app/auth/auth-context";
import { DropdownSegments } from "@/components/ui/dropdown-menu";
import { RoundFlag, type FlagCode } from "@/components/ui/flag";
import { pickSignInLang, type Lang } from "@/lib/i18n";
import { chooseLanguage } from "@/lib/language-sync";
import { cn } from "@/lib/cn";

/** Each language is named in itself, and the switch in the one it leads to. */
// @french:keep read by the person who knows only that language
const LANGS: { value: Lang; label: string; name: string; flag: FlagCode; switchTo: string }[] = [
  { value: "en", label: "EN", name: "English", flag: "gb", switchTo: "Switch to English" },
  { value: "fr", label: "FR", name: "Français", flag: "fr", switchTo: "Passer en français" },
];

function useLanguage(): [Lang, (lang: Lang) => void] {
  const { i18n } = useTranslation();
  const { user } = useAuth();
  return [
    i18n.language?.startsWith("fr") ? "fr" : "en",
    (lang) => chooseLanguage(user?.user_id, lang),
  ];
}

/** Long enough to cross the gap between the button and the list. */
const LEAVE_MS = 160;

export function LangToggle() {
  const [lang, choose] = useLanguage();
  const [open, setOpen] = React.useState(false);
  const leaving = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(leaving.current), []);

  const now = LANGS.find((l) => l.value === lang)!;
  const other = LANGS.find((l) => l.value !== lang)!;

  // The mouse alone hovers: a tap is a click, and must not leave a list behind.
  const hover = {
    onPointerEnter: (e: React.PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      window.clearTimeout(leaving.current);
      setOpen(true);
    },
    onPointerLeave: () => {
      window.clearTimeout(leaving.current);
      leaving.current = window.setTimeout(() => setOpen(false), LEAVE_MS);
    },
  };

  return (
    <RadixPopover.Root open={open} onOpenChange={setOpen}>
      <RadixPopover.Anchor asChild>
        <button
          type="button"
          data-lang-toggle
          onClick={() => choose(other.value)}
          // @french:keep each half in its own language
          aria-label={`${now.label}, ${now.name}. ${other.switchTo}`}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-2 text-[11px] font-semibold text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          {...hover}
        >
          <RoundFlag code={now.flag} size={17} />
          {now.label}
        </button>
      </RadixPopover.Anchor>
      <RadixPopover.Portal>
        <RadixPopover.Content
          align="end"
          sideOffset={6}
          collisionPadding={12}
          aria-label={`${LANGS[0].name}, ${LANGS[1].name}`}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          // A press on the button switches the language with the list still in
          // sight, so the tick is seen to move.
          onInteractOutside={(e) => {
            if ((e.target as Element | null)?.closest?.("[data-lang-toggle]")) e.preventDefault();
          }}
          className="z-50 w-44 animate-fade-in rounded-lg border bg-popover p-1.5 text-popover-foreground shadow-[var(--shadow-l)]"
          {...hover}
        >
          {LANGS.map((l) => {
            const on = l.value === lang;
            return (
              <button
                key={l.value}
                type="button"
                lang={l.value}
                aria-pressed={on}
                onClick={() => {
                  if (!on) choose(l.value);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                  on ? "bg-accent/60 font-semibold text-foreground" : "text-muted-foreground",
                )}
              >
                <RoundFlag code={l.flag} />
                <span className="flex-1">{l.name}</span>
                {on && (
                  <svg
                    viewBox="0 0 24 24"
                    width={15}
                    height={15}
                    aria-hidden
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2.4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="text-primary-ink"
                  >
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                )}
              </button>
            );
          })}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}

/**
 * The switch before anybody has signed in, on the landing page and on the sign-in
 * window. The page opens in the company's language; what is pressed here becomes
 * the choice of whoever signs in and never made one (lib/language-sync.ts).
 */
export function SignInLangToggle({ className }: { className: string }) {
  const { i18n } = useTranslation();
  const fr = i18n.language?.startsWith("fr");
  const [other, now] = fr ? LANGS : [...LANGS].reverse();
  return (
    <button
      type="button"
      onClick={() => pickSignInLang(other.value)}
      // @french:keep each half in its own language
      aria-label={`${now.label}, ${now.name}. ${other.switchTo}`}
      title={other.switchTo}
      className={cn("inline-flex items-center gap-1.5", className)}
    >
      <RoundFlag code={now.flag} size={17} />
      {now.label}
    </button>
  );
}

/**
 * The same choice on a phone, in the account menu, where the top bar gives its
 * room to search and the environment (owner, 23/12/2026: it was hidden there and
 * offered nowhere else). Both languages are in sight and the one in use is filled.
 */
export function LangChoice() {
  const { t } = useTranslation();
  const [lang, choose] = useLanguage();
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-1">
      <span className="micro font-semibold tracking-wide text-muted-foreground">
        {t("shell.language")}
      </span>
      <DropdownSegments
        label={t("shell.language")}
        value={lang}
        onValueChange={choose}
        options={LANGS.map((l) => ({
          value: l.value,
          label: l.label,
          name: l.name,
          lang: l.value,
          icon: <RoundFlag code={l.flag} size={16} />,
        }))}
      />
    </div>
  );
}

export default LangToggle;

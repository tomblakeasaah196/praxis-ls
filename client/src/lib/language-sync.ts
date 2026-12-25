/**
 * One language per person, on every device and in every email.
 *
 * The EN/FR choice used to live only in the browser it was made in
 * (lib/i18n.ts). An alert email is written by the server, which could not know
 * it, so a colleague who works in French was written to in English (owner,
 * 23/12/2026). The choice is saved to the account as it is made, and the
 * account answers it with the sign-in itself and with /auth/me, so the first
 * page a person sees is already in it. Asked for in a request of its own, it
 * left them in the company's language until the answer came, and for the whole
 * session when none did.
 *
 * WHO WINS ON SIGN-IN
 *   a choice made here and never saved   this one: it is the newest
 *   a choice on the account              that one, whatever this browser held and
 *                                        whatever was pressed on the sign-in page.
 *                                        Nobody is signed in there: on a shared
 *                                        computer it may be somebody else's press
 *   only a choice in this browser        this one, and it is saved: everybody who
 *                                        picked before 23/12/2026 is carried over
 *   EN or FR pressed on the sign-in page this one, and it becomes their choice,
 *                                        when it was pressed in the last ten
 *                                        minutes: somebody who then left without
 *                                        signing in chose for nobody else
 *   no choice at all                     the company's Default Language, and
 *                                        English for whoever was already using
 *                                        Praxis (the server knows: `language_start`)
 */
import { boundLanguageOwner, chosenLang, LANG_KEY, openInLanguageOf, setLang, takeSignInLang, type Lang } from "./i18n";
import { saveLanguagePref } from "./preferences";
import { queryClient, TENANT_KEY } from "./query-client";

const unsavedKey = (userId: string) => `${LANG_KEY}.${userId}.unsaved`;

function markUnsaved(userId: string, unsaved: boolean) {
  try {
    if (unsaved) window.localStorage.setItem(unsavedKey(userId), "1");
    else window.localStorage.removeItem(unsavedKey(userId));
  } catch {
    /* @silent:storage unavailable: the choice still holds for this session */
  }
}
function isUnsaved(userId: string): boolean {
  try {
    return window.localStorage.getItem(unsavedKey(userId)) === "1";
  } catch {
    /* @silent:storage unavailable: treated as saved */
    return false;
  }
}

/** Whose choice is on its way to the server. */
const saving = new Set<string>();
/** What each of them chose last. A browser that stores nothing, or has no room left, would send the one before. */
const picked = new Map<string, Lang>();

/**
 * One save at a time, and the last choice last. Two quick presses used to leave
 * together, and when the first arrived second the account kept the language the
 * person had just switched away from.
 */
async function sendChoice(userId: string) {
  // Marked before the request, so a tab closed halfway still knows.
  markUnsaved(userId, true);
  if (saving.has(userId)) return;
  saving.add(userId);
  try {
    for (;;) {
      const lang = picked.get(userId);
      // Signed out meanwhile: the request would go out under the next person's name.
      if (!lang || boundLanguageOwner() !== userId) return;
      await saveLanguagePref(lang);
      if (picked.get(userId) === lang) break;
    }
    markUnsaved(userId, false);
  } finally {
    saving.delete(userId);
  }
  // The server says some words in the account's language (a lead's next step,
  // LED-10), so what is on screen was answered in the one just left.
  void queryClient.invalidateQueries({ queryKey: [TENANT_KEY] });
}

/**
 * The same person's other windows. One of them took a language: this one takes
 * it too. The server answers in the account's language, so a window left in the
 * old one mixed the two (WSP-03). Its lists are read again when the other window
 * has saved the choice (its `.unsaved` mark goes), not before, or they would come
 * back in the language just left.
 *
 * The browser tells every window but the one that made the change.
 */
export function followOtherWindows(userId: string): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === `${LANG_KEY}.${userId}` && (e.newValue === "en" || e.newValue === "fr")) {
      setLang(e.newValue);
    } else if (e.key === unsavedKey(userId) && e.newValue === null) {
      void queryClient.invalidateQueries({ queryKey: [TENANT_KEY] });
    }
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

function save(userId: string, lang: Lang) {
  picked.set(userId, lang);
  void sendChoice(userId).catch(() => {
    /* @silent:storage offline or refused: the app is already in the chosen
       language, this browser keeps it as unsaved, and the next sign-in saves
       it. Not worth interrupting anybody for. */
  });
}

let presses = 0;
/** How often EN or FR was pressed on this page: an answer asked for before the last press is out of date. */
export const languagePresses = () => presses;

/** The top-bar switch: the app at once, the account behind it. */
export function chooseLanguage(userId: string | null | undefined, lang: Lang) {
  presses += 1;
  setLang(lang);
  if (userId) save(userId, lang);
}

/** How the server names it, with the sign-in and with /auth/me. Absent: a server from before it did. */
export type AccountLanguage = { user_id: string; language?: Lang | null; language_start?: Lang | null };

/** On sign-in, and on each fresh answer about who is signed in: this browser and the account in the same language. */
export function followAccount({ user_id: userId, language, language_start: start }: AccountLanguage) {
  const pressed = takeSignInLang();
  const here = chosenLang(userId);
  const chosen = here && isUnsaved(userId) ? here : (language ?? here ?? pressed);
  openInLanguageOf(userId, { chosen, start });
  if (chosen && language !== undefined && chosen !== language) save(userId, chosen);
}

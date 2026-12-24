/**
 * One language per person, on every device and in every email.
 *
 * The EN/FR choice used to live only in the browser it was made in
 * (lib/i18n.ts). An alert email is written by the server, which could not know
 * it, so a colleague who works in French was written to in English (owner,
 * 23/12/2026). The choice is now saved to the account as it is made, and read
 * back on sign-in.
 *
 * WHO WINS ON SIGN-IN
 *   EN or FR pressed on the sign-in page this one: they picked it on the way in
 *   a choice made here and never saved   this one: it is the newest
 *   a choice on the account              that one, whatever this browser held
 *   only a choice in this browser        this one, and it is saved: everybody
 *                                        who picked before today is carried over
 *   no choice at all                     the company's Default Language, and
 *                                        English for whoever was already using
 *                                        Praxis (the server knows: `start`)
 */
import { chosenLang, LANG_KEY, setLang, setStartLang, takeSignInLang, type Lang } from "./i18n";
import { fetchLanguagePref, saveLanguagePref } from "./preferences";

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

async function save(userId: string, lang: Lang) {
  // Marked before the request, so a tab closed halfway still knows.
  markUnsaved(userId, true);
  await saveLanguagePref(lang);
  // A second choice made while the first was being saved is still to be saved.
  if (chosenLang(userId) === lang) markUnsaved(userId, false);
}

/** The top-bar switch: the app at once, the account behind it. */
export function chooseLanguage(userId: string | null | undefined, lang: Lang) {
  setLang(lang);
  if (!userId) return;
  void save(userId, lang).catch(() => {
    /* @silent:storage offline or refused: the app is already in the chosen
       language, this browser keeps it as unsaved, and the next sign-in saves
       it. Not worth interrupting anybody for. */
  });
}

/** On sign-in: bring this browser and the account to the same language. */
export async function syncLanguage(userId: string): Promise<void> {
  const picked = takeSignInLang(userId);
  if (picked) return save(userId, picked);
  const before = chosenLang(userId);
  if (before && isUnsaved(userId)) return save(userId, before);
  const { language: saved, start } = await fetchLanguagePref();
  // Switched by hand while we were asking: that choice saves itself.
  if (chosenLang(userId) !== before) return;
  if (saved) {
    if (saved !== before) setLang(saved);
  } else if (before) {
    await save(userId, before);
  } else if (start) {
    setStartLang(userId, start);
  }
}

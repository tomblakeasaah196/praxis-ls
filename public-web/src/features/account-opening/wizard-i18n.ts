import i18n from "@/lib/i18n";
import { en, fr } from "./wizard-copy";

/** The form's words, registered when its own chunk loads (see `account-opening-i18n.ts`). */
i18n.addResourceBundle("en", "translation", { site: { accountOpening: en } }, true, false);
i18n.addResourceBundle("fr", "translation", { site: { accountOpening: fr } }, true, false);

import i18n from "@/lib/i18n";
import { registerLabelKeys } from "@/lib/label-case";
import { en, fr } from "./sign-copy";
import { LABEL_KEYS } from "./label-keys.generated";

/** The signing page's words, registered as its chunk loads: `quotation-i18n.ts` has the reasons. */
i18n.addResourceBundle("en", "translation", { site: { sign: en } }, true, false);
i18n.addResourceBundle("fr", "translation", { site: { sign: fr } }, true, false);
registerLabelKeys(LABEL_KEYS);

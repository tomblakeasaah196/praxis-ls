import i18n from "@/lib/i18n";
import { registerLabelKeys } from "@/lib/label-case";
import { en, fr } from "./signing-copy";
import { LABEL_KEYS } from "./label-keys.generated";

/** The words both links share, registered as their chunk loads: `quotation-i18n.ts` has the reasons. */
i18n.addResourceBundle("en", "translation", { site: { signing: en } }, true, false);
i18n.addResourceBundle("fr", "translation", { site: { signing: fr } }, true, false);
registerLabelKeys(LABEL_KEYS);

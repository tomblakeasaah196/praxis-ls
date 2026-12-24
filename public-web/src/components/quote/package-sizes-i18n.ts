import i18n from "@/lib/i18n";
import { registerLabelKeys } from "@/lib/label-case";
import { LABEL_KEYS } from "./label-keys.generated";
import { en, fr } from "./package-sizes-copy";

/**
 * Register the packages question's words when it loads (see quote-steps-i18n.ts
 * for the pattern): `overwrite = false`, so a tenant's own words win whichever
 * lands first.
 */
registerLabelKeys(LABEL_KEYS);
i18n.addResourceBundle("en", "translation", { site: { packageSizes: en } }, true, false);
i18n.addResourceBundle("fr", "translation", { site: { packageSizes: fr } }, true, false);

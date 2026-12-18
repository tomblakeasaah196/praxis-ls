import i18n from "@/lib/i18n";
import { en, fr } from "./account-opening-copy";

/**
 * Register the Account Opening Form's copy when its chunk loads (15590): a
 * module side effect, so the words exist before the first paint, and
 * `overwrite = false` so a tenant's own wording still wins. The same pattern,
 * for the same reasons, as `features/careers/careers-i18n.ts`.
 */
i18n.addResourceBundle("en", "translation", { site: { accountOpening: en } }, true, false);
i18n.addResourceBundle("fr", "translation", { site: { accountOpening: fr } }, true, false);

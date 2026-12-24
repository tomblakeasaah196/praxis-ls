import i18n from "@/lib/i18n";
import { en, fr } from "./port-copy";

/**
 * Register the port field's copy when a chunk that shows one loads. The same
 * pattern, for the same reasons, as `components/quote/quote-steps-i18n.ts`:
 * `overwrite = false`, so a tenant's own words win whichever lands first.
 */
i18n.addResourceBundle("en", "translation", { site: { port: en } }, true, false);
i18n.addResourceBundle("fr", "translation", { site: { port: fr } }, true, false);

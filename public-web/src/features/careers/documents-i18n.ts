import i18n from "@/lib/i18n";
import { en, fr } from "./documents-copy";

/** Register the upload page's copy when its chunk loads. Same rules, and the
 *  same `overwrite = false`, as careers-i18n.ts: a tenant's own wording, which
 *  arrives through the site-copy overlay, always wins. */
i18n.addResourceBundle("en", "translation", { site: { candidateDocs: en } }, true, false);
i18n.addResourceBundle("fr", "translation", { site: { candidateDocs: fr } }, true, false);

import type * as api from "@/lib/site-settings-api";

export const CAREERS_DEFAULTS: api.SiteCareers = {
  open_applications: false,
  alerts_enabled: false,
  culture_tag: null,
};

/** The stored shape: a blank tag is null, never "", which would filter the
 *  strip to nothing and read as a broken feature. */
export const careersTo = (v: api.SiteCareers): api.SiteCareers => ({
  open_applications: v.open_applications,
  alerts_enabled: v.alerts_enabled,
  culture_tag: v.culture_tag?.trim() || null,
});

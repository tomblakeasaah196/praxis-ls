import { tr } from "@/lib/i18n";
import type * as api from "@/lib/site-settings-api";
import type { SwitchKey } from "./website-registry";

export const SWITCH_DEFAULTS: api.SiteSwitches = {
  languages: ["en"],
  languages_allowed: ["en", "fr"],
  top_rail: false,
  portfolio: false,
  corridors: false,
  case_notes: false,
  careers_in_header: false,
  visitor_theme_switch: false,
};

/** The label and one short line per switch: what appears on the site. */
export const SWITCH_COPY: Record<SwitchKey, { label: () => string; hint: () => string }> = {
  top_rail: {
    label: () => tr("Top Rail"),
    hint: () => tr("A thin strip above the header with tracking and language."),
  },
  careers_in_header: {
    label: () => tr("Careers in the Header"),
    hint: () => tr("The footer link to Careers stays either way."),
  },
  portfolio: {
    label: () => tr("Our Work Pages"),
    hint: () => tr("The case notes pages and their menu item."),
  },
  case_notes: {
    label: () => tr("Case Notes Band"),
    hint: () => tr("Three case notes on the homepage."),
  },
  corridors: {
    label: () => tr("Corridors and Network"),
    hint: () => tr("The map scenes on the homepage and the About page."),
  },
  visitor_theme_switch: {
    label: () => tr("Visitor Dark Mode Switch"),
    hint: () => tr("Lets a visitor turn the site dark. Light stays the default."),
  },
};

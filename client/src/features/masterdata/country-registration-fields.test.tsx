/**
 * F-07 (parties audit, 14/12/2026): the English app labelled Cameroon's
 * registrations in French ("Numéro d'Identifiant Unique"). The label now
 * follows the reader's language.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";

import { setLang } from "@/lib/i18n";
import { CountryRegistrationFields } from "./country-registration-fields";

afterEach(() => setLang("en"));

const show = () =>
  render(<CountryRegistrationFields country="CM" values={{}} onChange={() => {}} />);

describe("registration labels follow the reader's language (F-07)", () => {
  it("reads English in the English app", () => {
    setLang("en");
    show();
    expect(screen.getByLabelText(/NIU \(Taxpayer Number\)/)).toBeInTheDocument();
    expect(screen.queryByText(/Numéro d'Identifiant Unique/)).toBeNull();
  });

  it("reads French in the French app", () => {
    setLang("fr");
    show();
    expect(screen.getByLabelText(/Numéro d'Identifiant Unique/)).toBeInTheDocument();
  });
});

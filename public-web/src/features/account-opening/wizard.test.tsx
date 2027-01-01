/**
 * What the Account Opening Form marks, and when the mark goes (QA 18/12/2026):
 * "Required" goes the moment the answer is given or the paper picked, not at
 * the next Continue, and the first step offers no way back. And that it asks
 * what the company's own form asks (15750), no more and no less.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import "@/lib/i18n";
import { BrandingProvider } from "@/app/branding";
import { __resetServiceCache } from "@/lib/use-services";
import { countryRules, standardForm } from "@/test/account-opening-form";
import { en } from "./wizard-copy";
import { ApplicationStatusPage } from "./account-opening-page";

const TOKEN = "follow-1";
const text = { en: "Words", fr: "Mots", de: "Worte" };
const person = { name: "Ada Mballa", email: "ada@example.cm", phone: "" };
const APPLICATION = {
  reference: "AO-2026-0001", status: "AWAITING_SIGNATURE", language: "en", revision: 1, company_name: "Acme Trading",
  supplier_name: "Atlas Freight", signatory_email: "ada@example.cm", returned_reason: null,
  created_at: "2026-12-18T09:00:00Z", signed_at: null, submitted_at: null, returned_at: null, decided_at: null,
  can_edit: true, can_download: false,
  documents: [
    { id: "d2", kind: "REPRESENTATIVE_ID", name: "id.pdf", size: 1000 },
    { id: "d3", kind: "TAX_COMPLIANCE", name: "acf.pdf", size: 1000 },
  ],
  answers: {
    language: "en",
    company: {
      legal_name: "Acme Trading", trade_name: "", legal_form: "SARL", legal_form_key: "", country_code: "CM",
      registered_address: { line1: "1 Rue Joss", line2: "", postal_code: "237", city: "Douala", country_code: "CM" },
      register: { number: "RC/DLA/2020/B/1", authority: "" }, tax: { number: "M012345" }, website: "", phone: "", email: "",
      legal_representative: { first_name: "Ada", last_name: "Mballa", role: "Director" },
    },
    billing: { same_as_registered: true }, delivery: { same_as_registered: true }, invoice_email: "ada@example.cm",
    contacts: { accounting: person, operations: person }, services: [], notes: "",
    payment: { method: "TRANSFER", method_other: "", iban: "", bic: "", bank_name: "" },
    signatory: { full_name: "Ada Mballa", role: "Director", email: "ada@example.cm", phone: "", is_legal_representative: true },
    place: "Douala", consents: { accuracy: true, terms: true, privacy: true },
  },
  config: {
    company: { name: "Atlas Freight", legal_name: "Atlas Freight SA", country_code: "CM", default_language: "en" },
    languages: ["en", "fr", "de"], payment_methods: ["TRANSFER"], max_terms_days: 60, payment_note: text,
    declaration: { eu: text, other: text }, sepa: null, terms_doc_key: null, countries: [{ code: "CM", phone: "237", eu: false }],
    documents: { max_bytes: 8_000_000, types: ["application/pdf"], stamp_max_bytes: 1_000_000 },
  },
};

type Reply = { status: number; body: unknown };
const NOT_FOUND: Reply = { status: 404, body: { error: { code: "NOT_FOUND", message: "no" } } };
/** What the server answers, by "METHOD last part of the path"; and what it was sent. */
let replies: Record<string, () => Reply>;
let sent: { call: string; body: { answers?: Record<string, unknown>; form_version?: number; kind?: string } }[];

beforeEach(() => {
  sessionStorage.clear();
  __resetServiceCache();
  sent = [];
  replies = {
    [`GET ${TOKEN}`]: () => ({ status: 200, body: { data: APPLICATION } }),
    "GET CM": () => ({ status: 200, body: { data: countryRules() } }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const call = `${init?.method || "GET"} ${String(input).split("?")[0].split("/").pop()}`;
      if (typeof init?.body === "string") sent.push({ call, body: JSON.parse(init.body) });
      const { status, body } = (replies[call] || (() => NOT_FOUND))();
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    }),
  );
});
async function openForm() {
  render(
    <BrandingProvider>
      <MemoryRouter initialEntries={[`/open-account/status/${TOKEN}`]}>
        <Routes>
          <Route path="/open-account/status/:token" element={<ApplicationStatusPage />} />
        </Routes>
      </MemoryRouter>
    </BrandingProvider>,
  );
  await screen.findByLabelText(new RegExp(`^${en.company.country}`));
}
/** The form as this company changed it. */
const withForm = (change: Parameters<typeof standardForm>[0], version = 2) => {
  replies["GET CM"] = () => ({ status: 200, body: { data: countryRules(standardForm(change), version) } });
};
afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
  __resetServiceCache();
});

const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name: new RegExp(name) })); });

it("clears a mark as soon as its answer is given, and leaves the others", async () => {
  await openForm();
  const name = await screen.findByLabelText(new RegExp(en.company.legalName));
  const city = screen.getByLabelText(new RegExp(en.company.city));
  fireEvent.change(name, { target: { value: "" } });
  fireEvent.change(city, { target: { value: "" } });
  await press(en.next);
  expect(screen.getAllByText(en.required)).toHaveLength(2);

  fireEvent.change(name, { target: { value: "Acme Trading SARL" } });
  await waitFor(() => expect(screen.getAllByText(en.required)).toHaveLength(1));
  expect(screen.getByText(en.fixErrors)).toBeInTheDocument();

  fireEvent.change(city, { target: { value: "Douala" } });
  await waitFor(() => expect(screen.queryByText(en.required)).not.toBeInTheDocument());
  expect(screen.queryByText(en.fixErrors)).not.toBeInTheDocument();
});

it("clears a paper's mark as soon as the paper is picked", async () => {
  await openForm();
  await screen.findByLabelText(new RegExp(en.company.legalName));
  await press(en.steps.documents);
  // Each needed paper says "Required" beside its name; a missing one is marked too.
  const labels = screen.getAllByText(en.required).length;
  await press(en.next);
  expect(screen.getAllByText(en.required)).toHaveLength(labels + 1);
  expect(screen.getByText(en.fixErrors)).toBeInTheDocument();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(["%PDF-1.4"], "register.pdf", { type: "application/pdf" })] } });
  });
  await waitFor(() => expect(screen.queryByText(en.fixErrors)).not.toBeInTheDocument());
  expect(screen.getAllByText(en.required).length).toBeLessThanOrEqual(labels);
});

it("asks a Cameroonian company for its tax compliance certificate before it can sign", async () => {
  const without = structuredClone(APPLICATION);
  without.documents = without.documents.filter((d) => d.kind !== "TAX_COMPLIANCE");
  replies[`GET ${TOKEN}`] = () => ({ status: 200, body: { data: without } });
  await openForm();
  await screen.findByLabelText(new RegExp(en.company.legalName));
  await press(en.steps.documents);
  expect(screen.getByText(en.docs.TAX_COMPLIANCE)).toBeInTheDocument();
  expect(screen.getByText(en.docs.TAX_COMPLIANCE_hint)).toBeInTheDocument();
  const labels = screen.getAllByText(en.required).length;
  await press(en.next);
  // The register extract and the certificate.
  expect(screen.getAllByText(en.required)).toHaveLength(labels + 2);
});

it("offers Back from the second step, not on the first", async () => {
  await openForm();
  await screen.findByLabelText(new RegExp(en.company.legalName));
  expect(screen.queryByRole("button", { name: en.back })).not.toBeInTheDocument();
  await press(en.next);
  expect(screen.getByRole("button", { name: en.back })).toBeInTheDocument();
});

it("asks only what the company's form asks, under the names it chose", async () => {
  withForm((f) => {
    f.fields["company.website"].on = false;
    f.fields["company.trade_name"].label = { fr: "Enseigne" };
    f.fields["company.legal_name"].label = { en: "Registered Company Name" };
    for (const k of ["payment.method", "payment.terms_days", "payment.iban", "payment.bic", "payment.bank_name"]) f.fields[k].on = false;
    f.documents.push({ key: "D_ACFCERT1", required: true, multiple: false, when: null, label: { fr: "Attestation de Conformité Fiscale" }, hint: null });
  });
  await openForm();
  await screen.findByLabelText(/Registered Company Name/);
  expect(screen.queryByLabelText(new RegExp(`^${en.company.website}`))).not.toBeInTheDocument();
  // Renamed in French only: English keeps its own word.
  expect(screen.getByLabelText(new RegExp(`^${en.company.tradeName}`))).toBeInTheDocument();
  // Nothing is left on the payment step, so there is no payment step.
  expect(screen.queryByRole("button", { name: new RegExp(en.steps.payment) })).not.toBeInTheDocument();
  await press(en.steps.documents);
  expect(screen.getByText("RCCM Extract")).toBeInTheDocument();
  // The company's own paper, in the one language it was written in.
  expect(screen.getByText("Attestation de Conformité Fiscale")).toBeInTheDocument();
  expect(screen.queryByText(en.docs.POWER_OF_ATTORNEY)).not.toBeInTheDocument();
});

it("asks the company's own questions and sends their answers with the form they were asked on", async () => {
  withForm((f) => {
    const q = { step: "company" as const, required: true, hint: null };
    f.questions = [
      { ...q, id: "q_volume1", type: "NUMBER", label: { en: "Containers a Month" } },
      { ...q, id: "q_bonded1", type: "YES_NO", label: { en: "Bonded Warehouse" } },
      { ...q, id: "q_source1", type: "CHOICE", required: false, label: { en: "How You Heard of Us" }, options: [{ id: "o_friend1", label: { en: "A Friend" } }] },
    ];
  }, 7);
  await openForm();
  const volume = await screen.findByLabelText(/Containers a Month/);
  await press(en.next);
  expect(screen.getAllByText(en.required)).toHaveLength(2);
  fireEvent.change(volume, { target: { value: "forty" } });
  await press("^Yes$");
  await press(en.next);
  expect(screen.getByText(en.badNumber)).toBeInTheDocument();
  fireEvent.change(volume, { target: { value: "40" } });
  await press(en.next);

  // The papers are on file: signing saves the answers first.
  replies[`GET ${TOKEN}`] = () => NOT_FOUND;
  await press(en.steps.documents);
  const files = document.querySelectorAll<HTMLInputElement>('input[type="file"]');
  await act(async () => { fireEvent.change(files[0], { target: { files: [new File(["%PDF-1.4"], "rccm.pdf", { type: "application/pdf" })] } }); });
  await press(en.steps.review);
  expect(screen.getByText("Containers a Month").nextSibling).toHaveTextContent("40");
  await press(en.review.send);
  const put = sent.find((x) => x.call === `PUT ${TOKEN}`)!;
  expect(put.body.form_version).toBe(7);
  expect(put.body.answers).toMatchObject({ extra: { q_volume1: "40", q_bonded1: true } });
});

it("takes what was said of a wrong code off the page with the next step", async () => {
  const whole = { ...APPLICATION, documents: [...APPLICATION.documents, { id: "d1", kind: "REGISTER_EXTRACT", name: "rccm.pdf", size: 1000 }] };
  const OTP = { status: 422, body: { error: { code: "OTP_INVALID", message: "no" } } };
  Object.assign(replies, {
    [`GET ${TOKEN}`]: () => ({ status: 200, body: { data: whole } }),
    [`PUT ${TOKEN}`]: () => ({ status: 200, body: { data: whole } }),
    "POST start": () => ({ status: 200, body: { data: { signer: { full_name: "Ada Mballa", email_masked: "a***@example.cm" }, cards: [{ preset_code: "STAMP" }] } } }),
    "POST resend": () => ({ status: 200, body: { data: {} } }),
    "POST complete": () => OTP,
  });
  await openForm();
  await screen.findByLabelText(new RegExp(en.company.legalName));
  await press(en.steps.review);
  await press(en.review.send);
  const type = async () => {
    const boxes = await screen.findAllByLabelText(/^Digit/);
    fireEvent.change(boxes[0], { target: { value: "111111" } });
    await press(`^${en.next}$`);
  };
  await type();
  await press(en.sign.sign);
  expect(await screen.findByRole("alert")).toHaveTextContent(en.sign.otp.OTP_INVALID);
  // A new code: what was said of the last one is gone, and the new one is said.
  await press(en.sign.resend);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(en.sign.resent);
  await type();
  expect(screen.queryByText(en.sign.resent)).not.toBeInTheDocument();
  await press(en.sign.sign);
  await screen.findByRole("alert");
  await type();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("takes the country's calling code alone for a phone left blank", async () => {
  const bare = structuredClone(APPLICATION);
  bare.answers.company.phone = "+237 ";
  replies[`GET ${TOKEN}`] = () => ({ status: 200, body: { data: bare } });
  await openForm();
  await screen.findByLabelText(new RegExp(en.company.legalName));
  await press(en.next);
  expect(screen.queryByText(en.badPhone)).not.toBeInTheDocument();
  expect(screen.getByText(en.contacts.billing)).toBeInTheDocument();
});

it("offers to try again when the questions for a country do not load", async () => {
  replies["GET CM"] = () => ({ status: 500, body: { error: { code: "ERROR", message: "no" } } });
  await openForm();
  expect(await screen.findByText(en.rulesFailed)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: en.next })).toBeDisabled();
  replies["GET CM"] = () => ({ status: 200, body: { data: countryRules() } });
  await press(en.tryAgain);
  expect(await screen.findByLabelText(new RegExp(en.company.legalName))).toBeInTheDocument();
});

it("shows what is new when the form changed while it was being filled in", async () => {
  const signed = structuredClone(APPLICATION);
  signed.documents = [...signed.documents, { id: "d1", kind: "REGISTER_EXTRACT", name: "rccm.pdf", size: 1000 }];
  replies[`GET ${TOKEN}`] = () => ({ status: 200, body: { data: signed } });
  replies[`PUT ${TOKEN}`] = () => ({ status: 409, body: { error: { code: "FORM_CHANGED", message: "changed" } } });
  await openForm();
  await screen.findByLabelText(new RegExp(en.company.legalName));
  await press(en.steps.review);
  withForm((f) => { f.fields["company.website"].required = true; });
  await press(en.review.send);
  expect(await screen.findByText(en.formChanged)).toBeInTheDocument();
  expect(screen.getByLabelText(new RegExp(`^${en.company.website}`))).toBeRequired();
  expect(screen.getAllByText(en.required)).toHaveLength(1);
});
